const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { loadRendererModule } = require('./renderer-module-runtime');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
const { createDesktopRunCoordinator } = require('../src/agentic/desktopRunCoordinator');
const { saveWorkspaceAgenticRun, getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
const { recordAgenticRun, getAgenticRun, compactAgenticEventsForStorage } = require('../src/agentic/sessionDb');
const { captureErrorDiagnostics } = require('../src/errorDiagnostics');
const { consumeUpstreamLlmResponseForTest } = require('../src/upstreamLlmClient');
const repoRoot = path.resolve(__dirname, '..', '..');
async function main() {
  const events = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  const { createAgenticTranscript } = loadRendererModule(repoRoot, 'renderer/features/agentic/transcript.ts');
  const transcript = createAgenticTranscript({ state: {}, ...events });
  const failedToolSegments = transcript.agenticRunTranscriptSegments({
    runId: 'failure-details',
    agenticEvents: [
      { type: 'tool_call', step: 2, tool: 'terminal', callId: 'other', input: { command: 'wrong-command' } },
      { type: 'tool_result', step: 2, tool: 'terminal', callId: 'build',
        input: { command: 'npm run build', cwd: 'D:/project', description: '빌드 검증' },
        output: { ok: false, exitCode: 2, stderr: 'src/main.ts:12 TS2322', error: 'Build failed' } },
      { type: 'tool_result', step: 2, tool: 'terminal', callId: 'success', output: { ok: true } },
      { type: 'tool_result', step: 3, tool: 'terminal', callId: 'approval', output: { ok: false, approval_required: true } }
    ]
  });
  const toolErrors = failedToolSegments.filter((segment) => segment.kind === 'error');
  assert.equal(toolErrors.length, 1, 'only failed tools should produce error details, excluding pending approval');
  for (const expected of ['빌드 검증', 'npm run build', 'D:/project', '종료 코드: 2', 'src/main.ts:12 TS2322', 'Build failed', 'Step 2', '호출 ID: build']) {
    assert(toolErrors[0].text.includes(expected), `tool error details missing ${expected}`);
  }
  assert(!toolErrors[0].text.includes('wrong-command'), 'parallel tool inputs must not be attributed to another failure');
  const thrown = Object.assign(new Error('spawn failed'), { code: 'ENOENT', cwd: 'D:/missing', stderr: 'executable missing', exitCode: 127 });
  const batch = await executeToolCalls({
    getEntry: () => ({ schema: { parameters: { type: 'object' } } }),
    execute: async () => { throw thrown; }
  }, [{ id: 'spawn', name: 'terminal', arguments: { command: 'missing.exe' } }]);
  assert.equal(batch.results[0].ok, false);
  assert.equal(batch.results[0].output.stderr, thrown.stderr);
  assert.equal(batch.results[0].output.cwd, thrown.cwd);
  assert.equal(batch.results[0].output.code, 'ENOENT');
  assert(batch.results[0].output.stack.includes('spawn failed'));
  const serialized = JSON.parse(JSON.stringify(batch.results[0]));
  assert.equal(serialized.errorDetails.context.currentFunction, 'executeOne');
  assert.equal(serialized.errorDetails.context.input.command, 'missing.exe');
  assert(serialized.errorDetails.location.file.includes('smoke-agentic-error-details'));
  const sequential = await executeToolCalls({
    getEntry: () => ({ schema: { parameters: { type: 'object' } } }),
    execute: async (name) => name === 'first_tool' ? { ok: true } : { ok: false, error: 'returned failure', exitCode: 9 }
  }, [ { id: 'first', name: 'first_tool', arguments: {} }, { id: 'second', name: 'second_tool', arguments: {} } ]);
  assert.equal(sequential.results[1].errorDetails.context.previousExecution.callId, 'first');
  assert.equal(sequential.results[1].errorDetails.context.batchMode, 'sequential');
  assert.equal(sequential.results[1].errorDetails.location, null);
  const parallel = await executeToolCalls({
    getEntry: () => ({ readOnly: true, schema: { parameters: { type: 'object' } } }),
    execute: async () => { throw thrown; }
  }, [{ id: 'left', name: 'read_file', arguments: { path: 'left.ts' } }, { id: 'right', name: 'read_file', arguments: { path: 'right.ts' } }], {
    diagnosticContext: { previousExecution: { functionName: 'requestToolChat', callId: 'model-before-batch' } }
  });
  for (const result of parallel.results) {
    assert.equal(result.errorDetails.context.previousExecution.callId, 'model-before-batch');
    assert.equal(result.errorDetails.context.parallelCalls.length, 2);
    assert.equal(result.errorDetails.context.callId, result.callId);
  }

  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-diagnostics-'));
  const failure = new Error('runtime failed', { cause: Object.assign(new Error('HTTP parser EOF'), { code: 'HPE_INVALID_EOF_STATE' }) });
  const responseBody = `data: ${JSON.stringify({ choices: [{ delta: {
    content: 'RESPONSE_BODY_MARKER\n조립된 응답',
    tool_calls: [{ index: 0, id: 'response-file', function: { name: 'write_file', arguments: '{"path":"보고서.txt","content":"RESPONSE_TOOL_MARKER' } }]
  } }] })}\n\ndata: {"choices": SSE_TAIL_MARKER`;
  let responsePart = 0;
  await assert.rejects(consumeUpstreamLlmResponseForTest(new Response(new ReadableStream({
    pull(controller) {
      if (responsePart++ === 0) controller.enqueue(new TextEncoder().encode(responseBody));
      else controller.error(failure);
    }
  }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } })), (error) => error === failure);
  const published = [];
  const coordinator = createDesktopRunCoordinator({
    runService: { execute: async (options) => {
      options.onEvent({ type: 'tool_result', step: 2, tool: 'read_file', callId: 'previous-read', output: { ok: true } });
      options.onEvent({ type: 'step_start', step: 3 });
      throw failure;
    } },
    publishEvent: (event) => published.push(JSON.parse(JSON.stringify(event))),
    persistRun: (run) => { saveWorkspaceAgenticRun(fixture, run); recordAgenticRun(fixture, run); }
  });
  coordinator.start({ run: { runId: 'diagnostic-run', threadId: 'diagnostic-thread', workspaceId: 'diagnostic-workspace', model: 'smoke-model' }, executeOptions: {} });
  const failed = await coordinator.waitForRun('diagnostic-run');
  const reread = getWorkspaceAgenticRun(fixture, 'diagnostic-run');
  assert.equal(failed.status, 'failed');
  assert(reread.errorDetails.stack.includes('runtime failed'), 'workspace history must retain stack');
  assert.equal(reread.errorDetails.cause.code, 'HPE_INVALID_EOF_STATE');
  assert.equal(reread.errorDetails.context.previousExecution.callId, 'previous-read');
  assert.equal(reread.errorDetails.context.step, 3);
  assert.equal(reread.errorDetails.transport.responseAssembly.toolCalls[0].name, 'write_file');
  const sqlite = getAgenticRun(fixture, 'diagnostic-run');
  const storedError = sqlite.events.find((event) => event.type === 'run_error');
  assert(storedError.output.errorDetails.cause.stack.includes('HTTP parser EOF'), 'SQLite must retain nested cause stacks');
  const uiErrors = transcript.agenticRunTranscriptSegments({ ...reread, agenticEvents: reread.events }).filter((segment) => segment.kind === 'error');
  const text = uiErrors.map((segment) => segment.text).join('\n');
  for (const expected of ['현재 실행 함수:', '이전 실행 함수/작업:', 'previous-read', '예외 발생 위치:', '원인 설명:', '중첩 원인', 'HPE_INVALID_EOF_STATE', '오류 직전 실행 이력:', 'Step 3',
    '모델 HTTP/스트리밍 진단:', 'responseAssembly', 'argumentsText', '보고서.txt', 'RESPONSE_BODY_MARKER', 'RESPONSE_TOOL_MARKER', 'SSE_TAIL_MARKER']) {
    assert(text.includes(expected), `stored diagnostics missing rendered field ${expected}`);
  }
  const synthetic = transcript.agenticRunTranscriptSegments({ runId: 'synthetic', status: 'failed', error: reread.error, errorDetails: reread.errorDetails });
  assert(synthetic.some((segment) => segment.kind === 'error' && segment.text.includes('현재 실행 함수:')), 'run-level errors must render flat retained diagnostics');
  const streamError = transcript.agenticStreamErrorEvent({ error: reread.error, errorDetails: reread.errorDetails });
  const streamSegments = transcript.agenticRunTranscriptSegments({ runId: 'stream', agenticEvents: [streamError] });
  assert(streamSegments.some((segment) => segment.kind === 'error' && segment.text.includes('previous-read')), 'IPC stream error conversion must retain structured context');
  const compacted = compactAgenticEventsForStorage([{ type: 'tool_result', output: { ok: false, stderr: 'large output\n'.repeat(30000), errorDetails: reread.errorDetails } }]);
  assert.equal(compacted[0].output.truncated, true);
  assert.equal(compacted[0].output.ok, false);
  assert(compacted[0].output.errorDetails.cause.stack.includes('HTTP parser EOF'), 'oversized outputs must not discard structured diagnostics');
  assert(compacted[0].output.errorDetails.transport.responseAssembly.toolCalls[0].argumentsText.includes('RESPONSE_TOOL_MARKER'), 'compaction must preserve assembled response diagnostics');
  assert(JSON.stringify(compacted[0].output).length <= 120000);
  assert(published.some((row) => row.event.type === 'run_error' && row.event.step === 3));
  const timeoutCoordinator = createDesktopRunCoordinator({
    runService: { execute: async () => { throw Object.assign(new Error('agentic_llm_timeout'), { name: 'AbortError', code: 'agentic_llm_timeout', timeoutMs: 500 }); } }
  });
  timeoutCoordinator.start({ run: { runId: 'timeout-diagnostic' }, executeOptions: {} });
  const timed = await timeoutCoordinator.waitForRun('timeout-diagnostic');
  assert.equal(timed.status, 'failed', 'a request timeout must expose diagnostics rather than be labelled a user cancellation');
  assert.equal(timed.errorDetails.timeoutMs, 500);
  const rootWithoutThrow = captureErrorDiagnostics({ error: 'failed result', stderr: 'build diagnostic', exitCode: 2 }, { currentFunction: 'executeOne' });
  assert(rootWithoutThrow.observationStack && !rootWithoutThrow.stack);
  console.log('SMOKE PASS: agentic error details');
}
main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
