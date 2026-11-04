const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { completionFixture } = require('./fixtures/completion-runtime');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

async function main() {
  const failures = [];
  async function check(name, run) {
    try { await run(); console.log(`PASS: ${name}`); }
    catch (error) { failures.push(name); console.error(`SMOKE FAIL: ${name}: ${error.message}`); }
  }
  const item = (extra = {}) => ({ id: 'result', title: 'Run the existing assertion', requirementIds: ['r0'],
    command: 'node test.cjs', cwd: '.', procedure: 'Run the existing test script.',
    passCriteria: 'Exit code 0.', basis: 'test.cjs asserts the exported value.', outputIncludes: [], ...extra });

  await check('a source-only no-edit restriction permits the requested report and checks the baseline', async () => {
    const fixture = await completionFixture([
      { kind: 'constraint', constraintMode: 'no_changes', path: 'value.cjs' },
      { kind: 'artifact', path: 'analysis.md' }
    ]);
    await fixture.run('write_file', { path: 'analysis.md', content: '# Analysis\nvalue.cjs exports 0.\n' });
    const done = await fixture.assess('Created analysis.md and preserved value.cjs.');
    assert.equal(done.taskStatus, 'complete');
    assert.equal(done.recovery, false);
    // No source read or write tool is needed to establish the protected baseline.
    fs.writeFileSync(path.join(fixture.root, 'value.cjs'), 'module.exports = 9;\n');
    assert.equal((await fixture.assess()).taskStatus, 'incomplete', 'out-of-band source edits must still fail');
  });
  await check('scoped no-edit claims retain their path and reject edit-then-restore', async () => {
    const fixture = await completionFixture([{ kind: 'artifact', path: 'analysis.md' },
      { kind: 'constraint', constraintMode: 'no_changes', path: 'value.cjs' }], { reviewer: input => ({
      requirements: input.contract.requirements.map(row => ({ id: row.id, status: 'satisfied', reason: 'Observed.',
        evidenceIds: input.observations.filter(value => value.kind === row.kind).map(value => value.id) })),
      claims: [{ kind: 'constraint', description: 'value.cjs was not edited.', constraintMode: 'no_changes', path: 'value.cjs',
        evidenceIds: input.observations.filter(row => row.kind === 'constraint').map(row => row.id) }]
    }) });
    await fixture.run('read_file', { path: 'value.cjs' });
    await fixture.run('write_file', { path: 'analysis.md', content: 'Requested analysis.\n' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 0;\n' });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('workspace-wide no-edit restrictions still reject report writes', async () => {
    const fixture = await completionFixture([{ kind: 'constraint', constraintMode: 'no_changes' }]);
    await fixture.run('write_file', { path: 'analysis.md', content: 'Unrequested report.\n' });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('execution-only outcomes cannot register a PASS gate', async () => {
    const fixture = await completionFixture(['execution'], { autoPlan: false });
    assert.equal(fixture.runtime.verificationPlanContext(), '');
    assert.throws(() => fixture.runtime.updateVerificationPlan({ action: 'register', items: [item()] }),
      /requirementIds.*r0.*execution/);
  });
  await check('legacy execution-only plans do not turn honest failure reporting into repairs', async () => {
    const fixture = await completionFixture(['execution', { kind: 'constraint', constraintMode: 'no_changes' }], { autoPlan: false });
    fixture.runtime.workLedger.verificationPlans = [{ id: 'result', registeredAt: Date.now() - 1, attempts: [],
      definition: { ...item(), cwd: fixture.root, expectedExitCode: 0 } }];
    await fixture.run('terminal', { command: 'node test.cjs' });
    const result = await fixture.assess('The requested test failed with exit code 1. No files were edited.');
    assert.equal(result.taskStatus, 'complete');
    assert.equal(result.recovery, false);
    assert.equal(result.verified, false);
    assert.equal(fixture.runtime.workLedger.verificationPlans[0].attempts[0].status, 'failed', 'retain the actual failed attempt');
    assert(result.checks.some(row => row.exitCode === 1), 'keep the failure visible in completion evidence');
    const resumed = new PrivateAgentRuntime(fixture.runtime.options);
    resumed.restoreContinuationState(fixture.runtime.continuationStateSnapshot());
    assert.equal(resumed.emitVerificationPlan().required, false, 'a persisted legacy plan must not reactivate a PASS gate');
    assert.equal(resumed.verificationPlanContext(), '');
  });
  await check('registration diagnostics identify the bad field, requirement kind and eligible IDs', async () => {
    const fixture = await completionFixture(['source', { kind: 'artifact', path: 'analysis.md' }, 'constraint'], { autoPlan: false });
    for (const [id, kind] of [['r0', 'source'], ['r2', 'constraint'], ['unknown', 'unknown']]) {
      assert.throws(() => fixture.runtime.updateVerificationPlan({ action: 'register', items: [item({ requirementIds: [id] })] }),
        error => error.message.includes('items[0].requirementIds') && error.message.includes(id)
          && error.message.includes(kind) && error.message.includes('r1 (artifact)'));
    }
    assert.throws(() => fixture.runtime.updateVerificationPlan({ action: 'register', items: [item({ requirementIds: ['r1'], passCriteria: '' })] }),
      /items\[0\]\.passCriteria/);
    await fixture.run('verification_plan', { action: 'register', items: [item()] });
    const error = fixture.runtime.events.filter(row => row.type === 'tool_result' && row.tool === 'verification_plan').at(-1).output.error;
    assert(error.includes('items[0].requirementIds') && error.includes('r0 (source)') && error.includes('r1 (artifact)'),
      'the working model receives the actionable diagnostic through the real tool result');
    assert.equal(fixture.runtime.workLedger.verificationPlans.length, 0, 'invalid registrations are atomic');
    fixture.runtime.updateVerificationPlan({ action: 'register', items: [item({ requirementIds: ['r1'] })] });
    assert.equal(fixture.runtime.workLedger.verificationPlans.length, 1, 'corrected registration succeeds');
  });
  if (failures.length) throw new Error(`${failures.length} completion scope regressions: ${failures.join('; ')}`);
  console.log('SMOKE PASS: completion scopes preserve files and execution outcomes');
}
main().catch(error => { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; });
