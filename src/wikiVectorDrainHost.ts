const path = require('node:path');
const { normalizeError } = require('./errors');
const {
  embedTextsWithHost,
  getEmbeddingHostRuntimeStatus
} = require('./embeddingHost');
const { setBackgroundVectorDrainRunner } = require('./wikiStore');
const { startUtilityProcess } = require('./utilityProcessLauncher');

const DEFAULT_READY_TIMEOUT_MS = 10000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;

function positiveTimeout(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.floor(parsed));
}

function errorMessage(error, fallback) {
  const message = String(error?.message || error || fallback);
  return message || fallback;
}

function createWikiVectorDrainHost(dependencies: any = {}) {
  const startProcess = dependencies.startProcess || (() => startUtilityProcess({
    modulePath: path.join(__dirname, 'workers', 'wikiVectorDrainProcess.js'),
    serviceName: 'PersonalArchive Vector Drain'
  }));
  const embedTexts = dependencies.embedTexts || embedTextsWithHost;
  const getRuntimeStatus = dependencies.getRuntimeStatus || getEmbeddingHostRuntimeStatus;
  const readyTimeoutMs = positiveTimeout(dependencies.readyTimeoutMs, DEFAULT_READY_TIMEOUT_MS);
  const requestTimeoutMs = positiveTimeout(dependencies.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
  const shutdownTimeoutMs = positiveTimeout(dependencies.shutdownTimeoutMs, DEFAULT_SHUTDOWN_TIMEOUT_MS);
  const idleWaiters = new Set<any>();

  let state = 'running';
  let processState: any = null;
  let activeCommand: any = null;
  let commandSeq = 0;
  let commandCount = 0;
  let processStarts = 0;
  let lastError = '';

  function recordError(error) {
    lastError = errorMessage(error, 'wiki_vector_drain_host_failed');
    return lastError;
  }

  function postMessage(child, message) {
    try {
      child?.postMessage?.(message);
      return true;
    } catch (err) {
      recordError(err);
      return false;
    }
  }

  function notifyIdle() {
    if (activeCommand) return;
    for (const finish of Array.from(idleWaiters)) {
      idleWaiters.delete(finish);
      finish();
    }
  }

  function finishActive(command, error: any = null, result: any = null) {
    if (!command || activeCommand !== command) return false;
    activeCommand = null;
    if (command.timer) clearTimeout(command.timer);
    if (command.signal && command.onAbort) {
      command.signal.removeEventListener?.('abort', command.onAbort);
    }
    if (error) {
      recordError(error);
      command.reject(error);
    } else {
      command.resolve(result);
    }
    notifyIdle();
    return true;
  }

  function rejectReady(current, error) {
    if (!current || current.readySettled) return;
    current.readySettled = true;
    if (current.readyTimer) clearTimeout(current.readyTimer);
    current.rejectReady(error);
  }

  function resolveReady(current) {
    if (!current || current.readySettled) return;
    current.readySettled = true;
    current.ready = true;
    if (current.readyTimer) clearTimeout(current.readyTimer);
    current.resolveReady(current.child);
  }

  function handleEmbeddingRequest(current, message) {
    const commandId = String(message.commandId || activeCommand?.commandId || '');
    const requestId = String(message.requestId || '');
    const config = message.config && typeof message.config === 'object' ? message.config : {};
    const options = {
      ...(message.options && typeof message.options === 'object' ? message.options : {}),
      priority: 'index'
    };
    Promise.resolve(embedTexts(
      Array.isArray(message.texts) ? message.texts : [],
      config,
      options
    )).then(
      (vectors) => {
        if (current.exited) return;
        postMessage(current.child, {
          type: 'embedding_response',
          commandId,
          requestId,
          vectors,
          runtimeStatus: getRuntimeStatus(config) || {}
        });
      },
      (err) => {
        if (current.exited) return;
        postMessage(current.child, {
          type: 'embedding_error',
          commandId,
          requestId,
          error: normalizeError(err, 'embedding_host_failed')
        });
      }
    );
  }

  function handleProcessMessage(current, rawMessage) {
    const message = rawMessage?.data && typeof rawMessage.data === 'object'
      ? rawMessage.data
      : rawMessage;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'ready') {
      current.pid = Number(message.pid || current.child?.pid || 0);
      resolveReady(current);
      return;
    }
    if (message.type === 'embedding_request') {
      handleEmbeddingRequest(current, message);
      return;
    }
    if (message.type === 'result') {
      const command = activeCommand;
      if (!command || String(message.commandId || '') !== command.commandId) return;
      finishActive(command, null, message.result || null);
      return;
    }
    if (message.type === 'error') {
      const command = activeCommand;
      if (!command || String(message.commandId || '') !== command.commandId) return;
      const normalized = normalizeError(message.error, 'wiki_vector_drain_process_failed');
      finishActive(command, new Error(`${normalized.code}:${normalized.message}`));
      return;
    }
    if (message.type === 'shutdown-complete') {
      current.shutdownComplete = true;
    }
  }

  function handleProcessExit(current, code, signal) {
    current.exited = true;
    current.exitCode = code == null ? null : Number(code);
    current.exitSignal = String(signal || '');
    const exitError = new Error(
      `wiki_vector_drain_process_exited_${code == null ? signal || 'unknown' : code}`
    );
    if (!current.ready) rejectReady(current, exitError);
    if (processState === current) processState = null;
    if (activeCommand) finishActive(activeCommand, exitError);
    if (state !== 'stopping' && state !== 'stopped' && Number(code || 0) !== 0) {
      recordError(exitError);
    }
  }

  async function ensureReadyProcess() {
    if (state === 'stopping' || state === 'stopped') {
      throw new Error('wiki_vector_drain_host_stopping');
    }
    if (processState?.ready && !processState.exited) return processState.child;
    if (processState?.readyPromise) return processState.readyPromise;

    let child;
    try {
      child = startProcess();
    } catch (err) {
      const wrapped = new Error(
        `wiki_vector_drain_process_start_failed:${errorMessage(err, 'unknown')}`
      );
      recordError(wrapped);
      throw wrapped;
    }

    processStarts += 1;
    const current: any = {
      child,
      pid: Number(child?.pid || 0),
      ready: false,
      readySettled: false,
      readyTimer: null,
      readyPromise: null,
      resolveReady: null,
      rejectReady: null,
      exited: false,
      exitCode: null,
      exitSignal: '',
      shutdownComplete: false
    };
    current.readyPromise = new Promise((resolve, reject) => {
      current.resolveReady = resolve;
      current.rejectReady = reject;
    });
    processState = current;
    child.on?.('message', (message) => handleProcessMessage(current, message));
    child.on?.('error', (err) => {
      if (!current.ready) rejectReady(current, err);
      if (processState === current && activeCommand) finishActive(activeCommand, err);
      recordError(err);
    });
    child.on?.('exit', (code, signal) => handleProcessExit(current, code, signal));
    current.readyTimer = setTimeout(() => {
      const error = new Error('wiki_vector_drain_process_ready_timeout');
      rejectReady(current, error);
      recordError(error);
      try {
        child.kill?.();
      } catch {
        // The timeout is already reported through the rejected ready promise.
      }
    }, readyTimeoutMs);
    current.readyTimer.unref?.();
    return current.readyPromise;
  }

  async function run(dataRoot, input: any = {}, config: any = {}, options: any = {}) {
    if (state === 'stopping' || state === 'stopped') {
      throw new Error('wiki_vector_drain_host_stopping');
    }
    if (activeCommand) throw new Error('wiki_vector_drain_host_busy');
    const child = await ensureReadyProcess();
    const signal = options?.signal;
    if (signal?.aborted) throw new Error('job_canceled');
    const commandId = `vector_drain_${++commandSeq}`;
    commandCount += 1;
    return new Promise((resolve, reject) => {
      const command: any = {
        commandId,
        resolve,
        reject,
        signal,
        onAbort: null,
        timer: null
      };
      command.onAbort = () => {
        postMessage(child, {
          type: 'cancel',
          commandId,
          reason: String(signal?.reason || 'job_canceled')
        });
      };
      if (signal) signal.addEventListener?.('abort', command.onAbort, { once: true });
      command.timer = setTimeout(() => {
        const error = new Error('wiki_vector_drain_host_timeout');
        postMessage(child, { type: 'cancel', commandId, reason: error.message });
        finishActive(command, error);
      }, requestTimeoutMs);
      command.timer.unref?.();
      activeCommand = command;
      const posted = postMessage(child, {
        type: 'drain',
        commandId,
        payload: {
          ...input,
          dataRoot: String(dataRoot || ''),
          wikiConfig: config?.wiki && typeof config.wiki === 'object' ? config.wiki : config
        }
      });
      if (!posted) {
        finishActive(command, new Error('wiki_vector_drain_process_post_failed'));
      }
    });
  }

  function waitForActive(timeoutMs) {
    if (!activeCommand) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        idleWaiters.delete(finish);
        resolve(true);
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        idleWaiters.delete(finish);
        resolve(false);
      }, timeoutMs);
      timer.unref?.();
      idleWaiters.add(finish);
    });
  }

  function waitForExit(current, timeoutMs) {
    if (!current || current.exited) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        current.child.off?.('exit', onExit);
        resolve(value);
      };
      const onExit = () => finish(true);
      const timer = setTimeout(() => finish(false), timeoutMs);
      timer.unref?.();
      current.child.once?.('exit', onExit);
    });
  }

  async function close(_options: any = {}) {
    if (state === 'stopped') return { ok: true, closed: false, forced: false };
    state = 'stopping';
    let forced = false;
    if (activeCommand) {
      postMessage(processState?.child, {
        type: 'cancel',
        commandId: activeCommand.commandId,
        reason: 'wiki_vector_drain_host_stopping'
      });
      const idle = await waitForActive(requestTimeoutMs);
      if (!idle && activeCommand) {
        forced = true;
        finishActive(activeCommand, new Error('wiki_vector_drain_host_shutdown_timeout'));
      }
    }
    const current = processState;
    if (!current?.child) {
      state = 'stopped';
      return { ok: true, closed: false, forced };
    }
    postMessage(current.child, { type: 'shutdown' });
    let exited = await waitForExit(current, shutdownTimeoutMs);
    if (!exited) {
      forced = true;
      try {
        current.child.kill?.();
      } catch {
        // Exit status below reports whether forced termination completed.
      }
      exited = await waitForExit(current, shutdownTimeoutMs);
    }
    if (processState === current) processState = null;
    state = 'stopped';
    return {
      ok: true,
      closed: true,
      forced,
      exited,
      exitCode: current.exitCode,
      exitSignal: current.exitSignal
    };
  }

  function getStatus() {
    return {
      state,
      processRunning: Boolean(processState && !processState.exited),
      pid: Number(processState?.pid || processState?.child?.pid || 0),
      active: Boolean(activeCommand),
      commandCount,
      restartCount: Math.max(0, processStarts - 1),
      lastError
    };
  }

  return {
    run,
    close,
    getStatus
  };
}

const defaultHost = createWikiVectorDrainHost();
let installed = false;

function installWikiVectorDrainHost() {
  if (installed) return;
  installed = true;
  setBackgroundVectorDrainRunner((dataRoot, input, config, options) => {
    return defaultHost.run(dataRoot, input, config, options);
  });
}

async function closeWikiVectorDrainHost(options: any = {}) {
  setBackgroundVectorDrainRunner(null);
  return defaultHost.close(options);
}

function getWikiVectorDrainHostStatus() {
  return defaultHost.getStatus();
}

module.exports = {
  createWikiVectorDrainHost,
  installWikiVectorDrainHost,
  closeWikiVectorDrainHost,
  getWikiVectorDrainHostStatus
};
