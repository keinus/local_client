const os = require('node:os');
const { normalizeError } = require('../errors');
const { closeAllAppDbs } = require('../sqliteDb');
const { closeWikiSearchDbs } = require('../wikiSearchStore');
const { createWikiVectorEmbeddingRpcClient } = require('../wikiVectorEmbeddingRpc');
const { runWikiSearchSyncTask } = require('../wikiSearchSyncTask');

const utilityParentPort = (process as any).parentPort || null;
let activeCommand: any = null;
let activePromise: Promise<any> | null = null;
let shuttingDown = false;

function normalizeMessage(rawMessage) {
  return rawMessage?.data && typeof rawMessage.data === 'object'
    ? rawMessage.data
    : rawMessage;
}

function postToParent(message) {
  if (utilityParentPort && typeof utilityParentPort.postMessage === 'function') {
    utilityParentPort.postMessage(message);
    return;
  }
  if (typeof (process as any).send === 'function') {
    (process as any).send(message);
  }
}

function subscribeToParent(listener) {
  const wrapped = (rawMessage) => listener(normalizeMessage(rawMessage));
  if (utilityParentPort && typeof utilityParentPort.on === 'function') {
    utilityParentPort.on('message', wrapped);
    return () => utilityParentPort.off?.('message', wrapped);
  }
  process.on('message', wrapped);
  return () => process.off('message', wrapped);
}

const transport = {
  postMessage: postToParent,
  onMessage: subscribeToParent
};
const embeddingRpc = createWikiVectorEmbeddingRpcClient(transport, {
  requestPrefix: 'vector_process_embedding'
});

try {
  os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // Process priority is a best-effort UI-isolation measure.
}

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
  process.exit(0);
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

process.on('disconnect', () => {
  void shutdown();
});

postToParent({
  type: 'ready',
  pid: process.pid
});
