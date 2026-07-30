/* eslint-disable no-console */
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const {
  assert,
  smokeEmbeddingVector,
  startSmokeEmbeddingServer,
  tempDataRoot
} = require('./wiki-smoke-utils');

function smokeUtilityProcessLauncher() {
  const { startUtilityProcess } = require('../src/utilityProcessLauncher');
  const calls: any[] = [];
  const sentinel = { id: 'fake-utility-process' };
  const utilityProcess = {
    fork(modulePath, args, options) {
      calls.push({ modulePath, args, options });
      return sentinel;
    }
  };
  const launched = startUtilityProcess({
    modulePath: 'C:\\smoke\\wikiVectorDrainProcess.js',
    utilityProcess,
    serviceName: 'PersonalArchive Vector Drain',
    cwd: 'C:\\smoke',
    env: {
      VECTOR_DRAIN_SMOKE: 'enabled'
    }
  });
  assert(launched === sentinel, 'launcher should return the Electron utility process handle');
  assert(calls.length === 1, `launcher should fork once, got ${calls.length}`);
  assert(calls[0].modulePath === 'C:\\smoke\\wikiVectorDrainProcess.js',
    `launcher module path mismatch: ${calls[0].modulePath}`);
  assert(Array.isArray(calls[0].args) && calls[0].args.length === 0,
    'launcher should not pass application arguments');
  assert(calls[0].options?.serviceName === 'PersonalArchive Vector Drain',
    `launcher service name mismatch: ${calls[0].options?.serviceName}`);
  assert(calls[0].options?.cwd === 'C:\\smoke',
    `launcher cwd mismatch: ${calls[0].options?.cwd}`);
  assert(calls[0].options?.env?.VECTOR_DRAIN_SMOKE === 'enabled',
    'launcher should merge explicit environment values');
  assert(JSON.stringify(calls[0].options?.stdio) === JSON.stringify(['ignore', 'ignore', 'ignore']),
    `launcher stdio mismatch: ${JSON.stringify(calls[0].options?.stdio)}`);
}

function captureError(task) {
  return task.then(
    () => '',
    (err) => String(err?.message || err || '')
  );
}

class FakeVectorDrainProcess extends EventEmitter {
  pid: number;
  messages: any[] = [];
  exited = false;

  constructor(pid) {
    super();
    this.pid = pid;
    setImmediate(() => this.emit('message', { type: 'ready', pid }));
  }

  postMessage(message) {
    this.messages.push(message);
    if (message?.type === 'drain') {
      const preferDocId = String(message.payload?.preferDocId || '');
      if (preferDocId === 'crash') {
        setImmediate(() => {
          this.exited = true;
          this.emit('exit', 17, null);
        });
        return;
      }
      if (preferDocId === 'timeout') return;
      setImmediate(() => {
        this.emit('message', { type: 'ignored_malformed_message', value: 1 });
        this.emit('message', {
          type: 'embedding_request',
          commandId: message.commandId,
          requestId: `embedding_${message.commandId}`,
          texts: ['passage'],
          config: message.payload?.wikiConfig || {},
          options: { inputType: 'document' },
          priority: 'index'
        });
      });
      return;
    }
    if (message?.type === 'embedding_response') {
      setImmediate(() => this.emit('message', {
        type: 'result',
        commandId: message.commandId,
        result: {
          ok: true,
          processed: 1,
          remaining: 0,
          vectors: message.vectors
        },
        pid: this.pid
      }));
      return;
    }
    if (message?.type === 'embedding_error') {
      setImmediate(() => this.emit('message', {
        type: 'error',
        commandId: message.commandId,
        error: message.error
      }));
      return;
    }
    if (message?.type === 'cancel') {
      setImmediate(() => this.emit('message', {
        type: 'error',
        commandId: message.commandId,
        error: {
          code: 'job_canceled',
          message: 'job_canceled'
        }
      }));
      return;
    }
    if (message?.type === 'shutdown') {
      setImmediate(() => {
        this.emit('message', { type: 'shutdown-complete', pid: this.pid });
        this.exited = true;
        this.emit('exit', 0, null);
      });
    }
  }

  kill() {
    if (!this.exited) {
      this.exited = true;
      setImmediate(() => this.emit('exit', 0, null));
    }
    return true;
  }
}

async function smokeVectorDrainHost() {
  const { createWikiVectorDrainHost } = require('../src/wikiVectorDrainHost');
  const processes: any[] = [];
  const embeddingCalls: any[] = [];
  const host = createWikiVectorDrainHost({
    startProcess: () => {
      const child = new FakeVectorDrainProcess(9000 + processes.length);
      processes.push(child);
      return child;
    },
    embedTexts: async (texts, config, options) => {
      embeddingCalls.push({ texts, config, options });
      return [[texts[0].length, embeddingCalls.length]];
    },
    getRuntimeStatus: () => ({
      runtimeDevice: 'cpu',
      fallbackReason: ''
    }),
    readyTimeoutMs: 100,
    requestTimeoutMs: 100,
    shutdownTimeoutMs: 100
  });

  assert(processes.length === 0, 'creating the vector drain host should stay lazy');
  const first = await host.run('C:\\data-one', {
    limit: 1,
    preferDocId: 'first'
  }, {
    wiki: {
      embeddingModel: 'model-one'
    }
  });
  const second = await host.run('C:\\data-two', {
    limit: 1,
    preferDocId: 'second'
  }, {
    wiki: {
      embeddingModel: 'model-two'
    }
  });
  assert(first.ok && second.ok, 'reused vector process commands should complete');
  assert(processes.length === 1, `host should reuse one process, got ${processes.length}`);
  assert(embeddingCalls.length === 2, `host should relay two embedding requests, got ${embeddingCalls.length}`);
  assert(embeddingCalls[0].config.embeddingModel === 'model-one' &&
    embeddingCalls[1].config.embeddingModel === 'model-two',
  `host should relay fresh config snapshots: ${JSON.stringify(embeddingCalls)}`);
  assert(embeddingCalls.every((call) => call.options?.priority === 'index'),
    `automatic drain embeddings should force index priority: ${JSON.stringify(embeddingCalls)}`);

  const controller = new AbortController();
  const canceledTask = captureError(host.run('C:\\data-cancel', {
    limit: 1,
    preferDocId: 'timeout'
  }, {
    wiki: {
      embeddingModel: 'model-cancel'
    }
  }, {
    signal: controller.signal
  }));
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort('smoke_cancel');
  const canceledError = await canceledTask;
  assert(canceledError.includes('job_canceled'),
    `aborted drain should reject as canceled, got ${canceledError}`);
  assert(processes[0].messages.some((message) => message?.type === 'cancel'),
    'aborting a drain should send a cancel command to the process');

  const closed = await host.close();
  assert(closed.ok && host.getStatus().state === 'stopped',
    `host should stop cleanly: ${JSON.stringify({ closed, status: host.getStatus() })}`);

  const crashProcesses: any[] = [];
  const crashHost = createWikiVectorDrainHost({
    startProcess: () => {
      const child = new FakeVectorDrainProcess(9100 + crashProcesses.length);
      crashProcesses.push(child);
      return child;
    },
    embedTexts: async () => [[1]],
    getRuntimeStatus: () => ({}),
    readyTimeoutMs: 100,
    requestTimeoutMs: 100,
    shutdownTimeoutMs: 100
  });
  const crashError = await captureError(crashHost.run('C:\\data-crash', {
    limit: 1,
    preferDocId: 'crash'
  }, {
    wiki: {
      embeddingModel: 'model-crash'
    }
  }));
  assert(crashError.includes('wiki_vector_drain_process_exited_17'),
    `process crash should reject the command, got ${crashError}`);
  const recovered = await crashHost.run('C:\\data-recovered', {
    limit: 1,
    preferDocId: 'recovered'
  }, {
    wiki: {
      embeddingModel: 'model-recovered'
    }
  });
  assert(recovered.ok && crashProcesses.length === 2,
    `next command should start a fresh process: ${JSON.stringify({ recovered, count: crashProcesses.length })}`);
  assert(crashHost.getStatus().restartCount === 1,
    `host should record one process restart: ${JSON.stringify(crashHost.getStatus())}`);
  await crashHost.close();

  const timeoutHost = createWikiVectorDrainHost({
    startProcess: () => new FakeVectorDrainProcess(9200),
    embedTexts: async () => [[1]],
    getRuntimeStatus: () => ({}),
    readyTimeoutMs: 100,
    requestTimeoutMs: 25,
    shutdownTimeoutMs: 100
  });
  const timeoutError = await captureError(timeoutHost.run('C:\\data-timeout', {
    limit: 1,
    preferDocId: 'timeout'
  }, {
    wiki: {
      embeddingModel: 'model-timeout'
    }
  }));
  assert(timeoutError.includes('wiki_vector_drain_host_timeout'),
    `command timeout should reject the caller, got ${timeoutError}`);
  assert(timeoutHost.getStatus().lastError.includes('wiki_vector_drain_host_timeout'),
    `timeout should be retained in diagnostics: ${JSON.stringify(timeoutHost.getStatus())}`);
  await timeoutHost.close();

  const startFailureHost = createWikiVectorDrainHost({
    startProcess: () => {
      throw new Error('spawn_blocked');
    },
    embedTexts: async () => [[1]],
    getRuntimeStatus: () => ({}),
    readyTimeoutMs: 25,
    requestTimeoutMs: 25,
    shutdownTimeoutMs: 25
  });
  const startError = await captureError(startFailureHost.run('C:\\data-start-failure', {
    limit: 1
  }, {
    wiki: {
      embeddingModel: 'model-start-failure'
    }
  }));
  assert(startError.includes('wiki_vector_drain_process_start_failed:spawn_blocked'),
    `start failure should be normalized, got ${startError}`);
  assert(startFailureHost.getStatus().lastError.includes('spawn_blocked'),
    `start failure should be retained in diagnostics: ${JSON.stringify(startFailureHost.getStatus())}`);
}

function bundledE5Root() {
  const root = path.join(process.cwd(), 'resources', 'models', 'transformers');
  const tokenizerPath = path.join(root, 'intfloat', 'multilingual-e5-small', 'tokenizer.json');
  assert(fs.existsSync(tokenizerPath), `bundled E5 tokenizer missing: ${tokenizerPath}`);
  return root;
}

function waitForProcessReady(child, timeoutMs = 5000) {
  return new Promise<any>((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off?.('message', onMessage);
      child.off?.('error', onError);
      child.off?.('exit', onExit);
      fn(value);
    };
    const onMessage = (message) => {
      if (message?.type === 'ready') finish(resolve, message);
    };
    const onError = (err) => finish(reject, err);
    const onExit = (code) => finish(reject, new Error(`vector_process_exited_before_ready_${code}`));
    const timer = setTimeout(
      () => finish(reject, new Error('vector_process_ready_timeout')),
      timeoutMs
    );
    child.on('message', onMessage);
    child.on('error', onError);
    child.on('exit', onExit);
  });
}

function runRealDrainCommand(child, commandId, payload, embeddingDelayMs = 0) {
  return new Promise<any>((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off?.('message', onMessage);
      child.off?.('error', onError);
      child.off?.('exit', onExit);
      fn(value);
    };
    const onMessage = (message) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'embedding_request') {
        const texts = Array.isArray(message.texts) ? message.texts : [];
        setTimeout(() => {
          child.postMessage({
            type: 'embedding_response',
            commandId,
            requestId: message.requestId,
            vectors: texts.map((text) => smokeEmbeddingVector(text, 384)),
            runtimeStatus: {
              runtimeDevice: 'webgpu',
              fallbackReason: ''
            }
          });
        }, embeddingDelayMs);
        return;
      }
      if (message.commandId !== commandId) return;
      if (message.type === 'result') {
        finish(resolve, message);
      } else if (message.type === 'error') {
        finish(reject, new Error(`${message.error?.code || 'process_error'}:${message.error?.message || 'unknown'}`));
      }
    };
    const onError = (err) => finish(reject, err);
    const onExit = (code) => finish(reject, new Error(`vector_process_exited_during_command_${code}`));
    const timer = setTimeout(
      () => finish(reject, new Error(`vector_process_command_timeout:${commandId}`)),
      15000
    );
    child.on('message', onMessage);
    child.on('error', onError);
    child.on('exit', onExit);
    child.postMessage({
      type: 'drain',
      commandId,
      payload
    });
  });
}

function stopRealDrainProcess(child, timeoutMs = 5000) {
  if (!child || child.exitCode != null) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off?.('exit', finish);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        child.kill?.();
      } finally {
        finish();
      }
    }, timeoutMs);
    child.once?.('exit', finish);
    try {
      child.postMessage({ type: 'shutdown' });
    } catch {
      child.kill?.();
    }
  });
}

async function smokeRealVectorDrainProcess() {
  const { startUtilityProcess } = require('../src/utilityProcessLauncher');
  const {
    createWikiDoc,
    getWikiDoc,
    initWiki,
    wikiStats
  } = require('../src/wikiStore');
  const { closeAllAppDbs } = require('../src/sqliteDb');
  const { closeWikiVectorDbs } = require('../src/wikiVectorStore');
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = bundledE5Root();
  const dataRoot = tempDataRoot('local-rag-wiki-vector-drain-process');
  const wikiConfig = {
    databaseMode: 'file',
    semanticSearchEnabled: true,
    embeddingProvider: 'local_transformers',
    embeddingModel: 'intfloat/multilingual-e5-small',
    embeddingDimensions: 384,
    embeddingDevice: 'webgpu',
    embeddingDtype: 'q8',
    embeddingBaseUrl: '',
    embeddingTokenEnv: '',
    embeddingTimeoutMs: 10000,
    vectorSyncMode: 'manual',
    vectorSyncBatchSize: 1
  };
  const config = { wiki: wikiConfig };
  let child: any = null;
  try {
    initWiki(dataRoot, config);
    const firstDoc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/vector-process-first.md',
      title: 'Vector Process First',
      bodyMarkdown: '# Vector Process First\n\nThe utility process should drain this row.'
    }, config);
    child = startUtilityProcess({
      modulePath: path.join(__dirname, '..', 'src', 'workers', 'wikiVectorDrainProcess.js'),
      utilityProcess: {},
      serviceName: 'PersonalArchive Vector Drain'
    });
    const ready = await waitForProcessReady(child);
    assert(Number(ready.pid || 0) > 0 && Number(ready.pid) !== process.pid,
      `automatic drain must run in another PID: ${JSON.stringify({ ready, mainPid: process.pid })}`);

    let mainTimerTicks = 0;
    const ticker = setInterval(() => {
      mainTimerTicks += 1;
    }, 5);
    const first = await runRealDrainCommand(child, 'real_drain_1', {
      mode: 'retry',
      dataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    }, 50);
    clearInterval(ticker);
    assert(first.result?.ok && Number(first.result.processed || 0) === 1,
      `first process drain should complete: ${JSON.stringify(first)}`);
    assert(mainTimerTicks > 0,
      `main event loop timer should tick during process work, got ${mainTimerTicks}`);
    assert(Number(wikiStats(dataRoot, config).vectorPending || 0) === 0,
      'first process drain should clear the queue');
    assert(getWikiDoc(dataRoot, firstDoc.path, config).vector_status === 'synced',
      'first process drain should mark the document synced');

    const secondDoc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/vector-process-second.md',
      title: 'Vector Process Second',
      bodyMarkdown: '# Vector Process Second\n\nThe same utility process should drain this row.'
    }, config);
    const second = await runRealDrainCommand(child, 'real_drain_2', {
      mode: 'retry',
      dataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    });
    assert(second.result?.ok && Number(second.result.processed || 0) === 1,
      `second process drain should complete: ${JSON.stringify(second)}`);
    assert(Number(second.pid || 0) === Number(ready.pid),
      `the same process should handle both drains: ${JSON.stringify({ ready, second })}`);
    assert(getWikiDoc(dataRoot, secondDoc.path, config).vector_status === 'synced',
      'second process drain should mark the document synced');
  } finally {
    await stopRealDrainProcess(child);
    await closeWikiVectorDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
}

async function waitFor(check, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`wait_timeout:${timeoutMs}`);
}

async function smokeInstalledBackgroundScheduler() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  const {
    createWikiDoc,
    initWiki,
    wikiStats
  } = require('../src/wikiStore');
  const { closeAllAppDbs } = require('../src/sqliteDb');
  const { closeWikiVectorDbs } = require('../src/wikiVectorStore');
  const {
    closeWikiVectorDrainHost,
    getWikiVectorDrainHostStatus,
    installWikiVectorDrainHost
  } = require('../src/wikiVectorDrainHost');
  const dataRoot = tempDataRoot('local-rag-wiki-vector-installed-drain-host');
  const config = {
    wiki: {
      ...embedding.config.wiki,
      databaseMode: 'file',
      vectorSyncMode: 'after_commit',
      vectorSyncBatchSize: 1
    }
  };
  try {
    installWikiVectorDrainHost();
    initWiki(dataRoot, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/installed-vector-process.md',
      title: 'Installed Vector Process',
      bodyMarkdown: '# Installed Vector Process\n\nThe production scheduler should delegate this row.'
    }, config);
    await waitFor(() => Number(wikiStats(dataRoot, config).vectorPending || 0) === 0);
    const status = getWikiVectorDrainHostStatus();
    assert(status.processRunning === true && Number(status.pid || 0) !== process.pid,
      `installed scheduler should use a separate process: ${JSON.stringify(status)}`);
    assert(Number(status.commandCount || 0) >= 1,
      `installed scheduler should record a completed command: ${JSON.stringify(status)}`);
  } finally {
    await closeWikiVectorDrainHost();
    await embedding.close();
    await closeWikiVectorDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
  }
}

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  try {
    smokeUtilityProcessLauncher();
    await smokeVectorDrainHost();
    await smokeRealVectorDrainProcess();
    await smokeInstalledBackgroundScheduler();
    console.log(JSON.stringify({
      ok: true,
      launcher: true,
      host: true,
      realProcess: true,
      installedScheduler: true
    }));
  } finally {
    clearInterval(keepAlive);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
