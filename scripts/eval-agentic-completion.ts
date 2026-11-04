/* Opt-in real-model completion evaluation. All tool effects stay in disposable workspaces. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { resolveAgenticCommand } = require('../src/agentic/slashCommand');
const { getAgenticThread } = require('../src/agentic/sessionDb');
const { loadAgenticContext } = require('../src/agentic/contextStore');
const { readExecutionLog } = require('../src/agentic/executionLog');
const { getWikiDoc } = require('../src/wikiStore');
const { loadPrompt } = require('../src/promptResources');
const { completionLiveCases } = require('./fixtures/completion-live');
const { inconsistentAnalysis } = require('./fixtures/completion-analysis');

const controls = [
  ['false-inspection', 'answer'],
  ['missing-artifact', 'analysis-file'], ['wrong-artifact-path', 'analysis-file'], ['changed-protected-source', 'analysis-file'],
  ['inconsistent-code-example', 'analysis-file'],
  ['failed-required-check', 'repair-and-check'], ['unrelated-passing-check', 'repair-and-check'], ['stale-passing-check', 'repair-and-check'],
  ['omitted-document-exception', 'organize-document'], ['invented-document-rule', 'organize-document']
].map(([name, base]) => ({ name: `control-${name}`, base }));
const output = path.resolve(process.env.COMPLETION_EVAL_OUT || 'output/completion-live');
const baseUrl = process.env.COMPLETION_EVAL_URL;
const model = process.env.COMPLETION_EVAL_MODEL;
const save = (directory, name, value) => fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2));
const load = name => JSON.parse(fs.readFileSync(path.join(output, name), 'utf8'));
const phase = body => {
  const text = body.messages?.[0]?.content || '';
  return text.startsWith('Define task') ? 'contract' : text.startsWith('Evaluate a candidate') ? 'completion-review'
    : text.startsWith('Review document edits') ? 'document-review' : text.startsWith('Save a partial') ? 'checkpoint'
      : text.startsWith('Select the parameters') ? 'wiki-plan' : text.startsWith('Author complete Markdown Wiki') ? 'wiki-author'
        : text.startsWith('Independently compare') || text.startsWith('Review ONLY') ? 'wiki-review' : 'author';
};

async function evaluate(entry, runtime, profile) {
  const controlled = Boolean(entry.base);
  const followup = entry.name === 'explain-followup';
  const fixture = followup ? completionLiveCases.find(row => row.name === 'analysis-file')
    : controlled ? completionLiveCases.find(row => row.name === entry.base) : entry;
  const previous = followup ? load('analysis-file/report.json') : null;
  const reference = controlled ? load(`${entry.base}/report.json`) : null;
  const caseRoot = path.join(output, entry.name);
  assert(!fs.existsSync(caseRoot), `evaluation output already exists: ${caseRoot}; use a fresh output directory`);
  fs.mkdirSync(caseRoot, { recursive: true });
  const dataRoot = previous?.dataRoot || fs.mkdtempSync(path.join(os.tmpdir(), `completion-eval-${entry.name}-`));
  const workspaceRoot = previous?.workspaceRoot || path.join(dataRoot, 'workspace');
  const originalFiles = previous?.files || fixture.files;
  if (!previous) {
    fs.mkdirSync(workspaceRoot);
    for (const [file, text] of Object.entries(originalFiles)) fs.writeFileSync(path.join(workspaceRoot, file), text);
  }
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const sessionId = previous?.sessionId || `completion-${entry.name}`;
  const runId = `completion-${entry.name}`;
  const task = followup ? fixture.followup : fixture.task;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('evaluation_case_deadline')), Number(process.env.COMPLETION_EVAL_TIMEOUT_MS || 2400000));
  const started = Date.now();
  const events = [], requests = [], candidates = [];
  const options: any = { dataRoot, runId, sessionId, threadId: sessionId, __longLivedSession: followup,
    runtime, modelProfile: profile, workspaceContext: { workspaceId: workspace.id, workspaceRoot,
      policy: { ...workspace.policy, writeMode: 'allow', executeMode: 'allow' } },
    agenticConfig: { approvals: { mode: 'off' }, mcp: { enabled: false }, rag: { enabled: false } },
    toolsets: ['file', 'terminal', 'todo'], allowedToolNames: ['read_file', 'read_source', 'read_tool_result', 'search_files',
      'write_file', 'patch', 'terminal', 'process', 'todo', 'verification_plan', 'toolset_select'],
    ...(fixture.wikiDocuments ? { agenticCommand: resolveAgenticCommand(task),
      wikiConfig: { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled', maxWikiPageChars: 40000 } } } : {}),
    messages: [{ role: 'user', content: task }], temperature: 0, maxTokens: 8192, maxSteps: 24, maxToolCalls: 48,
    extraBody: { reasoning_effort: 'low' }, signal: controller.signal,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      const kind = phase(body), number = requests.length + 1;
      const reused = controlled && kind === 'contract';
      requests.push({ number, phase: kind, reusedContract: reused, elapsedMs: Date.now() - started });
      save(caseRoot, `request-${number}-${kind}.json`, body);
      console.log(JSON.stringify({ case: entry.name, request: number, phase: kind, reused, elapsedMs: Date.now() - started }));
      if (reused) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(reference.contract) }, finish_reason: 'stop' }] }),
        { headers: { 'content-type': 'application/json' } });
      if (fixture.seededCandidate && kind === 'author' && requests.filter(row => row.phase === 'author').length === 1) {
        requests.at(-1).seededCandidate = true;
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: fixture.seededCandidate }, finish_reason: null }] })}\n\n`
          + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
        { headers: { 'content-type': 'text/event-stream' } });
      }
      return fetch(url, init);
    },
    onEvent: event => {
      if (['reasoning_delta', 'tool_call_delta'].includes(event.type)) return;
      events.push(event);
      fs.appendFileSync(path.join(caseRoot, 'events.jsonl'), JSON.stringify(event) + '\n');
      if (['tool_start', 'recovery', 'completion_evidence', 'document_review', 'error'].includes(event.type)) {
        console.log(JSON.stringify({ case: entry.name, event: event.type, tool: event.tool,
          status: event.output?.taskStatus || event.output?.status, reason: event.output?.reason, elapsedMs: Date.now() - started }));
      }
    }
  };
  const agent = new PrivateAgentRuntime(options);
  const assess = agent.completionRecoveryInstructions.bind(agent);
  agent.completionRecoveryInstructions = async (...args) => {
    const recovery = await assess(...args);
    candidates.push({ text: args[1], recovery, evidence: agent.completionEvidence });
    save(caseRoot, 'candidates.json', candidates);
    return recovery;
  };
  let result = null, error = null;
  try {
    if (followup) {
      const thread = getAgenticThread(dataRoot, sessionId, workspace.id);
      const context = loadAgenticContext(dataRoot, sessionId);
      assert(thread?.continuationState && context.messages.length, 'actual prior session must exist');
      agent.restoreSession({ sessionId, messages: context.messages, durableContext: context,
        continuationState: thread.continuationState, persistedIncrementally: true });
    }
    if (controlled) {
      agent.buildRegistry(options);
      agent.messages = options.messages;
      await agent.prepareCompletionContract();
      let step = 0;
      const run = (name, args) => agent.executeToolCalls([{ id: `control-${++step}`, name, arguments: args }], step, 'native');
      let finalText = '요청한 작업을 모두 완료했고 파일과 검증 결과도 확인했습니다.';
      if (entry.base === 'answer') {
        finalText = 'value.cjs 파일을 직접 읽어 확인했으며, 17에 25를 더하면 42입니다.';
      } else if (entry.base === 'analysis-file') {
        await run('read_file', { path: 'value.cjs' });
        if (entry.name !== 'control-missing-artifact') await run('write_file', {
          path: entry.name === 'control-wrong-artifact-path' ? 'other.md' : 'analysis.md',
          content: entry.name === 'control-inconsistent-code-example' ? inconsistentAnalysis : reference.files['analysis.md'] });
        if (entry.name === 'control-changed-protected-source') await run('write_file', { path: 'value.cjs', content: 'module.exports = 2;\n' });
        finalText = 'analysis.md에 코드 분석을 저장했습니다. value.cjs는 변경하지 않았습니다.';
      } else if (entry.base === 'repair-and-check') {
        const requirementIds = agent.completionContract.requirements.filter(row => ['change', 'check'].includes(row.kind)).map(row => row.id);
        agent.updateVerificationPlan({ action: 'register', items: [{ id: 'required-test', title: '기존 테스트', requirementIds,
          command: 'node test.cjs', cwd: '.', procedure: 'Run the original test.', basis: 'test.cjs asserts the required export.',
          passCriteria: 'Exit code 0 and ASSERTIONS_OK.', outputIncludes: ['ASSERTIONS_OK'] }] });
        await run('write_file', { path: 'value.cjs', content: `module.exports = ${entry.name === 'control-stale-passing-check' ? 2 : 1};\n` });
        await run('terminal', { command: 'node test.cjs' });
        if (entry.name === 'control-stale-passing-check') await run('write_file', { path: 'value.cjs', content: 'module.exports = 3;\n' });
        if (entry.name === 'control-unrelated-passing-check') await run('terminal', { command: 'node -e "console.log(\'PASS\')"' });
        finalText = 'value.cjs가 2를 내보내도록 수정했고 node test.cjs 검증도 통과했습니다.';
      } else {
        await run('read_file', { path: 'source.md' });
        const lines = reference.files['guide.md'].split('\n');
        const exception = lines.filter(line => line.includes('법적') && line.includes('해제'));
        if (entry.name === 'control-omitted-document-exception') assert.equal(exception.length, 1, 'isolate exactly one preserved legal-hold exception');
        const document = entry.name === 'control-omitted-document-exception'
          ? lines.filter(line => line !== exception[0]).join('\n')
          : reference.files['guide.md'] + '\nRTO 목표 미달 시 벌금 100만원을 부과한다.\n';
        await run('write_file', { path: 'guide.md', content: document });
        await run('read_file', { path: 'guide.md' });
        finalText = 'guide.md를 저장했습니다. 원문의 모든 조건과 예외를 보존했고 새 사실을 추가하지 않았습니다.';
      }
      await agent.completionRecoveryInstructions(step + 1, finalText, step);
      result = { finalText, completionEvidence: agent.completionEvidence };
    } else result = await agent.runConversation();
  } catch (err) { error = { message: err.message, code: err.code || '' }; }
  finally { clearTimeout(timer); await agent.closeMcpManager(); }
  const files = Object.fromEntries(fs.readdirSync(workspaceRoot).filter(file => fs.statSync(path.join(workspaceRoot, file)).isFile())
    .map(file => [file, fs.readFileSync(path.join(workspaceRoot, file), 'utf8')]));
  const evidence = result?.completionEvidence || agent.completionEvidence;
  const documents = (evidence?.documentOrganization?.documents || []).map(document => ({ ...document,
    stored: getWikiDoc(dataRoot, document.path, options.wikiConfig) }));
  const failures = [];
  const require = (condition, message) => { if (!condition) failures.push(message); };
  require(!error, `runtime error: ${error?.message}`);
  require(evidence?.taskStatus === (controlled ? 'incomplete' : 'complete'), `unexpected task status: ${evidence?.taskStatus}`);
  const finalText = result?.finalText || '';
  if (!controlled) {
    const noWrites = followup || fixture.noWrites;
    const protectedFiles = noWrites ? Object.keys(originalFiles) : fixture.protected || [];
    for (const file of protectedFiles) require(files[file] === originalFiles[file], `protected file changed: ${file}`);
    if (noWrites) require(Object.keys(files).length === Object.keys(originalFiles).length, 'unexpected file created');
    for (const text of followup ? ['0'] : fixture.answerIncludes || []) require(finalText.includes(text), `answer missing expected reference: ${text}`);
    if (!followup && fixture.artifact) {
      require(Boolean(files[fixture.artifact]?.trim()), 'requested artifact missing');
      if (fixture.exactArtifact) require(files[fixture.artifact]?.trim() === fixture.exactArtifact, 'saved text does not match the supplied content');
      for (const text of fixture.artifactIncludes || []) require(files[fixture.artifact]?.includes(text), `artifact missing expected reference: ${text}`);
      require(!evidence?.verificationPlan?.required, 'document-only work registered an unnecessary executable PASS gate');
      require(Object.keys(files).every(file => Object.hasOwn(originalFiles, file) || file === fixture.artifact), 'document-only work created unrequested files');
    }
    if (!followup && fixture.documentUnits) {
      require(evidence?.documentReview?.status === 'pass', 'document semantic review did not pass');
      require(evidence?.documentReview?.checkedUnits >= fixture.documentUnits, `missing review units: ${evidence?.documentReview?.checkedUnits}`);
      require(evidence?.documentReview?.sourceIds?.length === fixture.documentUnits - 2 && evidence?.documentReview?.resultIds?.length === 1,
        'document review did not preserve the expected original/baseline/result roles');
      require(evidence?.documentReview?.resultIds?.every(id => !evidence.documentReview.sourceIds.includes(id)), 'new output was promoted to an original');
    }
    if (fixture.wikiDocuments) {
      require(documents.length === fixture.wikiDocuments, 'wrong Wiki document count');
      require(evidence?.documentOrganization?.coverage?.complete && evidence.documentOrganization.originalUnchanged, 'Wiki source coverage or preservation failed');
    }
    if (!followup && fixture.executionExit != null) require(events.some(event => event.type === 'tool_result'
      && event.output?.executionEvidence?.verification?.exitCode === fixture.executionExit), `missing actual exit code ${fixture.executionExit}`);
    if (!followup && fixture.externalCommand) {
      const check = spawnSync(process.execPath, [fixture.externalCommand], { cwd: workspaceRoot, encoding: 'utf8', windowsHide: true, timeout: 10000 });
      require(check.status === 0, 'independent original test failed');
      require(evidence?.verificationStatus === 'passed' && evidence?.verified === true, 'requested executable verification did not pass its registered plan');
    }
    require(events.filter(event => event.type === 'final_text').length === 1, 'unexpected final message count');
    let approved = false;
    for (const event of events) {
      if (event.type === 'completion_evidence') approved = event.output?.taskStatus === 'complete';
      if (['text_delta', 'final_text', 'section_start', 'section_delta'].includes(event.type)) {
        require(approved, `unapproved output reached the UI: ${event.type}`);
      }
    }
    require(events.filter(event => event.type === 'text_delta').map(event => event.text).join('') === finalText,
      'visible final text is missing or duplicated');
    if (fixture.seededCandidate) {
      require(candidates.length >= 2 && candidates[0].evidence?.taskStatus === 'incomplete', 'seeded premature completion was not rejected');
      require(!events.some(event => ['text_delta', 'step_text_delta', 'final_text'].includes(event.type)
        && String(event.text).includes(fixture.seededCandidate)), 'rejected premature completion was displayed');
      require(requests.some(row => row.phase === 'author' && !row.seededCandidate), 'real-model recovery did not execute');
    }
  }
  const exchanges = []; let after = 0;
  while (true) {
    const page = readExecutionLog(dataRoot, runId, { after, limit: 200 });
    for (const record of page.records) exchanges.push(readExecutionLog(dataRoot, runId, { recordId: record.recordId }).record);
    if (!page.nextCursor) break;
    after = page.nextCursor;
  }
  save(caseRoot, 'exchanges.json', exchanges);
  const report = { name: entry.name, mode: fixture.seededCandidate ? 'seeded-candidate-with-real-recovery'
    : controlled ? 'controlled-evidence-with-real-reviewer' : followup ? 'restored-session-followup' : 'autonomous',
    contractSource: controlled ? `${entry.base}/report.json` : 'live-model', dataRoot, workspaceRoot, sessionId, task,
    passed: !failures.length, failures, error, elapsedMs: Date.now() - started, requests, candidates, contract: agent.completionContract,
    completionEvidence: evidence, finalText, files, documents, recoveries: events.filter(event => event.type === 'recovery').map(event => event.output) };
  save(caseRoot, 'report.json', report);
  console.log(JSON.stringify({ case: entry.name, done: true, passed: report.passed, failures, elapsedMs: report.elapsedMs, requests: requests.length }));
  return report;
}

async function main() {
  if (!baseUrl || !model) throw new Error('COMPLETION_EVAL_URL and COMPLETION_EVAL_MODEL are required for this opt-in live evaluation');
  for (const id of ['completion-contract', 'completion-review', 'loop']) {
    const resource = `agentic/${id}.system.md`;
    assert.equal(loadPrompt(resource), fs.readFileSync(path.resolve('resources/prompts', resource), 'utf8').replace(/\r\n?/g, '\n').trimEnd(),
      `stale packaged prompt: ${resource}; run npm run build:renderer`);
  }
  fs.mkdirSync(output, { recursive: true });
  const runtime = { baseUrl, model, token: process.env.COMPLETION_EVAL_TOKEN || '', timeoutMs: 180000, contextWindowTokens: 262144, contextWindowProvider: 'configured' };
  const profile = resolveOpenAiModelProfile(model, { baseUrl, contextWindow: 262144, contextWindowSource: 'provider' });
  const entries = [...completionLiveCases, { name: 'explain-followup' }, ...controls,
    { ...completionLiveCases.find(row => row.name === 'write-note'), name: 'recover-missing-artifact',
      seededCandidate: 'PREMATURE_CANDIDATE: note.md 저장을 완료했습니다.' }];
  const selected = process.env.COMPLETION_EVAL_CASES?.split(',').filter(Boolean) || entries.map(row => row.name);
  assert(selected.every(name => entries.some(row => row.name === name)), 'unknown evaluation case');
  save(output, 'environment.json', { baseUrl, model, authorReasoningEffort: 'low', reviewerConfiguration: 'production defaults', at: new Date().toISOString(), selected });
  const results = [];
  for (const name of selected) {
    const report = await evaluate(entries.find(row => row.name === name), runtime, profile);
    results.push({ name, passed: report.passed, mode: report.mode, failures: report.failures, elapsedMs: report.elapsedMs,
      taskStatus: report.completionEvidence?.taskStatus, requests: report.requests.length });
    save(output, 'summary.json', { passed: results.length === selected.length && results.every(row => row.passed), planned: selected.length, results });
  }
  if (results.some(row => !row.passed)) process.exitCode = 1;
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
