const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createChatService } = require('../src/chatService');
const { defaultConfig, saveRuntimeConfig, loadRuntimeConfig } = require('../src/config');
const { ensureDataLayout } = require('../src/paths');
const { closeAllAppDbs } = require('../src/sqliteDb');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-in-process-'));
  ensureDataLayout(dataRoot);
  const config = defaultConfig();
  config.upstream.baseUrl = '';
  config.rag.enabledDefault = false;
  const history = [];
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
    service = createChatService({ dataRoot, getRuntimeState: () => ({ appliedConfig: config }), onLog: () => {},
      historyStore: { appendMessage: row => history.push(row) } });
    assert.equal(service.listen, undefined);
    const body = { model: 'local-mvp-model', messages: [{ role: 'user', content: 'hello' }], metadata: { rag: { enabled: false } } };
    const json = await service.request({ ...body, stream: false });
    assert.equal(json.status, 200);
    assert((await json.json()).choices[0].message.content);
    const stream = await service.request({ ...body, stream: true });
    assert.match(await stream.text(), /data: \[DONE\]/);
    assert.equal(history.length, 4, 'JSON and streaming requests must persist one user/assistant pair each');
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
    assert(pkg.build.files.includes('!build/scripts/chat-test-server.js'), 'test HTTP fixture must not ship in the app');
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
