const path = require('node:path');
const { normalizeError } = require('./errors');
const {
  embedTextsWithHost,
  getEmbeddingHostRuntimeStatus
} = require('./embeddingHost');
const { setBackgroundSearchProjectionRunner } = require('./wikiStore');
const { startUtilityProcess } = require('./utilityProcessLauncher');

const DEFAULT_READY_TIMEOUT_MS = 10000;
const DEFAULT_REQUEST_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_REQUEST_OVERALL_TIMEOUT_MS = 24 * 60 * 60 * 1000;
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

function createWikiSearchProjectionHost(dependencies: any = {}) {
  const startProcess = dependencies.startProcess || (() => startUtilityProcess({
    modulePath: path.join(__dirname, 'workers', 'wikiSearchProjectionProcess.js'),
    serviceName: 'PersonalArchive Search Projection'
  }));
  const embedTexts = dependencies.embedTexts || embedTextsWithHost;
  const getRuntimeStatus = dependencies.getRuntimeStatus || getEmbeddingHostRuntimeStatus;
  const readyTimeoutMs = positiveTimeout(dependencies.readyTimeoutMs, DEFAULT_READY_TIMEOUT_MS);
  const requestIdleTimeoutMs = positiveTimeout(
    dependencies.idleTimeoutMs ?? dependencies.requestTimeoutMs,
    DEFAULT_REQUEST_IDLE_TIMEOUT_MS
  );
  const requestOverallTimeoutMs = positiveTimeout(
    dependencies.overallTimeoutMs,
    DEFAULT_REQUEST_OVERALL_TIMEOUT_MS
  );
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
    lastError = errorMessage(error, 'wiki_search_projection_host_failed');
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

  function refProcess(child) {
    child?.ref?.();
    child?.channel?.ref?.();
  }

  function unrefProcess(child) {
    child?.channel?.unref?.();
    child?.unref?.();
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
    if (command.idleTimer) clearTimeout(command.idleTimer);
    if (command.overallTimer) clearTimeout(command.overallTimer);
    if (command.signal && command.onAbort) {
      command.signal.removeEventListener?.('abort', command.onAbort);
    }
    if (error) {
      recordError(error);
      command.reject(error);
    } else {
      command.resolve(result);
    }
    unrefProcess(processState?.child);
    notifyIdle();
    return true;
  }

  function timeoutActive(command, kind) {
    if (!command || activeCommand !== command) return;
    const idle = kind === 'idle';
    const code = idle
      ? 'wiki_search_projection_host_idle_timeout'
      : 'wiki_search_projection_host_overall_timeout';
    const error: any = new Error(code);
    error.code = code;
    error.timeoutKind = kind;
    error.timeoutMs = idle ? command.idleTimeoutMs : command.overallTimeoutMs;
    postMessage(processState?.child, {
      type: 'cancel',
      commandId: command.commandId,
      reason: code
    });
    finishActive(command, error);
  }

  function markCommandActivity(command) {
    if (!command || activeCommand !== command) return;
    command.lastActivityAt = Date.now();
    if (command.idleTimer) clearTimeout(command.idleTimer);
    command.idleTimer = setTimeout(
      () => timeoutActive(command, 'idle'),
      command.idleTimeoutMs
    );
    command.idleTimer.unref?.();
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
    const command = activeCommand;
    if (command && command.commandId === commandId) markCommandActivity(command);
    const requestId = String(message.requestId || '');
    const config = message.config && typeof message.config === 'object' ? message.config : {};
    const options = {
      ...(message.options && typeof message.options === 'object' ? message.options : {}),
      priority: 'index',
      hostKeepAlive: activeCommand?.keepAlive === true
    };
    Promise.resolve(embedTexts(
      Array.isArray(message.texts) ? message.texts : [],
      config,
      options
    )).then(
      (vectors) => {
        if (current.exited) return;
        if (activeCommand?.commandId === commandId) markCommandActivity(activeCommand);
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
        if (activeCommand?.commandId === commandId) markCommandActivity(activeCommand);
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
    if (message.type === 'status') {
      const command = activeCommand;
      if (!command || String(message.commandId || '') !== command.commandId) return;
      markCommandActivity(command);
      command.onStatus?.(message);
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
      const normalized = normalizeError(message.error, 'wiki_search_projection_process_failed');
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
      `wiki_search_projection_process_exited_${code == null ? signal || 'unknown' : code}`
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
      throw new Error('wiki_search_projection_host_stopping');
    }
    if (processState?.ready && !processState.exited) return processState.child;
    if (processState?.readyPromise) return processState.readyPromise;

    let child;
    try {
      child = startProcess();
    } catch (err) {
      const wrapped = new Error(
        `wiki_search_projection_process_start_failed:${errorMessage(err, 'unknown')}`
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
      const error = new Error('wiki_search_projection_process_ready_timeout');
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
      throw new Error('wiki_search_projection_host_stopping');
    }
    if (activeCommand) throw new Error('wiki_search_projection_host_busy');
    const child = await ensureReadyProcess();
    refProcess(child);
    const signal = options?.signal;
    const commandIdleTimeoutMs = positiveTimeout(options?.idleTimeoutMs, requestIdleTimeoutMs);
    const commandOverallTimeoutMs = positiveTimeout(
      options?.overallTimeoutMs ?? options?.timeoutMs,
      requestOverallTimeoutMs
    );
    if (signal?.aborted) throw new Error('job_canceled');
    const commandId = `search_projection_${++commandSeq}`;
    commandCount += 1;
    return new Promise((resolve, reject) => {
      const command: any = {
        commandId,
        resolve,
        reject,
        signal,
        onAbort: null,
        onStatus: typeof options?.onStatus === 'function' ? options.onStatus : null,
        keepAlive: options?.keepAlive === true,
        startedAt: Date.now(),
        lastActivityAt: Date.now(),
        idleTimeoutMs: commandIdleTimeoutMs,
        overallTimeoutMs: commandOverallTimeoutMs,
        idleTimer: null,
        overallTimer: null
      };
      command.onAbort = () => {
        postMessage(child, {
          type: 'cancel',
          commandId,
          reason: String(signal?.reason || 'job_canceled')
        });
      };
      if (signal) signal.addEventListener?.('abort', command.onAbort, { once: true });
      activeCommand = command;
      markCommandActivity(command);
      command.overallTimer = setTimeout(
        () => timeoutActive(command, 'overall'),
        commandOverallTimeoutMs
      );
      command.overallTimer.unref?.();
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
        finishActive(command, new Error('wiki_search_projection_process_post_failed'));
      } else if (!command.keepAlive) {
        unrefProcess(child);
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
        reason: 'wiki_search_projection_host_stopping'
      });
      const idle = await waitForActive(requestIdleTimeoutMs);
      if (!idle && activeCommand) {
        forced = true;
        finishActive(activeCommand, new Error('wiki_search_projection_host_shutdown_timeout'));
      }
    }
    const current = processState;
    if (!current?.child) {
      state = 'stopped';
      return { ok: true, closed: false, forced };
    }
    refProcess(current.child);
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
    const now = Date.now();
    return {
      state,
      processRunning: Boolean(processState && !processState.exited),
      pid: Number(processState?.pid || processState?.child?.pid || 0),
      active: Boolean(activeCommand),
      activeElapsedMs: activeCommand ? Math.max(0, now - activeCommand.startedAt) : 0,
      activeIdleMs: activeCommand ? Math.max(0, now - activeCommand.lastActivityAt) : 0,
      activeIdleTimeoutMs: Number(activeCommand?.idleTimeoutMs || 0),
      activeOverallTimeoutMs: Number(activeCommand?.overallTimeoutMs || 0),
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

const defaultHost = createWikiSearchProjectionHost();
let installed = false;

function installWikiSearchProjectionHost() {
  if (installed) return;
  installed = true;
  setBackgroundSearchProjectionRunner((dataRoot, input, config, options) => {
    return defaultHost.run(dataRoot, input, config, options);
  });
}

async function closeWikiSearchProjectionHost(options: any = {}) {
  setBackgroundSearchProjectionRunner(null);
  return defaultHost.close(options);
}

function getWikiSearchProjectionHostStatus() {
  return defaultHost.getStatus();
}

function runWikiSearchProjectionProcess(dataRoot, input: any = {}, config: any = {}, options: any = {}) {
  return defaultHost.run(dataRoot, input, config, options);
}

module.exports = {
  createWikiSearchProjectionHost,
  installWikiSearchProjectionHost,
  closeWikiSearchProjectionHost,
  runWikiSearchProjectionProcess,
  getWikiSearchProjectionHostStatus
};
