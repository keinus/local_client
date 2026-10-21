const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createAgenticToolRegistry, createToolRegistry } = require('../src/agentic/toolRegistry');
const { isVerificationCommand } = require('../src/agentic/runtime/verificationPolicy');
const { observeWorkspaceFiles, workspaceObservationChanges } = require('../src/agentic/runtime/workspaceObservation');
const { createExecutionEvidenceTracker } = require('../src/agentic/runtime/executionEvidence');

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-completion-'));
  let sequence = 0;
  const fixture = (task = 'Fix the code and verify the implementation.') => {
    const root = path.join(dataRoot, `repo-${++sequence}`);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'value.cjs'), 'module.exports = 0;\n');
    fs.writeFileSync(path.join(root, 'test.cjs'), "require('node:assert/strict').equal(require('./value.cjs'), 2);\n");
    const options = { dataRoot, workspaceContext: { workspaceRoot: root, workspaceId: `completion-${sequence}`,
      policy: { writeMode: 'allow', executeMode: 'allow', readRoots: [root] } },
      toolsets: ['private_agent'], agenticConfig: { approvals: { mode: 'off' } } };
    const runtime = new PrivateAgentRuntime(options);
    runtime.registry = createAgenticToolRegistry(options);
    runtime.messages = [{ role: 'user', content: task }];
    const run = async (name, args) => {
      const result = await runtime.executeToolCalls([{ id: `call-${++sequence}`, name, arguments: args }], sequence, 'native');
      return result.results[0];
    };
    const edit = () => run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    return { root, runtime, options, run, edit };
  };

  for (const command of ['python.exe -m pytest', 'py -3.13 -m unittest', '.\\gradlew.bat test', './mvnw verify',
    '"C:\\Python 3.13\\python.exe" -m pytest', '& "C:\\Program Files\\nodejs\\npm.cmd" run build', './node_modules/.bin/pytest']) {
    assert.equal(isVerificationCommand(command), true, `executable path/extension must not hide a project check: ${command}`);
  }
  for (const command of ['python.exe -m pytest --collect-only', '.\\gradlew.bat test --dry-run',
    'python.exe -m pytest; echo PASS', '& "python.exe" -m pytest | echo PASS', 'pytest --help', 'go test --help']) {
    assert.equal(isVerificationCommand(command), false, `non-executing or masked checks must not pass: ${command}`);
  }

  const terminalArtifact = fixture('Save report.md containing the result.');
  const report = await terminalArtifact.run('terminal', { command: 'node -e "require(\'node:fs\').writeFileSync(\'report.md\', \'# Done\')"' });
  assert.equal(report.ok, true);
  assert.equal(report.executionEvidence.effect, 'observed-change', 'a terminal-created file needs no preceding read_file');
  assert.equal(terminalArtifact.runtime.actionFinalizationRecoveryInstruction('report.md 저장 완료했습니다.'), '');
  assert.deepEqual(terminalArtifact.runtime.completionEvidence.changedPaths, ['report.md']);

  const terminalEdit = fixture();
  await terminalEdit.run('terminal', { command: 'node -e "require(\'node:fs\').writeFileSync(\'value.cjs\', \'module.exports = 2;\\n\')"' });
  assert(terminalEdit.runtime.actionFinalizationRecoveryInstruction('Implemented.'), 'requested verification must still run');
  await terminalEdit.run('terminal', { command: 'node test.cjs' });
  assert.equal(terminalEdit.runtime.actionFinalizationRecoveryInstruction('Implemented and tests pass.'), '');
  assert.equal(terminalEdit.runtime.completionEvidence.verified, true);
  await terminalEdit.run('terminal', { command: 'node -e "require(\'node:fs\').writeFileSync(\'value.cjs\', \'module.exports = 0;\\n\')"' });
  assert(terminalEdit.runtime.actionFinalizationRecoveryInstruction('Implemented.'), 'terminal reverts must remove implementation evidence');
  assert.deepEqual(terminalEdit.runtime.completionEvidence.changedPaths, []);

  const mcpArtifact = fixture('Save report.md containing the result.');
  mcpArtifact.runtime.registry = createToolRegistry();
  mcpArtifact.runtime.registry.register({ name: 'mcp__fixture__write', toolset: 'mcp:fixture',
    schema: { parameters: { type: 'object', additionalProperties: false } },
    handler: async () => { fs.writeFileSync(path.join(mcpArtifact.root, 'report.md'), '# MCP result'); return { content: [{ type: 'text', text: 'saved' }] }; } });
  await mcpArtifact.run('mcp__fixture__write', {});
  assert.equal(mcpArtifact.runtime.actionFinalizationRecoveryInstruction('report.md 저장 완료했습니다.'), '');
  assert.deepEqual(mcpArtifact.runtime.completionEvidence.changedPaths, ['report.md']);

  const background = fixture('Save report.md containing the result.');
  const tracker = createExecutionEvidenceTracker(background.options.workspaceContext);
  const launchCall = { name: 'terminal', arguments: { command: 'fixture-writer', background: true } };
  tracker.after(launchCall, { background: true, processId: 'writer' }, tracker.before(launchCall));
  fs.writeFileSync(path.join(background.root, 'report.md'), '# Background result');
  const waitCall = { name: 'process', arguments: { operation: 'wait', processId: 'writer' } };
  const waited = tracker.after(waitCall, { process: { id: 'writer', status: 'exited', exitCode: 0 } }, tracker.before(waitCall));
  assert.deepEqual(waited.changedPaths, ['report.md'], 'background mutations before the first wait must still be observed');
  assert.deepEqual(tracker.netChangedPaths(waited.changedPaths), ['report.md']);

  const optionalCheck = fixture('Fix the code bug.');
  await optionalCheck.edit();
  assert.equal(optionalCheck.runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), '', 'missing optional verification must not restart completed implementation');
  assert.equal(optionalCheck.runtime.completionEvidence.status, 'implemented_unverified');
  assert.equal(optionalCheck.runtime.completionEvidence.verified, false);
  assert(optionalCheck.runtime.actionFinalizationRecoveryInstruction('Implemented; all tests passed.'), 'unobserved verification success must still be corrected');
  await optionalCheck.run('terminal', { command: 'node test.cjs' });
  await optionalCheck.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
  await optionalCheck.run('terminal', { command: 'node test.cjs' });
  assert(optionalCheck.runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), 'an actual failing check must not be downgraded to optional verification');

  const staleFailure = fixture('Fix the code bug.');
  await staleFailure.run('terminal', { command: 'node test.cjs' });
  await staleFailure.edit();
  assert(staleFailure.runtime.actionFinalizationRecoveryInstruction('수정 완료했습니다.'), 'editing must not erase a failed check before it is rerun');
  await staleFailure.run('write_file', { path: 'other.test.cjs', content: 'console.log("PASS");\n' });
  await staleFailure.run('terminal', { command: 'node other.test.cjs' });
  assert(staleFailure.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'an unrelated passing check must not erase the original failure');
  const previousFailure = staleFailure.runtime.workLedger.verifications.find(check => check.command === 'node test.cjs');
  staleFailure.runtime.recordToolResultForLedger({ name: 'terminal', id: 'timed-out-rerun' }, { ok: false,
    executionEvidence: { verification: { ...previousFailure, completed: false, exitCode: 0 } } });
  assert(staleFailure.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'an incomplete rerun cannot clear a known failure');
  await staleFailure.run('terminal', { command: 'node test.cjs' });
  assert.equal(staleFailure.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), '');
  assert.equal(staleFailure.runtime.completionEvidence.verified, true);

  const verificationOnly = fixture('Run the tests and verify the implementation. Do not modify files.');
  await verificationOnly.run('read_file', { path: 'value.cjs' });
  assert(verificationOnly.runtime.actionFinalizationRecoveryInstruction('Tests passed.'), 'reading source cannot complete a verification-only request');
  await verificationOnly.run('terminal', { command: 'node test.cjs; echo done' });
  const ambiguousFailure = verificationOnly.runtime.actionFinalizationRecoveryInstruction('테스트 실행에 실패했습니다. 파일은 수정하지 않았습니다.');
  assert(ambiguousFailure.includes('node test.cjs'), 'verification-only failure reports still need the real check exit status');
  assert(!ambiguousFailure.includes('Fix actual failures'), 'verification-only recovery must not request source changes');
  await verificationOnly.run('terminal', { command: 'node test.cjs' });
  assert.equal(verificationOnly.runtime.actionFinalizationRecoveryInstruction('테스트 실행에 실패했습니다. 파일은 수정하지 않았습니다.'), '');
  assert.equal(verificationOnly.runtime.completionEvidence.verified, false);
  assert(verificationOnly.runtime.completionEvidence.checks.some(check => check.exitCode !== 0));
  assert.equal(fs.readFileSync(path.join(verificationOnly.root, 'value.cjs'), 'utf8'), 'module.exports = 0;\n');
  const failureOnly = fixture('Run the tests and report the failure. Do not modify files.');
  await failureOnly.run('terminal', { command: 'node test.cjs' });
  assert.equal(failureOnly.runtime.actionFinalizationRecoveryInstruction('Tests failed.'), '', 'a completed failing check is enough to report a verification-only outcome');
  assert.equal(failureOnly.runtime.completionEvidence.verified, false);
  assert(failureOnly.runtime.completionEvidence.checks.some(check => check.exitCode !== 0), 'honest failure reporting must retain the observed exit status');
  for (const finalText of ['검증 결과: **실패**. 종료 코드 1입니다.', '테스트가 실패했으며, 파일은 수정하지 않았습니다.', 'Verification result: failure. Exit code 1.']) {
    assert.equal(failureOnly.runtime.actionFinalizationRecoveryInstruction(finalText), '', 'ordinary failure report wording must not trigger repeated recovery');
  }
  const falseFailureClaim = failureOnly.runtime.actionFinalizationRecoveryInstruction('Tests failed before the fix. All tests now pass.');
  assert(falseFailureClaim.includes('do not modify'), 'verification-only failures must correct the report without demanding edits');
  const documentCheck = fixture('Save report.md and verify the result.');
  await documentCheck.run('write_file', { path: 'report.md', content: '# Result\n' });
  assert(documentCheck.runtime.actionFinalizationRecoveryInstruction('Saved; tests pass.'), 'non-code changes cannot justify a false test success claim');

  fs.writeFileSync(path.join(optionalCheck.root, '.env'), 'FAKE_SECRET=fixture');
  const observation = observeWorkspaceFiles(optionalCheck.options.workspaceContext);
  assert(!observation.files.has('.env'), 'workspace observation must honor secret policy');
  const partial = observeWorkspaceFiles(optionalCheck.options.workspaceContext, { maxFiles: 1 });
  assert.equal(partial.complete, false);
  assert.equal(workspaceObservationChanges(partial, observation).size, 0, 'partial snapshots cannot prove creations');
  assert.equal(workspaceObservationChanges(observation, partial).size, 0, 'partial snapshots cannot prove deletions');

  for (const command of ['node --test', 'node test.cjs']) {
    const { runtime, run, edit } = fixture();
    await edit();
    await run('terminal', { command });
    assert.equal(runtime.actionFinalizationRecoveryInstruction('Implemented; all tests passed.'), '', `${command} must count as verification`);
    assert.equal(runtime.completionEvidence.verified, true);
  }

  const chain = fixture();
  await chain.run('terminal', { command: 'node test.cjs' });
  await chain.edit();
  const chained = await chain.run('terminal', { command: 'node test.cjs; echo done' });
  assert.equal(chained.executionEvidence.verification.accepted, false, 'shell exit code cannot prove every chained command');
  assert.ok(chained.executionEvidence.verification.guidance.includes('node test.cjs'), 'tool result must immediately explain how to rerun');
  const recovery = chain.runtime.actionFinalizationRecoveryInstruction('Implemented; all tests passed.');
  assert.ok(recovery.includes('node test.cjs') && recovery.includes('separate terminal'), 'recovery must offer a concrete standalone check');
  for (const text of [
    '테스트에는 수량 0 케이스가 빠져 있어 이 버그를 잡아내지 못했습니다. 수정 완료했습니다.',
    '테스트 존재, 구현 전 실패를 확인했습니다. 이제 모두 통과합니다.',
    'Tests failed before the fix. All tests now pass.',
    '테스트를 실행하지 않은 상태에서 먼저 구현했고, 이후 테스트를 통과했습니다.'
  ]) assert.ok(chain.runtime.actionFinalizationRecoveryInstruction(text), `historical text must not bypass verification: ${text}`);
  for (const text of ['테스트는 실행하지 않았습니다.', '현재 환경에서 검증을 실행할 수 없습니다.',
    '구현했습니다. 테스트 실행에 실패했습니다.', 'Tests were not run because the runtime is unavailable.',
    'Implemented. Unable to test because the runtime is unavailable.', 'Implemented. Cannot run tests before installing dependencies.']) {
    assert.equal(chain.runtime.actionFinalizationRecoveryInstruction(text), '', `explicit present limitation must be reportable: ${text}`);
    assert.equal(chain.runtime.completionEvidence.verified, false);
  }
  await chain.run('terminal', { command: 'node test.cjs' });
  assert.equal(chain.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), '');
  assert.equal(chain.runtime.completionEvidence.verified, true);
  await chain.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
  assert.ok(chain.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'edits must invalidate the earlier standalone check');
  await chain.run('terminal', { command: 'node test.cjs' });
  assert.ok(chain.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'a real failing standalone test must block success');

  const masked = fixture();
  await masked.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
  await masked.run('terminal', { command: 'node test.cjs; echo PASS' });
  assert.ok(masked.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'echo after a failed test must not mask the failure');
  await masked.run('terminal', { command: 'node --test --help' });
  assert.ok(masked.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), 'Node help is not a test run');

  const plan = fixture('구체적인 구현 계획을 plan.md에 저장해 주세요. 제품 코드는 수정하지 마세요.');
  await plan.run('write_file', { path: 'plan.md', content: '# Implementation plan\nInspect, implement, and verify.\n' });
  await plan.run('write_file', { path: '.tmp-plan-check.cjs', content: 'console.log("checked");\n' });
  await plan.run('terminal', { command: 'node .tmp-plan-check.cjs' });
  fs.unlinkSync(path.join(plan.root, '.tmp-plan-check.cjs'));
  assert.equal(plan.runtime.actionFinalizationRecoveryInstruction('plan.md 작성 완료. 제품 코드는 변경하지 않았습니다.'), '', 'deleted newly-created scratch code must not demand product-code verification');
  assert.deepEqual(plan.runtime.completionEvidence.changedPaths, ['plan.md']);
  const resumed = new PrivateAgentRuntime(plan.options);
  resumed.restoreContinuationState(plan.runtime.continuationStateSnapshot());
  assert.equal(resumed.actionFinalizationRecoveryInstruction('Plan saved to plan.md.'), '', 'net changes must survive continuation');

  const legacy = new PrivateAgentRuntime(plan.options);
  const oldSnapshot = plan.runtime.continuationStateSnapshot();
  for (const row of oldSnapshot.fileDigests) delete row.baselineDigest;
  legacy.restoreContinuationState(oldSnapshot);
  assert.equal(legacy.actionFinalizationRecoveryInstruction('Plan saved to plan.md.'), '');
  assert.equal(legacy.completionEvidence.status, 'implemented_unverified', 'legacy missing baselines must remain unverified without forcing unrelated code work');
  assert(legacy.completionEvidence.changedPaths.includes('.tmp-plan-check.cjs'), 'missing baselines must not silently erase previously observed source changes');

  const deletion = fixture();
  await deletion.edit();
  fs.unlinkSync(path.join(deletion.root, 'value.cjs'));
  assert.ok(deletion.runtime.actionFinalizationRecoveryInstruction('Implemented; tests passed.'), 'deleting an existing source remains a code change');
  assert.ok(deletion.runtime.completionEvidence.changedPaths.includes('value.cjs'));

  const reverted = fixture();
  await reverted.edit();
  await reverted.run('write_file', { path: 'value.cjs', content: 'module.exports = 0;\n' });
  assert.ok(reverted.runtime.actionFinalizationRecoveryInstruction('Implemented; tests passed.'), 'reverting all work is not an implementation');
  assert.deepEqual(reverted.runtime.completionEvidence.changedPaths, []);

  const nextTask = fixture();
  await nextTask.edit();
  await nextTask.run('terminal', { command: 'node test.cjs' });
  assert.equal(nextTask.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'), '');
  nextTask.runtime.resetTurnLocalWorkState();
  nextTask.runtime.messages.push({ role: 'user', content: 'Revert the previous implementation. Please modify value.cjs back to its original value.' });
  await nextTask.run('write_file', { path: 'value.cjs', content: 'module.exports = 0;\n' });
  assert.ok(nextTask.runtime.actionFinalizationRecoveryInstruction('Implemented; tests pass.'));
  assert.deepEqual(nextTask.runtime.completionEvidence.changedPaths, ['value.cjs'], 'a new task needs its own starting state');
  console.log('SMOKE PASS: terminal/MCP mutations, Windows checks, optional verification, limits, scratch files and net changes');
}

main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
