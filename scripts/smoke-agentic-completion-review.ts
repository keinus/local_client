const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { parseCompletionContract, parseCompletionReview, evaluateCompletion, createCompletionContract, reviewCompletion } = require('../src/agentic/runtime/completionReview');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { completionFixture, completionReply } = require('./fixtures/completion-runtime');

async function contractPathRegressions() {
  const request = '회귀 테스트를 추가해 실행하세요. 기존 smoke-test.cjs는 수정하지 마세요.';
  const observations = [{ id: 'tests', kind: 'artifact', path: 'quantity.test.cjs', pathType: 'file', exists: true, readable: true, taskVersion: true }];
  const review = { requirements: [{ id: 'r1', status: 'satisfied', evidenceIds: ['tests'], reason: 'Regression tests were added.' }], claims: [] };
  for (const persistent of [false, true]) {
    let calls = 0;
    const result = await createCompletionContract({ actualUserRequest: request }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (++calls === 2) assert(body.messages.some(row => row.content.includes('CONTRACT PATH CORRECTION')));
        return completionReply({ documentReview: null, requirements: [{ id: 'r1', kind: 'artifact', sourceField: 'actualUserRequest',
          description: 'Add regression tests.', ...(persistent || calls === 1 ? { path: 'regression-test.cjs', pathType: 'file' } : {}) }] });
      }
    });
    assert.equal(calls, 2, 'repair an invented output name before fixing completion requirements');
    assert.equal(result.status, persistent ? 'unavailable' : 'reviewed');
    if (persistent) assert.equal(result.reason, 'invalid_contract_paths');
    else {
      assert.equal(result.requirements[0].path, undefined);
      assert.equal(evaluateCompletion(result, review, observations).status, 'complete', 'a valid test file may use the worker-chosen name');
    }
  }
  for (const row of [
    { request: { actualUserRequest: 'Create quantity.test.cjs.' }, path: 'quantity.test.cjs', valid: true },
    { request: { actualUserRequest: 'quantity.test.cjs를 생성하세요.' }, path: 'quantity.test.cjs', valid: true },
    { request: { actualUserRequest: '보고서를 다음 파일로 저장하세요:report.md' }, path: 'report.md', valid: true },
    { request: { actualUserRequest: 'Write output:report.md' }, path: 'report.md', valid: true },
    { request: { actualUserRequest: 'Save C:report.md' }, path: 'report.md', valid: false },
    { request: { actualUserRequest: 'Save C:./report.md' }, path: 'report.md', valid: false },
    { request: { actualUserRequest: 'Save C:report.md' }, path: 'C:report.md', valid: true },
    { request: { actualUserRequest: 'Save C:\\out\\report.md' }, path: 'C:/out/report.md', valid: true },
    { request: { actualUserRequest: 'Create ./tests/수량.test.cjs.' }, path: 'tests\\수량.test.cjs', valid: true },
    { request: { actualUserRequest: 'Create scaffold/src/main.c.' }, path: 'scaffold', pathType: 'directory', valid: true },
    { request: { actualUserRequest: 'Create scaffolding/src/main.c.' }, path: 'scaffold', pathType: 'directory', valid: false },
    { request: { actualUserRequest: '계속', taskInstructions: 'Create tests/quantity.test.cjs.' }, path: 'tests/quantity.test.cjs', valid: true },
    { request: { actualUserRequest: 'Create the requested layout at the workspace root.' }, path: '.', pathType: 'directory', valid: true },
    { request: { actualUserRequest: 'Follow AGENTS.md for the report.', projectGuidance: { files: [{ content: 'Save the report as findings.md.' }] } }, path: 'findings.md', valid: true },
    { request: { actualUserRequest: request }, path: 'test.cjs', valid: false },
    { request: { actualUserRequest: 'Create quantity.test.cjs.bak.' }, path: 'quantity.test.cjs', valid: false },
    { request: { actualUserRequest: request, previousContract: { requirements: [{ path: 'regression-test.cjs' }] } }, path: 'regression-test.cjs', valid: false }
  ]) {
    const result = await createCompletionContract(row.request, {
      runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
      fetchImpl: async () => completionReply({ documentReview: null, requirements: [{ id: 'r1', kind: 'artifact',
        sourceField: 'actualUserRequest', description: 'Deliver the requested artifact.', path: row.path, pathType: row.pathType || 'file' }] })
    });
    assert.equal(result.status, row.valid ? 'reviewed' : 'unavailable', row.path);
    if (row.valid && row.path === 'quantity.test.cjs') {
      assert.equal(evaluateCompletion(result, review, observations).status, 'complete');
      assert.equal(evaluateCompletion(result, review, [{ ...observations[0], path: 'other.test.cjs' }]).status, 'incomplete', 'explicit filenames remain mandatory');
    }
  }
}

async function artifactCitationRegressions() {
  for (const target of ['requirement', 'claim']) for (const wrongKind of [false, true]) for (const persistent of [false, true]) {
    let reviews = 0;
    const fixture = await completionFixture([{ kind: 'change', path: 'report.md' }, { kind: 'artifact', path: 'report.md' }], {
      reviewer: input => {
        const body = fixture.requests.at(-1);
        reviews++;
        if (reviews === 2) {
          assert(body.messages.some(row => row.role === 'assistant' && row.content.includes('The report was saved.')),
            'citation repair retains the original verdict and claims');
          assert(body.messages.some(row => row.content.includes('EVIDENCE TYPE CORRECTION')));
        }
        const invalid = persistent || reviews === 1;
        const wrongIds = wrongKind ? [input.observations.find(row => row.kind === 'execution' && row.tool === 'write_file').id] : [];
        return {
          requirements: input.contract.requirements.map(row => ({ id: row.id, status: 'satisfied', reason: 'The report was saved.',
            evidenceIds: invalid && target === 'requirement' ? wrongIds
              : input.observations.filter(item => item.kind === row.kind && item.path === row.path).map(item => item.id) })),
          claims: [{ kind: 'artifact', description: 'The report was saved.',
            evidenceIds: invalid && target === 'claim' ? wrongIds
              : input.observations.filter(row => row.kind === 'artifact' && row.path === 'report.md').map(row => row.id) }],
          unmetUserRequests: []
        };
      }
    });
    await fixture.run('write_file', { path: 'report.md', content: '# Requested report\nAll requested content.\n' });
    const result = await fixture.assess('The report was saved.');
    assert.equal(reviews, 2, 'existing change/artifact evidence gets exactly one citation repair');
    assert.equal(result.recovery, false, 'a citation mistake must not request another file write');
    assert.equal(result.taskStatus, persistent ? 'unverified' : 'complete');
    if (persistent) assert.equal(result.review.reason, 'invalid_review_evidence_types');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'report.md'), 'utf8'), '# Requested report\nAll requested content.\n');
    assert.equal(fixture.runtime.workLedger.actions.filter(row => row.tool === 'write_file').length, 1);
  }

  for (const defect of ['missing', 'other_path', 'stale']) {
    let reviews = 0;
    const fixture = await completionFixture([{ kind: 'artifact', path: 'report.md' }], { reviewer: () => {
      reviews++;
      return { requirements: [{ id: 'r0', status: 'satisfied', reason: 'Claimed saved.', evidenceIds: ['answer'] }], claims: [] };
    } });
    if (defect === 'other_path') await fixture.run('write_file', { path: 'other.md', content: 'Unrelated output.\n' });
    if (defect === 'stale') {
      await fixture.run('write_file', { path: 'report.md', content: 'Removed output.\n' });
      fs.unlinkSync(path.join(fixture.root, 'report.md'));
    }
    const result = await fixture.assess('The report was saved.');
    assert.equal(reviews, 1, 'absent, unrelated or deleted outputs require work, not citation repair');
    assert.equal(result.taskStatus, 'incomplete');
    assert(result.recovery);
  }

  let reviews = 0;
  const omission = 'The requested exception is absent from the report.';
  const fixture = await completionFixture([{ kind: 'artifact', path: 'report.md' }], { reviewer: input => {
    reviews++;
    return { requirements: [{ id: 'r0', status: reviews === 1 ? 'satisfied' : 'missing', blockingKind: 'artifact',
      reason: reviews === 1 ? 'Claimed saved.' : omission,
      evidenceIds: reviews === 1 ? ['answer'] : input.observations.filter(row => row.kind === 'artifact').map(row => row.id) }],
      claims: [], unmetUserRequests: [{ kind: 'artifact', description: 'Include the requested exception.' }] };
  } });
  await fixture.run('write_file', { path: 'report.md', content: 'Incomplete report.\n' });
  const result = await fixture.assess('The report was saved.');
  assert.equal(reviews, 2);
  assert.equal(result.taskStatus, 'incomplete', 'compatible file evidence does not waive semantic omissions');
  assert(result.recovery);
  assert.equal(result.assessment.requirements[0].reason, omission);
  assert.deepEqual(result.assessment.unmetUserRequests, ['Include the requested exception.']);

  let counterEvidenceReviews = 0;
  const wrongPath = await completionFixture([{ kind: 'artifact', path: 'report.md' }], {
    documentReview: { mode: 'edit', sourcePaths: ['value.cjs'], resultPaths: ['report.md'] },
    reviewer: input => {
      counterEvidenceReviews++;
      const missing = input.observations.find(row => row.kind === 'artifact' && row.path === 'report.md');
      return { requirements: [{ id: 'r0', status: 'missing', blockingKind: 'artifact', evidenceIds: [missing.id], reason: 'The requested report.md is absent; other.md is unrelated.' }],
        claims: [{ kind: 'artifact', description: 'Saved report.md.', evidenceIds: [missing.id] }], unmetUserRequests: [] };
    }
  });
  await wrongPath.run('read_file', { path: 'value.cjs' });
  await wrongPath.run('write_file', { path: 'other.md', content: 'Analysis at the wrong path.\n' });
  const wrongPathResult = await wrongPath.assess('Saved report.md.');
  assert.equal(counterEvidenceReviews, 1, 'a typed observation of a missing file is counterevidence, not a citation mistake');
  assert.equal(wrongPathResult.taskStatus, 'incomplete');
  assert.equal(wrongPathResult.assessment.unsupportedClaims.length, 1, 'retain the false saved-file claim for correction');
  assert(wrongPathResult.recovery);
}

async function answerCompletionRegressions() {
  const candidate = 'The requested analysis explains the concept and its cause.';
  for (const wrongKind of [false, true]) for (const persistent of [false, true]) {
    let reviews = 0;
    const authorRequests = [];
    const runtime = new PrivateAgentRuntime({
      runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
      toolsets: ['conversation'], maxSteps: 3,
      messages: [{ role: 'user', content: 'Explain this concept.' }],
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (body.messages[0].content.startsWith('Define task')) return completionReply({ requirements: [
          { id: 'answer-required', kind: 'answer', description: '분석 답변 제공', sourceField: 'actualUserRequest' }
        ], documentReview: null, tasks: [] });
        const input = JSON.parse(body.messages[1].content);
        reviews++;
        if (reviews === 2) {
          assert(body.messages.some(row => row.role === 'assistant' && row.content.includes('Analysis provided.')),
            'citation repair retains the review findings instead of discarding the verdict');
          assert(body.messages.some(row => row.content.includes('ANSWER EVIDENCE CORRECTION')));
        }
        const invalid = persistent || reviews === 1;
        return completionReply({ requirements: [{ id: 'answer-required', status: 'satisfied', reason: 'Analysis provided.',
          evidenceIds: invalid ? wrongKind ? [input.observations.find(row => row.kind === 'constraint').id] : [] : ['answer']
        }], claims: [] });
      }
    });
    runtime.requestToolChatWithFallback = async request => {
      authorRequests.push(JSON.parse(JSON.stringify(request.messages)));
      return { content: candidate, toolCalls: [], finishReason: 'stop' };
    };
    const result = await runtime.runConversation();
    assert.equal(authorRequests.length, 1, 'a malformed answer citation must not restart answer generation');
    assert.equal(reviews, 2, 'answer citation repair must be bounded to one attempt');
    if (persistent) assert(result.finalText.endsWith(candidate) && result.finalText.includes('작업 완료를 확인할 수 없습니다.'));
    else assert.equal(result.finalText, candidate);
    assert(!result.events.some(row => row.type === 'recovery'));
    assert.equal(result.completionEvidence.taskStatus, persistent ? 'unverified' : 'complete');
    assert.equal(result.completionEvidence.verified, false, 'a prose outcome is not a passing execution check');
    if (persistent) {
      assert.equal(result.completionEvidence.review.reason, 'invalid_review_answer_evidence');
      assert(!runtime.todoStore.list().some(row => row.status === 'completed'));
    }
  }

  let reviews = 0;
  const authorRequests = [];
  const missingReason = 'The requested exception is still missing.';
  const runtime = new PrivateAgentRuntime({
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
    toolsets: ['conversation'], maxSteps: 4,
    messages: [{ role: 'user', content: 'Explain the concept including its exception.' }],
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.messages[0].content.startsWith('Define task')) return completionReply({ requirements: [
        { id: 'answer-required', kind: 'answer', description: 'Explain the concept and exception.', sourceField: 'actualUserRequest' }
      ], documentReview: null, tasks: [] });
      return completionReply({ requirements: [{ id: 'answer-required', status: ++reviews < 3 ? 'missing' : 'satisfied', blockingKind: 'answer',
        reason: reviews < 3 ? missingReason : 'The explanation includes the exception.', evidenceIds: ['answer']
      }], claims: [] });
    }
  });
  runtime.requestToolChatWithFallback = async request => {
    authorRequests.push(JSON.parse(JSON.stringify(request.messages)));
    return { content: `${candidate} Revision ${authorRequests.length}.`, toolCalls: [], finishReason: 'stop' };
  };
  const result = await runtime.runConversation();
  assert.equal(authorRequests.length, 3, 'genuinely missing prose outcomes still require continuation');
  for (let index = 1; index < authorRequests.length; index++) {
    const history = authorRequests[index];
    assert.deepEqual(history.filter(row => row.role === 'assistant').map(row => row.content),
      Array.from({ length: index }, (_, revision) => `${candidate} Revision ${revision + 1}.`),
      'each rejected candidate is retained exactly once for targeted continuation');
    assert(history.some(row => row.agenticInternal === 'recovery' && row.content.includes(missingReason)),
      'continuation retains the concrete missing outcome');
  }
  assert.equal(result.completionEvidence.taskStatus, 'complete');
  assert.equal(result.events.filter(row => row.type === 'final_text').length, 1, 'rejected candidates are not final answers');
}

async function main() {
  await contractPathRegressions();
  for (const constraintMode of ['no_changes', 'preserve_file']) for (const persistent of [false, true]) {
    let calls = 0;
    const result = await createCompletionContract({ actualUserRequest: 'Save note.md with the supplied text; no other file changes.' }, {
      runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (++calls === 2) assert(body.messages.some(row => row.content.includes('CONTRACT SCOPE CORRECTION')));
        return completionReply({ documentReview: null, requirements: [
          { id: 'r1', kind: 'artifact', path: 'note.md', description: 'Save the requested note.', sourceField: 'actualUserRequest' },
          { id: 'r2', kind: 'constraint', description: 'No other file changes.', sourceField: 'actualUserRequest',
            ...(persistent || calls === 1 ? { constraintMode, ...(constraintMode === 'preserve_file' ? { path: 'note.md' } : {}) } : {}) }
        ] });
      }
    });
    assert.equal(calls, 2, 'repair contradictory artifact/no-change scope before starting work');
    assert.equal(result.status, persistent ? 'unavailable' : 'reviewed');
    if (persistent) assert.equal(result.reason, 'invalid_contract_scope');
    else assert.equal(result.requirements[1].constraintMode, undefined, 'the model corrects the exception scope, never a silent relaxation');
  }
  await answerCompletionRegressions();
  await artifactCitationRegressions();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-contract-'));
  let sequence = 0;
  const fixture = async (kinds, reviewer, task = 'Perform the requested fixture outcomes.') => {
    const root = path.join(dataRoot, `repo-${++sequence}`);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'value.cjs'), 'module.exports = 0;\n');
    fs.writeFileSync(path.join(root, 'test.cjs'), "require('node:assert/strict').equal(require('./value.cjs'), 2);\n");
    const requests = [];
    const requirements = kinds.map((kind, index) => ({ id: `r${index}`, kind, description: `Requested ${kind} outcome`, sourceField: 'actualUserRequest' }));
    const options = { dataRoot, runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' },
      workspaceContext: { workspaceRoot: root, workspaceId: `contract-${sequence}`, policy: { writeMode: 'allow', executeMode: 'allow', readRoots: [root] } },
      toolsets: ['private_agent'], agenticConfig: { approvals: { mode: 'off' } },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        requests.push(body);
        assert(!body.tools?.length, 'contract/evaluation cannot execute tools');
        const input = JSON.parse(body.messages[1].content);
        const isContract = body.messages[0].content.startsWith('Define task completion requirements');
        if (isContract) assert(!input.observations && !input.candidateAnswer, 'requirements cannot be tailored to the candidate answer');
        const value = isContract ? { requirements, documentReview: null } : reviewer(input);
        return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: typeof value === 'string' ? value : JSON.stringify(value) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { 'content-type': 'application/json' } });
      } };
    const runtime = new PrivateAgentRuntime(options);
    runtime.registry = createAgenticToolRegistry(options);
    runtime.messages = [{ role: 'user', content: task }];
    await runtime.prepareCompletionContract();
    const run = (name, args) => {
      if (name === 'terminal') require('./fixtures/verification-plan').registerFixtureCheck(runtime, args.command, args.workdir || '.', args.args);
      return runtime.executeToolCalls([{ id: `call-${++sequence}`, name, arguments: args }], sequence, 'native');
    };
    return { runtime, requests, requirements, options, run, root };
  };
  const satisfy = (input) => ({ requirements: input.contract.requirements.map((row) => ({ id: row.id, status: 'satisfied', reason: 'The outcome is supported.',
    evidenceIds: input.observations.filter((item) => item.kind === (row.kind === 'check' ? 'execution' : row.kind)).map((item) => item.id) })), claims: [] });
  const missing = (input) => ({ requirements: input.contract.requirements.map((row) => ({ id: row.id, status: 'missing', blockingKind: row.kind, reason: 'Required evidence is absent.', evidenceIds: [] })), claims: [] });

  // Task text is opaque to the runtime: the same words can lead to different
  // obligations. This tests the contract, not a language-specific phrase list.
  for (const task of ['General question.', 'Unfamiliar wording in any language.', 'A reference discussing edits and tests.']) {
    const answer = await fixture(['answer'], satisfy, task);
    const result = await answer.runtime.completionRecoveryInstructions(1, 'Requested explanation.', 0);
    assert(!result.workRecovery && !result.actionRecovery && !result.artifactRecovery);
    assert.equal(answer.runtime.completionEvidence.taskStatus, 'complete');
    assert.equal(answer.runtime.completionEvidence.verificationStatus, 'not_run');
    assert.equal(answer.runtime.completionEvidence.verified, false);
    assert.equal(answer.requests.length, 2);
    await answer.runtime.completionRecoveryInstructions(1, 'Requested explanation.', 0);
    assert.equal(answer.requests.length, 2, 'identical evaluation must reuse its verdict');
    assert.equal(answer.runtime.usageTotals.inputTokens, 20);
  }
  const inspection = await fixture(['source', 'answer'], satisfy);
  assert((await inspection.runtime.completionRecoveryInstructions(1, 'Source explanation.', 0)).workRecovery.includes('Do not modify'));
  await inspection.run('read_file', { path: 'value.cjs' });
  assert(!(await inspection.runtime.completionRecoveryInstructions(2, 'Source explanation.', 1)).workRecovery);
  assert.equal(inspection.runtime.completionEvidence.taskStatus, 'complete');
  assert.equal(inspection.requests.filter((body) => body.messages[0].content.startsWith('Define task')).length, 1, 'criteria must remain fixed during recovery');

  const pending = await fixture(['answer'], satisfy);
  pending.runtime.reviewDocumentCompletion = async () => ({ status: 'pending', reason: 'fixture_interruption' });
  await assert.rejects(pending.runtime.completionRecoveryInstructions(1, 'Saved final candidate.', 0), /agentic_document_review_pending/);
  const pendingReplies = pending.runtime.events.filter(event => event.type === 'final_text');
  assert.equal(pendingReplies.length, 1);
  assert(pendingReplies[0].text.includes('종료 검증이 아직 끝나지 않아') && pendingReplies[0].text.endsWith('Saved final candidate.'));
  const saved = pending.runtime.continuationStateSnapshot();
  assert.equal(saved.pendingCompletionCandidate?.finalText, 'Saved final candidate.', 'a pending review must persist the exact candidate');
  assert.equal(saved.lifecycle, 'active', 'pending final review remains active even when all TODOs are complete');
  assert.equal(pending.runtime.continuationStateSnapshot('paused').lifecycle, 'paused');
  for (const amended of [false, true]) {
    const resumed = new PrivateAgentRuntime({ ...pending.options, __longLivedSession: true, maxSteps: 1,
      messages: [{ role: 'user', content: amended ? 'Give an updated explanation.' : '계속해.' }] });
    resumed.restoreContinuationState(saved);
    resumed.messages = [...pending.runtime.messages];
    let reviewedTaskIds;
    resumed.reviewDocumentCompletion = async () => { reviewedTaskIds = resumed.todoStore.list().map(row => row.id); return { status: 'pass' }; };
    let authorCalls = 0;
    resumed.requestToolChatWithFallback = async () => { authorCalls++; return { content: 'Updated candidate.', toolCalls: [], finishReason: 'stop' }; };
    const result = await resumed.runConversation();
    assert.equal(authorCalls, amended ? 1 : 0, 'only an unchanged task may resume its pending review without authoring again');
    assert.equal(result.finalText, amended ? 'Updated candidate.' : 'Saved final candidate.');
    assert.equal(result.completionEvidence.taskStatus, 'complete');
    if (!amended) assert.deepEqual(reviewedTaskIds, saved.todos.map(row => row.id), 'review resume must not create a new TODO and invalidate its checkpoint key');
    assert.equal(resumed.continuationStateSnapshot().pendingCompletionCandidate, null, 'settled candidates must not survive completion');
  }

  const execution = await fixture(['execution'], satisfy);
  await execution.run('terminal', { command: 'node test.cjs' });
  assert(!(await execution.runtime.completionRecoveryInstructions(1, 'The command failed with exit code 1.', 1)).workRecovery);
  assert.equal(execution.runtime.completionEvidence.taskStatus, 'complete', 'failed execution can be a completed reporting task');
  assert.equal(execution.runtime.completionEvidence.verified, false);

  const change = await fixture(['change', 'check'], satisfy);
  assert((await change.runtime.completionRecoveryInstructions(1, 'Implemented.', 0)).workRecovery);
  await change.run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
  assert(!(await change.runtime.completionRecoveryInstructions(2, 'Implemented.', 1)).workRecovery);
  assert.equal(change.runtime.completionEvidence.verificationStatus, 'not_run');
  assert.equal(change.runtime.completionEvidence.verified, false);
  await change.run('terminal', { command: 'node test.cjs' });
  assert(!(await change.runtime.completionRecoveryInstructions(3, 'Implemented and checked.', 2)).workRecovery);
  assert.equal(change.runtime.completionEvidence.verified, true);
  await change.run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
  assert((await change.runtime.completionRecoveryInstructions(4, 'Implemented and checked.', 3)).workRecovery, 'stale checks cannot satisfy a current check requirement');

  const artifact = await fixture(['artifact'], satisfy);
  assert((await artifact.runtime.completionRecoveryInstructions(1, 'Artifact delivered.', 0)).workRecovery);
  await artifact.run('write_file', { path: 'report.md', content: '# Report\n' });
  assert(!(await artifact.runtime.completionRecoveryInstructions(2, 'Artifact delivered.', 1)).workRecovery);

  const claims = await fixture(['answer'], (input) => ({ ...satisfy(input), claims: [{ kind: 'check', description: 'Tests passed.', evidenceIds: ['answer'] }] }));
  assert((await claims.runtime.completionRecoveryInstructions(1, 'Tests passed.', 0)).workRecovery.includes('Correct unsupported success claims'));
  const invalidIds = await fixture(['answer'], (input) => ({ ...satisfy(input), claims: [{ kind: 'check', description: 'Tests passed.', evidenceIds: ['fabricated'] }] }));
  assert(!(await invalidIds.runtime.completionRecoveryInstructions(1, 'Tests passed.', 0)).workRecovery,
    'a malformed judge response must not trigger implementation work');
  assert.equal(invalidIds.runtime.completionEvidence.taskStatus, 'unverified');
  assert.equal(invalidIds.runtime.completionEvidence.review.reason, 'invalid_review_evidence_ids');
  const blocked = await fixture(['check'], (input) => ({ requirements: input.contract.requirements.map((row) => ({ id: row.id, status: 'blocked', evidenceIds: [], reason: 'The user must supply the missing environment.' })), claims: [] }));
  require('./fixtures/verification-plan').registerFixtureCheck(blocked.runtime, 'node test.cjs');
  assert(!(await blocked.runtime.completionRecoveryInstructions(1, 'Cannot verify without the required environment.', 0)).workRecovery);
  assert.equal(blocked.runtime.completionEvidence.taskStatus, 'blocked');

  const unavailable = await fixture(['change'], () => 'invalid response');
  assert(!(await unavailable.runtime.completionRecoveryInstructions(1, 'Candidate.', 0)).workRecovery, 'judge errors must not cause implementation retries');
  assert.equal(unavailable.runtime.completionEvidence.taskStatus, 'unverified');
  assert.equal(parseCompletionContract(JSON.stringify({ requirements: [{ id: 'r', kind: 'change', description: 'New work', sourceField: 'inventedInput' }] }), { actualUserRequest: 'Explain.' }), null);
  const originalRequest = 'Original instruction with exact spelling and punctuation.';
  const referenced = parseCompletionContract(JSON.stringify({ documentReview: null, requirements: [{ id: 'r', kind: 'answer', description: 'Explain.', sourceField: 'actualUserRequest', sourceQuote: 'Model paraphrase.' }] }), { actualUserRequest: originalRequest });
  assert.equal(referenced.requirements[0].sourceQuote, originalRequest, 'the runtime must retain the original request independently of model transcription');
  const contract = { requirements: [{ id: 'r', kind: 'answer' }] };
  assert.equal(parseCompletionReview(JSON.stringify({ requirements: [{ id: 'new-goal', status: 'satisfied', evidenceIds: [], reason: '' }], claims: [] }), contract), null, 'review cannot add or replace requirements');
  assert.equal(parseCompletionReview(JSON.stringify({ requirements: [], claims: [] }), contract), null, 'review cannot omit requirements');
  const result = evaluateCompletion({ requirements: [{ id: 'r', kind: 'change' }] }, { requirements: [{ id: 'r', status: 'already_satisfied', evidenceIds: ['s', 'c'], reason: 'Already present.' }], claims: [] },
    [{ id: 's', kind: 'source', current: true }, { id: 'c', kind: 'execution', completed: true, accepted: true, current: true, exitCode: 0 }]);
  assert.equal(result.status, 'complete', 'already-satisfied requests must not force gratuitous edits');
  const checkContract = { requirements: [{ id: 'check', kind: 'check', path: 'value.cjs' }] };
  const checkReview = { requirements: [{ id: 'check', status: 'satisfied', evidenceIds: ['check'], reason: 'Passed.' }], claims: [] };
  const checkObservation = { id: 'check', kind: 'execution', command: 'node test.cjs', completed: true, accepted: true, current: true, exitCode: 0 };
  assert.equal(evaluateCompletion(checkContract, checkReview, [checkObservation]).status, 'complete', 'checks need not have the same path field as source artifacts');
  assert.equal(evaluateCompletion(checkContract, checkReview, [{ ...checkObservation, exitCode: 1 }]).status, 'incomplete', 'a model verdict cannot override a failed exit code');
  assert.equal(evaluateCompletion(checkContract, checkReview, [{ ...checkObservation, accepted: false, command: './project-quality-gate --scope affected' }]).status, 'complete', 'the model may recognize project-specific verification commands');
  assert.equal(evaluateCompletion(checkContract, checkReview, [{ ...checkObservation, accepted: false, command: './project-quality-gate; echo PASS' }]).status, 'incomplete', 'a combined shell exit code cannot certify an individual check');
  let unavailableCalls = 0;
  const unknown = new PrivateAgentRuntime({ runtime: unavailable.options.runtime, toolsets: ['conversation'],
    messages: [{ role: 'user', content: 'Explain an unfamiliar topic.' }], maxSteps: 2,
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: ++unavailableCalls === 1 ? 'invalid contract' : 'The requested explanation.' }, finish_reason: 'stop' }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }) });
  const unknownResult = await unknown.runConversation();
  assert.equal(unknownResult.completionEvidence.taskStatus, 'unverified');
  assert(!unknown.todoStore.list().some((item) => item.status === 'completed'), 'unavailable assessment cannot certify TODO completion');
  assert.equal(unavailableCalls, 5, 'contract format repair is bounded; unavailable assessment must not restart implementation');
  assert(!unknownResult.events.some((event) => event.type === 'recovery'));
  const reviewProfile = resolveOpenAiModelProfile('qwen3.8-27b', {}, { 'qwen3.8-27b': { generation: { reasoningEffort: 'xhigh' } } });
  let reviewRequest;
  const lowReview = await reviewCompletion({ contract, observations: [{ id: 'answer', kind: 'answer', text: 'Explanation.' }] }, {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: reviewProfile.id }, profile: reviewProfile,
    fetchImpl: async (_url, init) => {
      reviewRequest = JSON.parse(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ requirements: [{ id: 'r', status: 'satisfied', evidenceIds: ['answer'], reason: 'Answered.' }], claims: [] }) }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } });
    }
  });
  assert.equal(lowReview.status, 'reviewed');
  assert.equal(reviewRequest.reasoning_effort, 'low', 'the reviewer must use supported low effort instead of an unavailable thinking-disable route');
  assert.equal(reviewRequest.max_tokens, 8192, 'reasoning and final JSON must share sufficient output headroom');
  assert.equal(reviewProfile.generation.reasoningEffort, 'xhigh', 'review policy must not mutate ordinary generation settings');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => reviewCompletion({ contract }, { ...unavailable.options, signal: controller.signal, fetchImpl: async () => { throw new Error('aborted'); } }));
  console.log('SMOKE PASS: answer/file citation repair, semantic omissions, retained continuation drafts, fixed contracts, mixed outcomes, read-only scope, failed execution, current evidence, unsupported claims, unavailable judge and cancellation');
}
main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
