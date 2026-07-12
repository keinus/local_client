/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const {
  DEFAULT_WIKI_CONFIG,
  createWikiDoc,
  importMarkdownFolder,
  initWiki,
  retryVectorSyncQueue,
  vectorSyncBatchSizeFor,
  wikiStats
} = require('../src/wikiStore');
const {
  clearLocalEmbeddingRunner,
  closeLocalEmbeddingRuntimes,
  closeWikiVectorDbs,
  getWikiVectorDiagnostics,
  getWikiVectorSupportStatus,
  searchWikiVectorDocs,
  setLocalEmbeddingRunner
} = require('../src/wikiVectorStore');
const { closeEmbeddingHost, getEmbeddingHostTelemetry, installEmbeddingHost } = require('../src/embeddingHost');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { smokeEmbeddingVector } = require('./wiki-smoke-utils');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const match = process.argv.find((item) => String(item || '').startsWith(prefix));
  return match ? String(match).slice(prefix.length) : fallback;
}

function positiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(n)));
}

function booleanArg(name, fallback = false) {
  const value = argValue(name, fallback ? '1' : '0').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new Error(`invalid_boolean_arg:${name}:${value}`);
}

function enumArg(name, allowed, fallback) {
  const value = argValue(name, fallback).trim().toLowerCase();
  if (!allowed.includes(value)) throw new Error(`invalid_${name}:${value}:expected_${allowed.join('|')}`);
  return value;
}

function nowMs() {
  return performance.now();
}

function rounded(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function perSecond(count, elapsedMs) {
  if (!(elapsedMs > 0)) return 0;
  return rounded((Number(count || 0) * 1000) / elapsedMs, 2);
}

async function timed(stage, fn, timings) {
  const start = nowMs();
  try {
    return await fn();
  } finally {
    const elapsed = nowMs() - start;
    const row = timings[stage] || { ms: 0, count: 0 };
    row.ms += elapsed;
    row.count += 1;
    timings[stage] = row;
  }
}

function makeDataRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-vector-drain-bench-'));
}

function makeFixtureRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-vector-drain-fixture-'));
}

function makeBody(index, targetChars) {
  const header = `# Vector Drain Benchmark ${index}\n\n`;
  const paragraph = [
    `Document ${index} exercises the production Wiki vector indexing path.`,
    'The fixture contains varied Markdown so chunking, embedding, LanceDB writes, and SQLite queue updates all execute.',
    `Unique marker vector-drain-${index.toString().padStart(5, '0')} keeps this document identifiable.`
  ].join(' ');
  let body = header;
  let section = 0;
  while (body.length < targetChars) {
    section += 1;
    body += `\n## Section ${section}\n\n${paragraph}\n\n- queue lookup\n- token-aware chunking\n- embedding generation\n- vector table write\n`;
  }
  return body.slice(0, targetChars);
}

function startInstrumentedEmbeddingServer(options: any = {}) {
  const dimensions = positiveInt(options.dimensions, 384, 4096);
  const model = String(options.model || 'benchmark-http-stub-embedding');
  const rows = [];
  let requestCount = 0;
  let inputCount = 0;
  let requestBytes = 0;
  let handlerMs = 0;

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !String(req.url || '').endsWith('/embeddings')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }
    const startedAt = nowMs();
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (body.length > 32 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      let payload: any = {};
      try {
        payload = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }
      const inputs = Array.isArray(payload.input) ? payload.input : [payload.input || ''];
      const dims = positiveInt(payload.dimensions, dimensions, 4096);
      const vectors = inputs.map((text) => smokeEmbeddingVector(text, dims));
      const elapsed = nowMs() - startedAt;
      requestCount += 1;
      inputCount += inputs.length;
      requestBytes += Buffer.byteLength(body, 'utf8');
      handlerMs += elapsed;
      rows.push({
        request: requestCount,
        inputs: inputs.length,
        bytes: Buffer.byteLength(body, 'utf8'),
        ms: rounded(elapsed, 2)
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        object: 'list',
        model,
        data: vectors.map((embedding, index) => ({ object: 'embedding', index, embedding }))
      }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      resolve({
        config: {
          embeddingProvider: 'openai_compatible',
          embeddingModel: model,
          embeddingDimensions: dimensions,
          embeddingBaseUrl: `http://127.0.0.1:${address.port}`,
          embeddingTokenEnv: '',
          embeddingTimeoutMs: 60000
        },
        snapshot: () => ({
          requestCount,
          inputCount,
          requestBytes,
          handlerMs: rounded(handlerMs, 2),
          requests: rows.map((row) => ({ ...row }))
        }),
        close: () => new Promise((closeResolve, closeReject) => {
          server.close((err) => (err ? closeReject(err) : closeResolve(undefined)));
        })
      });
    });
  });
}

function installInstrumentedLocalEmbeddingStub(options: any = {}) {
  const dimensions = 384;
  const device = enumArg('device', ['auto', 'cpu', 'webgpu'], String(options.device || 'auto'));
  const rows = [];
  let requestCount = 0;
  let inputCount = 0;
  let requestBytes = 0;
  let handlerMs = 0;
  setLocalEmbeddingRunner(async (texts, _config, embeddingOptions: any = {}) => {
    const startedAt = nowMs();
    const inputs = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
    const vectors = inputs.map((text) => smokeEmbeddingVector(text, dimensions));
    const elapsed = nowMs() - startedAt;
    const bytes = inputs.reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);
    requestCount += 1;
    inputCount += inputs.length;
    requestBytes += bytes;
    handlerMs += elapsed;
    rows.push({
      request: requestCount,
      inputs: inputs.length,
      bytes,
      ms: rounded(elapsed, 2),
      inputType: String(embeddingOptions.inputType || embeddingOptions.input_type || '')
    });
    return vectors;
  });
  return {
    config: {
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: dimensions,
      embeddingDevice: device,
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: '',
      embeddingTimeoutMs: 60000
    },
    snapshot: () => ({
      requestCount,
      inputCount,
      requestBytes,
      handlerMs: rounded(handlerMs, 2),
      requests: rows.map((row) => ({ ...row }))
    }),
    close: async () => clearLocalEmbeddingRunner()
  };
}

function benchmarkOptions() {
  const batchSizeArg = argValue('batch-size', '').trim();
  return {
    mode: enumArg('mode', ['stub', 'http-stub', 'real'], 'stub'),
    fixture: enumArg('fixture', ['create', 'import'], 'create'),
    device: enumArg('device', ['auto', 'cpu', 'webgpu'], 'auto'),
    docs: positiveInt(argValue('docs', '100'), 100, 100000),
    chars: positiveInt(argValue('chars', '8192'), 8192, 1000000),
    batchSize: batchSizeArg ? positiveInt(batchSizeArg, 1, 256) : 0,
    dimensions: positiveInt(argValue('dimensions', '384'), 384, 4096),
    runSearch: booleanArg('search', true),
    keepData: booleanArg('keep-data', false),
    dataRootArg: argValue('data-root', '').trim()
  };
}

function buildConfig(options, stub) {
  const embedding = options.mode !== 'real'
    ? stub.config
    : {
        embeddingProvider: 'local_transformers',
        embeddingModel: 'intfloat/multilingual-e5-small',
        embeddingDimensions: 384,
        embeddingDevice: options.device,
        embeddingDtype: 'q8',
        embeddingBaseUrl: '',
        embeddingTokenEnv: '',
        embeddingTimeoutMs: 10 * 60 * 1000
      };
  return {
    wiki: {
      ...DEFAULT_WIKI_CONFIG,
      ...embedding,
      semanticSearchEnabled: true,
      databaseMode: 'file',
      vectorSyncMode: 'manual',
      ...(options.batchSize ? { vectorSyncBatchSize: options.batchSize } : {})
    }
  };
}

function createFixture(dataRoot, config, options, runId) {
  for (let index = 0; index < options.docs; index += 1) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/bench/${runId}/vector-drain-${String(index + 1).padStart(5, '0')}.md`,
      title: `Vector Drain Benchmark ${index + 1}`,
      summary: 'Synthetic production-path vector drain benchmark document.',
      tags: ['benchmark', 'vector-drain', options.mode],
      bodyMarkdown: makeBody(index + 1, options.chars)
    }, config);
  }
  return { ok: true, fixture: 'create', created: options.docs };
}

function importFixture(dataRoot, config, options) {
  const fixtureRoot = makeFixtureRoot();
  for (let index = 0; index < options.docs; index += 1) {
    const fileName = `vector-drain-${String(index + 1).padStart(5, '0')}.md`;
    fs.writeFileSync(path.join(fixtureRoot, fileName), makeBody(index + 1, options.chars), 'utf8');
  }
  const imported = importMarkdownFolder(dataRoot, {
    folderPath: fixtureRoot,
    targetMode: 'folder_name',
    conflictPolicy: 'overwrite'
  }, config);
  return { imported, fixtureRoot };
}

function createProgressRecorder(drainStartedAt) {
  const rows = [];
  let previousAt = drainStartedAt;
  let previousCurrent = 0;
  return {
    rows,
    record(progress: any = {}) {
      const at = nowMs();
      const current = Number(progress.current || 0);
      const deltaDocs = Math.max(0, current - previousCurrent);
      const deltaMs = Math.max(0, at - previousAt);
      const row = {
        phase: String(progress.phase || 'syncing'),
        atMs: rounded(at - drainStartedAt, 2),
        deltaMs: rounded(deltaMs, 2),
        current,
        total: Number(progress.total || 0),
        processed: Number(progress.processed || 0),
        failed: Number(progress.failed || 0),
        skipped: Number(progress.skipped || 0),
        remaining: Number(progress.remaining || 0),
        batchSize: Number(progress.batchSize || 0),
        deltaDocs,
        docsPerSecond: perSecond(deltaDocs, deltaMs)
      };
      rows.push(row);
      previousAt = at;
      previousCurrent = current;
      console.log(JSON.stringify({ type: 'progress', progress: row }));
    }
  };
}

function summarizeTimings(timings) {
  return Object.entries(timings)
    .map(([stage, value]: any) => ({
      stage,
      ms: rounded(value.ms, 2),
      count: value.count,
      avgMs: rounded(value.ms / Math.max(1, value.count), 2)
    }))
    .sort((a, b) => b.ms - a.ms);
}

function cloneStubDelta(before, after) {
  if (!before || !after) return null;
  return {
    requestCount: after.requestCount - before.requestCount,
    inputCount: after.inputCount - before.inputCount,
    requestBytes: after.requestBytes - before.requestBytes,
    handlerMs: rounded(after.handlerMs - before.handlerMs, 2),
    requests: after.requests.slice(before.requests.length)
  };
}

function cloneHostTelemetryDelta(before, after) {
  if (!after || !Array.isArray(after.recent)) return null;
  const beforeCount = Array.isArray(before?.recent) ? before.recent.length : 0;
  const requests = after.recent.slice(beforeCount);
  const sum = (field) => rounded(requests.reduce((total, row) => total + (Number(row?.[field]) || 0), 0), 3);
  return {
    requestCount: requests.length,
    textCount: requests.reduce((total, row) => total + (Number(row?.textCount) || 0), 0),
    coldStartCount: requests.filter((row) => row?.coldStart === true).length,
    queueWaitMs: sum('queueWaitMs'),
    hostTotalMs: sum('hostTotalMs'),
    workerRuntimeMs: sum('workerRuntimeMs'),
    modelLoadMs: sum('modelLoadMs'),
    inferenceMs: sum('inferenceMs'),
    requests
  };
}

async function main() {
  const options = benchmarkOptions();
  const dataRoot = options.dataRootArg ? path.resolve(options.dataRootArg) : makeDataRoot();
  const ownsDataRoot = !options.dataRootArg;
  const timings = {};
  const runId = `run-${Date.now().toString(36)}`;
  let stub = null;
  let fixtureRoot = '';
  let embeddingHostInstalled = false;
  let completed = false;

  try {
    if (options.dataRootArg) fs.mkdirSync(dataRoot, { recursive: true });
    if (options.mode === 'stub') {
      stub = await timed('stub_runner_install', () => Promise.resolve(installInstrumentedLocalEmbeddingStub({ device: options.device })), timings);
    } else if (options.mode === 'http-stub') {
      stub = await timed('http_stub_server_start', () => startInstrumentedEmbeddingServer({ dimensions: options.dimensions }), timings);
    } else {
      installEmbeddingHost();
      embeddingHostInstalled = true;
    }
    const config = buildConfig(options, stub);
    const support = getWikiVectorSupportStatus(config);
    if (!support.ok) throw new Error(`vector_support_unavailable:${support.reason || JSON.stringify(support.errors || [])}`);

    await timed('wiki_init', () => Promise.resolve(initWiki(dataRoot, config)), timings);
    const initialStats = wikiStats(dataRoot, config);
    const initialDiagnostics = await getWikiVectorDiagnostics(dataRoot, config);
    if (Number(initialStats.vectorPending || 0) > 0 || Number(initialDiagnostics.rowCount || 0) > 0) {
      throw new Error('benchmark_data_root_must_not_contain_pending_or_vector_rows');
    }

    const configuredBatchSize = vectorSyncBatchSizeFor(options.batchSize ? { batchSize: options.batchSize } : {}, config.wiki);
    console.log(JSON.stringify({
      type: 'setup',
      dataRoot,
      ownsDataRoot,
      dataRootRetained: !ownsDataRoot || options.keepData,
      mode: options.mode,
      fixture: options.fixture,
      docs: options.docs,
      chars: options.chars,
      requestedBatchSize: options.batchSize || null,
      configuredBatchSize,
      device: options.mode === 'http-stub' ? 'http-stub' : options.device,
      dimensions: config.wiki.embeddingDimensions,
      support
    }, null, 2));

    let fixtureResult;
    if (options.fixture === 'import') {
      const out = await timed('fixture_import', () => Promise.resolve(importFixture(dataRoot, config, options)), timings);
      fixtureRoot = out.fixtureRoot;
      fixtureResult = out.imported;
    } else {
      fixtureResult = await timed('fixture_create', () => Promise.resolve(createFixture(dataRoot, config, options, runId)), timings);
    }

    const before = await timed('stats_before', () => Promise.resolve(wikiStats(dataRoot, config)), timings);
    const queueTotal = Number(before.vectorPending || 0);
    if (queueTotal !== options.docs) throw new Error(`fixture_queue_count_mismatch:${options.docs}:${queueTotal}`);

    const stubBeforeDrain = stub ? stub.snapshot() : null;
    const hostBeforeDrain = typeof getEmbeddingHostTelemetry === 'function' ? getEmbeddingHostTelemetry(config) : null;
    const drainStartedAt = nowMs();
    const progress = createProgressRecorder(drainStartedAt);
    const drain = await timed('production_drain', () => retryVectorSyncQueue(dataRoot, {
      limit: queueTotal,
      batchSize: configuredBatchSize,
      progressTotal: queueTotal,
      onProgress: (row) => progress.record(row)
    }, config), timings);
    const drainMs = nowMs() - drainStartedAt;
    const stubAfterDrain = stub ? stub.snapshot() : null;
    const hostAfterDrain = typeof getEmbeddingHostTelemetry === 'function' ? getEmbeddingHostTelemetry(config) : null;

    const after = await timed('stats_after', () => Promise.resolve(wikiStats(dataRoot, config)), timings);
    const diagnostics = await timed('vector_diagnostics', () => getWikiVectorDiagnostics(dataRoot, config), timings);
    const chunkRows = Math.max(0, Number(diagnostics.rowCount || 0) - Number(initialDiagnostics.rowCount || 0));

    let searchRows = [];
    if (options.runSearch) {
      searchRows = await timed('semantic_search', () => searchWikiVectorDocs(
        dataRoot,
        'vector drain benchmark unique marker',
        { config, limit: Math.min(20, options.docs) }
      ), timings);
    }
    const stubAfterSearch = stub ? stub.snapshot() : null;
    const hostAfterSearch = typeof getEmbeddingHostTelemetry === 'function' ? getEmbeddingHostTelemetry(config) : null;
    const processed = Number(drain.processed || 0);
    const result = {
      ok: Boolean(drain.ok) && Number(after.vectorPending || 0) === 0,
      dataRoot,
      dataRootRetained: !ownsDataRoot || options.keepData,
      mode: options.mode,
      fixture: options.fixture,
      docs: options.docs,
      charsPerDoc: options.chars,
      inputChars: options.docs * options.chars,
      batchSize: configuredBatchSize,
      deviceRequested: options.mode === 'http-stub' ? 'http-stub' : options.device,
      runtimeDevice: String(diagnostics.embeddingRuntimeDevice || ''),
      deviceFallbackReason: String(diagnostics.embeddingDeviceFallbackReason || ''),
      fixtureResult,
      drain: {
        ok: Boolean(drain.ok),
        processed,
        failed: Number(drain.failed || 0),
        skipped: Number(drain.skipped || 0),
        remaining: Number(drain.remaining || 0),
        ms: rounded(drainMs, 2),
        docsPerSecond: perSecond(processed, drainMs),
        msPerDoc: rounded(drainMs / Math.max(1, processed), 2)
      },
      chunks: {
        rows: chunkRows,
        perDoc: rounded(chunkRows / Math.max(1, processed), 2),
        perSecond: perSecond(chunkRows, drainMs),
        msPerChunk: rounded(drainMs / Math.max(1, chunkRows), 2)
      },
      embedding: {
        provider: diagnostics.embeddingProvider || support.embeddingProvider,
        model: diagnostics.embeddingModel || support.embeddingModel,
        dimensions: diagnostics.embeddingDimensions || support.embeddingDimensions,
        drainStub: cloneStubDelta(stubBeforeDrain, stubAfterDrain),
        searchStub: cloneStubDelta(stubAfterDrain, stubAfterSearch),
        drainHost: cloneHostTelemetryDelta(hostBeforeDrain, hostAfterDrain),
        searchHost: cloneHostTelemetryDelta(hostAfterDrain, hostAfterSearch)
      },
      semanticSearch: {
        enabled: options.runSearch,
        rows: searchRows.length
      },
      vectorIndex: {
        rowCount: Number(diagnostics.rowCount || 0),
        vectorIndexReady: diagnostics.vectorIndexReady === true,
        docIdIndexReady: diagnostics.docIdIndexReady === true,
        indices: diagnostics.indices || []
      },
      queue: {
        before: queueTotal,
        after: Number(after.vectorPending || 0),
        failed: Number(after.vectorFailed || 0)
      },
      progress: progress.rows,
      stageTimings: summarizeTimings(timings)
    };
    completed = result.ok;
    console.log(JSON.stringify({ type: 'result', result }, null, 2));
    if (!result.ok) throw new Error(`benchmark_drain_failed:${JSON.stringify(drain.errors || [])}`);
  } finally {
    await closeWikiVectorDbs(dataRoot).catch(() => {});
    if (embeddingHostInstalled) await closeEmbeddingHost().catch(() => {});
    if (stub) await stub.close().catch(() => {});
    await closeLocalEmbeddingRuntimes().catch(() => {});
    closeAllAppDbs();
    if (fixtureRoot && fs.existsSync(fixtureRoot)) fs.rmSync(fixtureRoot, { recursive: true, force: true });
    if (ownsDataRoot && !options.keepData && fs.existsSync(dataRoot)) fs.rmSync(dataRoot, { recursive: true, force: true });
    if (completed && options.keepData) console.log(JSON.stringify({ type: 'data_root_kept', dataRoot }));
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
});
