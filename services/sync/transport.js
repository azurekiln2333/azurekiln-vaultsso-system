'use strict';

const { signSyncRequest } = require('./auth');

class SyncTransportError extends Error {
  constructor(message, { code, status, peerNodeId, details } = {}) {
    super(message);
    this.name = 'SyncTransportError';
    this.code = code || 'sync_transport_error';
    this.status = status || 0;
    this.peerNodeId = peerNodeId || '';
    if (details !== undefined) this.details = details;
  }
}

function joinUrl(baseUrl, path) {
  const trimmed = String(baseUrl || '').replace(/\/+$/, '');
  return `${trimmed}${path}`;
}

function buildQuery(params) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '') continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

/**
 * Signed HTTP client for peer-to-peer sync.
 *
 * Every request:
 *   - signs METHOD + original path-with-query + timestamp + nonce + SHA256(rawBody)
 *   - is sent with an AbortSignal timeout (config.requestTimeoutMs)
 *   - validates JSON response shape and surfaces structured SyncTransportError
 */
function createSyncTransport({ config, fetchImpl = globalThis.fetch } = {}) {
  if (!config) throw new Error('createSyncTransport requires config');
  if (typeof fetchImpl !== 'function') throw new Error('createSyncTransport requires a fetch implementation');

  const timeoutMs = Number(config.requestTimeoutMs) > 0 ? Number(config.requestTimeoutMs) : 5000;

  async function request(peer, { method, path, query, body }) {
    const peerNodeId = peer?.nodeId || '';
    const baseUrl = peer?.baseUrl;
    if (!baseUrl) throw new SyncTransportError('Sync peer baseUrl is missing', { code: 'sync_peer_invalid', peerNodeId });
    const pathWithQuery = `${path}${buildQuery(query)}`;
    const url = joinUrl(baseUrl, pathWithQuery);
    const rawBody = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {
      accept: 'application/json',
      ...signSyncRequest({
        method,
        pathWithQuery,
        rawBody,
        nodeId: config.nodeId,
        sharedSecret: config.sharedSecret
      })
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : rawBody,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new SyncTransportError(timedOut ? `Request to peer ${peerNodeId} timed out after ${timeoutMs}ms` : `Request to peer ${peerNodeId} failed: ${error?.message || 'network error'}`, {
        code: timedOut ? 'sync_timeout' : 'sync_network_error',
        peerNodeId,
        details: error?.message
      });
    }
    let payload = null;
    const text = await response.text().catch(() => '');
    if (text) {
      try { payload = JSON.parse(text); } catch { payload = null; }
    }
    if (!response.ok) {
      const message = payload?.error_description || payload?.error || `Peer ${peerNodeId} responded with HTTP ${response.status}`;
      throw new SyncTransportError(message, {
        code: payload?.error || 'sync_http_error',
        status: response.status,
        peerNodeId,
        details: payload
      });
    }
    if (!payload || typeof payload !== 'object') {
      throw new SyncTransportError(`Peer ${peerNodeId} returned an invalid JSON response`, {
        code: 'sync_invalid_response',
        status: response.status,
        peerNodeId
      });
    }
    return payload;
  }

  return {
    async pushEvents(peer, payload) {
      const result = await request(peer, { method: 'POST', path: '/internal/sync/events', body: payload });
      if (result.ok !== true || typeof result.acked_seq !== 'number' && typeof result.acked_seq !== 'string') {
        throw new SyncTransportError(`Peer ${peer?.nodeId || ''} returned an invalid push acknowledgement`, {
          code: 'sync_invalid_response', peerNodeId: peer?.nodeId
        });
      }
      return {
        ok: true,
        applied: Number(result.applied) || 0,
        skipped: Number(result.skipped) || 0,
        conflicts: Number(result.conflicts) || 0,
        acked_seq: Number(result.acked_seq) || 0
      };
    },

    async pullEvents(peer, { afterSeq = 0, limit = 200, excludeOrigin = null } = {}) {
      const result = await request(peer, {
        method: 'GET',
        path: '/internal/sync/events',
        query: { after_seq: afterSeq, limit, exclude_origin: excludeOrigin || undefined }
      });
      if (!Array.isArray(result.events) || typeof result.latest_seq !== 'number') {
        throw new SyncTransportError(`Peer ${peer?.nodeId || ''} returned an invalid events page`, {
          code: 'sync_invalid_response', peerNodeId: peer?.nodeId
        });
      }
      return {
        node_id: result.node_id || peer?.nodeId || '',
        min_seq: Number(result.min_seq) || 0,
        latest_seq: Number(result.latest_seq) || 0,
        has_more: Boolean(result.has_more),
        events: result.events
      };
    },

    async fetchSnapshot(peer) {
      const result = await request(peer, { method: 'GET', path: '/internal/sync/snapshot' });
      if (!result || typeof result !== 'object' || !result.tables || typeof result.tables !== 'object') {
        throw new SyncTransportError(`Peer ${peer?.nodeId || ''} returned an invalid snapshot`, {
          code: 'sync_invalid_response', peerNodeId: peer?.nodeId
        });
      }
      return result;
    },

    async fetchStatus(peer) {
      const result = await request(peer, { method: 'GET', path: '/internal/sync/status' });
      if (!result || typeof result !== 'object' || typeof result.latest_seq !== 'number') {
        throw new SyncTransportError(`Peer ${peer?.nodeId || ''} returned an invalid status payload`, {
          code: 'sync_invalid_response', peerNodeId: peer?.nodeId
        });
      }
      return result;
    }
  };
}

module.exports = { createSyncTransport, SyncTransportError };
