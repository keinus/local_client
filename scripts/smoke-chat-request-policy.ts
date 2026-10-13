/* eslint-disable no-console */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { resolveChatSourcePolicy, normalizeDesktopChatRequest } = require('../src/chatRequestPolicy');
const { startProviderServer } = require('../src/providerServer');
const { registerIpc, __test: ipcTest } = require('../src/ipc');

async function main() {
  const attachment = { kind: 'text', name: 'notes.txt', mime: 'text/plain', size: 12, textLength: 12 };
  const makeRequest = (enabled, attachments = []): any => ({
    model: 'local-mvp-model', stream: false,
    messages: [{ role: 'user', content: '자료를 요약해줘. Test notes.' }],
    metadata: { thread_id: 'policy-smoke', chat_context: { version: 1, source_mode: 'knowledge' }, rag: { enabled, doc_top_k: 20 }, attachments }
  });
  assert.deepEqual(resolveChatSourcePolicy({ ragEnabled: true, attachmentCount: 1 }), { mode: 'attachments', ragEnabled: false });
  assert.equal(resolveChatSourcePolicy({ ragEnabled: true }).mode, 'knowledge');
  assert.equal(resolveChatSourcePolicy({ ragEnabled: false }).mode, 'conversation');
  const original = makeRequest(true, [attachment]);
  const normalized = normalizeDesktopChatRequest(original);
  assert.equal(original.metadata.rag.enabled, true, 'normalization must not mutate the draft');
  assert.equal(normalized.metadata.rag.enabled, false);
  assert.equal(normalized.metadata.chat_context.source_mode, 'attachments');
  assert.deepEqual(normalizeDesktopChatRequest(normalized), normalized, 'IPC and provider normalization must be idempotent');
  const legacy = { metadata: { rag: { enabled: true }, attachments: [attachment] } };
  assert.equal(normalizeDesktopChatRequest(legacy), legacy, 'unversioned API clients retain their behavior');
  const agentic = { ...original, metadata: { ...original.metadata, agentic: { enabled: true } } };
  assert.equal(normalizeDesktopChatRequest(agentic), agentic, 'Agentic retains its contract');
  for (const [input, expected] of [[500, 50], [8.5, 8], [0, 25], ['invalid', 25]]) {
    const request = makeRequest(true);
    request.metadata.rag.doc_top_k = input;
    assert.equal(normalizeDesktopChatRequest(request).metadata.rag.doc_top_k, expected);
  }

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-policy-smoke-'));
  const upstreamBodies = [];
  const history = [];
  const upstream = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    upstreamBodies.push(JSON.parse(data));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'policy-test', choices: [{ message: { role: 'assistant', content: '자료 요약입니다.' }, finish_reason: 'stop' }] }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const config = {
    provider: { upstreamTimeoutMs: 5000, rateLimitRpm: 0 },
    rag: { enabledDefault: true, docTopKDefault: 20 },
    upstream: { baseUrl: `http://127.0.0.1:${upstream.address().port}/v1/chat/completions`, model: 'local-mvp-model' },
    wiki: {}
  };
  const provider = startProviderServer({
    host: '127.0.0.1', port: 0, providerKey: 'policy-smoke-key', dataRoot,
    onLog: () => {}, getRuntimeState: () => ({ appliedConfig: config, upstreamToken: '' }),
    historyStore: { appendMessage: (row) => history.push(row) }
  });
  await once(provider, 'listening');
  try {
    // A contradictory renderer request must not trigger retrieval of the user's
    // library. This exercises the actual HTTP route and persisted history.
    for (const request of [makeRequest(true, [attachment]), makeRequest(false)]) {
      const response = await fetch(`http://127.0.0.1:${provider.address().port}/v1/chat/completions`, {
        method: 'POST', headers: { Authorization: 'Bearer policy-smoke-key', 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: AbortSignal.timeout(10000)
      });
      assert.equal(response.status, 200, await response.text());
    }
    assert.equal(upstreamBodies.length, 2);
    assert.equal(history.length, 4);
    assert(history.every(row => row.ragEnabled === false));
    assert.equal(history[0].metadata.chat_context.source_mode, 'attachments');
    assert.equal(history[1].metadata.chat_context.source_mode, 'attachments');
    assert.equal(history[2].metadata.chat_context.source_mode, 'conversation');

    const handlers = new Map();
    registerIpc({
      runtimeState: { appliedConfig: config }, providerKey: 'policy-smoke-key', dataRoot, logFile: '', historyStore: {},
      ipcMainDelegate: { handle: (channel, handler) => handlers.set(channel, handler) }
    });
    const event = { senderFrame: { url: ipcTest.trustedRendererUrl() } };
    for (const request of [makeRequest(true, [attachment]), makeRequest(false)]) {
      const prepared = await handlers.get('provider:prepare-rag-chat')(event, request);
      assert.equal(prepared.skipped, true, 'IPC must skip retrieval for attachment and conversation requests');
      assert.deepEqual(prepared.messages, request.messages);
    }
    console.log(JSON.stringify({ ok: true, sourceModes: 3, providerRequests: 2, persistedMessages: history.length, ipcPreparation: 'passed' }));
  } finally {
    await new Promise(resolve => provider.close(resolve));
    await new Promise(resolve => upstream.close(resolve));
    assert(path.resolve(dataRoot).startsWith(path.join(path.resolve(os.tmpdir()), 'chat-policy-smoke-')), 'cleanup path must remain in the isolated temp directory');
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
