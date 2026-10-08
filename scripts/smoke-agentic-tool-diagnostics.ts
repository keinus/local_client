const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createToolRegistry } = require('../src/agentic/toolRegistry');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { requestToolChat } = require('../src/agentic/openAiToolClient');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { captureErrorDiagnostics } = require('../src/errorDiagnostics');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { compactAgenticEventsForStorage } = require('../src/agentic/sessionDb');
const { loadRendererModule } = require('./renderer-module-runtime');

async function main() {
  const registry = createToolRegistry();
  let executions = 0;
  registry.register({ name: 'noop', schema: { parameters: { type: 'object', properties: {}, additionalProperties: false } },
    handler: async () => { executions++; return { ok: true }; } });
  const run = async (name, args: any = {}) => (await executeToolCalls(registry, [{ id: 'one', name, arguments: args }])).results[0];
  for (const input of [null, false, 0, [], '', ' ', '{broken', '"{}"', { unexpected: true }]) {
    const result = await run('noop', input);
    assert.equal(result.ok, false, `invalid arguments executed: ${JSON.stringify(input)}`);
    assert.equal(result.errorDetails.toolFailure.category, 'tool_call_format');
    assert.equal(result.errorDetails.toolFailure.execution, 'not_started');
  }
  for (const call of [null, {}, { name: '', arguments: {} }]) {
    const batch = await executeToolCalls(registry, [call]);
    assert.equal(batch.results.length, 1, 'nameless calls must produce a failure rather than disappear');
    assert.equal(batch.results[0].error, 'tool_name_required');
  }
  assert.equal(executions, 0);
  const unexpected = await run('noop', { extra: true });
  assert.equal(unexpected.errorDetails.context.validationIssues[0].params.additionalProperty, 'extra');
  assert.equal((await run('noop')).ok, true);
  assert.equal(executions, 1);
  registry.register({ name: 'bad_schema', schema: { parameters: { type: 'no_such_type' } }, handler: async () => { executions++; } });
  assert.equal((await run('bad_schema')).errorDetails.toolFailure.attribution, 'application');

  let output: any;
  registry.register({ name: 'terminal', schema: { parameters: { type: 'object' } }, handler: async () => output });
  const cases = [
    [{ ok: false, exitCode: 1, stderr: 'ParserError: UnexpectedToken' }, 'command_syntax', 'likely'],
    [{ ok: false, exitCode: 2, stderr: 'assertion failed' }, 'execution_failed', 'confirmed'],
    [{ isError: true, content: [{ type: 'text', text: 'MCP tool failure' }] }, 'execution_failed', 'confirmed'],
    [{ ok: true, result: { isError: true } }, 'execution_failed', 'confirmed'],
    [{ ok: true, exitCode: 1 }, 'result_validation', 'confirmed'],
    [undefined, 'result_validation', 'confirmed'],
    [null, 'result_validation', 'confirmed']
  ];
  for (const [value, category, confidence] of cases) {
    output = value;
    const result = await run('terminal');
    assert.equal(result.ok, false);
    assert.equal(result.output.ok, false);
    assert.equal(result.errorDetails.toolFailure.category, category);
    assert.equal(result.errorDetails.toolFailure.confidence, confidence);
    assert.equal(result.errorDetails.toolFailure.execution, 'returned');
  }
  for (const value of [{ ok: true, exitCode: 0, stderr: 'SyntaxError: an example, not a failure' }, '', [], { results: [] }, { ok: false, approval_required: true }]) {
    output = value;
    const result = await run('terminal');
    assert.equal(result.ok, true, 'warnings, empty searches, strings and pending approval are not failures');
    assert.equal(result.errorDetails, undefined);
  }
  registry.register({ name: 'os_failure', schema: { parameters: { type: 'object' } }, handler: async () => {
    throw Object.assign(new Error('spawn missing'), { code: 'ENOENT', syscall: 'spawn missing', processStarted: false });
  } });
  const osFailure = await run('os_failure');
  assert.equal(osFailure.errorDetails.toolFailure.category, 'environment');
  assert.equal(osFailure.errorDetails.toolFailure.attribution, 'unknown');
  assert.equal(osFailure.errorDetails.toolFailure.execution, 'process_not_started');
  const uncertain = captureErrorDiagnostics(new Error('Something mentions ENOENT'), { phase: 'tool_execution' });
  assert.equal(uncertain.toolFailure.category, 'unknown', 'text mentioning an OS code is not structured OS evidence');
  assert.equal(captureErrorDiagnostics(new Error('failed to read timeout.log'), { phase: 'tool_execution' }).toolFailure.category, 'unknown', 'a filename is not timeout evidence');
  const nested = captureErrorDiagnostics(new Error('wrapper', { cause: Object.assign(new Error('no permission'), { code: 'EACCES' }) }), { phase: 'tool_execution' });
  assert.equal(nested.toolFailure.category, 'environment');
  assert.equal(captureErrorDiagnostics({ code: 'agentic_tool_timeout' }, { phase: 'tool_execution' }).toolFailure.category, 'timeout');
  assert.equal(captureErrorDiagnostics({ code: 'agentic_tool_aborted' }, { phase: 'tool_execution' }).toolFailure.category, 'cancelled');

  const tools = registry.getDefinitions(['noop']);
  const good = { id: 'valid', type: 'function', function: { name: 'noop', arguments: '{}' } };
  const response = (message) => new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }), { headers: { 'Content-Type': 'application/json' } });
  for (const model of ['generic-test', 'Qwen3.8-27B']) {
    const profile = resolveOpenAiModelProfile(model, { provider: 'vllm' });
    const options = { runtime: { model, baseUrl: 'http://tool-diagnostics.invalid/v1/chat/completions' }, profile, tools, messages: [{ role: 'user', content: '검증' }] };
    for (const bad of [null, { id: 'missing-name', function: { arguments: '{}' } }, { id: 'bad-args', function: { name: 'noop', arguments: null } }]) {
      const parsed = await requestToolChat({ ...options, fetchImpl: async () => response({ role: 'assistant', tool_calls: [good, bad] }) });
      assert.equal(parsed.toolCalls.length, 0, 'mixed valid/invalid batches must be rejected before any side effect');
      assert(parsed.invalidToolCallErrors.length > 0);
    }
    const valid = await requestToolChat({ ...options, fetchImpl: async () => response({ role: 'assistant', tool_calls: [good] }) });
    assert.equal(valid.toolCalls.length, 1);
  }
  for (const args of [null, false, 0, '']) {
    const parsed = await requestToolChat({ runtime: { model: 'generic-test', baseUrl: 'http://tool-diagnostics.invalid/v1/chat/completions' },
      tools, messages: [{ role: 'user', content: '검증' }], strategy: 'json_fallback',
      fetchImpl: async () => response({ role: 'assistant', content: JSON.stringify({ tool: 'noop', arguments: args }) }) });
    assert.equal(parsed.toolCalls.length, 0, 'JSON fallback must not replace malformed input with {}');
    assert(parsed.invalidToolCallErrors.length > 0);
  }

  const events = [];
  const runtime = new PrivateAgentRuntime({ recoveryRepeatLimit: 2 });
  runtime.emit = (event) => events.push(event);
  runtime.pushMessage = () => {};
  await runtime.recover('invalid_tool', 1, ['missing_argument:write_file.content']);
  assert.equal(events[0].output.errorDetails.toolFailure.execution, 'not_started');
  await assert.rejects(runtime.recover('invalid_tool', 2, ['tool_name_required']), /recovery/i);

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-tool-diagnostics-'));
  output = { ok: false, exitCode: 2, stderr: 'large failure output\n'.repeat(20000) };
  const logged = [];
  const persisted = (await executeToolCalls(registry, [{ name: 'terminal', arguments: {} }], {
    dataRoot, toolOutput: { persistOverBytes: 1000 }, onRawResult: (_call, value) => logged.push(value)
  })).results[0];
  assert.equal(persisted.output.storedToolResult, true);
  assert.equal(persisted.output.errorDetails.toolFailure.category, 'execution_failed');
  assert.equal(logged[0].errorDetails.toolFailure.category, 'execution_failed');
  const stored = JSON.parse(JSON.stringify(compactAgenticEventsForStorage([
    { type: 'tool_result', step: 1, tool: 'terminal', callId: 'one', output: persisted.output }, events[0]
  ])));
  const repoRoot = path.resolve(__dirname, '..', '..');
  const shared = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  const transcript = loadRendererModule(repoRoot, 'renderer/features/agentic/transcript.ts').createAgenticTranscript({ state: {}, ...shared });
  const segments = transcript.agenticRunTranscriptSegments({ runId: 'diagnostics', agenticEvents: stored });
  const text = segments.map((segment) => segment.text).join('\n');
  for (const expected of ['실패 분류: 실행 후 실패', '도구 반환 확인', '원인 주체: 미확정', '모델 호출 형식 오류', '실행 전 차단', 'missing_argument:write_file.content']) assert(text.includes(expected), expected);
  assert(transcript.agenticToolResultSummary('terminal', persisted.output).includes('실행 후 실패'));
  console.log('SMOKE PASS: tool call enforcement and failure diagnostics');
}
main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
