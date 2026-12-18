'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

const replicatorStorage = new AsyncLocalStorage();

/**
 * Runs `fn` inside the replicator suppression context. Any SQL model mutation
 * executed inside will not emit new outbox events, preventing sync loops.
 */
function runAsReplicator(fn) {
  return replicatorStorage.run({ replicating: true }, fn);
}

/**
 * Returns true when the current async execution context is replaying
 * remote events received from a sync peer.
 */
function isReplicating() {
  const store = replicatorStorage.getStore();
  return Boolean(store && store.replicating);
}

module.exports = {
  runAsReplicator,
  isReplicating
};
