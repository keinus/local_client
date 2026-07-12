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

async function assertGatewayTimeoutFallsBackToJson() {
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
    return new Response(JSON.stringify(completionPayload(JSON.stringify({
      final: 'Recovered after gateway timeout.'
    }))), {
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
  });
  assert(calls.length === 2, `expected native request plus JSON fallback, got ${calls.length}`);
  assert(result.replayMode === 'json_fallback', `unexpected replay mode ${result.replayMode}`);
  assert(result.content === 'Recovered after gateway timeout.', `unexpected fallback content ${result.content}`);
}

async function assertTerminatedStreamFallsBackToJson() {
  const calls = [];
  const visibleDeltas = [];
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
    return new Response(JSON.stringify(completionPayload(JSON.stringify({
      final: 'Recovered after terminated stream.'
    }))), {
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
    onDelta: (delta) => visibleDeltas.push(delta)
  });
  assert(calls.length === 2, `expected terminated native request plus JSON fallback, got ${calls.length}`);
  assert(result.replayMode === 'json_fallback', `unexpected terminated replay mode ${result.replayMode}`);
  assert(result.content === 'Recovered after terminated stream.', `unexpected terminated fallback content ${result.content}`);
  assert(
    !visibleDeltas.some((delta) => String(delta?.delta || delta?.content || delta?.text || '').includes('PARTIAL_NATIVE_MUST_BE_DISCARDED')),
    'partial deltas from the failed native attempt must not leak before fallback output'
  );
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
  assert(gateway.recoverable === true && gateway.recovery === 'json_fallback', '504 gateway timeout should recover with JSON fallback');

  const terminated = classifyAgenticTransportError(new TypeError('terminated'));
  assert(terminated.code === 'provider_stream_terminated', `unexpected terminated code ${terminated.code}`);
  assert(terminated.recoverable === true && terminated.recovery === 'json_fallback', 'terminated stream should recover with JSON fallback');

  const context = classifyAgenticTransportError(new Error('request (99,000 tokens) exceeds available context size (8,192 tokens)'));
  assert(context.code === 'context_capacity', `unexpected context code ${context.code}`);
  assert(context.recoverable === true && context.recovery === 'compress_context', 'context capacity should recover with compression');

  await assertGatewayTimeoutFallsBackToJson();
  await assertTerminatedStreamFallsBackToJson();

  console.log(JSON.stringify({ ok: true, toolCalls: normalized.toolCalls.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
