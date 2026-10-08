/* eslint-disable no-console */
const {
  normalizeAgenticTransportResponse,
  classifyAgenticTransportError
} = require('../src/agentic/runtime/transport');
const { requestToolChat } = require('../src/agentic/openAiToolClient');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function completionPayload(content) {
  return {
    id: `chatcmpl-agentic-transport-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'qwen3-coder',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ]
  };
}

async function assertGatewayTimeoutPreservesProtocol() {
  const calls = [];
  const fetchImpl = async (url, options: any = {}) => {
    const body = JSON.parse(String(options.body || '{}'));
    calls.push(body);
    if (calls.length === 1) {
      assert(Array.isArray(body.tools) && body.tools.length === 1, 'first request should use native tools');
      assert(body.stream === true, 'first request should stream native tool-call attempt');
      return new Response('<html><h1>504 Gateway Time-out</h1><center>nginx</center></html>', {
        status: 504,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }
    assert(!Array.isArray(body.tools), 'fallback request must not send native tools');
    assert(body.stream === true, 'fallback request should remain streaming');
    const messageText = Array.isArray(body.messages) ? body.messages.map((message) => message.content).join('\n') : '';
    assert(messageText.includes('# Qwen Tool Calling Protocol'), 'gateway fallback should use the Qwen protocol');
    assert(!messageText.includes('return exactly one raw JSON object'), 'gateway fallback should not use generic JSON for Qwen');
    return new Response(JSON.stringify(completionPayload('Recovered after gateway timeout.')), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };
  const result = await requestToolChat({
    runtime: {
      baseUrl: 'http://127.0.0.1:1/v1/chat/completions',
      model: 'qwen3-coder',
      modelMeta: {
        supportedParameters: ['tools', 'temperature']
      },
      timeoutMs: 5000
    },
    messages: [{ role: 'user', content: 'Use a tool, then answer.' }],
    tools: [
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a file.',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
            additionalProperties: false
          }
        }
      }
    ],
    toolChoice: 'auto',
    fetchImpl,
    stream: true
  }).then(() => null, (error) => error);
  assert(calls.length === 1, `504 must return to same-mode transport retry, got ${calls.length} requests`);
  assert(/504/.test(String(result?.message)), 'gateway error must remain visible to the transport layer');
}

async function assertTerminatedStreamPreservesProtocol() {
  const calls = [];
  const visibleDeltas = [];
  const attemptEvents = [];
  const fetchImpl = async (url, options: any = {}) => {
    const body = JSON.parse(String(options.body || '{}'));
    calls.push(body);
    if (calls.length === 1) {
      assert(Array.isArray(body.tools) && body.tools.length === 1, 'terminated first request should use native tools');
      return new Response(new ReadableStream({
        start(controller) {
          const chunk = {
            id: 'partial-native-attempt',
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: 'qwen3-coder',
            choices: [{ index: 0, delta: { content: 'PARTIAL_NATIVE_MUST_BE_DISCARDED' }, finish_reason: null }]
          };
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
          setTimeout(() => controller.error(new TypeError('terminated')), 5);
        }
      }), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
      });
    }
    assert(!Array.isArray(body.tools), 'terminated fallback request must not send native tools');
    const messageText = Array.isArray(body.messages) ? body.messages.map((message) => message.content).join('\n') : '';
    assert(messageText.includes('# Qwen Tool Calling Protocol'), 'terminated fallback should use the Qwen protocol');
    return new Response(JSON.stringify(completionPayload('Recovered after terminated stream.')), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };
  const result = await requestToolChat({
    runtime: {
      baseUrl: 'http://127.0.0.1:1/v1/chat/completions',
      model: 'qwen3-coder',
      modelMeta: {
        supportedParameters: ['tools', 'temperature']
      },
      timeoutMs: 5000
    },
    messages: [{ role: 'user', content: 'Use a tool, then answer.' }],
    tools: [
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a file.',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
            additionalProperties: false
          }
        }
      }
    ],
    toolChoice: 'auto',
    fetchImpl,
    stream: true,
    onDelta: (delta) => visibleDeltas.push(delta),
    onAttemptEvent: (event) => attemptEvents.push(event)
  }).then(() => null, (error) => error);
  assert(calls.length === 1, `terminated stream must not change protocol, got ${calls.length} requests`);
  assert(result instanceof Error, 'partial stream must not be a successful completion');
  const partial = visibleDeltas.find((delta) =>
    String(delta?.delta || delta?.content || delta?.text || '').includes('PARTIAL_NATIVE_MUST_BE_DISCARDED')
  );
  assert(partial?.attemptId, 'partial native delta should be scoped to a rollback-capable attempt');
  assert(!attemptEvents.some((event) => event.status === 'commit'), 'partial native attempt must never be committed');
}

async function assertDuplicateToolCallIdsAreNormalized() {
  let calls = 0;
  let duplicateWithinTurn = true;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      id: 'duplicate-tool-call-smoke',
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'gpt-4o',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call_repeat', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } },
            { id: 'call_repeat', type: 'function', function: { name: 'read_file', arguments: '{"path":"manual.md"}' } }
          ].slice(0, duplicateWithinTurn ? 2 : 1)
        },
        finish_reason: 'tool_calls'
      }]
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };
  const options = {
    runtime: {
      baseUrl: 'http://127.0.0.1:1/v1/chat/completions',
      model: 'gpt-4o',
      modelMeta: { supportedParameters: ['tools'] },
      timeoutMs: 5000
    },
    messages: [
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_repeat', type: 'function', function: { name: 'read_file', arguments: '{"path":"old.md"}' } }] },
      { role: 'tool', tool_call_id: 'call_repeat', name: 'read_file', content: '{}' },
      { role: 'user', content: 'Read the next file.' }
    ],
    tools: [{
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read a file.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
          additionalProperties: false
        }
      }
    }],
    toolChoice: 'auto',
    fetchImpl,
    stream: false
  };
  const result = await requestToolChat(options);
  assert(calls === 1, 'invalid duplicate ids should remain in the native recovery loop');
  assert(result.toolCalls.length === 0, 'same-turn duplicate ids must reject the entire response before execution');
  assert(result.invalidToolCallErrors.includes('duplicate_tool_call_id:call_repeat'), 'same-turn duplicate id should be reported as invalid');
  duplicateWithinTurn = false;
  const valid = await requestToolChat(options);
  assert(valid.toolCalls.length === 1, 'a single cross-turn duplicate id should remain usable');
  assert(valid.toolCalls[0].id === 'call_repeat__dup_2', `cross-turn duplicate id should be suffixed, got ${valid.toolCalls[0].id}`);
  assert(valid.toolCalls[0].raw.id === valid.toolCalls[0].id, 'normalized tool-call id must match the wire replay id');
}

async function main() {
  const normalized = normalizeAgenticTransportResponse({
    content: 'final text',
    finishReason: 'stop',
    toolCalls: [
      { id: 'call_a', name: 'read_file', arguments: { path: 'README.md' }, raw: { id: 'raw_a' } }
    ],
    replayMode: 'json_fallback',
    strategy: 'native_then_json_fallback',
    payload: {
      usage: {
        prompt_tokens: 11,
        completion_tokens: 7,
        total_tokens: 18
      }
    }
  });
  assert(normalized.content === 'final text', 'normalized content mismatch');
  assert(normalized.finishReason === 'stop', 'finish reason mismatch');
  assert(normalized.replayMode === 'json_fallback', 'replay mode mismatch');
  assert(normalized.toolCalls[0].name === 'read_file', 'tool call name mismatch');
  assert(normalized.usage.inputTokens === 11, 'input usage mismatch');
  assert(normalized.usage.outputTokens === 7, 'output usage mismatch');
  assert(normalized.usage.totalTokens === 18, 'total usage mismatch');

  const fallback = classifyAgenticTransportError(new Error('agentic_llm_request_failed:422:tools not supported'));
  assert(fallback.code === 'provider_tool_schema_rejected', `unexpected fallback code ${fallback.code}`);
  assert(fallback.recoverable === true && fallback.recovery === 'json_fallback', '422 tool schema rejection should recover with JSON fallback');

  const gateway = classifyAgenticTransportError(new Error('agentic_llm_request_failed:504:<html>504 Gateway Time-out nginx</html>'));
  assert(gateway.code === 'provider_gateway_timeout', `unexpected gateway code ${gateway.code}`);
  assert(gateway.recoverable === true && gateway.recovery === 'retry', '504 gateway timeout should retry the same protocol');

  const terminated = classifyAgenticTransportError(new TypeError('terminated'));
  assert(terminated.code === 'provider_stream_terminated', `unexpected terminated code ${terminated.code}`);
  assert(terminated.recoverable === true && terminated.recovery === 'retry', 'terminated stream should retry the same protocol');

  const { __test: sessionTest } = require('../src/agentic/runtime/sessionManager');
  const codedEof = Object.assign(new Error('HTTP parser failed'), { code: 'HPE_INVALID_EOF_STATE' });
  for (const error of [
    new Error('Invalid EOF state'),
    new Error('HTTPParserError (Invalid EOF state)'),
    codedEof,
    new Error('Response body failed', { cause: codedEof })
  ]) {
    const eof = classifyAgenticTransportError(error);
    assert(eof.code === 'provider_stream_terminated' && eof.recovery === 'retry', 'EOF must retry the same protocol');
    assert(sessionTest.isUnexpectedRetryableError(error), 'session must recognize the EOF transport failure');
  }
  assert(!sessionTest.isUnexpectedRetryableError(Object.assign(new Error('Invalid EOF state'), { retryable: false })), 'explicit non-retryable errors must remain terminal');
  const { createRepeatedRecoveryError } = require('../src/agentic/runtime/responseRecovery');
  assert(!sessionTest.isUnexpectedRetryableError(createRepeatedRecoveryError('empty_response', 2, 2)), 'spent response recovery must not restart as a transport retry');
  assert(!sessionTest.isUnexpectedRetryableError(Object.assign(new Error('Invalid EOF state'), { status: 403 })), 'HTTP rejection must retain precedence over EOF text');
  const shellEof = new Error('unexpected EOF while looking for matching quote');
  assert(!sessionTest.isUnexpectedRetryableError(shellEof), 'shell syntax EOF must not trigger transport retries');
  assert(!classifyAgenticTransportError(shellEof).recoverable, 'shell syntax EOF is not an HTTP stream error');

  const context = classifyAgenticTransportError(new Error('request (99,000 tokens) exceeds available context size (8,192 tokens)'));
  assert(context.code === 'context_capacity', `unexpected context code ${context.code}`);
  assert(context.recoverable === true && context.recovery === 'compress_context', 'context capacity should recover with compression');

  await assertGatewayTimeoutPreservesProtocol();
  await assertTerminatedStreamPreservesProtocol();
  await assertDuplicateToolCallIdsAreNormalized();

  console.log(JSON.stringify({ ok: true, toolCalls: normalized.toolCalls.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
