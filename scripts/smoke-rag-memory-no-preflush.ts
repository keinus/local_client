/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { startProviderServer } = require('../src/providerServer');
const { createRuntimeState } = require('../src/runtimeState');
const { createHistoryStore } = require('../src/historyStore');
const { closeAllAppDbs, initializeAppDb } = require('../src/sqliteDb');
const { createWikiDoc, initWiki, rebuildWikiSearchIndex } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function waitForListening(server) {
  return new Promise((resolve, reject) => {
    if (server.listening) {
      resolve(server.address());
      return;
    }
    server.once('listening', () => resolve(server.address()));
    server.once('error', reject);
  });
}

function closeServer(server) {
  return new Promise<void>((resolve) => {
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

function postJson(url, payload, providerKey) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${providerKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function decodeRagTrace(value) {
  if (!value) return {};
  return JSON.parse(Buffer.from(String(value), 'base64').toString('utf8'));
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-memory-coerced-file-'));
  const dbPath = path.join(dataRoot, 'llm_wiki.sqlite');
  const providerKey = 'smoke-provider-key';
  const config = {
    provider: {
      listenHost: '127.0.0.1',
      port: 0,
      requestBodyMaxBytes: 1024 * 1024,
      upstreamTimeoutMs: 10000,
      rateLimitRpm: 0
    },
    upstream: {
      baseUrl: '',
      token: '',
      model: 'smoke-model',
      profileId: 'default',
      modelOverrides: {}
    },
    rag: {
      enabledDefault: true,
      docTopKDefault: 5,
      contextMaxCharsTotal: 4000,
      contextDocsMaxChars: 3000
    },
    wiki: {
      databaseFile: 'llm_wiki.sqlite',
      databaseMode: 'memory',
      searchSyncMode: 'manual',
      semanticSearchEnabled: false,
      annEnabled: false,
      embeddingProvider: 'disabled',
      queryMaxPages: 8,
      bm25Limit: 20
    }
  };
  let server;
  try {
    initializeAppDb(dataRoot, config);
    initWiki(dataRoot, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/memory-coerced-file-rag.md',
      title: 'Memory Coerced File RAG',
      summary: 'memory-coerced-file-marker should be retrievable from file SQLite.',
      bodyMarkdown: '# Memory Coerced File RAG\n\nmemory-coerced-file-marker is persisted through file-backed SQLite.'
    }, config);
    const projection = await rebuildWikiSearchIndex(dataRoot, { reason: 'smoke_rag_memory_no_preflush' }, config);
    assert(projection.ok, `LanceDB search projection failed: ${JSON.stringify(projection.warnings || [])}`);
    assert(fs.existsSync(dbPath), 'memory sqlite request should still create a file-backed sqlite database');

    const runtimeState = createRuntimeState(dataRoot, config);
    const historyStore = createHistoryStore(dataRoot, config);
    server = startProviderServer({
      host: '127.0.0.1',
      port: 0,
      providerKey,
      getRuntimeState: () => runtimeState,
      onLog: () => {},
      historyStore,
      dataRoot
    });
    const address: any = await waitForListening(server);
    const response: any = await postJson(`http://127.0.0.1:${address.port}/v1/chat/completions`, {
      model: 'smoke-model',
      messages: [{ role: 'user', content: 'Find memory-coerced-file-marker.' }],
      metadata: {
        thread_id: 'smoke-memory-coerced-file',
        client_request_id: 'smoke-memory-coerced-file-1',
        rag: { enabled: true }
      }
    }, providerKey);
    assert(response.status === 200, `chat request failed: ${response.status} ${response.body}`);
    const trace = decodeRagTrace(response.headers['x-rag-trace']);
    const included = Array.isArray(trace.included_hits) ? trace.included_hits : [];
    assert(
      included.some((hit) => String(hit.source_uri || '').includes('wiki/concepts/memory-coerced-file-rag.md')),
      `RAG should retrieve the file-backed wiki doc: ${JSON.stringify(included)}`
    );
    assert(trace.timings?.search_backend === 'lance_hybrid', `RAG should use LanceDB search, got ${trace.timings?.search_backend}`);
    assert(trace.timings?.search_hydrate_ms == null, 'RAG trace should not report a SQLite hydrate phase');

    await closeServer(server);
    server = null;
    closeAllAppDbs();
    assert(fs.existsSync(dbPath), 'file-backed sqlite database should remain after shutdown');
    console.log(JSON.stringify({ ok: true, dbPath, searchBackend: trace.timings?.search_backend }));
  } finally {
    if (server) await closeServer(server);
    closeAllAppDbs();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
