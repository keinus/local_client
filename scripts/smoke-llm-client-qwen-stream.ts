/* eslint-disable no-console */
const { TextEncoder } = require('node:util');
const { completionStreamText } = require('../src/llmClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { normalizeQwenAgenticToolCalls } = require('../src/qwenAgenticSupport');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sse(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function streamResponse(events) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(event));
      controller.close();
    }
  });
  return new Response(body, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  });
}

function chunk(delta, finishReason = null) {
  return {
    id: `chunk-${Math.random().toString(36).slice(2)}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'qwen3.6-plus',
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  };
}

async function testQwenCumulativeAndToolParsing() {
  const profile = resolveOpenAiModelProfile('qwen3.6-plus', { supportedParameters: ['tools'] });
  const deltas = [];
  const resp = streamResponse([
    sse(chunk({ reasoning_content: 'Think' })),
    sse(chunk({ content: 'Hello' })),
    sse(chunk({ reasoning_content: 'Think carefully' })),
    sse(chunk({ content: 'Hello world' })),
    sse(chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'read_file', arguments: '{"path"' } }] })),
    sse(chunk({ tool_calls: [{ index: 0, function: { arguments: ':"a.ts"}' } }] })),
    sse(chunk({ tool_calls: [{ index: 0, id: 'call_b', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.ts"}' } }] })),
    sse(chunk({}, 'tool_calls')),
    'data: [DONE]\n\n'
  ]);

  const out = await completionStreamText(resp, {
    profile,
    reasoningAsContent: false,
    onDelta: (delta) => deltas.push(delta)
  });

  assert(out.content === 'Hello world', `qwen cumulative content mismatch: ${out.content}`);
  assert(out.reasoningContent === 'Think carefully', `qwen cumulative reasoning mismatch: ${out.reasoningContent}`);
  assert(out.finishReason === 'tool_calls', `qwen finish reason mismatch: ${out.finishReason}`);
  assert(out.toolCalls.length === 2, `expected two qwen tool calls, got ${out.toolCalls.length}`);
  assert(JSON.parse(out.toolCalls[0].function.arguments).path === 'a.ts', 'first qwen tool args mismatch');
  assert(JSON.parse(out.toolCalls[1].function.arguments).path === 'b.ts', 'second qwen tool args mismatch');
  assert(deltas.some((delta) => delta.delta === ' world'), 'qwen content suffix delta was not emitted');
  assert(deltas.some((delta) => delta.reasoning === ' carefully'), 'qwen reasoning suffix delta was not emitted');
}

async function testQwenTruncatedToolCall() {
  const profile = resolveOpenAiModelProfile('qwen3.5-plus', { supportedParameters: ['tools'] });
  const resp = streamResponse([
    sse(chunk({ tool_calls: [{ index: 0, id: 'call_trunc', type: 'function', function: { name: 'read_file', arguments: '{"path":"unfinished' } }] }, 'stop')),
    'data: [DONE]\n\n'
  ]);

  const out = await completionStreamText(resp, { profile, reasoningAsContent: false });
  assert(out.finishReason === 'length', `truncated qwen tool call should force length finish, got ${out.finishReason}`);
}

async function testNonQwenKeepsAppendBehavior() {
  const profile = resolveOpenAiModelProfile('gpt-4o');
  const resp = streamResponse([
    sse(chunk({ content: 'Hi' })),
    sse(chunk({ content: 'Hi there' }, 'stop')),
    'data: [DONE]\n\n'
  ]);

  const out = await completionStreamText(resp, { profile, reasoningAsContent: false });
  assert(out.content === 'HiHi there', `non-qwen should keep append behavior, got ${out.content}`);
}

function testQwenToolCallIdNormalization() {
  const normalized = normalizeQwenAgenticToolCalls([
    {
      id: 'call_1',
      name: 'read_file',
      arguments: { path: 'b.ts' },
      raw: { id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.ts"}' } }
    },
    {
      id: 'call_1',
      name: 'read_file',
      arguments: { path: 'b.ts' },
      raw: { id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.ts"}' } }
    }
  ], [
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }]
    },
    { role: 'tool', tool_call_id: 'call_1', name: 'read_file', content: '{}' }
  ]);

  assert(normalized.length === 1, `same-turn duplicate qwen tool id should be dropped, got ${normalized.length}`);
  assert(normalized[0].id === 'call_1__qwen_dup_2', `cross-turn duplicate id should be suffixed, got ${normalized[0].id}`);
  assert(normalized[0].providerToolCallId === 'call_1', 'provider tool call id should be preserved outside raw wire payload');
  assert(normalized[0].raw.id === 'call_1__qwen_dup_2', 'raw wire id should use normalized id');
}

async function testQwenDuplicateProviderCallIsNotExecuted() {
  const runtime = new PrivateAgentRuntime({});
  runtime.handledQwenProviderToolCallIds = new Set(['call_1']);
  const result = await runtime.executeToolCalls([
    {
      id: 'call_1__qwen_dup_2',
      name: 'read_file',
      arguments: { path: 'b.ts' },
      providerToolCallId: 'call_1'
    }
  ], 1, 'native');

  assert(result.repeatedBlocked === 1, `duplicate provider id should be blocked, got ${result.repeatedBlocked}`);
  const event = runtime.events.find((row) => row.type === 'tool_result');
  assert(event?.output?.duplicateProviderToolCallSkipped === true, 'duplicate provider id should emit skipped tool result');
  assert(runtime.messages[0]?.role === 'tool', 'duplicate provider id should still close the tool call with a tool message');
  assert(runtime.messages[0]?.tool_call_id === 'call_1__qwen_dup_2', 'duplicate provider id tool result should use normalized call id');
}

async function main() {
  await testQwenCumulativeAndToolParsing();
  await testQwenTruncatedToolCall();
  await testNonQwenKeepsAppendBehavior();
  testQwenToolCallIdNormalization();
  await testQwenDuplicateProviderCallIsNotExecuted();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
