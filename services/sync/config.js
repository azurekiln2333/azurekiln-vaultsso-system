'use strict';

const net = require('node:net');

const DEFAULTS = Object.freeze({
  SYNC_ENABLED: false,
  SYNC_PUSH_DEBOUNCE_MS: 25,
  SYNC_PULL_INTERVAL_MS: 15000,
  SYNC_REQUEST_TIMEOUT_MS: 5000,
  SYNC_OUTBOX_RETENTION_DAYS: 7,
  SYNC_INCLUDE_RATE_LIMITS: false,
  SYNC_ALLOW_PRIVATE_HTTP: false
});

const NODE_ID_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const PLACEHOLDER_PATTERN = /change.in.production|change-me|replace.this|your.super.secret|example.secret|changeme|placeholder/i;

function parseBoolean(value, name, { allowEmpty = false } = {}) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === '') {
    if (allowEmpty) return undefined;
    throw new Error(`${name} must be true or false`);
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function parseInteger(value, name, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) throw new Error(`${name} must be an integer between ${min} and ${max}`);
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

// Private/overlay-network ranges that may use plain http:// in production only when
// SYNC_ALLOW_PRIVATE_HTTP=true (e.g. Docker nodes joined by a WireGuard mesh).
//   IPv4: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 (CGNAT/WireGuard)
//   IPv6: fc00::/7 (ULA), fe80::/10 (link-local)
const PRIVATE_HTTP_RANGES = Object.freeze([
  { version: 4, prefix: 8, base: '10.0.0.0' },
  { version: 4, prefix: 12, base: '172.16.0.0' },
  { version: 4, prefix: 16, base: '192.168.0.0' },
  { version: 4, prefix: 10, base: '100.64.0.0' },
  { version: 6, prefix: 7, base: 'fc00::' },
  { version: 6, prefix: 10, base: 'fe80::' }
]);

function ipv4ToBigInt(address) {
  const parts = String(address).split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8n) + BigInt(octet);
  }
  return value;
}

function ipv6ToBigInt(address) {
  const text = String(address).toLowerCase().split('%')[0];
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseChunks = piece => {
    if (piece === '') return [];
    const out = [];
    for (const part of piece.split(':')) {
      if (part.includes('.')) {
        const v4 = ipv4ToBigInt(part);
        if (v4 === null) return null;
        out.push(Number((v4 >> 16n) & 0xffffn), Number(v4 & 0xffffn));
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };
  let head = parseChunks(halves[0]);
  let tail = halves.length === 2 ? parseChunks(halves[1]) : [];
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
  const normalized = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(normalized)) {
    const value = ipv4ToBigInt(normalized);
    return value === null ? null : { version: 4, value };
  }
  if (net.isIPv6(normalized)) {
    const value = ipv6ToBigInt(normalized);
    return value === null ? null : { version: 6, value };
  }
  return null;
}

function isPrivateAddress(address) {
  // Normalize IPv4-mapped IPv6 literals to their IPv4 form so both flavors agree.
  const text = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const parsed = addressToBigInt(mapped ? mapped[1] : text);
  if (!parsed) return false;
  for (const range of PRIVATE_HTTP_RANGES) {
    if (range.version !== parsed.version) continue;
    const base = addressToBigInt(range.base);
    if (!base) continue;
    const full = range.version === 4 ? 32 : 128;
    let mask = (1n << BigInt(full)) - 1n;
    if (range.prefix < full) mask ^= (1n << BigInt(full - range.prefix)) - 1n;
    if ((parsed.value & mask) === (base.value & mask)) return true;
  }
  return false;
}

// Hostnames (not IP literals) are never treated as private-network targets.
function isPrivateHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  // An IPv4-mapped IPv6 literal is the same private IPv4 address (e.g. ::ffff:10.8.0.2).
  const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (net.isIP(host)) return isPrivateAddress(host);
  return false;
}

function parsePeers(raw, { nodeId, production, allowPrivateHttp = false }) {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  const seen = new Set();
  const peers = [];
  for (const rawEntry of text.split(',')) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const separator = entry.indexOf('=');
    if (separator <= 0) {
      throw new Error('SYNC_PEERS must contain nodeId=https://host:port pairs separated by commas');
    }
    const peerNodeId = entry.slice(0, separator).trim();
    const rawUrl = entry.slice(separator + 1).trim();
    if (!NODE_ID_PATTERN.test(peerNodeId)) {
      throw new Error('SYNC_PEERS contains an invalid peer node ID');
    }
    if (peerNodeId === nodeId) {
      throw new Error('SYNC_PEERS must not contain this node\'s own SYNC_NODE_ID');
    }
    if (seen.has(peerNodeId)) {
      throw new Error(`SYNC_PEERS contains duplicate peer node ID ${peerNodeId}`);
    }
    let url;
    try { url = new URL(rawUrl); } catch {
      throw new Error(`SYNC_PEERS entry for ${peerNodeId} is not a valid absolute URL`);
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password
        || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
      throw new Error(`SYNC_PEERS entry for ${peerNodeId} must be an origin URL without credentials, path, query or fragment`);
    }
    if (production && url.protocol !== 'https:' && !isLoopbackHost(url.hostname)) {
      const privateAllowed = allowPrivateHttp && isPrivateHostname(url.hostname);
      if (!privateAllowed) {
        throw new Error(allowPrivateHttp
          ? `SYNC_PEERS entry for ${peerNodeId} must use https://; private-network http:// is only allowed for RFC1918/ULA/link-local IP literals`
          : `SYNC_PEERS entry for ${peerNodeId} must use https:// for non-loopback hosts in production`);
      }
    }
    seen.add(peerNodeId);
    peers.push({ nodeId: peerNodeId, baseUrl: url.origin });
  }
  return peers;
}

function parseAllowedIps(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  const entries = [];
  for (const rawEntry of text.split(',')) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const [address, prefix, extra] = entry.split('/');
    const version = net.isIP(address);
    if (!version || extra !== undefined) {
      throw new Error('SYNC_ALLOWED_IPS must contain explicit IP addresses or CIDRs');
    }
    if (prefix !== undefined) {
      if (!/^\d+$/.test(prefix)) throw new Error('SYNC_ALLOWED_IPS CIDR prefixes must be integers');
      const bits = Number(prefix);
      const maxBits = version === 4 ? 32 : 128;
      if (bits < 1 || bits > maxBits) {
        throw new Error('SYNC_ALLOWED_IPS CIDR prefixes must be within the address family range');
      }
    }
    entries.push(entry);
  }
  return entries;
}

function validateSharedSecret(secret, jwtSecret) {
  if (!secret) throw new Error('SYNC_SHARED_SECRET is required when SYNC_ENABLED=true');
  if (PLACEHOLDER_PATTERN.test(secret)) {
    throw new Error('SYNC_SHARED_SECRET is still an example/placeholder value; generate a random secret');
  }
  if (Buffer.byteLength(secret) < 32) {
    throw new Error('SYNC_SHARED_SECRET is too short: at least 32 bytes are required');
  }
  if (new Set(secret).size < 10) {
    throw new Error('SYNC_SHARED_SECRET is too repetitive to use as a signing secret');
  }
  if (jwtSecret && secret === jwtSecret) {
    throw new Error('SYNC_SHARED_SECRET must be different from JWT_SECRET');
  }
}

/**
 * Reads and validates multi-node sync configuration.
 *
 * When SYNC_ENABLED is absent or false, no other SYNC_* variable is required and
 * the returned config is a disabled stub, keeping existing runtime behavior intact.
 *
 * Unknown/invalid SYNC_* values while disabled are still parsed for booleans to
 * fail closed on typos of SYNC_ENABLED.
 */
function readSyncConfig(env = process.env, { production, jwtSecret } = {}) {
  const enabled = parseBoolean(env.SYNC_ENABLED, 'SYNC_ENABLED', { allowEmpty: true });
  if (!enabled) return disabledConfig();

  const nodeId = String(env.SYNC_NODE_ID || '').trim();
  if (!nodeId) throw new Error('SYNC_NODE_ID is required when SYNC_ENABLED=true');
  if (!NODE_ID_PATTERN.test(nodeId)) {
    throw new Error('SYNC_NODE_ID must be 1-64 characters of letters, digits, dot, underscore or hyphen');
  }

  const sharedSecret = String(env.SYNC_SHARED_SECRET || '');
  validateSharedSecret(sharedSecret, jwtSecret || String(env.JWT_SECRET || ''));

  const isProduction = production === undefined
    ? String(env.NODE_ENV || 'production').trim().toLowerCase() === 'production'
    : Boolean(production);

  let allowPrivateHttp = DEFAULTS.SYNC_ALLOW_PRIVATE_HTTP;
  const allowPrivateHttpRaw = parseBoolean(env.SYNC_ALLOW_PRIVATE_HTTP, 'SYNC_ALLOW_PRIVATE_HTTP', { allowEmpty: true });
  if (allowPrivateHttpRaw !== undefined) allowPrivateHttp = allowPrivateHttpRaw;

  const peers = parsePeers(env.SYNC_PEERS, { nodeId, production: isProduction, allowPrivateHttp });
  const allowedIps = parseAllowedIps(env.SYNC_ALLOWED_IPS);
  const pushDebounceMs = parseInteger(env.SYNC_PUSH_DEBOUNCE_MS, 'SYNC_PUSH_DEBOUNCE_MS', DEFAULTS.SYNC_PUSH_DEBOUNCE_MS, 0, 5000);
  const pullIntervalMs = parseInteger(env.SYNC_PULL_INTERVAL_MS, 'SYNC_PULL_INTERVAL_MS', DEFAULTS.SYNC_PULL_INTERVAL_MS, 1000, 300000);
  const requestTimeoutMs = parseInteger(env.SYNC_REQUEST_TIMEOUT_MS, 'SYNC_REQUEST_TIMEOUT_MS', DEFAULTS.SYNC_REQUEST_TIMEOUT_MS, 500, 60000);
  const outboxRetentionDays = parseInteger(env.SYNC_OUTBOX_RETENTION_DAYS, 'SYNC_OUTBOX_RETENTION_DAYS', DEFAULTS.SYNC_OUTBOX_RETENTION_DAYS, 1, 90);
  let includeRateLimits = DEFAULTS.SYNC_INCLUDE_RATE_LIMITS;
  const includeRateLimitsRaw = parseBoolean(env.SYNC_INCLUDE_RATE_LIMITS, 'SYNC_INCLUDE_RATE_LIMITS', { allowEmpty: true });
  if (includeRateLimitsRaw !== undefined) includeRateLimits = includeRateLimitsRaw;

  return {
    enabled: true,
    nodeId,
    sharedSecret,
    peers,
    allowedIps,
    pushDebounceMs,
    pullIntervalMs,
    requestTimeoutMs,
    outboxRetentionDays,
    includeRateLimits,
    allowPrivateHttp
  };
}

function disabledConfig() {
  return {
    enabled: false,
    nodeId: '',
    sharedSecret: '',
    peers: [],
    allowedIps: [],
    pushDebounceMs: DEFAULTS.SYNC_PUSH_DEBOUNCE_MS,
    pullIntervalMs: DEFAULTS.SYNC_PULL_INTERVAL_MS,
    requestTimeoutMs: DEFAULTS.SYNC_REQUEST_TIMEOUT_MS,
    outboxRetentionDays: DEFAULTS.SYNC_OUTBOX_RETENTION_DAYS,
    includeRateLimits: DEFAULTS.SYNC_INCLUDE_RATE_LIMITS,
    allowPrivateHttp: DEFAULTS.SYNC_ALLOW_PRIVATE_HTTP
  };
}

module.exports = {
  readSyncConfig,
  DEFAULTS,
  NODE_ID_PATTERN,
  isLoopbackHost,
  isPrivateAddress,
  isPrivateHostname
};
