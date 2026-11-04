const assert = require('node:assert/strict');
const fs = require('node:fs');
const { completionFixture, optimisticReview } = require('./fixtures/completion-runtime');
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
    const missingWork = await a.assess();
    assert.equal(missingWork.taskStatus, 'incomplete', 'skipping verification cannot hide a missing implementation');
    assert.equal(missingWork.verificationPlan.required, false);
    const registrationContext = a.runtime.verificationPlanContext();
    assert(registrationContext.includes('[Verification plan registration]'), 'the first plan needs guidance before any plan is registered');
    assert(registrationContext.includes('verification_plan action=register'));
    assert(!registrationContext.includes('[Required executable verification]'), 'registration guidance must not activate the verification retry loop');
    const registrationRequirements = JSON.parse(registrationContext.split('\n').at(-1)).requirements;
    assert.deepEqual(registrationRequirements.map(row => row.id), ['r0', 'r1']);
    assert(a.runtime.buildRequestMessages().some(row => row.content.includes(registrationContext)), 'the author must receive first-registration guidance');
    const qwenProfile = require('../src/openAiModelProfile').resolveOpenAiModelProfile('Qwen3.8-27B', { provider: 'vllm' });
    assert(a.runtime.buildRequestMessages({ profile: qwenProfile }).some(row => row.role === 'system' && row.content.includes(registrationContext)),
      'Qwen must also receive registration guidance in its system context');
    const originalContract = a.runtime.completionContract;
    a.runtime.completionContract = { status: 'reviewed', requirements: [{ id: 'answer', kind: 'answer' }] };
    assert.equal(a.runtime.verificationPlanContext(), '', 'answer-only tasks must not be prompted to create checks');
    a.runtime.completionContract = { status: 'unavailable', requirements: [] };
    assert.equal(a.runtime.verificationPlanContext(), '', 'registration needs a reviewed contract');
    a.runtime.completionContract = originalContract;
    for (const command of ['echo PASS', 'node -e "console.log(\'PASS\')"', 'node test.cjs; echo PASS', 'npm test --dry-run', 'pytest --collect-only']) {
      assert.throws(() => a.runtime.updateVerificationPlan({ action: 'register', items: [item(command)] }), /verification_command_not_executable_check/);
    }
    assert.throws(() => a.runtime.updateVerificationPlan({ action: 'register', items: [item('node test.cjs', { passCriteria: '' })] }), /verification_executable_plan_required/);
    await a.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    const unregistered = await a.assess();
    assert.equal(unregistered.taskStatus, 'complete', 'missing plans must skip verification instead of repeating completed implementation');
    assert.equal(unregistered.verificationStatus, 'not_run');
    assert.equal(unregistered.verified, false, 'skipped verification is not a PASS');
    assert.equal(unregistered.recovery, false);
    assert.deepEqual(unregistered.skippedVerificationRequirementIds, ['r1']);
    const reviewInput = JSON.parse(a.requests.filter(body => body.messages[0].content.startsWith('Evaluate a candidate')).at(-1).messages[1].content);
    assert.equal(reviewInput.verificationEnabled, false);
    assert(!reviewInput.contract.requirements.some(row => row.kind === 'check'), 'unregistered checks must not reach the judge');
    assert.equal(a.runtime.completionContract.requirements[1].kind, 'check', 'the original task contract is retained');
    await a.run('terminal', { command: 'node test.cjs' });
    assert.equal((await a.assess()).taskStatus, 'complete', 'an unregistered check must not activate verification');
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
    const repaired = await a.assess();
    assert.equal(repaired.taskStatus, 'complete', 'a current successful rerun must not be blocked by missing diagnosis on a historical failure');
    assert.equal(repaired.recovery, false);
    assert.equal(repaired.verificationPlan.items[0].attempts[1].status, 'failed', 'historical failures remain visible');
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
      if (phase === 0) {
        const context = d.runtime.buildRequestMessages(request).map(row => String(row.content)).join('\n');
        assert(context.includes('[Verification plan registration]'), 'registration must be discoverable on the first author request');
        assert(context.includes('verification_plan action=register'));
        assert(request.tools.some(tool => tool.function?.name === 'verification_plan'), 'the registration tool must be available with the guidance');
        name = 'verification_plan'; args = { action: 'register', items: [item()] };
      }
      if (phase === 1) {
        const context = d.runtime.buildRequestMessages(request).map(row => String(row.content)).join('\n');
        assert(context.includes('[Required executable verification]'), 'registered plans must expose their execution state');
        assert(!context.includes('[Verification plan registration]'), 'registration guidance is replaced after registration');
      }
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
    await d.run('terminal', { command: 'node test.cjs' });
    await d.run('terminal', { command: 'node bad.test.cjs' });
    const unplanned = await d.assess();
    assert.equal(unplanned.verificationStatus, 'passed', 'unregistered failures must not reopen a passing registered plan');
    assert.equal(unplanned.taskStatus, 'complete');
    assert.equal(unplanned.recovery, false);
    assert.equal(unplanned.verificationPlan.unplannedFailures[0].command, 'node bad.test.cjs');
    assert(unplanned.checks.some(row => row.exitCode !== 0), 'nonblocking failures remain in the observed execution record');
    const unplannedContext = d.runtime.formatWorkStateForInjection();
    assert(unplannedContext.includes('unregistered failures are report-only'));
    assert(!unplannedContext.includes('rerun after repair'), 'working-state reminders must not reintroduce an unregistered repair loop');

    const partialPlan = await completionFixture(['change', 'check', 'check'], { autoPlan: false });
    fixtures.push(partialPlan);
    await partialPlan.run('verification_plan', { action: 'register', items: [item()] });
    await partialPlan.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await partialPlan.run('terminal', { command: 'node test.cjs' });
    const partial = await partialPlan.assess();
    assert.equal(partial.taskStatus, 'complete', 'unregistered inferred checks must not expand the fixed plan at completion');
    assert.deepEqual(partial.skippedVerificationRequirementIds, ['r2']);
    assert.deepEqual(partial.verificationPlan.missingRequirementIds, ['r2'], 'unregistered requirements remain visible');

    const noPlanFailure = await fixture();
    await noPlanFailure.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
    await noPlanFailure.run('terminal', { command: 'node test.cjs' });
    const skippedFailure = await noPlanFailure.assess();
    assert.equal(skippedFailure.taskStatus, 'complete', 'an unregistered check failure cannot launch the verification repair loop');
    assert.equal(skippedFailure.verificationStatus, 'not_run');
    assert.equal(skippedFailure.recovery, false);
    assert(skippedFailure.checks.some(row => row.exitCode !== 0), 'the actual command failure is retained as execution evidence');

    const checkOnly = await completionFixture(['check'], { autoPlan: false, reviewer: () => { throw new Error('unregistered check judge must not run'); } });
    fixtures.push(checkOnly);
    const skippedCheck = await checkOnly.assess();
    assert.equal(skippedCheck.taskStatus, 'complete');
    assert.equal(skippedCheck.verified, false);
    assert.equal(skippedCheck.recovery, false);
    assert.equal(checkOnly.requests.length, 1, 'a check-only task with no plan makes no verification judge call');

    const existing = await fixture({ files: { 'value.cjs': 'module.exports = 2;\n' }, reviewer: input => ({
      requirements: input.contract.requirements.map(row => ({ id: row.id, status: 'already_satisfied', reason: 'The inspected source already implements the requested value.',
        evidenceIds: input.observations.filter(observation => observation.kind === 'source').map(observation => observation.id) })), claims: [] }) });
    await existing.run('read_file', { path: 'value.cjs' });
    const alreadyWithoutPlan = await existing.assess();
    assert.equal(alreadyWithoutPlan.taskStatus, 'complete');
    assert.equal(alreadyWithoutPlan.verified, false);
    assert.notEqual(alreadyWithoutPlan.status, 'already_satisfied', 'unverified work must not select the UI label that claims verification completed');

    const noPlanLoop = await fixture({ task: 'Implement value 2 without a registered verification plan.' });
    let unverifiedAuthorCalls = 0;
    noPlanLoop.runtime.requestToolChatWithFallback = async () => {
      if (unverifiedAuthorCalls++ > 0) return { content: '구현했습니다. 등록된 검증 방안이 없어 검증은 실행하지 않았습니다.', toolCalls: [], finishReason: 'stop' };
      const args = { path: 'value.cjs', content: 'module.exports = 2;\n' };
      return { content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'unverified-write', name: 'write_file', arguments: args,
        raw: { id: 'unverified-write', type: 'function', function: { name: 'write_file', arguments: JSON.stringify(args) } } }] };
    };
    const completedWithoutPlan = await noPlanLoop.runtime.runConversation({
      messages: [{ role: 'user', content: 'Implement value 2 without a registered verification plan.' }], maxSteps: 5 });
    assert.equal(completedWithoutPlan.completionEvidence.taskStatus, 'complete');
    assert.equal(completedWithoutPlan.completionEvidence.verificationStatus, 'not_run');
    assert.equal(unverifiedAuthorCalls, 2, 'missing registration must not repeat the author loop after implementation');
    assert(!completedWithoutPlan.events.some(row => row.type === 'recovery'));

    for (const location of ['unmetUserRequests', 'requirement', 'untypedRequirement', 'blockedRequirement']) for (const persistent of [false, true]) {
      let reviews = 0;
      const noPlanScope = await fixture({ reviewer: input => {
        reviews++;
        const review: any = optimisticReview(input);
        if (reviews === 2) assert(noPlanScope.requests.at(-1).messages.some(row => row.content.includes('VERIFICATION SCOPE CORRECTION')));
        if (persistent || reviews === 1) {
          if (location === 'unmetUserRequests') review.unmetUserRequests = ['등록된 검증 방안과 테스트 통과 결과가 없습니다.'];
          else Object.assign(review.requirements[0], { status: location === 'blockedRequirement' ? 'blocked' : 'missing',
            ...(location === 'untypedRequirement' ? {} : { blockingKind: 'check' }), reason: 'No registered verification plan or passing test.' });
        } else review.unmetUserRequests = [{ kind: 'check', description: '등록된 검증 방안과 테스트 통과 결과가 없습니다.' }];
        return review;
      } });
      let authorCalls = 0;
      noPlanScope.runtime.requestToolChatWithFallback = async () => {
        if (authorCalls++ === 0) {
          const args = { path: 'value.cjs', content: 'module.exports = 2;\n' };
          return { content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'scope-write', name: 'write_file', arguments: args,
            raw: { id: 'scope-write', type: 'function', function: { name: 'write_file', arguments: JSON.stringify(args) } } }] };
        }
        return { content: '구현했습니다. 등록된 검증 방안이 없어 검증은 실행하지 않았습니다.', toolCalls: [], finishReason: 'stop' };
      };
      const result = await noPlanScope.runtime.runConversation({ messages: [...noPlanScope.runtime.messages], maxSteps: 4 });
      assert.equal(authorCalls, 2, 'a skipped check reintroduced by the judge must not restart the author loop after the write and final answer');
      assert.equal(reviews, 2, 'verification scope correction is bounded to one judge retry');
      assert.equal(result.completionEvidence.taskStatus, persistent ? 'unverified' : 'complete');
      assert.equal(result.completionEvidence.verificationStatus, 'not_run');
      assert.equal(result.completionEvidence.verified, false);
      assert(!result.events.some(row => row.type === 'recovery'));
      if (persistent) assert.equal(result.completionEvidence.review.reason, 'invalid_review_verification_scope');
    }

    const mixedOmissions = await fixture({ reviewer: input => ({ ...optimisticReview(input), unmetUserRequests: [
      { kind: 'check', description: 'A passing test is missing.' },
      { kind: 'artifact', description: 'The requested report has not been saved.' }
    ] }) });
    await mixedOmissions.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    const mixed = await mixedOmissions.assess();
    assert.equal(mixed.taskStatus, 'incomplete');
    assert(mixed.recovery, 'a genuine requested deliverable still requires continuation');
    assert.deepEqual(mixed.assessment.unmetUserRequests, ['The requested report has not been saved.']);

    const registeredOmission = await fixture({ reviewer: input => ({ ...optimisticReview(input),
      unmetUserRequests: [{ kind: 'check', description: 'The requested edge-case check is still missing.' }] }) });
    await registeredOmission.run('verification_plan', { action: 'register', items: [item()] });
    await registeredOmission.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await registeredOmission.run('terminal', { command: 'node test.cjs' });
    const registered = await registeredOmission.assess();
    assert.equal(registered.taskStatus, 'complete', 'the completion judge must not introduce additional checks outside the registered plan');
    assert.equal(registered.recovery, false);
    assert.deepEqual(registered.assessment.verificationNotes, ['The requested edge-case check is still missing.']);

    for (const persistent of [false, true]) {
      let reviews = 0;
      const expandedCheck = await fixture({ reviewer: input => {
        const review = optimisticReview(input);
        if (persistent || reviews === 0) Object.assign(review.requirements[0], { status: 'missing', blockingKind: 'check',
          reason: 'Add another test beyond the registered passing plan.' });
        reviews++;
        return review;
      } });
      await expandedCheck.run('verification_plan', { action: 'register', items: [item()] });
      await expandedCheck.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
      await expandedCheck.run('terminal', { command: 'node test.cjs' });
      const result = await expandedCheck.assess();
      assert.equal(result.recovery, false, 'new test demands after a current PASS must not restart implementation');
      assert.equal(result.taskStatus, persistent ? 'unverified' : 'complete');
      assert.equal(reviews, 2, 'a judge that expands verification gets only one scope correction');
    }

    const unsupportedPass = await fixture({ reviewer: input => ({ ...optimisticReview(input),
      claims: [{ kind: 'check', description: 'Tests passed.', evidenceIds: [] }] }) });
    await unsupportedPass.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    const falseClaim = await unsupportedPass.assess('Tests passed.');
    assert.equal(falseClaim.taskStatus, 'incomplete', 'skipping verification cannot authorize an unsupported PASS claim');
    assert(falseClaim.recovery);
    console.log('SMOKE PASS: no-plan verification skip/no retry, real work omissions, registered failure/repair/PASS, assertions/output, stale checks, fixed criteria, history, resume and no-progress stop');
  } finally {
    for (const value of fixtures) fs.rmSync(value.dataRoot, { recursive: true, force: true });
  }
}
main().catch(error => { console.error('SMOKE FAIL:', error.stack); process.exitCode = 1; });
