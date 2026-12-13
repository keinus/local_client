const { normalizeError } = require('../errors');
const { closeAllAppDbs } = require('../sqliteDb');
const { closeWikiSearchDbs } = require('../wikiSearchStore');
const { createWikiVectorEmbeddingRpcClient } = require('../wikiVectorEmbeddingRpc');
const { runWikiSearchSyncTask } = require('../wikiSearchSyncTask');

function attachProjectionPort(port) {
  let activeCommand: any = null;
  let activePromise: Promise<any> | null = null;
  let shuttingDown = false;

  function subscribeToParent(listener) {
    port.on('message', listener);
    return () => port.off('message', listener);
  }

  function postToParent(message) {
    port.postMessage(message);
  }

  const transport = {
    postMessage: postToParent,
    onMessage: subscribeToParent
  };
  const embeddingRpc = createWikiVectorEmbeddingRpcClient(transport, {
    requestPrefix: 'vector_process_embedding'
  });

  async function runDrain(message: any = {}) {
    const commandId = String(message.commandId || '');
    if (!commandId) return;
    if (shuttingDown) {
      postToParent({
        type: 'error',
        commandId,
        error: normalizeError(new Error('wiki_search_projection_process_stopping'), 'wiki_search_projection_process_failed')
      });
      return;
    }
    if (activeCommand) {
      postToParent({
        type: 'error',
        commandId,
        error: normalizeError(new Error('wiki_search_projection_process_busy'), 'wiki_search_projection_process_failed')
      });
      return;
    }

    const command = {
      commandId,
      canceled: false
    };
    activeCommand = command;
    try {
      const result = await runWikiSearchSyncTask({
        ...(message.payload && typeof message.payload === 'object' ? message.payload : {})
      }, {
        shouldCancel: () => command.canceled === true,
        onStatus: (status) => postToParent({
          ...status,
          commandId
        })
      });
      postToParent({
        type: 'result',
        commandId,
        result,
        pid: process.pid
      });
    } catch (err) {
      postToParent({
        type: 'error',
        commandId,
        error: normalizeError(err, 'wiki_search_projection_process_failed')
      });
    } finally {
      if (activeCommand === command) activeCommand = null;
    }
  }

  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (activeCommand) activeCommand.canceled = true;
    if (activePromise) await activePromise.catch(() => {});
    embeddingRpc.close(new Error('wiki_search_projection_process_stopping'));
    try {
      await closeWikiSearchDbs();
    } finally {
      closeAllAppDbs();
    }
    postToParent({
      type: 'shutdown-complete',
      pid: process.pid
    });
    port.close();
  }

  subscribeToParent((message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'drain') {
      const task = runDrain(message);
      const tracked = task.finally(() => {
        if (activePromise === tracked) activePromise = null;
      });
      activePromise = tracked;
      return;
    }
    if (message.type === 'cancel') {
      if (activeCommand && String(message.commandId || '') === activeCommand.commandId) {
        activeCommand.canceled = true;
      }
      return;
    }
    if (message.type === 'shutdown') {
      void shutdown();
    }
  });

  postToParent({
    type: 'ready',
    pid: process.pid
  });
}

module.exports = { attachProjectionPort };
