const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createChatService } = require('../src/chatService');
const { defaultConfig, saveRuntimeConfig, loadRuntimeConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { createHistoryStore } = require('../src/historyStore');
const { registerIpc, __test: ipcTest } = require('../src/ipc');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-in-process-'));
  ensureDataLayout(dataRoot);
  const config = defaultConfig();
  config.upstream.baseUrl = '';
  config.rag.enabledDefault = false;
  const history = createHistoryStore(dataRoot, config);
  const originalListen = net.Server.prototype.listen;
  let service;
  try {
    // A legacy installation must neither open its old port nor retain API settings.
    const legacy: any = { ...config, provider: { listenHost: '0.0.0.0', port: 17373, upstreamTimeoutMs: 120000, upstreamTimeoutVersion: 2 },
      apiPaths: { ...config.apiPaths, providerChatCompletionsPath: '/custom/chat', providerWikiDocsPath: '/custom/wiki' } };
    delete legacy.upstream.timeoutMs;
    saveRuntimeConfig(dataRoot, legacy);
    const migrated = loadRuntimeConfig(dataRoot);
    assert.equal(migrated.upstream.timeoutMs, 120000);
    assert(!('provider' in migrated));
    assert(Object.keys(migrated.apiPaths).every(key => key.startsWith('upstream')));
    assert(!('provider' in JSON.parse(fs.readFileSync(path.join(dataRoot, 'app-config.json'), 'utf8'))));
    net.Server.prototype.listen = function () { throw new Error('unexpected_network_listener'); };
    let startupWorkers = 0;
    const countWorker = () => { startupWorkers += 1; };
    process.on('worker', countWorker);
    try {
      service = createChatService({ dataRoot, getRuntimeState: () => ({ appliedConfig: config }), onLog: () => {},
        historyStore: history });
      await new Promise<void>((resolve) => setImmediate(resolve));
    } finally {
      process.off('worker', countWorker);
    }
    assert.equal(startupWorkers, 0, 'creating a chat service must not start an idle retrieval worker');
    assert.equal(service.listen, undefined);
    const body = { model: 'local-mvp-model', messages: [{ role: 'user', content: 'hello' }], metadata: { rag: { enabled: false } } };
    const json = await service.request({ ...body, stream: false });
    assert.equal(json.status, 200);
    assert((await json.json()).choices[0].message.content);
    const stream = await service.request({ ...body, stream: true });
    assert.match(await stream.text(), /data: \[DONE\]/);
    assert.equal(history.listRecentMessages('default').length, 4, 'JSON and streaming requests must persist one user/assistant pair each');
    const handlers = new Map();
    registerIpc({ runtimeState: { appliedConfig: config }, dataRoot, logFile: '', historyStore: history, chatService: service,
      ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) } });
    const included = Array.from({ length: 21 }, (_, index) => ({
      citation_id: `D${index + 1}`, source_uri: `wiki:doc-${index + 1}.md`, wiki_doc_id: `id-${index + 1}`, wiki_revision: 4,
      packed_excerpt: `Matched chunk:\n로컬 근거 ${index + 1}`
    }));
    for (const stream of [false, true]) {
      const threadId = `citation-${stream}`;
      const events = [];
      const event = { senderFrame: { url: ipcTest.trustedRendererUrl() }, sender: { send: (_channel, data) => events.push(data) } };
      const prepared = { ...body, stream, streamRequestId: threadId,
        messages: [{ role: 'system', content: included.map(hit => `[${hit.citation_id}] source=${hit.source_uri}\n${hit.packed_excerpt}`).join('\n\n') }, ...body.messages],
        metadata: { thread_id: threadId, rag: { enabled: true, applied: true }, rag_trace: { included_count: included.length, included_hits: included } } };
      const result = await handlers.get('provider:test-chat')(event, prepared);
      assert.equal(result.status, 200);
      assert.deepEqual(result.ragTrace.included_hits, included, 'IPC must deliver every answer-time excerpt');
      if (stream) assert.deepEqual(events.find(e => e.ragTrace)?.ragTrace.included_hits, included, 'pending stream citations must use the same excerpts');
      const stored = await handlers.get('history:list')(event, { threadId });
      assert.deepEqual(stored.find(row => row.role === 'assistant')?.metadata_json.rag_trace.included_hits, included);
    }
    const invalid = await service.request({ ...body, messages: [] });
    assert.equal(invalid.status, 400);
    const controller = new AbortController();
    controller.abort('user_cancel');
    await assert.rejects(service.request(body, { signal: controller.signal }), { name: 'AbortError' });
    await service.closeAsync();
    await assert.rejects(service.request(body), /chat_service_closed/);
    for (const file of ['src/providerServer.ts', 'src/provider/routes/restRoutes.ts', 'scripts/read-provider-key.ts']) {
      assert(!fs.existsSync(path.resolve(__dirname, '..', '..', file)), `${file} must be removed`);
    }
    const pkg = require('../../package.json');
    assert(pkg.build.files.includes('!build/scripts/**'), 'development scripts must not ship in the app');
    const main = fs.readFileSync(path.resolve(__dirname, '..', '..', 'main.ts'), 'utf8');
    assert(!/startProviderServer|loadOrCreateProviderKey|providerKey/.test(main));
    console.log(JSON.stringify({ ok: true, listener: 'none', chat: ['json', 'stream', 'validation', 'cancel', 'shutdown'], migration: 'passed' }));
  } finally {
    net.Server.prototype.listen = originalListen;
    await service?.closeAsync();
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(dataRoot)), path.resolve(os.tmpdir()));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(err => { console.error(`SMOKE FAIL: ${err.stack || err.message}`); process.exitCode = 1; });
