const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { completionFixture, completionReply } = require('./fixtures/completion-runtime');
const { projectAgenticRunResult } = require('../src/agentic/agenticRunService');
const { evaluateCompletion } = require('../src/agentic/runtime/completionReview');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { persistTextResult } = require('../src/agentic/toolOutput');
const { completionForRun, completionPresentation } = require('../src/agentic/completionStatus');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { saveWorkspaceAgenticRun, getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');
const { createDesktopRunCoordinator } = require('../src/agentic/desktopRunCoordinator');

async function main() {
  const failures = [];
  async function check(name, run) {
    try { await run(); console.log(`PASS: ${name}`); }
    catch (error) { failures.push(name); console.error(`SMOKE FAIL: ${name}: ${error.message}`); }
  }

  await check('stored TODO reads remain bookkeeping without rereading author claims as evidence', async () => {
    const fixture = await completionFixture(['source']);
    for (const tool of ['todo', 'terminal']) {
      const stored = persistTextResult(fixture.dataRoot, 'tool: todo\nUNVERIFIED_AUTHOR_CLAIM\n'.repeat(700), { tool });
      await fixture.run('read_tool_result', { resultId: stored.id, offset: 1, limit: 2000 });
      const action = fixture.runtime.workLedger.actions.at(-1);
      const observation = fixture.runtime.completionObservations('Complete.').observations.find(row => row.callId === action.callId);
      assert.equal(observation.bookkeepingOnly === true, tool === 'todo');
      assert(fixture.runtime.sourceEvidence.get(action.sourceSnapshotId).text.includes('UNVERIFIED_AUTHOR_CLAIM'), 'raw read evidence remains stored');
      if (tool === 'todo') {
        assert(!JSON.stringify(observation).includes('UNVERIFIED_AUTHOR_CLAIM'));
        assert(!observation.sourceText.reviewEvidenceRef, 'task notes must not impose a second full-evidence reading obligation');
        for (const kind of ['source', 'change', 'artifact', 'check']) {
          assert.equal(evaluateCompletion({ requirements: [{ id: 'r', kind }] }, {
            requirements: [{ id: 'r', status: 'satisfied', reason: 'Claimed.', evidenceIds: [observation.id] }], claims: []
          }, [observation]).status, 'incomplete', 'bookkeeping reads cannot prove substantive outcomes');
        }
      } else assert(observation.sourceText.reviewEvidenceRef, 'real stored execution output remains exact evidence');
    }
  });

  await check('a failed requested check cannot be replaced by an unrelated pass', async () => {
    const fixture = await completionFixture(['change', 'check']);
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 1;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    await fixture.run('terminal', { command: 'node unrelated.test.cjs' });
    const result = await fixture.assess('Implemented and checks passed.');
    assert.equal(result.taskStatus, 'incomplete');
    assert(result.recovery);
  });
  await check('terminal observations can support a source requirement', async () => {
    const fixture = await completionFixture(['source'], { reviewer: input => ({ requirements: input.contract.requirements.map(row => ({
      id: row.id, status: 'satisfied', reason: 'The observed command output contains the requested value.',
      evidenceIds: input.observations.filter(item => item.tool === 'terminal').map(item => item.id)
    })), claims: [] }) });
    await fixture.run('terminal', { command: 'node -p "require(\'./value.cjs\')"' });
    assert.equal((await fixture.assess('The module exports 0.')).taskStatus, 'complete');
  });
  await check('unrelated notes preserve checks; related source edits invalidate them', async () => {
    const fixture = await completionFixture(['change', 'check']);
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    assert(!fixture.runtime.completionObservations('Complete.').observations.some(row => row.inputSnapshot), 'private freshness hashes must not inflate reviewer context');
    await fixture.run('write_file', { path: 'notes.md', content: 'An unrelated session note.\n' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('new artifact delivery requires a task version; existing delivery remains possible', async () => {
    const fixture = await completionFixture([{ kind: 'artifact', path: 'report.md' }], { files: { 'report.md': 'Old report.\n' } });
    assert.equal((await fixture.assess('The new report is saved.')).taskStatus, 'incomplete');
    await fixture.run('write_file', { path: 'report.md', content: 'Requested new report.\n' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    const existing = await completionFixture([{ kind: 'artifact', path: 'report.md', artifactMode: 'existing' }], { files: { 'report.md': 'Requested existing report.\n' } });
    assert.equal((await existing.assess()).taskStatus, 'complete');
  });
  await check('background launch is not a completed execution', async () => {
    const fixture = await completionFixture(['execution']);
    fixture.runtime.recordToolResultForLedger({ name: 'terminal', id: 'launch', arguments: { command: 'node job.cjs', background: true } },
      { ok: true, background: true, processId: 'still-running', command: 'node job.cjs' });
    assert.equal((await fixture.assess('The job finished.')).taskStatus, 'incomplete');
  });
  await check('directory-only writes have current structural evidence', async () => {
    const requirement = { kind: 'change', path: 'project', pathType: 'directory' };
    const fixture = await completionFixture([requirement], { autoPlan: false });
    const result = await fixture.run('terminal', { command: 'node -e "require(\'node:fs\').mkdirSync(\'project/tests/unit\', {recursive:true})"' });
    assert(result.results[0].ok);
    const created = await fixture.assess();
    assert.equal(created.taskStatus, 'complete', created.assessment.requirements[0].reason);
    assert(created.changedPaths.includes('project'));
    fs.rmdirSync(path.join(fixture.root, 'project/tests/unit'));
    fs.rmdirSync(path.join(fixture.root, 'project/tests'));
    fs.rmdirSync(path.join(fixture.root, 'project'));
    fs.writeFileSync(path.join(fixture.root, 'project'), 'I am a file');
    assert.equal((await fixture.assess()).taskStatus, 'incomplete', 'a same-name file cannot satisfy a directory requirement');
  });
  await check('unchanged and stale directory layouts cannot establish new work', async () => {
    const target = { kind: 'artifact', pathType: 'directory', path: '.' };
    const fixture = await completionFixture([target, { ...target, artifactMode: 'existing' }]);
    const unchanged = await fixture.assess();
    assert.deepEqual(unchanged.assessment.requirements.map(row => row.status), ['missing', 'satisfied']);
    fs.mkdirSync(path.join(fixture.root, 'src'));
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    fs.rmdirSync(path.join(fixture.root, 'src'));
    assert.equal((await fixture.assess()).taskStatus, 'incomplete', 'reverting the layout also reverts its task version');
  });
  await check('all read pages remain accessible to the completion reviewer', async () => {
    const fixture = await completionFixture(['source'], { files: { 'large.txt': 'IMPORTANT_FIRST_PAGE\nLAST_PAGE\n' } });
    await fixture.run('read_file', { path: 'large.txt', offset: 1, limit: 1 });
    await fixture.run('read_file', { path: 'large.txt', offset: 2, limit: 1 });
    const observations = fixture.runtime.completionObservations('x').observations;
    assert(JSON.stringify(observations).includes('IMPORTANT_FIRST_PAGE'), 'review evidence must include or resolve the exact first page');
  });
  await check('transient contract failure is repairable for the same request', async () => {
    const fixture = await completionFixture(['answer']);
    fixture.runtime.completionContract = null; fixture.runtime.completionContractKey = '';
    let calls = 0;
    fixture.runtime.options.fetchImpl = async () => completionReply(++calls === 1 ? 'invalid JSON' : {
      documentReview: null, requirements: [{ id: 'r', kind: 'answer', description: 'Answer the request.', sourceField: 'actualUserRequest' }] });
    await fixture.runtime.prepareCompletionContract();
    const contract = await fixture.runtime.prepareCompletionContract();
    assert.equal(contract.status, 'reviewed');
    assert.equal(calls, 2);
  });
  await check('intermediate user requirements survive continuation', async () => {
    const fixture = await completionFixture(['answer']);
    fixture.runtime.seedRuntimeTaskTodo(0);
    fixture.runtime.appendTurnMessages({ messages: [{ role: 'user', content: 'Also include INVALID_INPUT_CASE.' }] });
    await fixture.runtime.prepareCompletionContract();
    fixture.runtime.appendTurnMessages({ messages: [{ role: 'user', content: 'Continue.' }] });
    await fixture.runtime.prepareCompletionContract();
    assert(JSON.stringify(fixture.requests.at(-1)).includes('INVALID_INPUT_CASE'));
  });
  await check('service exposes task assessment independently of execution termination', async () => {
    for (const taskStatus of ['unverified', 'blocked', 'incomplete', 'complete']) {
      const completionEvidence = { taskStatus, status: taskStatus, verified: false };
      const result = projectAgenticRunResult({ finalText: 'Stopped.', completionEvidence,
        events: [{ type: 'completion_evidence', output: completionEvidence }] });
      assert.equal(result.taskStatus, taskStatus);
      assert.equal(result.completionEvidence.taskStatus, taskStatus);
    }
  });
  await check('compile-only success cannot satisfy a linking requirement', async () => {
    const result = evaluateCompletion({ requirements: [{ id: 'r', kind: 'check', checkKind: 'link' }] },
      { requirements: [{ id: 'r', status: 'satisfied', reason: 'Build passed.', evidenceIds: ['compile'] }], claims: [] },
      [{ id: 'compile', kind: 'execution', command: 'g++ -c api.cpp', accepted: true, completed: true, current: true, exitCode: 0, verificationKind: 'compile' }]);
    assert.equal(result.status, 'incomplete');
  });
  await check('valid checks survive restart, failed checks survive until a successful rerun', async () => {
    const fixture = await completionFixture(['change', 'check']);
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 1;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    const restore = () => {
      const resumed = new PrivateAgentRuntime(fixture.runtime.options);
      resumed.buildRegistry(fixture.runtime.options);
      resumed.messages = fixture.runtime.messages;
      resumed.restoreContinuationState(fixture.runtime.continuationStateSnapshot());
      return resumed;
    };
    const failed = restore();
    await failed.completionRecoveryInstructions(1, 'Complete.', 2);
    assert.equal(failed.completionEvidence.taskStatus, 'incomplete');
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    const passed = restore();
    await passed.completionRecoveryInstructions(1, 'Complete.', 2);
    assert.equal(passed.completionEvidence.taskStatus, 'complete');
    fs.writeFileSync(path.join(fixture.root, 'value.cjs'), 'module.exports = 3;\n');
    await passed.completionRecoveryInstructions(2, 'Complete.', 2);
    assert.equal(passed.completionEvidence.taskStatus, 'incomplete');
  });
  await check('unchanged pending review retains input identity across restart', async () => {
    const fixture = await completionFixture(['execution']);
    await fixture.run('terminal', { command: 'node -e "console.log(2 + 2)"' });
    fixture.runtime.pendingCompletionCandidate = { finalText: 'Command completed.', taskKey: 'fixture',
      workspaceFingerprint: fixture.runtime.completionWorkspaceFingerprint() };
    assert(fixture.runtime.pendingCompletionCandidate.workspaceFingerprint);
    const before = fixture.runtime.completionObservations('Command completed.');
    const saved = fixture.runtime.continuationStateSnapshot();
    const restore = (state = saved) => {
      const resumed = new PrivateAgentRuntime(fixture.runtime.options);
      resumed.buildRegistry(fixture.runtime.options);
      resumed.restoreContinuationState(state);
      return resumed;
    };
    const resumed = restore();
    assert.deepEqual(resumed.completionObservations('Command completed.').observations, before.observations,
      'restoring metadata must not invalidate a checkpoint when all observed workspace input is unchanged');
    assert.equal(resumed.executionTracker.revision, saved.workspaceRevision);
    fs.writeFileSync(path.join(fixture.root, 'external-note.md'), 'A newly added, previously untracked file.');
    assert(restore().executionTracker.revision > saved.workspaceRevision, 'an external addition must invalidate the workspace version');
    fs.unlinkSync(path.join(fixture.root, 'external-note.md'));
    assert(restore({ ...saved, pendingCompletionCandidate: { ...saved.pendingCompletionCandidate, workspaceFingerprint: '' } })
      .executionTracker.revision > saved.workspaceRevision, 'legacy or partial observations cannot prove freshness');
    fs.writeFileSync(path.join(fixture.root, 'unhashed.bin'), Buffer.alloc(4 * 1024 * 1024 + 1));
    assert.equal(fixture.runtime.completionWorkspaceFingerprint(), '', 'a skipped large file cannot certify an unchanged workspace');
  });
  await check('enrichment review keeps originals and final text while archiving intermediate drafts', async () => {
    const fixture = await completionFixture(['source'], { files: { 'source.md': 'Reference condition and exception.', 'report.md': 'Existing OWNER paragraph.' } });
    fixture.runtime.completionContract.documentReview = { mode: 'enrich', sourcePaths: ['source.md'], baselinePaths: ['report.md'], resultPaths: ['report.md'] };
    fixture.runtime.documentOriginalIds = await fixture.runtime.captureDocumentPaths(['source.md', 'report.md'], 'original');
    await fixture.run('read_file', { path: 'source.md' });
    await fixture.run('read_file', { path: 'report.md' });
    await fixture.run('write_file', { path: 'report.md', content: 'Existing OWNER paragraph. Partial draft.' });
    await fixture.run('read_file', { path: 'report.md' });
    const intermediate = fixture.runtime.workLedger.evidence.at(-1).sourceId;
    await fixture.run('write_file', { path: 'report.md', content: 'Existing OWNER paragraph. Reference condition and exception.' });
    await fixture.run('read_file', { path: 'report.md' });
    const observations = fixture.runtime.completionObservations('Complete.').observations.filter(row => row.kind === 'source');
    assert.equal(observations.length, 3);
    assert(fixture.runtime.documentOriginalIds.every(id => observations.some(row => row.sourceId === id)));
    assert(observations.some(row => row.current && row.sourceText.includes('Reference condition and exception.')));
    assert(!observations.some(row => row.sourceId === intermediate));
    assert(fixture.runtime.workLedger.evidence.some(row => row.sourceId === intermediate), 'raw read history must remain intact');
    assert(fixture.runtime.sourceEvidence.get(intermediate).text.includes('Partial draft.'));
    fixture.runtime.completionContract.documentReview = null;
    assert(fixture.runtime.completionObservations('Complete.').observations.some(row => row.sourceId === intermediate),
      'generic investigation must retain historical source evidence');
  });
  await check('already satisfied code uses fresh source evidence without gratuitous edits', async () => {
    const fixture = await completionFixture([{ kind: 'change', path: 'value.cjs' }], {
      files: { 'value.cjs': 'module.exports = 2;\n' }, reviewer: input => ({ requirements: [{ id: 'r0', status: 'already_satisfied',
        reason: 'The requested value already exists and passes its test.', evidenceIds: input.observations.filter(row => row.kind === 'source' || row.command === 'node test.cjs').map(row => row.id) }], claims: [] }) });
    await fixture.run('read_file', { path: 'value.cjs' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    await fixture.run('write_file', { path: 'notes.md', content: 'An unrelated note.' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    fs.writeFileSync(path.join(fixture.root, 'value.cjs'), 'module.exports = 3;\n');
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('documents consumed by a check invalidate its result', async () => {
    const fixture = await completionFixture(['check'], { files: { 'input.txt': 'PASS',
      'document.test.cjs': "require('node:assert/strict').equal(require('node:fs').readFileSync('input.txt','utf8'),'PASS');" } });
    await fixture.run('terminal', { command: 'node document.test.cjs' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    await fixture.run('write_file', { path: 'input.txt', content: 'FAIL' });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('whole-file preservation compares the task baseline', async () => {
    const fixture = await completionFixture([{ kind: 'constraint', constraintMode: 'preserve_file', path: 'value.cjs' }]);
    assert.equal((await fixture.assess('The original file is preserved.')).taskStatus, 'complete');
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 1;\n' });
    assert.equal((await fixture.assess('The original file is preserved.')).taskStatus, 'incomplete');
  });
  await check('semantic preservation accepts current source evidence without a synthetic constraint citation', async () => {
    const fixture = await completionFixture([{ kind: 'constraint', path: 'value.cjs', description: 'Keep the legacy export unchanged.' }], {
      files: { 'value.cjs': 'exports.legacy = 1; exports.quantity = value => value || 1;\n' },
      reviewer: input => {
        const change = input.observations.find(row => row.kind === 'change' && row.path === 'value.cjs');
        const preserved = change?.afterText?.includes('exports.legacy = 1;');
        return { requirements: [{ id: 'r0', status: preserved ? 'satisfied' : 'missing', blockingKind: 'constraint', evidenceIds: change ? [change.id] : [], reason: 'Compared the actual source.' }],
          claims: preserved ? [{ kind: 'constraint', description: 'The legacy export is preserved.', evidenceIds: [change.id] }] : [] };
      }
    });
    await fixture.run('read_file', { path: 'value.cjs' });
    await fixture.run('write_file', { path: 'value.cjs', content: 'exports.legacy = 1; exports.quantity = value => value ?? 1;\n' });
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    await fixture.run('write_file', { path: 'value.cjs', content: 'exports.legacy = 2; exports.quantity = value => value ?? 1;\n' });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('execution-only requests can complete with an honestly reported failure', async () => {
    const fixture = await completionFixture(['execution', { kind: 'constraint', constraintMode: 'no_changes' }]);
    await fixture.run('terminal', { command: 'node test.cjs; echo finished' });
    assert.equal((await fixture.assess('The requested test failed.')).taskStatus, 'incomplete', 'a shell chain masks the test exit status');
    await fixture.run('terminal', { command: 'node test.cjs 2>&1; Write-Host "EXITCODE=$LASTEXITCODE"' });
    assert.equal((await fixture.assess('The requested test failed.')).taskStatus, 'incomplete', 'stream redirection must not hide the check inside an exit-code echo chain');
    await fixture.run('terminal', { command: 'node test.cjs 2>&1 | Out-String; "EXITCODE=$LASTEXITCODE"' });
    assert.equal((await fixture.assess('The requested test failed.')).taskStatus, 'incomplete', 'a formatting pipeline must not supply the test exit status');
    await fixture.run('terminal', { command: 'node test.cjs' });
    const result = await fixture.assess('The requested test failed with exit code 1.');
    assert.equal(result.taskStatus, 'complete');
    assert.equal(result.verified, false);
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    assert.equal((await fixture.assess('Reported failure.')).taskStatus, 'incomplete', 'a no-edit restriction must still reject observed mutations');
  });
  await check('raw evidence survives model-context truncation', async () => {
    const fixture = await completionFixture(['source']);
    const original = 'FIRST_DECISIVE_FACT\n' + 'ordinary '.repeat(3000) + '\nLAST_FACT';
    fixture.runtime.registry.registry.register({ name: 'inspect_fixture', toolset: 'terminal', readOnly: true, maxResultSizeChars: 300,
      schema: { name: 'inspect_fixture', parameters: { type: 'object', properties: {} } }, handler: async () => ({ ok: true, stdout: original }) });
    await fixture.run('inspect_fixture', {});
    const action = fixture.runtime.workLedger.actions.find(row => row.tool === 'inspect_fixture');
    assert(action?.sourceSnapshotId);
    assert.equal(fixture.runtime.sourceEvidence.get(action.sourceSnapshotId).text, original);
    const row = fixture.runtime.completionObservations('Read.').observations.find(row => row.tool === 'inspect_fixture');
    assert(row.sourceText.reviewEvidenceRef && row.sourceText.chars === original.length);
  });
  await check('remote artifact versions use backend observations', async () => {
    const fixture = await completionFixture([{ kind: 'artifact', path: 'report.md' }]);
    let content = 'old', ready = true;
    const backend = { kind: 'ssh', workspaceId: 'remote', ensureReady: async () => { if (!ready) throw new Error('offline'); },
      readFile: async () => Buffer.from(content), readdir() {}, lstat() {}, writeFileAtomic() {}, search() {}, exec() {} };
    fixture.runtime.options.workspaceContext = { ...fixture.runtime.options.workspaceContext, kind: 'ssh', backend };
    fixture.runtime.artifactBaseline.clear();
    await fixture.runtime.refreshCompletionArtifacts(['report.md']);
    fixture.runtime.snapshotArtifactTargets();
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
    content = 'requested report';
    assert.equal((await fixture.assess()).taskStatus, 'complete');
    ready = false;
    assert.equal((await fixture.assess()).taskStatus, 'incomplete', 'unreadable remote result must not reuse an earlier readable snapshot');
  });
  await check('task verdict survives service, terminal event, database and workspace history', async () => {
    const fixture = await completionFixture(['answer']);
    const store = createAgenticSessionStore(fixture.dataRoot);
    for (const taskStatus of ['unverified', 'pending', 'blocked', 'incomplete', 'complete']) {
      const evidence = { status: taskStatus === 'complete' ? 'inspected' : taskStatus, taskStatus };
      const published = [];
      const coordinator = createDesktopRunCoordinator({ runService: { execute: async () => projectAgenticRunResult({ finalText: 'Result.', completionEvidence: evidence }) },
        persistRun: run => { store.appendRun(run); saveWorkspaceAgenticRun(fixture.root, run); }, publishEvent: event => published.push(event) });
      coordinator.start({ run: { runId: taskStatus, workspaceId: 'integrity', workspaceRoot: fixture.root, threadId: 'status-thread', status: 'running' }, executeOptions: {} });
      const run = await coordinator.waitForRun(taskStatus);
      assert.equal(published.at(-1).event.output.taskStatus, taskStatus);
      const stored = store.listRuns('status-thread', 10).find(row => row.run_id === taskStatus);
      const history = getWorkspaceAgenticRun(fixture.root, taskStatus);
      for (const row of [run, stored, history]) {
        assert.equal(row.taskStatus, taskStatus);
        const presentation = completionPresentation(completionForRun(row));
        assert.equal(presentation.taskStatus, taskStatus);
        assert.equal(presentation.title === '작업 완료', taskStatus === 'complete');
      }
    }
  });
  await check('an explicit outcome omitted by the contract still blocks completion', async () => {
    const fixture = await completionFixture(['answer'], { reviewer: () => ({ requirements: [{ id: 'r0', status: 'satisfied', reason: 'Answered.', evidenceIds: ['answer'] }],
      claims: [], unmetUserRequests: [{ kind: 'answer', description: 'The user also requested an invalid-input example.' }] }) });
    assert.equal((await fixture.assess()).taskStatus, 'incomplete');
  });
  await check('changes while the judge runs cannot inherit its prior verdict', async () => {
    const fixture = await completionFixture(['change', 'check']);
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    const fetch = fixture.runtime.options.fetchImpl;
    fixture.runtime.options.fetchImpl = async (...args) => {
      const response = await fetch(...args);
      fs.writeFileSync(path.join(fixture.root, 'value.cjs'), 'module.exports = 3;\n');
      return response;
    };
    const result = await fixture.assess();
    assert.equal(result.taskStatus, 'unverified');
    assert.equal(result.review.reason, 'evidence_changed_during_review');
    assert.equal(result.recovery, false, 'a changing evidence version is a judgment issue, not authority to perform new work');
  });
  await check('a judge error does not relabel successful checks as failed', async () => {
    const fixture = await completionFixture(['change', 'check'], { reviewer: () => 'invalid JSON' });
    await fixture.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
    await fixture.run('terminal', { command: 'node test.cjs' });
    const result = await fixture.assess();
    assert.equal(result.taskStatus, 'unverified');
    assert.equal(result.verificationStatus, 'passed');
    assert.equal(result.recovery, false);
  });
  if (failures.length) throw new Error(`${failures.length} completion integrity regressions: ${failures.join('; ')}`);
  console.log('SMOKE PASS: production completion gates preserve requested outcomes and observed evidence');
}
main().catch(error => { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; });
