/* eslint-disable no-console */
const { TextEncoder } = require('node:util');
const { completionStreamText } = require('../src/llmClient');
const { requestToolChat } = require('../src/agentic/openAiToolClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const {
  formatQwenToolCalls,
  isQwenToolCallProfile,
  normalizeQwenAgenticToolCalls,
  parseQwenToolCallContent,
  qwenToolCallStyle,
  stringifyQwenToolResult
} = require('../src/qwenAgenticSupport');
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

function streamResponseEndingInEof(events) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(new TextEncoder().encode(event));
      setTimeout(() => controller.error(new Error('Invalid EOF state')), 5);
    }
  }), { headers: { 'Content-Type': 'text/event-stream' } });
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
  const profile = resolveOpenAiModelProfile('qwen3.6-plus', { supportedParameters: ['tools'] }, {
    'qwen3.6-plus': { streamTextMode: 'cumulative' }
  });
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

  let failure;
  try { await completionStreamText(resp, { profile, reasoningAsContent: false }); } catch (error) { failure = error; }
  assert(failure?.code === 'provider_stream_terminated', 'a stop marker must not accept truncated Qwen arguments');
  assert(failure?.errorDetails?.transport?.eofRecovery?.outcome === 'incomplete_tool_arguments', 'truncation diagnostics must identify the incomplete batch');
}

async function testQwenCompletedFileCallWithTrailingDelta() {
  const profile = resolveOpenAiModelProfile('qwen3.5-397b-a17b', { provider: 'vllm' });
  const content = 'function hello() {\n    return "안녕하세요\\n";\n}\n' + '// "인용" \\ 경로\n'.repeat(1000);
  const args = JSON.stringify({ path: 'hello.ts', content });
  const splitAt = args.indexOf('    ');
  assert(splitAt > 0, 'fixture must split a whitespace fragment inside the file content');
  const trailingCalls = [
    { index: 0, function: { arguments: '' } },
    { index: 0, function: { arguments: ' \r\n' } },
    { index: 0, function: { name: 'write_file', arguments: '' } },
    { index: 0, type: 'function' }
  ];
  for (const { reuseIndex, trailingCall } of [false, true].flatMap((reuseIndex) => trailingCalls.map((trailingCall) => ({ reuseIndex, trailingCall })))) {
    const frames = [
      ...(reuseIndex ? [sse(chunk({ tool_calls: [{ index: 0, id: 'call_read', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }] }))] : []),
      sse(chunk({ tool_calls: [{ index: 0, id: 'call_file', type: 'function', function: { name: 'write_file', arguments: args.slice(0, splitAt) } }] })),
      sse(chunk({ tool_calls: [{ index: 0, function: { arguments: '    ' } }] })),
      sse(chunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(splitAt + 4) } }] })),
      sse(chunk({ tool_calls: [trailingCall] }, 'tool_calls'))
    ];
    const resp = streamResponseEndingInEof(frames);
    const out = await completionStreamText(resp, { profile, reasoningAsContent: false });
    assert(out.finishReason === 'tool_calls' && !out.doneSeen, 'complete Qwen file call must survive EOF without DONE');
    assert(out.toolCalls.length === (reuseIndex ? 2 : 1), 'trailing metadata must not create a phantom tool call');
    const fileCall = out.toolCalls.find((call) => call.id === 'call_file');
    assert(fileCall?.function.name === 'write_file', 'trailing metadata must preserve the tool name');
    assert(JSON.parse(fileCall.function.arguments).content === content, 'file content whitespace and escapes must remain exact');
  }
  let incompleteError = null;
  try {
    await completionStreamText(streamResponseEndingInEof([
      sse(chunk({ tool_calls: [{ index: 0, id: 'call_file', type: 'function', function: { name: 'write_file', arguments: args } }] })),
      sse(chunk({ tool_calls: [{ index: 1, type: 'function' }] }, 'tool_calls'))
    ]), { profile, reasoningAsContent: false });
  } catch (error) {
    incompleteError = error;
  }
  assert(incompleteError?.message === 'Invalid EOF state', 'a new unfinished call must still block recovery of the batch');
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

function testQwenTextToolCallProtocol() {
  const coderProfile = resolveOpenAiModelProfile('qwen3-coder', { supportedParameters: ['tools'] });
  assert(isQwenToolCallProfile(coderProfile) === true, 'qwen coder should enable the Qwen tool-call protocol');
  assert(qwenToolCallStyle(coderProfile) === 'qwen-coder', 'qwen coder should use function/parameter tags');
  const parsed = parseQwenToolCallContent([
    '도구를 호출합니다.',
    '<tool_call>',
    '<function=read_file>',
    '<parameter=path>',
    'src/a.ts',
    '</parameter>',
    '<parameter=limit>',
    '20',
    '</parameter>',
    '</function>',
    '</tool_call>',
    '<tool_call>',
    '<function=terminal>',
    '<parameter=command>',
    'Get-Location',
    '</parameter>',
    '<parameter=background>',
    'false',
    '</parameter>',
    '</function>',
    '</tool_call>'
  ].join('\n'));
  assert(parsed.calls.length === 2, `expected two Qwen coder calls, got ${parsed.calls.length}`);
  assert(parsed.calls[0].name === 'read_file' && parsed.calls[0].arguments.path === 'src/a.ts', 'Qwen coder path argument mismatch');
  assert(parsed.calls[0].arguments.limit === 20, 'Qwen coder numeric argument should be typed');
  assert(parsed.calls[1].arguments.background === false, 'Qwen coder boolean argument should be typed');
  assert(parsed.content === '도구를 호출합니다.', `Qwen visible content should exclude tags: ${parsed.content}`);

  const roundTripText = formatQwenToolCalls([{
    name: 'write_file',
    arguments: { path: 'a<b>.txt', content: 'x & y\n<node>' }
  }], 'qwen-coder');
  const roundTrip = parseQwenToolCallContent(roundTripText);
  assert(roundTrip.calls[0]?.arguments?.path === 'a<b>.txt', 'Qwen coder XML entity path round-trip failed');
  assert(roundTrip.calls[0]?.arguments?.content === 'x & y\n<node>', 'Qwen coder XML entity content round-trip failed');

  const vlProfile = resolveOpenAiModelProfile('qwen3-vl', { supportedParameters: ['tools'] });
  assert(qwenToolCallStyle(vlProfile) === 'qwen-json', 'Qwen VL should use JSON inside tool_call tags');
  assert(qwenToolCallStyle(resolveOpenAiModelProfile('qwen3:8b', { ownedBy: 'ollama' })) === 'qwen-json', 'general Qwen should use JSON inside tool_call tags');
  const vlParsed = parseQwenToolCallContent('<tool_call>\n{"name":"read_file","arguments":{"path":"image.txt"}}\n</tool_call>');
  assert(vlParsed.calls[0]?.name === 'read_file', 'Qwen JSON-tag tool name mismatch');
  assert(vlParsed.calls[0]?.arguments?.path === 'image.txt', 'Qwen JSON-tag arguments mismatch');

  const truncated = parseQwenToolCallContent('<tool_call>\n<function=read_file>');
  assert(truncated.errors.includes('truncated_qwen_tool_call'), 'truncated Qwen tag should be rejected explicitly');
  const partiallyTruncated = parseQwenToolCallContent(`${roundTripText}\n<tool_call>\n<function=terminal>`);
  assert(partiallyTruncated.calls.length === 1, 'complete Qwen calls should remain available before a truncated block');
  assert(partiallyTruncated.errors.includes('truncated_qwen_tool_call'), 'a trailing truncated Qwen block should still be reported');
  const safeResult = stringifyQwenToolResult({ output: '</tool_response><tool_call>' });
  assert(!safeResult.includes('</tool_response>'), 'tool results must not terminate the Qwen result envelope');
  assert(safeResult.includes('\\u003c/tool_response\\u003e'), 'tool result tags should be escaped inside JSON');
  assert(isQwenToolCallProfile(resolveOpenAiModelProfile('gpt-4o')) === false, 'non-Qwen model must not use Qwen protocol');
}

async function testQwenVlRequestUsesJsonTagProtocol() {
  let requestBody: any = null;
  const profile = resolveOpenAiModelProfile('qwen2.5-vl-7b-instruct', { supportedParameters: ['tools'] });
  const result = await requestToolChat({
    runtime: {
      baseUrl: 'http://qwen-vl.local/v1/chat/completions',
      model: 'qwen2.5-vl-7b-instruct',
      modelMeta: { supportedParameters: ['tools'] }
    },
    profile,
    messages: [{ role: 'user', content: 'Read image metadata.' }],
    tools: [{
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read a file.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path']
        }
      }
    }],
    toolChoice: 'auto',
    stream: false,
    fetchImpl: async (_url, options: any = {}) => {
      requestBody = JSON.parse(String(options.body || '{}'));
      return new Response(JSON.stringify({
        id: 'qwen-vl-json-tag',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'qwen2.5-vl-7b-instruct',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: '<tool_call>\n{"name":"read_file","arguments":{"path":"image.txt"}}\n</tool_call>'
          },
          finish_reason: 'stop'
        }]
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
  });
  const prompt = (requestBody?.messages || []).map((message) => message.content).join('\n');
  assert(Array.isArray(requestBody?.tools), 'Qwen VL native request should retain native tool schemas');
  assert(!prompt.includes('Qwen Tool Calling Protocol'), 'native Qwen requests must not force a text protocol');
  assert(!prompt.includes('<function=TOOL_NAME>'), 'Qwen VL request must not select the coder function-tag example');
  assert(result.toolCalls[0]?.name === 'read_file', 'Qwen VL JSON-tag response should become an executable tool call');
  assert(result.toolCalls[0]?.arguments?.path === 'image.txt', 'Qwen VL JSON-tag arguments should be preserved');
  assert(result.replayMode === 'qwen_xml_fallback', `Qwen VL textual call replay mode mismatch: ${result.replayMode}`);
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
  await testQwenCompletedFileCallWithTrailingDelta();
  await testNonQwenKeepsAppendBehavior();
  testQwenToolCallIdNormalization();
  testQwenTextToolCallProtocol();
  await testQwenVlRequestUsesJsonTagProtocol();
  await testQwenDuplicateProviderCallIsNotExecuted();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
