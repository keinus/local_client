/* eslint-disable no-console */
const {
  normalizeAgenticTransportResponse,
  classifyAgenticTransportError
} = require('../src/agentic/runtime/transport');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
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

  const context = classifyAgenticTransportError(new Error('request (99,000 tokens) exceeds available context size (8,192 tokens)'));
  assert(context.code === 'context_capacity', `unexpected context code ${context.code}`);
  assert(context.recoverable === true && context.recovery === 'compress_context', 'context capacity should recover with compression');

  console.log(JSON.stringify({ ok: true, toolCalls: normalized.toolCalls.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
