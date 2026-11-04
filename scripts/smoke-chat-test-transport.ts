const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { defaultConfig } = require('../src/config');
const { closeAllAppDbs } = require('../src/sqliteDb');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-test-transport-'));
  const config = defaultConfig();
  config.upstream.baseUrl = '';
  config.rag.enabledDefault = false;
  const history = [];
  const server = startChatTestServer({ dataRoot, getRuntimeState: () => ({ appliedConfig: config }),
    historyStore: { appendMessage: row => history.push(row) }, onLog: () => {} });
  await server.ready;
  try {
    const content = '한글 원문과 😀 이모지';
    const body = Buffer.from(JSON.stringify({ model: 'local-mvp-model', stream: false,
      messages: [{ role: 'user', content }], metadata: { rag: { enabled: false } } }));
    for (const marker of ['한', '😀']) {
      const split = body.indexOf(Buffer.from(marker)) + 1;
      assert(split > 1);
      let received;
      const firstChunk = new Promise(resolve => { received = resolve; });
      server.once('request', request => request.once('data', received));
      const request = http.request({ hostname: '127.0.0.1', port: server.address().port, method: 'POST',
        path: '/v1/chat/completions', headers: { 'Content-Type': 'application/json' } });
      const response = once(request, 'response');
      request.write(body.subarray(0, split));
      await firstChunk;
      // Ensure the receiver consumes the incomplete code point before the rest.
      await new Promise(resolve => setImmediate(resolve));
      request.end(body.subarray(split));
      const [reply] = await response;
      for await (const _chunk of reply) { /* Drain the response. */ }
      assert.equal(reply.statusCode, 200);
      assert.equal(history.filter(row => row.role === 'user').at(-1)?.content, content,
        `UTF-8 text changed when ${marker} was split across transport chunks`);
    }
    console.log('SMOKE PASS: test transport preserves split Korean and emoji UTF-8 sequences');
  } finally {
    await server.closeAsync();
    closeAllAppDbs();
    assert.equal(path.dirname(path.resolve(dataRoot)), path.resolve(os.tmpdir()));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
