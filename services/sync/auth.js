'use strict';

const crypto = require('node:crypto');
const net = require('node:net');

const HEADER_NODE = 'x-sync-node-id';
const HEADER_TIMESTAMP = 'x-sync-timestamp';
const HEADER_NONCE = 'x-sync-nonce';
const HEADER_SIGNATURE = 'x-sync-signature';

const MAX_NONCE_CACHE = 20000;
const MAX_NONCE_LENGTH = 128;
const MAX_NODE_ID_LENGTH = 64;

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function canonicalRequest({ method, pathWithQuery, timestamp, nonce, bodyHash }) {
  return `${String(method || 'GET').toUpperCase()}\n${pathWithQuery}\n${timestamp}\n${nonce}\n${bodyHash}`;
}

function computeSignature(sharedSecret, parts) {
  return crypto.createHmac('sha256', sharedSecret)
    .update(canonicalRequest(parts))
    .digest('hex');
}

/**
 * Signs a sync request per the frozen wire contract:
 *   HMAC-SHA256(sharedSecret, `${METHOD}\n${PATH_WITH_QUERY}\n${TIMESTAMP}\n${NONCE}\n${SHA256(rawBody)}`)
 *
 * Returns the four headers to attach to the outgoing request.
 */
function signSyncRequest({ method, pathWithQuery, rawBody, nodeId, sharedSecret, timestamp, nonce }) {
  if (!nodeId || !sharedSecret) throw new Error('signSyncRequest requires nodeId and sharedSecret');
  if (typeof pathWithQuery !== 'string' || !pathWithQuery.startsWith('/')) {
    throw new Error('signSyncRequest requires an absolute path with query (e.g. /internal/sync/events?after_seq=0)');
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody
    : typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8')
      : rawBody === undefined || rawBody === null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(rawBody), 'utf8');
  const ts = timestamp === undefined ? String(Date.now()) : String(timestamp);
  const value = nonce === undefined ? crypto.randomBytes(16).toString('hex') : String(nonce);
  const signature = computeSignature(sharedSecret, {
    method,
    pathWithQuery,
    timestamp: ts,
    nonce: value,
    bodyHash: sha256Hex(bodyBuffer)
  });
  return {
    [HEADER_NODE]: String(nodeId),
    [HEADER_TIMESTAMP]: ts,
    [HEADER_NONCE]: value,
    [HEADER_SIGNATURE]: signature
  };
}

function normalizeIp(address) {
  let value = String(address || '').trim();
  if (!value) return '';
  // Strip IPv4-mapped IPv6 prefix (::ffff:127.0.0.1 -> 127.0.0.1) and zone index.
  value = value.replace(/^\[|\]$/g, '');
  const zone = value.indexOf('%');
  if (zone !== -1) value = value.slice(0, zone);
  if (value.toLowerCase().startsWith('::ffff:') && net.isIPv4(value.slice(7))) return value.slice(7);
  return value;
}

function ipv4ToInt(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function ipv6ToBigInt(address) {
  const text = address.toLowerCase().split('%')[0];
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const expand = piece => (piece === '' ? [] : piece.split(':'));
  let head = expand(halves[0]);
  let tail = halves.length === 2 ? expand(halves[1]) : [];
  // Embedded IPv4 suffix such as ::ffff:127.0.0.1
  const toChunks = list => {
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const part = list[i];
      if (part.includes('.')) {
        const v4 = ipv4ToInt(part);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };
  head = toChunks(head);
  tail = toChunks(tail);
  if (!head || !tail) return null;
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    head = [...head, ...new Array(fill).fill(0), ...tail];
  }
  if (head.length !== 8) return null;
  let value = 0n;
  for (const chunk of head) value = (value << 16n) + BigInt(chunk);
  return value;
}

function addressToBigInt(address) {
  const normalized = normalizeIp(address);
  const version = net.isIP(normalized);
  if (version === 4) {
    const value = ipv4ToInt(normalized);
    return value === null ? null : { version: 4, value: BigInt(value) };
  }
  if (version === 6) {
    const value = ipv6ToBigInt(normalized);
    return value === null ? null : { version: 6, value };
  }
  return null;
}

function parseCidr(entry) {
  const normalized = String(entry).trim();
  const [address, prefix] = normalized.split('/');
  const parsed = addressToBigInt(address);
  if (!parsed) return null;
  const full = parsed.version === 4 ? 32 : 128;
  const bits = prefix === undefined ? full : Number(prefix);
  if (!Number.isInteger(bits) || bits < 0 || bits > full) return null;
  let mask = (1n << BigInt(full)) - 1n;
  if (bits < full) mask = mask ^ ((1n << BigInt(full - bits)) - 1n);
  return { version: parsed.version, value: parsed.value, mask };
}

function ipInCidr(ip, entry) {
  const cidr = parseCidr(entry);
  const parsed = addressToBigInt(ip);
  if (!cidr || !parsed || cidr.version !== parsed.version) return false;
  return (cidr.value & cidr.mask) === (parsed.value & cidr.mask);
}

function ipAllowed(ip, allowedIps) {
  if (!Array.isArray(allowedIps) || allowedIps.length === 0) return true;
  return allowedIps.some(entry => ipInCidr(ip, entry));
}

function createNonceCache({ maxEntries = MAX_NONCE_CACHE, nowFn = () => Date.now() } = {}) {
  const entries = new Map();
  let cleanupTimer = null;

  function prune() {
    const now = nowFn();
    for (const [nonce, expiresAt] of entries) {
      if (expiresAt <= now) entries.delete(nonce);
      else break;
    }
  }

  return {
    // Returns true when the nonce is freshly recorded, false when replayed.
    use(nonce, expiresAt) {
      prune();
      if (entries.has(nonce)) return false;
      if (entries.size >= maxEntries) {
        // Bound memory under flood: drop the oldest expiry entry.
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(nonce, expiresAt);
      return true;
    },
    size() { return entries.size; },
    prune,
    stop() {
      if (cleanupTimer) { clearInterval(cleanupTimer); cleanupTimer = null; }
    },
    startPeriodicCleanup(intervalMs = 30000) {
      if (cleanupTimer) return;
      cleanupTimer = setInterval(prune, intervalMs);
      if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
    }
  };
}

function firstHeader(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

function sendJson(res, status, body) {
  if (res.headersSent) return;
  res.status(status).json(body);
}

/**
 * Express middleware verifying inbound /internal/sync/* requests.
 *
 * Rejects:
 *   - 403 when sync is disabled or the client IP is outside SYNC_ALLOWED_IPS
 *   - 401 for missing/malformed headers, stale timestamp (> replayWindowMs skew),
 *     replayed nonce, or HMAC mismatch
 */
function createSyncAuthMiddleware({ config, nowFn = () => Date.now(), replayWindowMs = 60000 } = {}) {
  if (!config) throw new Error('createSyncAuthMiddleware requires config');
  const nonceCache = createNonceCache({ nowFn });
  nonceCache.startPeriodicCleanup(30000);

  const middleware = (req, res, next) => {
    if (!config.enabled) {
      return sendJson(res, 403, { error: 'sync_disabled', error_description: 'Sync is not enabled on this node' });
    }
    const clientIp = req.ip || req.socket?.remoteAddress || '';
    if (!ipAllowed(clientIp, config.allowedIps)) {
      return sendJson(res, 403, { error: 'ip_not_allowed', error_description: 'Client IP is not allowed to call sync APIs' });
    }
    const nodeId = firstHeader(req.get(HEADER_NODE));
    const timestampRaw = firstHeader(req.get(HEADER_TIMESTAMP));
    const nonce = firstHeader(req.get(HEADER_NONCE));
    const signature = firstHeader(req.get(HEADER_SIGNATURE));
    if (!nodeId || !timestampRaw || !nonce || !signature) {
      return sendJson(res, 401, { error: 'sync_auth_missing', error_description: 'Missing sync authentication headers' });
    }
    if (nodeId.length > MAX_NODE_ID_LENGTH || nonce.length > MAX_NONCE_LENGTH || !/^[0-9a-f]{32,128}$/i.test(nonce)) {
      return sendJson(res, 401, { error: 'sync_auth_invalid', error_description: 'Malformed sync authentication headers' });
    }
    if (!/^\d{10,16}$/.test(timestampRaw)) {
      return sendJson(res, 401, { error: 'sync_auth_invalid', error_description: 'Malformed sync timestamp header' });
    }
    const timestamp = Number(timestampRaw);
    const now = nowFn();
    if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > replayWindowMs) {
      return sendJson(res, 401, { error: 'sync_auth_stale', error_description: 'Sync request timestamp is outside the allowed skew window' });
    }
    if (!/^[0-9a-f]{64}$/.test(signature)) {
      return sendJson(res, 401, { error: 'sync_auth_invalid', error_description: 'Malformed sync signature header' });
    }
    const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody
      : Buffer.isBuffer(req.body) ? req.body
        : typeof req.rawBody === 'string' ? Buffer.from(req.rawBody, 'utf8') : Buffer.alloc(0);
    const pathWithQuery = req.originalUrl || `${req.baseUrl || ''}${req.url || ''}`;
    const expected = computeSignature(config.sharedSecret, {
      method: req.method,
      pathWithQuery,
      timestamp: timestampRaw,
      nonce,
      bodyHash: sha256Hex(rawBody)
    });
    const expectedBuffer = Buffer.from(expected, 'utf8');
    const providedBuffer = Buffer.from(signature, 'utf8');
    if (expectedBuffer.length !== providedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
      return sendJson(res, 401, { error: 'sync_auth_invalid', error_description: 'Sync request signature is invalid' });
    }
    // Only consume the nonce after the signature is verified so forged requests cannot fill the cache.
    if (!nonceCache.use(nonce, timestamp + replayWindowMs * 2)) {
      return sendJson(res, 401, { error: 'sync_auth_replay', error_description: 'Sync request nonce was already used' });
    }
    req.syncAuth = { nodeId, timestamp, nonce };
    return next();
  };

  middleware.stop = () => nonceCache.stop();
  middleware.nonceCacheSize = () => nonceCache.size();
  middleware.nonceCache = nonceCache;
  return middleware;
}

module.exports = {
  signSyncRequest,
  createSyncAuthMiddleware,
  createNonceCache,
  ipAllowed,
  normalizeIp,
  HEADER_NODE,
  HEADER_TIMESTAMP,
  HEADER_NONCE,
  HEADER_SIGNATURE
};
