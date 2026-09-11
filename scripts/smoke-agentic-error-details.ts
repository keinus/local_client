const assert = require('node:assert/strict');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const { executeToolCalls } = require('../src/agentic/runtime/toolExecutor');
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
  console.log('SMOKE PASS: agentic error details');
}
main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });