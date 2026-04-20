const fs = require('node:fs');
const { ipcMain } = require('electron');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const {
  ensureKbSeed,
  listKbStats,
  resetDocChunks,
  resetCodeChunks
} = require('./ragRetrievers');
const { createJobManager } = require('./jobManager');
const { openDb, initCodeKbDb, clearAllCodeData, getCodeSqliteSupportStatus } = require('./codeKbStore');
const { saveOpenWebUiToken, hasOpenWebUiToken, loadOpenWebUiToken, tokenFilename } = require('./secretStore');
const { hasLanceSupport, getLanceSupportStatus, getDocSqliteSupportStatus } = require('./docKbStore');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig } = require('./config');
const { normalizeError } = require('./errors');
const { fetchModelCatalog, fallbackModelCatalog } = require('./modelCatalog');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { readResult: readAnalysisResult, readTrace: readAnalysisTrace } = require('./analysisStore');
const { applyStoredAnalysisWriteback } = require('./analysisWriter');
const { listDerivedAnalysisDocs } = require('./docAnalysisStore');
const {
  listDocSources,
  updateDocSource,
  deleteDocSourceEntry,
  listManualCodeEntries,
  upsertManualCodeEntry,
  deleteManualCodeEntry,
  listIndexedRepos,
  removeIndexedRepo
} = require('./knowledgeManager');

function asObject(input) {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
}

function asString(input, key, defaultValue = '', maxLen = 4096) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return defaultValue;
  const value = String(raw);
  if (value.length > maxLen) throw new Error(`invalid_payload:${key}_too_long`);
  return value;
}

function asPositiveInt(input, key, defaultValue, maxValue = 10000) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid_payload:${key}`);
  return Math.min(Math.floor(n), maxValue);
}

function asStringArray(input, key, maxItems = 64, maxLen = 256) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error(`invalid_payload:${key}`);
  return raw
    .slice(0, maxItems)
    .map((v) => String(v || ''))
    .map((v) => v.slice(0, maxLen));
}

function redactConfigSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  return cloned;
}

function buildConfigSnapshot(dataRoot, appliedConfig) {
  const savedConfig = loadRuntimeConfig(dataRoot);
  return {
    defaults: redactConfigSecrets(defaultConfig()),
    applied: redactConfigSecrets(appliedConfig),
    saved: redactConfigSecrets(savedConfig),
    restartRequired: JSON.stringify(savedConfig) !== JSON.stringify(appliedConfig)
  };
}

function buildTokenMeta(dataRoot, profileId) {
  const tokenFile = tokenFilename(profileId);
  const tokenPath = path.join(dataRoot, 'secrets', tokenFile);
  const exists = hasOpenWebUiToken(dataRoot, profileId);
  let sizeBytes = 0;
  let modifiedAt = 0;
  if (exists) {
    try {
      const stat = fs.statSync(tokenPath);
      sizeBytes = stat.size;
      modifiedAt = stat.mtimeMs;
    } catch {
      // Best-effort metadata only.
    }
  }
  return {
    profileId,
    exists,
    tokenFile,
    tokenPath,
    sizeBytes,
    modifiedAt
  };
}

function createWorkerCancelState() {
  return new Int32Array(new SharedArrayBuffer(4));
}

function startWorker(scriptFile, jobData, onMessage, onError, onExit) {
  const cancelState = createWorkerCancelState();
  const worker = new Worker(path.join(__dirname, 'workers', scriptFile), {
    workerData: {
      ...(jobData || {}),
      cancelBuffer: cancelState.buffer
    }
  });
  worker.cancelState = cancelState;
  worker.on('message', onMessage);
  worker.on('error', onError);
  worker.on('exit', onExit);
  return worker;
}

function startCodeIndexWorker(jobData, onMessage, onError, onExit) {
  return startWorker('codeIndexWorker.js', jobData, onMessage, onError, onExit);
}

function startDocIngestWorker(jobData, onMessage, onError, onExit) {
  return startWorker('docIngestWorker.js', jobData, onMessage, onError, onExit);
}

function startAnalysisWorker(jobData, onMessage, onError, onExit) {
  return startWorker('analysisWorker.js', jobData, onMessage, onError, onExit);
}

function runWorkerOnce(startFn, jobData, errorCode, workerErrorFallback, exitFallback) {
  return new Promise((resolve, reject) => {
    let settled = false;
    startFn(
      jobData,
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'result') {
          if (!settled) {
            settled = true;
            resolve(msg.result || null);
          }
          return;
        }
        if (msg.type === 'error' && !settled) {
          settled = true;
          const e = normalizeError(msg.error, errorCode);
          reject(new Error(`${e.code}:${e.message}`));
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          reject(new Error(err && err.message ? err.message : workerErrorFallback));
        }
      },
      () => {
        if (!settled) {
          settled = true;
          reject(new Error(exitFallback));
        }
      }
    );
  });
}

function runCodeIndexWorkerOnce(jobData) {
  return runWorkerOnce(
    startCodeIndexWorker,
    jobData,
    'index_worker_failed',
    'index_worker_error',
    'index_worker_exited_without_result'
  );
}

function runDocIngestWorkerOnce(jobData) {
  return runWorkerOnce(
    startDocIngestWorker,
    jobData,
    'doc_ingest_worker_failed',
    'doc_ingest_worker_error',
    'doc_ingest_worker_exited_without_result'
  );
}

function isJobCanceledError(err) {
  const normalized = normalizeError(err, 'job_canceled');
  const code = String(normalized.code || '');
  const message = String(normalized.message || '');
  return code === 'job_canceled' || message === 'job_canceled' || message.startsWith('job_canceled:');
}

function requestWorkerCancel(worker) {
  if (worker?.cancelState) {
    try {
      Atomics.store(worker.cancelState, 0, 1);
    } catch {
      // Best-effort: message-based fallback remains below.
    }
  }
  if (!worker || typeof worker.postMessage !== 'function') return;
  try {
    worker.postMessage({ type: 'cancel' });
  } catch {
    // Best-effort: fallback terminate path is handled separately.
  }
}

async function cancelWorkerGracefully(worker, timeoutMs = 750) {
  if (!worker) return;
  requestWorkerCancel(worker);

  await new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      worker.off?.('exit', finish);
      worker.off?.('error', finish);
      resolve();
    };

    worker.once('exit', finish);
    worker.once('error', finish);
    timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      worker.off?.('exit', finish);
      worker.off?.('error', finish);
      try {
        await worker.terminate();
      } catch {
        // Ignore terminate races.
      }
      resolve();
    }, timeoutMs);
  });
}

function registerIpc({
  config,
  providerKey,
  dataRoot,
  logFile,
  historyStore,
  upstreamProfileId: rawUpstreamProfileId,
  upstreamToken,
  upstreamTokenConfigured,
  upstreamTokenFromSecret
}) {
  const upstreamProfileId = String(rawUpstreamProfileId || config?.upstream?.profileId || 'default');
  const ragWorkerUpstreamConfig = {
    baseUrl: config?.upstream?.baseUrl || '',
    model: config?.upstream?.model || '',
    token: upstreamToken,
    timeoutMs: Number(config?.provider?.upstreamTimeoutMs || 60000)
  };
  const jobs = createJobManager();
  const activeCodeIndexByKb = new Map();
  const activeWorkerByJobId = new Map();
  const activeChatRequestById = new Map();
  const activeDocIngestByKey = new Map();
  const isCodeIndexTerminal = (status) => ['completed', 'failed', 'canceled'].includes(String(status || ''));
  const isCodeIndexBusy = (codeKbId) => {
    const activeId = activeCodeIndexByKb.get(codeKbId);
    if (!activeId) return false;
    if (String(activeId).startsWith('direct:')) return true;
    const row = jobs.getJob(activeId);
    if (row && !isCodeIndexTerminal(row.status)) return true;
    activeCodeIndexByKb.delete(codeKbId);
    return false;
  };

  ipcMain.handle('app:get-status', async () => {
    const configSnapshot = buildConfigSnapshot(dataRoot, config);
    const savedConfig = loadRuntimeConfig(dataRoot);
    const appliedProfileId = upstreamProfileId;
    const savedProfileId = String(savedConfig?.upstream?.profileId || appliedProfileId || 'default');
    const docSqliteStatus = getDocSqliteSupportStatus();
    const codeSqliteStatus = getCodeSqliteSupportStatus();
    const disableReasons = [
      !docSqliteStatus.ok && docSqliteStatus.reason ? `doc:${docSqliteStatus.reason}` : '',
      !codeSqliteStatus.ok && codeSqliteStatus.reason ? `code:${codeSqliteStatus.reason}` : ''
    ].filter(Boolean);
    return {
      providerHost: config.provider.listenHost,
      providerPort: config.provider.port,
      dataRoot,
      logFile,
      providerKeyHint: `${providerKey.slice(0, 6)}...`,
      historyStoreMode: historyStore.getStoreMode(),
      historyStorePath: historyStore.getStorePath(),
      lanceEnabled: hasLanceSupport(),
      lanceStatus: getLanceSupportStatus(),
      doc_sqlite_enabled: docSqliteStatus.ok,
      docSqliteEnabled: docSqliteStatus.ok,
      doc_disable_reason: String(docSqliteStatus.reason || ''),
      docSqliteStatus,
      code_sqlite_enabled: codeSqliteStatus.ok,
      codeSqliteEnabled: codeSqliteStatus.ok,
      code_disable_reason: String(codeSqliteStatus.reason || ''),
      codeSqliteStatus,
      disable_reason: disableReasons.join(' | '),
      docIngest: config.docIngest,
      pendingRestart: configSnapshot.restartRequired,
      upstream: {
        appliedBaseUrl: config.upstream.baseUrl,
        savedBaseUrl: savedConfig.upstream.baseUrl,
        appliedProfileId,
        savedProfileId,
        appliedTokenConfigured: upstreamTokenConfigured,
        appliedTokenFromSecret: upstreamTokenFromSecret,
        storedTokenExists: hasOpenWebUiToken(dataRoot, savedProfileId),
        tokenFile: tokenFilename(savedProfileId)
      }
    };
  });

  ipcMain.handle('config:get', async () => {
    return buildConfigSnapshot(dataRoot, config);
  });

  ipcMain.handle('config:save', async (_event, payload) => {
    const p = asObject(payload);
    saveRuntimeConfig(dataRoot, asObject(p.config));
    return buildConfigSnapshot(dataRoot, config);
  });

  ipcMain.handle('upstream:token-meta', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', upstreamProfileId, 128).trim() || 'default';
    return buildTokenMeta(dataRoot, profileId);
  });

  ipcMain.handle('upstream:save-token', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', upstreamProfileId, 128).trim() || 'default';
    const token = asString(p, 'token', '', 32768);
    if (!token) {
      throw new Error('token_required');
    }
    saveOpenWebUiToken(dataRoot, profileId, token);
    return { ok: true, ...buildTokenMeta(dataRoot, profileId) };
  });

  ipcMain.handle('provider:test-chat', async (event, payload) => {
    const body = asObject(payload);
    const streamRequestId = asString(body, 'streamRequestId', '', 128);
    const metadata = asObject(body.metadata);
    const clientRequestId =
      asString(body, 'clientRequestId', '', 128) ||
      asString(metadata, 'client_request_id', '', 128) ||
      `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const requestBody = { ...body };
    delete requestBody.streamRequestId;
    delete requestBody.clientRequestId;
    const controller = new AbortController();
    const requestState = { controller, reader: null };
    activeChatRequestById.set(clientRequestId, requestState);

    try {
      const resp = await fetch(`http://${config.provider.listenHost}:${config.provider.port}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${providerKey}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });

      if (!requestBody.stream) {
        return {
          status: resp.status,
          body: await resp.json()
        };
      }

      if (!resp.ok || !resp.body) {
        const text = await resp.text();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { error: { message: text || 'stream_error' } };
        }
        return {
          status: resp.status,
          body: parsed
        };
      }

      const reader = resp.body.getReader();
      requestState.reader = reader;
      const decoder = new TextDecoder();
      let sse = '';
      let carry = '';
      let doneSent = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunkText = decoder.decode(value, { stream: true });
        sse += chunkText;
        carry += chunkText;

        const shifted = shiftSseFrames(carry);
        carry = shifted.remaining;
        for (const frame of shifted.frames) {
          const lines = extractSseDataLines(frame).map((line) => line.trim());

          for (const line of lines) {
            if (!streamRequestId) continue;
            if (!line) continue;
            if (line === '[DONE]') {
              doneSent = true;
              event.sender.send('provider:chat-stream', { streamRequestId, done: true });
              continue;
            }
            try {
              const parsed = JSON.parse(line);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string' && delta) {
                event.sender.send('provider:chat-stream', { streamRequestId, delta });
              }
            } catch {
              event.sender.send('provider:chat-stream', {
                streamRequestId,
                error: 'invalid_sse_frame'
              });
            }
          }
        }
      }
      carry += decoder.decode();
      const flushed = shiftSseFrames(carry);
      carry = flushed.remaining;
      for (const frame of flushed.frames) {
        const lines = extractSseDataLines(frame).map((line) => line.trim());
        for (const line of lines) {
          if (!streamRequestId) continue;
          if (!line) continue;
          if (line === '[DONE]') {
            doneSent = true;
            event.sender.send('provider:chat-stream', { streamRequestId, done: true });
            continue;
          }
          try {
            const parsed = JSON.parse(line);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              event.sender.send('provider:chat-stream', { streamRequestId, delta });
            }
          } catch {
            event.sender.send('provider:chat-stream', {
              streamRequestId,
              error: 'invalid_sse_frame'
            });
          }
        }
      }
      if (streamRequestId && !doneSent) {
        event.sender.send('provider:chat-stream', { streamRequestId, done: true });
      }
      return { status: resp.status, sse };
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        if (streamRequestId) {
          event.sender.send('provider:chat-stream', {
            streamRequestId,
            done: true,
            canceled: true
          });
        }
        const reason = String(controller.signal.reason || 'chat_aborted').trim() || 'chat_aborted';
        const abortErr = new Error(`chat_aborted:${reason}`);
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw err;
    } finally {
      activeChatRequestById.delete(clientRequestId);
    }
  });

  ipcMain.handle('provider:abort-chat', async (_event, payload) => {
    const p = asObject(payload);
    const clientRequestId = asString(p, 'clientRequestId', '', 128);
    const reason = asString(p, 'reason', 'renderer_canceled', 128) || 'renderer_canceled';
    const requestState = activeChatRequestById.get(clientRequestId);
    if (!requestState) return { ok: false };
    if (!requestState.controller.signal.aborted) {
      requestState.controller.abort(reason);
    }
    if (requestState.reader && typeof requestState.reader.cancel === 'function') {
      try {
        await requestState.reader.cancel(reason);
      } catch {
        // Best-effort: the fetch abort above is the primary stop signal.
      }
    }
    return { ok: true };
  });

  ipcMain.handle('provider:list-models', async (_event, payload) => {
    const p = asObject(payload);
    const hasExplicitPayload = Object.keys(p).length > 0;
    const profileId = asString(p, 'profileId', upstreamProfileId, 128).trim() || 'default';
    const baseUrl = asString(p, 'baseUrl', config?.upstream?.baseUrl || '', 8192).trim();
    const explicitToken = asString(p, 'token', '', 32768).trim();
    const fallbackModels = fallbackModelCatalog(config?.upstream?.model);

    if (!baseUrl) {
      return { models: fallbackModels, sourceUrl: '' };
    }

    const token = hasExplicitPayload
      ? explicitToken || String(config?.upstream?.token || loadOpenWebUiToken(dataRoot, profileId) || '')
      : String(upstreamToken || '');
    const result = await fetchModelCatalog({
      baseUrl,
      token,
      timeoutMs: config.provider.upstreamTimeoutMs
    });

    return {
      models: result.models.length ? result.models : fallbackModels,
      sourceUrl: result.sourceUrl
    };
  });

  ipcMain.handle('history:list', async (_event, payload) => {
    const p = asObject(payload);
    const threadId = asString(p, 'threadId', '', 256);
    const limit = asPositiveInt(p, 'limit', 50, 500);
    return historyStore.listRecentMessages(threadId, limit);
  });

  ipcMain.handle('history:list-threads', async () => {
    return historyStore.listThreads();
  });

  ipcMain.handle('history:set-active-thread', async (_event, payload) => {
    const p = asObject(payload);
    return {
      threadId: historyStore.setActiveThread({
        threadId: asString(p, 'threadId', 'default', 256),
        model: asString(p, 'model', 'local-mvp-model', 256),
        ragEnabled: Object.prototype.hasOwnProperty.call(p, 'ragEnabled') ? Boolean(p.ragEnabled) : true,
        kbId: asString(p, 'kbId', '', 128),
        codeKbId: asString(p, 'codeKbId', '', 128)
      })
    };
  });

  ipcMain.handle('history:meta', async () => {
    return {
      path: historyStore.getStorePath(),
      mode: historyStore.getStoreMode(),
      lastActiveThreadId: historyStore.getLastActiveThreadId()
    };
  });

  ipcMain.handle('kb:add-doc', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const tags = asStringArray(p, 'tags', 32, 128);
    ensureKbSeed(dataRoot, kbId, 'default');
    return runDocIngestWorkerOnce({
      mode: 'text',
      dataRoot,
      kbId,
      sourceUri: asString(p, 'sourceUri', `paste://${Date.now()}`, 4096),
      title: asString(p, 'title', '', 1024),
      text: asString(p, 'text', '', 2 * 1024 * 1024),
      docStoreMode: config.docIngest.docStoreMode,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig,
      tags
    });
  });

  ipcMain.handle('kb:add-code', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    ensureKbSeed(dataRoot, 'default', codeKbId);
    const snippet = asString(p, 'snippet', '', 2 * 1024 * 1024);
    return upsertManualCodeEntry({
      dataRoot,
      codeKbId,
      path: asString(p, 'path', 'src/example.js', 4096),
      startLine: asPositiveInt(p, 'startLine', 1, 1000000),
      endLine: asPositiveInt(p, 'endLine', Math.max(1, snippet.split('\n').length), 1000000),
      language: asString(p, 'language', 'text', 128),
      symbols: asString(p, 'symbols', '', 8192),
      snippet,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig
    });
  });

  ipcMain.handle('kb:stats', async () => {
    return listKbStats(dataRoot);
  });

  ipcMain.handle('kb:list-doc-sources', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    return listDocSources(dataRoot, kbId, { ragConfig: config.rag });
  });

  ipcMain.handle('kb:update-doc-source', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const sourceUri = asString(p, 'sourceUri', '', 4096).trim();
    if (!sourceUri) throw new Error('source_uri_required');
    return updateDocSource({
      dataRoot,
      kbId,
      sourceUri,
      title: asString(p, 'title', '', 1024),
      tags: asStringArray(p, 'tags', 32, 128) || [],
      text: asString(p, 'text', '', 2 * 1024 * 1024),
      docStoreConfig: {
        ...config.docIngest,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      }
    });
  });

  ipcMain.handle('kb:delete-doc-source', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const sourceUri = asString(p, 'sourceUri', '', 4096).trim();
    if (!sourceUri) throw new Error('source_uri_required');
    return deleteDocSourceEntry({
      dataRoot,
      kbId,
      sourceUri,
      docStoreMode: config.docIngest.docStoreMode
    });
  });

  ipcMain.handle('kb:list-manual-code', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    return listManualCodeEntries(dataRoot, codeKbId, { ragConfig: config.rag });
  });

  ipcMain.handle('kb:save-manual-code', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    const snippet = asString(p, 'snippet', '', 2 * 1024 * 1024);
    return upsertManualCodeEntry({
      dataRoot,
      codeKbId,
      entryId: asString(p, 'entryId', '', 256),
      path: asString(p, 'path', 'src/example.js', 4096),
      startLine: asPositiveInt(p, 'startLine', 1, 1000000),
      endLine: asPositiveInt(p, 'endLine', Math.max(1, snippet.split('\n').length), 1000000),
      language: asString(p, 'language', 'text', 128),
      symbols: asString(p, 'symbols', '', 8192),
      snippet,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig
    });
  });

  ipcMain.handle('kb:delete-manual-code', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    const entryId = asString(p, 'entryId', '', 256).trim();
    if (!entryId) throw new Error('entry_id_required');
    return deleteManualCodeEntry({ dataRoot, codeKbId, entryId });
  });

  ipcMain.handle('kb:list-indexed-repos', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    return listIndexedRepos(dataRoot, codeKbId, { ragConfig: config.rag });
  });

  ipcMain.handle('kb:remove-indexed-repo', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    const repoRoot = asString(p, 'repoRoot', '', 4096).trim();
    if (!repoRoot) throw new Error('repo_root_required');
    return removeIndexedRepo({ dataRoot, codeKbId, repoRoot });
  });

  ipcMain.handle('kb:reset-doc', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    ensureKbSeed(dataRoot, kbId, 'default');
    resetDocChunks(dataRoot, kbId);
    return { ok: true, kbId };
  });

  ipcMain.handle('kb:reset-code', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    ensureKbSeed(dataRoot, 'default', codeKbId);
    resetCodeChunks(dataRoot, codeKbId);

    const db = openDb(dataRoot, codeKbId);
    if (db) {
      try {
        initCodeKbDb(db);
        clearAllCodeData(db);
      } finally {
        db.close();
      }
    }
    return { ok: true, codeKbId };
  });

  ipcMain.handle('doc:ingest-text', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const tags = asStringArray(p, 'tags', 32, 128);
    return runDocIngestWorkerOnce({
      mode: 'text',
      dataRoot,
      kbId,
      sourceUri: asString(p, 'sourceUri', '', 4096),
      text: asString(p, 'text', '', 2 * 1024 * 1024),
      title: asString(p, 'title', 'paste', 1024),
      docStoreMode: config.docIngest.docStoreMode,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig,
      tags
    });
  });

  ipcMain.handle('doc:ingest-file', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const tags = asStringArray(p, 'tags', 32, 128);
    return runDocIngestWorkerOnce({
      mode: 'file',
      dataRoot,
      kbId,
      filePath: asString(p, 'filePath', '', 4096),
      title: asString(p, 'title', '', 1024),
      docStoreMode: config.docIngest.docStoreMode,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig,
      tags
    });
  });

  ipcMain.handle('doc:ingest-url', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const tags = asStringArray(p, 'tags', 32, 128);
    return runDocIngestWorkerOnce({
      mode: 'url',
      dataRoot,
      kbId,
      url: asString(p, 'url', '', 4096),
      title: asString(p, 'title', '', 1024),
      maxUrlBytes: Number(config.docIngest.urlMaxBytes),
      redirectLimit: Number(config.docIngest.redirectLimit),
      connectTimeoutMs: Number(config.docIngest.connectTimeoutMs),
      readTimeoutMs: Number(config.docIngest.readTimeoutMs),
      docStoreMode: config.docIngest.docStoreMode,
      ragConfig: config.rag,
      upstreamConfig: ragWorkerUpstreamConfig,
      tags
    });
  });

  ipcMain.handle('code:index-repo', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    const repoRoot = asString(p, 'repoRoot', '.', 4096);
    const fullReindex = Boolean(p.fullReindex);
    if (isCodeIndexBusy(codeKbId)) {
      throw new Error(`code_index_already_running:${codeKbId}`);
    }
    const token = `direct:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    activeCodeIndexByKb.set(codeKbId, token);
    try {
      return await runCodeIndexWorkerOnce({
        dataRoot,
        codeKbId,
        repoRoot,
        fullReindex,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      });
    } finally {
      if (activeCodeIndexByKb.get(codeKbId) === token) {
        activeCodeIndexByKb.delete(codeKbId);
      }
    }
  });

  ipcMain.handle('job:start-doc-ingest-url', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const url = asString(p, 'url', '', 4096);
    const title = asString(p, 'title', '', 1024);
    const tags = asStringArray(p, 'tags', 32, 128);
    const lockKey = `${kbId}|url|${url}`;
    const prevJobId = activeDocIngestByKey.get(lockKey);
    if (prevJobId) {
      jobs.cancelJob(prevJobId);
      const prevWorker = activeWorkerByJobId.get(prevJobId);
      if (prevWorker) {
        await cancelWorkerGracefully(prevWorker);
      }
    }
    const jobId = jobs.startJob('doc_ingest_url', { kbId, url });
    activeDocIngestByKey.set(lockKey, jobId);
    jobs.setStatus(jobId, 'downloading');
    let finalized = false;
    const finalize = (status, error) => {
      if (finalized) return;
      finalized = true;
      if (status === 'failed') jobs.setStatus(jobId, 'failed', error || 'doc_ingest_worker_failed');
      else jobs.setStatus(jobId, status || 'completed');
      if (activeDocIngestByKey.get(lockKey) === jobId) {
        activeDocIngestByKey.delete(lockKey);
      }
      activeWorkerByJobId.delete(jobId);
    };
    const worker = startDocIngestWorker(
      {
        mode: 'url',
        dataRoot,
        kbId,
        url,
        title,
        tags,
        maxUrlBytes: Number(config.docIngest.urlMaxBytes),
        redirectLimit: Number(config.docIngest.redirectLimit),
        connectTimeoutMs: Number(config.docIngest.connectTimeoutMs),
        readTimeoutMs: Number(config.docIngest.readTimeoutMs),
        docStoreMode: config.docIngest.docStoreMode,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      },
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status' && msg.status) {
          jobs.setStatus(jobId, String(msg.status));
          return;
        }
        if (msg.type === 'result') {
          jobs.setResult(jobId, msg.result || null);
          finalize('completed');
          return;
        }
        if (msg.type === 'error') {
          if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
            finalize('canceled');
            return;
          }
          const e = normalizeError(msg.error, 'doc_ingest_worker_failed');
          finalize('failed', `${e.code}:${e.message}`);
        }
      },
      (err) => {
        if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
          finalize('canceled');
          return;
        }
        finalize('failed', err && err.message ? err.message : 'doc_ingest_worker_error');
      },
      () => {
        if (jobs.isCancelRequested(jobId)) {
          finalize('canceled');
        } else if (!finalized) {
          finalize('failed', 'doc_ingest_worker_exited_without_result');
        }
      }
    );
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  });

  ipcMain.handle('job:start-doc-ingest-text', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const title = asString(p, 'title', 'paste-job', 1024);
    const text = asString(p, 'text', '', 2 * 1024 * 1024);
    const tags = asStringArray(p, 'tags', 32, 128);
    const jobId = jobs.startJob('doc_ingest_text', { kbId, title });
    jobs.setStatus(jobId, 'validating');
    let finalized = false;
    const finalize = (status, error) => {
      if (finalized) return;
      finalized = true;
      if (status === 'failed') jobs.setStatus(jobId, 'failed', error || 'doc_ingest_worker_failed');
      else jobs.setStatus(jobId, status || 'completed');
      activeWorkerByJobId.delete(jobId);
    };
    const worker = startDocIngestWorker(
      {
        mode: 'text',
        dataRoot,
        kbId,
        sourceUri: asString(p, 'sourceUri', '', 4096),
        title,
        text,
        tags,
        docStoreMode: config.docIngest.docStoreMode,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      },
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status' && msg.status) {
          jobs.setStatus(jobId, String(msg.status));
          return;
        }
        if (msg.type === 'result') {
          jobs.setResult(jobId, msg.result || null);
          finalize('completed');
          return;
        }
        if (msg.type === 'error') {
          if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
            finalize('canceled');
            return;
          }
          const e = normalizeError(msg.error, 'doc_ingest_worker_failed');
          finalize('failed', `${e.code}:${e.message}`);
        }
      },
      (err) => {
        if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
          finalize('canceled');
          return;
        }
        finalize('failed', err && err.message ? err.message : 'doc_ingest_worker_error');
      },
      () => {
        if (jobs.isCancelRequested(jobId)) {
          finalize('canceled');
        } else if (!finalized) {
          finalize('failed', 'doc_ingest_worker_exited_without_result');
        }
      }
    );
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  });

  ipcMain.handle('job:start-doc-ingest-file', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const title = asString(p, 'title', '', 1024);
    const filePath = asString(p, 'filePath', '', 4096);
    const tags = asStringArray(p, 'tags', 32, 128);
    const lockKey = `${kbId}|file|${filePath}`;
    const prevJobId = activeDocIngestByKey.get(lockKey);
    if (prevJobId) {
      jobs.cancelJob(prevJobId);
      const prevWorker = activeWorkerByJobId.get(prevJobId);
      if (prevWorker) {
        await cancelWorkerGracefully(prevWorker);
      }
    }
    const jobId = jobs.startJob('doc_ingest_file', { kbId, filePath, title });
    activeDocIngestByKey.set(lockKey, jobId);
    jobs.setStatus(jobId, 'validating');
    let finalized = false;
    const finalize = (status, error) => {
      if (finalized) return;
      finalized = true;
      if (status === 'failed') jobs.setStatus(jobId, 'failed', error || 'doc_ingest_worker_failed');
      else jobs.setStatus(jobId, status || 'completed');
      if (activeDocIngestByKey.get(lockKey) === jobId) {
        activeDocIngestByKey.delete(lockKey);
      }
      activeWorkerByJobId.delete(jobId);
    };
    const worker = startDocIngestWorker(
      {
        mode: 'file',
        dataRoot,
        kbId,
        filePath,
        title,
        tags,
        docStoreMode: config.docIngest.docStoreMode,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      },
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status' && msg.status) {
          jobs.setStatus(jobId, String(msg.status));
          return;
        }
        if (msg.type === 'result') {
          jobs.setResult(jobId, msg.result || null);
          finalize('completed');
          return;
        }
        if (msg.type === 'error') {
          if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
            finalize('canceled');
            return;
          }
          const e = normalizeError(msg.error, 'doc_ingest_worker_failed');
          finalize('failed', `${e.code}:${e.message}`);
        }
      },
      (err) => {
        if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
          finalize('canceled');
          return;
        }
        finalize('failed', err && err.message ? err.message : 'doc_ingest_worker_error');
      },
      () => {
        if (jobs.isCancelRequested(jobId)) {
          finalize('canceled');
        } else if (!finalized) {
          finalize('failed', 'doc_ingest_worker_exited_without_result');
        }
      }
    );
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  });

  ipcMain.handle('job:start-code-index-repo', async (_event, payload) => {
    const p = asObject(payload);
    const codeKbId = asString(p, 'codeKbId', 'default', 128).trim() || 'default';
    const repoRoot = asString(p, 'repoRoot', '.', 4096);
    const fullReindex = Boolean(p.fullReindex);
    if (isCodeIndexBusy(codeKbId)) {
      throw new Error(`code_index_already_running:${codeKbId}`);
    }
    const jobId = jobs.startJob('code_index_repo', { codeKbId, repoRoot, fullReindex });
    activeCodeIndexByKb.set(codeKbId, jobId);
    jobs.setStatus(jobId, 'scanning');
    let finalized = false;
    const finalize = (status, error) => {
      if (finalized) return;
      finalized = true;
      if (status === 'failed') jobs.setStatus(jobId, 'failed', error || 'index_worker_failed');
      else jobs.setStatus(jobId, status || 'completed');
      if (activeCodeIndexByKb.get(codeKbId) === jobId) {
        activeCodeIndexByKb.delete(codeKbId);
      }
      activeWorkerByJobId.delete(jobId);
    };

    const worker = startCodeIndexWorker(
      {
        dataRoot,
        codeKbId,
        repoRoot,
        fullReindex,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig
      },
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status' && msg.status) {
          jobs.setStatus(jobId, String(msg.status));
          return;
        }
        if (msg.type === 'result') {
          jobs.setResult(jobId, msg.result || null);
          finalize('completed');
          return;
        }
        if (msg.type === 'error') {
          if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
            finalize('canceled');
            return;
          }
          const e = normalizeError(msg.error, 'index_worker_failed');
          finalize('failed', `${e.code}:${e.message}`);
        }
      },
      (err) => {
        if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
          finalize('canceled');
          return;
        }
        finalize('failed', err && err.message ? err.message : 'index_worker_error');
      },
      () => {
        if (jobs.isCancelRequested(jobId)) {
          finalize('canceled');
        } else if (!finalized) {
          finalize('failed', 'index_worker_exited_without_result');
        }
      }
    );
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  });

  ipcMain.handle('job:start-knowledge-analysis', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const scope = asString(p, 'scope', 'all', 32).trim() || 'all';
    const sourceUris = asStringArray(p, 'sourceUris', 500, 4096) || [];
    const goal = asString(p, 'goal', '', 4096).trim();
    const writebackMode = asString(
      p,
      'writebackMode',
      String(config.rag?.agenticAnalysisWritebackMode || 'both'),
      64
    ).trim();
    if (!new Set(['all', 'selected']).has(scope)) throw new Error(`invalid_payload:scope`);
    if (scope === 'selected' && sourceUris.length === 0) throw new Error('invalid_payload:sourceUris_required');

    const jobId = jobs.startJob('knowledge_analyze', {
      kbId,
      scope,
      sourceUris: sourceUris.length,
      goal,
      writebackMode
    });
    jobs.setStatus(jobId, 'running', '', {
      phase: 'queued',
      progress: { current: 0, total: 0, unit: 'sources' },
      stats: { source_count: 0, read_groups: 0, followups: 0 }
    });

    let finalized = false;
    const finalize = (status, error = '', extras = null) => {
      if (finalized) return;
      finalized = true;
      jobs.setStatus(jobId, status, error, extras);
      activeWorkerByJobId.delete(jobId);
    };

    const worker = startAnalysisWorker(
      {
        dataRoot,
        kbId,
        scope,
        sourceUris,
        goal,
        writebackMode,
        docStoreMode: config.docIngest.docStoreMode,
        ragConfig: config.rag,
        upstreamConfig: ragWorkerUpstreamConfig,
        jobId
      },
      (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status') {
          jobs.updateJob(jobId, {
            status: String(msg.status || 'running'),
            phase: String(msg.phase || ''),
            progress: msg.progress && typeof msg.progress === 'object' ? msg.progress : null,
            stats: msg.stats && typeof msg.stats === 'object' ? msg.stats : null,
            meta: msg.meta && typeof msg.meta === 'object' ? msg.meta : null
          });
          return;
        }
        if (msg.type === 'trace') {
          const trace = msg.row && typeof msg.row === 'object' ? msg.row : null;
          if (!trace) return;
          jobs.updateJob(jobId, {
            meta: {
              ...(jobs.getJob(jobId)?.meta || {}),
              last_trace: trace
            }
          });
          return;
        }
        if (msg.type === 'result') {
          jobs.setResult(jobId, msg.result || null);
          finalize('completed', '', {
            phase: 'completed',
            progress: {
              current: Number(msg.result?.stats?.read_count || 0),
              total: Number(msg.result?.stats?.source_count || 0),
              unit: 'sources'
            },
            stats: msg.result?.stats || null
          });
          return;
        }
        if (msg.type === 'error') {
          if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
            finalize('canceled', '', {
              phase: 'canceled'
            });
            return;
          }
          const e = normalizeError(msg.error, 'analysis_worker_failed');
          finalize('failed', `${e.code}:${e.message}`, {
            phase: 'failed'
          });
        }
      },
      (err) => {
        if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
          finalize('canceled', '', { phase: 'canceled' });
          return;
        }
        finalize('failed', err && err.message ? err.message : 'analysis_worker_error', {
          phase: 'failed'
        });
      },
      () => {
        if (jobs.isCancelRequested(jobId)) {
          finalize('canceled', '', { phase: 'canceled' });
        } else if (!finalized) {
          finalize('failed', 'analysis_worker_exited_without_result', { phase: 'failed' });
        }
      }
    );
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  });

  ipcMain.handle('job:get-analysis-result', async (_event, payload) => {
    const p = asObject(payload);
    const jobId = asString(p, 'jobId', '', 128).trim();
    if (!jobId) throw new Error('job_id_required');
    return readAnalysisResult(dataRoot, jobId);
  });

  ipcMain.handle('knowledge:list-analysis-results', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    return listDerivedAnalysisDocs(dataRoot, kbId);
  });

  ipcMain.handle('knowledge:get-analysis-trace', async (_event, payload) => {
    const p = asObject(payload);
    const jobId = asString(p, 'jobId', '', 128).trim();
    if (!jobId) throw new Error('job_id_required');
    return readAnalysisTrace(dataRoot, jobId);
  });

  ipcMain.handle('knowledge:apply-analysis-writeback', async (_event, payload) => {
    const p = asObject(payload);
    const kbId = asString(p, 'kbId', 'default', 128).trim() || 'default';
    const jobId = asString(p, 'jobId', '', 128).trim();
    const writebackMode = asString(
      p,
      'writebackMode',
      String(config.rag?.agenticAnalysisWritebackMode || 'both'),
      64
    ).trim();
    if (!jobId) throw new Error('job_id_required');
    return applyStoredAnalysisWriteback({
      dataRoot,
      kbId,
      jobId,
      writebackMode
    });
  });

  ipcMain.handle('job:get', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.getJob(asString(p, 'jobId', '', 128)) || null;
  });

  ipcMain.handle('job:list', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.listJobs(asPositiveInt(p, 'limit', 100, 500));
  });

  ipcMain.handle('job:cancel', async (_event, payload) => {
    const p = asObject(payload);
    const jobId = asString(p, 'jobId', '', 128);
    const ok = jobs.cancelJob(jobId);
    const worker = activeWorkerByJobId.get(jobId);
    if (ok && worker) {
      await cancelWorkerGracefully(worker);
    }
    return { ok };
  });
}

module.exports = {
  registerIpc
};
