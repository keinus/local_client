const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildToolRequest, requestToolChat } = require('../src/agentic/openAiToolClient');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { AGENTIC_REQUEST_MAX_BYTES, estimateBudgetInputTokens } = require('../src/agentic/runtime/contextBudget');
const { isUpstreamInputTooLargeError } = require('../src/agentic/runtime/contextRecovery');
const { summarizeChunk } = require('../src/agentic/runtime/llmContextCompactor');

const limit = 1024 * 1024;
const provider = { baseUrl: 'https://byte-budget.invalid/v1', model: 'byte-budget-model', timeoutMs: 3000 };
const bytes = body => Buffer.byteLength(JSON.stringify(body), 'utf8');
const latestUser = '정확히 유지할 지시: generated.txt를 확인하고 계속 진행해. 😀';

function response(text = '완료') {
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } });
}

function nginx413() {
  return new Response('<html><h1>413 Request Entity Too Large</h1><hr>nginx</html>',
    { status: 413, headers: { 'Content-Type': 'text/html' } });
}

function agent(messages, events = []) {
  const runtime = new PrivateAgentRuntime({ onEvent: event => events.push(event) });
  runtime.systemMessage = { role: 'system', content: 'Preserve this system contract exactly.' };
  runtime.messages = messages;
  return runtime;
}

async function main() {
  assert.equal(AGENTIC_REQUEST_MAX_BYTES, limit);
  const sizes = [];
  const accept = async (_url, init) => {
    const size = Buffer.byteLength(init.body, 'utf8');
    assert(size <= limit, `oversized request reached the network: ${size}`);
    assert.equal(JSON.parse(init.body).stream, true);
    sizes.push(size);
    return response(String(JSON.parse(init.body).messages?.[0]?.content || '').startsWith('Compress agentic history')
      ? require('./fixtures/agentic-history').historyCheckpoint('Preserve the pending task.') : '완료');
  };
  const base = { runtime: provider, tools: [], toolChoice: 'none', strategy: 'native', fetchImpl: accept };

  // Measure the fully transformed JSON, not characters, message text or tokens.
  for (const strategy of ['native', 'json_fallback', 'qwen_xml_fallback']) {
    const options = { ...base, strategy,
      runtime: strategy === 'qwen_xml_fallback' ? { ...provider, model: 'qwen3.5-9b' } : provider,
      messages: [{ role: 'user', content: '' }] };
    const overhead = bytes(buildToolRequest(options).body);
    options.messages[0].content = 'x'.repeat(limit - overhead);
    assert.equal(bytes(buildToolRequest(options).body), limit);
    await requestToolChat(options);
    const sent = sizes.length;
    options.messages[0].content += 'x';
    await assert.rejects(requestToolChat(options), error => error.code === 'upstream_input_too_large' && error.bytes === limit + 1);
    assert.equal(sizes.length, sent, `${strategy}: reject before fetch`);
  }

  // A write_file history entry can exceed 1 MiB while fitting a 264k token window.
  const call = { id: 'call_write', type: 'function', function: { name: 'write_file',
    arguments: JSON.stringify({ path: 'generated.txt', content: '한'.repeat(400000) }) } };
  const history = [
    { role: 'user', content: latestUser },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: '{"ok":true,"path":"generated.txt"}' }
  ];
  const original = JSON.stringify(history);
  const events = [];
  const runtime = agent(history, events);
  const params = { ...base, runtime: { ...provider, contextWindowTokens: 264000 }, messages: history };
  const before = buildToolRequest(params).body;
  assert(bytes(before) > limit);
  assert(estimateBudgetInputTokens(before, params.runtime) < 264000 - 8192);
  await runtime.requestToolChatWithFallback({ ...params, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    assert(body.messages.some(message => message.content === latestUser));
    assert(body.messages.some(message => message.content === runtime.systemMessage.content));
    const retainedCall = body.messages.find(message => message.tool_calls)?.tool_calls[0];
    const retainedResult = body.messages.find(message => message.tool_call_id === call.id);
    assert(retainedCall && retainedResult, 'retain the latest call/result pair together');
    assert.equal(retainedCall.id, call.id);
    assert.equal(JSON.parse(retainedCall.function.arguments)._agentic_compressed, true);
    return accept(url, init);
  } }, 1);
  assert.equal(JSON.stringify(history), original, 'do not mutate the original full history');
  const compacted = events.find(event => event.type === 'context_compression' && event.output.phase === 'completed');
  assert.equal(compacted?.output.reason, 'upstream_body_preflight');
  assert(compacted.output.beforeRequestBytes > limit && compacted.output.afterRequestBytes < limit);
  assert.equal(compacted.output.budgetBytes, limit);

  // Persisted parent messages remain available with their original file payload.
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-request-bytes-'));
  const { createAgenticSession, appendAgenticMessage, listAgenticSessionMessages } = require('../src/agentic/sessionDb');
  const workspaceId = 'byte-budget-workspace';
  const sessionId = 'byte-budget-parent';
  createAgenticSession(dataRoot, { id: sessionId, workspaceId, model: provider.model });
  for (const message of history) appendAgenticMessage(dataRoot, sessionId, message);
  const persisted = new PrivateAgentRuntime({ dataRoot, sessionId, runtime: provider, workspaceContext: { workspaceId } });
  persisted.systemMessage = { role: 'system', content: 'Continue with the saved workspace.' };
  persisted.messages = listAgenticSessionMessages(dataRoot, sessionId);
  persisted.persistedIncrementally = true;
  await persisted.requestToolChatWithFallback(base, 1);
  assert.equal(persisted.sessionId, sessionId);
  const archived = listAgenticSessionMessages(dataRoot, sessionId);
  assert.equal(archived.find(message => message.tool_calls)?.tool_calls[0].function.arguments, call.function.arguments);
  assert(listAgenticSessionMessages(dataRoot, persisted.sessionId).some(message => message.content === latestUser));

  // Unknown model capacity still enforces bytes, including JSON escape expansion.
  const unknownEvents = [];
  const unknown = agent([
    { role: 'user', content: 'old request' },
    { role: 'assistant', content: 'prefix' + '\n'.repeat(550000) + 'suffix' },
    { role: 'user', content: latestUser }
  ], unknownEvents);
  await unknown.requestToolChatWithFallback(base, 1);
  assert(unknownEvents.some(event => event.output?.reason === 'upstream_body_preflight' && event.output.phase === 'completed'));
  const under = agent([{ role: 'user', content: 'x'.repeat(120000) }]);
  await under.requestToolChatWithFallback({ ...base, runtime: { ...provider, maxBodyBytes: 32768 } }, 1);
  assert.equal(under.compressionCount, 0, 'do not restore the old small RAG byte cap for Agentic');

  // HTML 413 enters bounded capacity recovery, without a provider/protocol retry.
  assert(isUpstreamInputTooLargeError({ status: 413, code: 'http_413', responseBody: 'nginx' }));
  assert(!isUpstreamInputTooLargeError({ status: 503, code: 'http_503' }));
  const proxyEvents = [];
  const proxy = agent([
    { role: 'user', content: 'old request' },
    { role: 'assistant', content: 'old context '.repeat(30000) },
    { role: 'user', content: latestUser }
  ], proxyEvents);
  let proxyRequests = 0;
  await proxy.requestToolChatWithFallback({ ...base,
    runtime: { ...provider, fallbacks: [{ baseUrl: 'https://must-not-run.invalid/v1', model: 'backup' }] },
    fetchImpl: async (url, init) => {
      assert(!url.includes('must-not-run'));
      assert(Buffer.byteLength(init.body, 'utf8') <= limit);
      proxyRequests += 1;
      if (proxyRequests === 1) return nginx413();
      assert(JSON.parse(init.body).messages.some(message => message.content === latestUser));
      return response();
    }
  }, 1);
  assert.equal(proxyRequests, 2);
  assert(proxyEvents.some(event => event.type === 'context_compression' && event.output.phase === 'completed'));
  assert(!proxyEvents.some(event => event.type === 'provider_fallback'));

  // Every provider candidate and protocol fallback still passes the wire guard.
  const fallback = agent([{ role: 'user', content: latestUser }]);
  let fallbackSent = 0;
  await assert.rejects(fallback.requestToolChatWithFallback({ ...base,
    runtime: { ...provider, fallbacks: [{ baseUrl: provider.baseUrl, model: 'f'.repeat(limit) }] },
    fetchImpl: async (_url, init) => {
      fallbackSent += 1;
      assert(Buffer.byteLength(init.body, 'utf8') <= limit);
      return new Response('unavailable', { status: 503 });
    }
  }, 1), error => error.code === 'upstream_input_too_large_after_history_reset');
  assert.equal(fallbackSent, 1, 'oversized fallback model metadata must never be sent');

  // Required input/schema cannot be silently clipped or repeatedly sent to nginx.
  for (const kind of ['user', 'system', 'schema']) {
    const current = kind === 'user' ? '한'.repeat(400000) : latestUser;
    const blocked = agent([{ role: 'user', content: current }]);
    if (kind === 'system') blocked.systemMessage.content = 's'.repeat(limit);
    let sent = 0;
    await assert.rejects(blocked.requestToolChatWithFallback({ ...base,
      tools: kind === 'schema' ? [{ type: 'function', function: { name: 'large_schema', description: 's'.repeat(limit),
        parameters: { type: 'object', properties: {} } } }] : [],
      toolChoice: kind === 'schema' ? 'auto' : 'none',
      fetchImpl: async () => { sent += 1; return response(); }
    }, 1), error => error.code === 'upstream_input_too_large_after_history_reset' && error.retryable === false);
    assert.equal(sent, 0, `${kind}: no oversized HTTP request`);
    assert(blocked.messages.some(message => message.content === current), `${kind}: keep exact latest user`);
  }

  // Compaction itself is a model request: split before sending an oversized chunk.
  const summaryStart = sizes.length;
  const summary = await summarizeChunk('\u0000'.repeat(190000), { ...base, fetchImpl: accept });
  assert(summary.length > 0 && sizes.length - summaryStart > 1);
  let summaryRequests = 0;
  await summarizeChunk('history '.repeat(1000), { ...base, fetchImpl: async (url, init) => {
    summaryRequests += 1;
    return summaryRequests === 1 ? nginx413() : accept(url, init);
  } });
  assert.equal(summaryRequests, 3, 'split a summary chunk after an HTML 413');

  console.log(JSON.stringify({ ok: true, limitBytes: limit, requestCount: sizes.length,
    largestRequestBytes: Math.max(...sizes), beforeWriteHistoryBytes: bytes(before),
    afterWriteHistoryBytes: compacted.output.afterRequestBytes, proxyRequests, summaryRequests }));
}

main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
