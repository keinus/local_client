const assert = require('node:assert/strict');
const fs = require('node:fs');
const { completionFixture } = require('./fixtures/completion-runtime');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { updateVerificationPlan, recordVerificationAttempt } = require('../src/agentic/runtime/verificationPlan');

async function main() {
  const fixtures = [];
  const fixture = async (options = {}) => {
    const value = await completionFixture(['change', 'check'], { autoPlan: false, ...options });
    fixtures.push(value);
    return value;
  };
  const item = (command = 'node test.cjs', extra = {}) => ({ id: 'behavior', title: '값 계산 동작 검증', requirementIds: ['r1'],
    procedure: 'assert.equal로 실제 모듈 반환값 2를 검사하는 test.cjs를 실행한다.',
    passCriteria: '반환값 assertion이 통과하고 프로세스 종료 코드가 0이다.',
    basis: 'test.cjs는 value.cjs를 불러와 실제 반환값을 assertion으로 검사한다.',
    command, cwd: '.', outputIncludes: [], ...extra });
  try {
    const remoteLedger: any = {};
    updateVerificationPlan(remoteLedger, { status: 'reviewed', requirements: [{ id: 'r1', kind: 'check' }] },
      { kind: 'ssh', workspaceRoot: '/srv/Project' }, { action: 'register', items: [item()] });
    const remotePlan = remoteLedger.verificationPlans[0];
    recordVerificationAttempt(remoteLedger, { command: 'node test.cjs', cwd: '/srv/project', exitCode: 0, completed: true,
      startedAt: remotePlan.registeredAt + 1 }, 'wrong-remote-case', {});
    assert.equal(remotePlan.attempts.length, 0, 'remote working directories remain case-sensitive on Windows');

    const a = await fixture();
    for (const command of ['echo PASS', 'node -e "console.log(\'PASS\')"', 'node test.cjs; echo PASS', 'npm test --dry-run', 'pytest --collect-only']) {
      assert.throws(() => a.runtime.updateVerificationPlan({ action: 'register', items: [item(command)] }), /verification_command_not_executable_check/);
    }
    assert.throws(() => a.runtime.updateVerificationPlan({ action: 'register', items: [item('node test.cjs', { passCriteria: '' })] }), /verification_executable_plan_required/);
    await a.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await a.run('terminal', { command: 'node test.cjs' });
    assert.equal((await a.assess()).taskStatus, 'incomplete', 'an unregistered passing check cannot complete code work');
    await a.run('verification_plan', { action: 'register', items: [item()] });
    assert.equal((await a.assess()).taskStatus, 'incomplete', 'registering after execution cannot retroactively PASS');
    await a.run('terminal', { command: 'node test.cjs' });
    assert.equal((await a.assess()).taskStatus, 'complete');
    assert.equal(a.runtime.completionEvidence.verificationPlan.status, 'passed');
    const savedEvent = a.runtime.events.find(event => event.type === 'verification_plan' && event.output.items?.[0]?.status === 'pending');
    assert.equal(savedEvent.output.items[0].attempts.length, 0, 'saved snapshots must not mutate after later attempts');

    await a.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
    assert.equal((await a.assess()).verificationStatus, 'stale');
    await a.run('terminal', { command: 'node test.cjs' });
    const failed = await a.assess();
    assert.equal(failed.verificationStatus, 'failed');
    assert(failed.recovery, 'actual failure must re-enter the work loop');
    const attempt = failed.verificationPlan.items[0].latest;
    assert(attempt.output.includes('AssertionError'), 'actual diagnostic output must survive');
    await a.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await a.run('terminal', { command: 'node test.cjs' });
    assert.equal((await a.assess()).taskStatus, 'incomplete', 'a failed attempt must be analysed before success');
    await a.run('verification_plan', { action: 'diagnose', id: 'behavior', callId: attempt.callId,
      cause: 'AssertionError: value.cjs가 예상값 2 대신 3을 반환했다.', nextAction: '반환값을 2로 수정하고 동일 검사 재실행.' });
    assert.equal((await a.assess()).taskStatus, 'complete');
    assert.throws(() => a.runtime.updateVerificationPlan({ action: 'register', items: [item('node unrelated.test.cjs')] }), /verification_plan_fixed/);

    const b = await fixture();
    await b.run('verification_plan', { action: 'register', items: [item('node test.cjs', { outputIncludes: ['ASSERTIONS_OK'] })] });
    await b.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await b.run('terminal', { command: 'node test.cjs' });
    assert.equal((await b.assess()).verificationStatus, 'failed', 'exit 0 cannot override missing output');
    const first = b.runtime.workLedger.verificationPlans[0].attempts[0];
    await b.run('verification_plan', { action: 'diagnose', id: 'behavior', callId: first.callId,
      cause: 'assertion script did not emit the registered success marker.', nextAction: 'Add the success marker after the real assertion, then rerun.' });
    await b.run('write_file', { path: 'test.cjs', content: "require('node:assert/strict').equal(require('./value.cjs'), 2); console.log('ASSERTIONS_OK');\n" });
    await b.run('terminal', { command: 'node test.cjs', background: true });
    const processId = b.runtime.events.filter(row => row.type === 'tool_result' && row.tool === 'terminal').at(-1)?.output?.processId;
    assert(processId, 'background execution must return its process id');
    await b.run('process', { operation: 'wait', processId, timeoutMs: 10000 });
    assert.equal((await b.assess()).taskStatus, 'complete');
    const resumed = new PrivateAgentRuntime(b.runtime.options);
    resumed.restoreContinuationState(b.runtime.continuationStateSnapshot());
    assert.equal(resumed.workLedger.verificationPlans[0].attempts.at(-1).status, 'passed');
    assert.equal(resumed.verificationPlanContext().includes('ASSERTIONS_OK'), false, 'compact context does not need to duplicate literal output');

    const c = await fixture();
    await c.run('verification_plan', { action: 'register', items: [item()] });
    for (let index = 0; index < 3; index++) await c.run('terminal', { command: 'node test.cjs' });
    const blocked = await c.assess();
    assert.equal(blocked.taskStatus, 'blocked', 'three identical failures without changes must stop the loop');
    assert(!blocked.recovery);

    const d = await fixture({ task: 'Implement value 2 and verify it using test.cjs.' });
    let authorCalls = 0;
    d.runtime.requestToolChatWithFallback = async request => {
      const phase = authorCalls++;
      let name, args;
      if (phase === 0) { name = 'verification_plan'; args = { action: 'register', items: [item()] }; }
      if (phase === 1 || phase === 5) { name = 'terminal'; args = { command: 'node test.cjs' }; }
      if (phase === 3) {
        assert(request.messages.some(row => String(row.content).includes('Do not finalize yet.')), 'FAIL must feed concrete recovery back into the author loop');
        name = 'verification_plan'; args = { action: 'diagnose', id: 'behavior', callId: d.runtime.workLedger.verificationPlans[0].attempts[0].callId,
          cause: '실제 assertion이 반환값 0과 기대값 2의 불일치를 보고했다.', nextAction: 'value.cjs의 반환값을 2로 수정하고 동일 명령을 재실행한다.' };
      }
      if (phase === 4) { name = 'write_file'; args = { path: 'value.cjs', content: 'module.exports = 2;\n' }; }
      if (!name) return { content: '구현 및 검증을 완료했습니다.', toolCalls: [], finishReason: 'stop' };
      const id = `loop-${phase}`;
      return { content: '', finishReason: 'tool_calls', toolCalls: [{ id, name, arguments: args,
        raw: { id, type: 'function', function: { name, arguments: JSON.stringify(args) } } }] };
    };
    const loop = await d.runtime.runConversation({ messages: [{ role: 'user', content: 'Implement value 2 and verify it using test.cjs.' }], maxSteps: 10 });
    assert.equal(loop.completionEvidence.taskStatus, 'complete');
    assert.equal(loop.completionEvidence.verified, true);
    assert.equal(authorCalls, 7, 'PASS must terminate the loop immediately');
    assert.equal(loop.events.filter(row => row.type === 'final_text').length, 1, 'a rejected draft is not a final answer');
    assert.deepEqual(loop.completionEvidence.verificationPlan.items[0].attempts.map(row => row.status), ['failed', 'passed']);

    const e = await fixture();
    await e.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await e.run('terminal', { command: 'node test.cjs', background: true });
    const oldProcess = e.runtime.events.filter(row => row.type === 'tool_result' && row.tool === 'terminal').at(-1).output.processId;
    await e.run('verification_plan', { action: 'register', items: [item()] });
    await e.run('process', { operation: 'wait', processId: oldProcess, timeoutMs: 10000 });
    assert.equal((await e.assess()).taskStatus, 'incomplete', 'a process started before registration cannot retroactively PASS at wait');

    await d.run('write_file', { path: 'bad.test.cjs', content: "require('node:assert/strict').fail('additional real failure');\n" });
    await d.run('terminal', { command: 'node bad.test.cjs' });
    const unplanned = await d.assess();
    assert.equal(unplanned.verificationStatus, 'failed', 'a registered pass cannot hide another observed failure');
    assert.equal(unplanned.verificationPlan.unplannedFailures[0].command, 'node bad.test.cjs');
    console.log('SMOKE PASS: executable plan registration, real assertions/output, failure analysis/repair, stale checks, fixed criteria, history, resume and no-progress stop');
  } finally {
    for (const value of fixtures) fs.rmSync(value.dataRoot, { recursive: true, force: true });
  }
}
main().catch(error => { console.error('SMOKE FAIL:', error.stack); process.exitCode = 1; });
