'use strict';

// Hybrid Logical Clock string format:
// `${13-digit ms}-${4-digit counter}-${nodeId}` — lexicographically ordered.

const HLC_PATTERN = /^(\d{13})-(\d{4})-([a-zA-Z0-9._-]{1,64})$/;

function formatHlc(ms, counter, nodeId) {
  return `${String(ms).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${nodeId}`;
}

/**
 * Parses an HLC string into { ms, counter, nodeId } or null when malformed.
 */
function parseHlc(str) {
  if (typeof str !== 'string') return null;
  const match = HLC_PATTERN.exec(str);
  if (!match) return null;
  const ms = Number(match[1]);
  const counter = Number(match[2]);
  if (!Number.isSafeInteger(ms) || !Number.isSafeInteger(counter)) return null;
  return { ms, counter, nodeId: match[3] };
}

/**
 * Lenient parser used by ordering: falls back to numeric timestamp prefix so
 * custom/legacy values still compare deterministically.
 */
function parseForCompare(str) {
  const parsed = parseHlc(str);
  if (parsed) return parsed;
  const text = String(str ?? '');
  const match = /^(\d+)-(\d+)-(.+)$/.exec(text);
  if (match) {
    return { ms: Number(match[1]) || 0, counter: Number(match[2]) || 0, nodeId: match[3] };
  }
  return { ms: 0, counter: 0, nodeId: text };
}

/**
 * Compares two HLC strings. Returns -1, 0, or 1. Lexicographic order matches
 * (ms, counter, nodeId) tuple order.
 */
function compareHlc(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  if (left === right) return 0;
  const la = parseForCompare(left);
  const lb = parseForCompare(right);
  if (la.ms !== lb.ms) return la.ms < lb.ms ? -1 : 1;
  if (la.counter !== lb.counter) return la.counter < lb.counter ? -1 : 1;
  if (la.nodeId !== lb.nodeId) return la.nodeId < lb.nodeId ? -1 : 1;
  return 0;
}

function maxHlc(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  return compareHlc(a, b) >= 0 ? a : b;
}

/**
 * Creates a node-local HLC generator.
 * - tick(): returns a strictly increasing HLC based on local wall clock.
 * - receive(remoteHlc): absorbs a remote HLC so subsequent local ticks are > remote.
 * - current(): returns the last issued HLC (or null before first tick).
 */
function createHlc(nodeId, nowFn = () => Date.now()) {
  const id = String(nodeId || '').trim();
  if (!id) throw new Error('createHlc requires a nodeId');

  let lastMs = 0;
  let lastCounter = -1;

  function tick() {
    const wall = Math.max(0, Math.floor(Number(nowFn()) || 0));
    if (wall > lastMs) {
      lastMs = wall;
      lastCounter = 0;
    } else {
      lastCounter += 1;
    }
    return formatHlc(lastMs, lastCounter, id);
  }

  function receive(remoteHlc) {
    const remote = parseHlc(remoteHlc);
    if (!remote) return current();
    if (remote.ms > lastMs) {
      lastMs = remote.ms;
      lastCounter = remote.counter;
    } else if (remote.ms === lastMs && remote.counter > lastCounter) {
      lastCounter = remote.counter;
    }
    return current();
  }

  function current() {
    if (lastCounter < 0) return null;
    return formatHlc(lastMs, lastCounter, id);
  }

  return { tick, receive, current, nodeId: id };
}

module.exports = {
  createHlc,
  compareHlc,
  parseHlc,
  maxHlc,
  formatHlc
};
