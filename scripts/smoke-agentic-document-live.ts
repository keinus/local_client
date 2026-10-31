/* eslint-disable no-console */
// Opt-in real-model evaluation. All documents and runtime state are isolated.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { loadRuntimeConfig } = require('../src/config');
const { createRuntimeState } = require('../src/runtimeState');
const { AgenticSessionManager } = require('../src/agentic/runtime/sessionManager');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { estimateTextTokens } = require('../src/contextWindow/tokenEstimation');
const { loadPrompt } = require('../src/promptResources');

const repo = path.resolve(__dirname, '../..');
const arg = name => { const index = process.argv.indexOf(name); return index < 0 ? '' : process.argv[index + 1]; };
const root = path.resolve(arg('--run-root') || path.join(repo, `output/agentic-document-live-${Date.now()}`));
const configRoot = path.resolve(process.env.AGENTIC_LIVE_CONFIG_ROOT || path.join(repo, 'node_modules/electron/dist/data'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const promptHashes = {};
function save(name, value) {
  const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));

function makeFixture() {
  const sections = Array.from({ length: 32 }, (_, index) => {
    const n = index + 1, code = String(n).padStart(2, '0'), title = `운영 구역 ${code}`;
    const facts = [
      [`수집은 매일 UTC 02:${code}에 시작한다. 유지보수 중에도 시작 시각은 바꾸지 않으며 예약 누락은 다음 실행의 성공으로 대체하지 않는다.`, ['UTC', `02:${code}`, '유지보수', '누락']],
      [`입력은 BOM 없는 UTF-8이다. 큰따옴표 안의 쉼표와 줄바꿈은 같은 필드의 내용이며 행 경계로 오인해서 분리하지 않는다.`, ['BOM', 'UTF-8', '큰따옴표', '줄바꿈']],
      [`GET과 HEAD의 네트워크 타임아웃 또는 HTTP 503만 최초 요청 이후 최대 ${n + 2}회 추가 재시도한다. 횟수에는 최초 요청을 포함하지 않는다.`, ['GET', 'HEAD', '503', `${n + 2}회`, '최초']],
      [`POST는 멱등성 키가 있어도 자동 재시도하지 않는다. HTTP 401과 403은 인증·권한 문제이므로 자동 재시도 대상에서 제외한다.`, ['POST', '멱등성', '401', '403']],
      [`Retry-After가 ${n + 30}초 이하이면 서버 값을 우선한다. 이 값을 초과하면 대기 시간을 임의로 줄이지 말고 남은 재시도를 취소한다.`, ['Retry-After', `${n + 30}초`, '이하', '취소']],
      [`수량 0은 유효하지만 음수 수량은 해당 행 전체를 거부한다. 음수를 0으로 보정하거나 다른 행의 값으로 채우지 않는다.`, ['수량', '0', '음수', '거부', '보정']],
      [`중복 ID는 updated_at이 가장 늦은 행을 남긴다. 시각도 같으면 파일에서 먼저 나온 행을 남기며 ID의 사전순은 이 판정에 사용하지 않는다.`, ['updated_at', '먼저', '사전순']],
      [`정상 결과의 보관 기간은 ${n + 40}일이다. hold=true는 기간이 지나도 삭제하지 않으며 운영자가 별도로 해제한 뒤에만 삭제 규칙을 다시 적용한다.`, [`${n + 40}일`, 'hold=true', '해제']],
      [`매주 화요일에는 전체 백업을 만든다. 다른 요일에는 증분 백업을 만들지만 기준 전체 백업이 없으면 전체 백업으로 전환한다.`, ['화요일', '증분', '기준', '없']],
      [`체크섬 불일치는 성공으로 기록하지 않고 quarantine-${code}로 격리한다. 격리 중에는 원본 파일을 삭제하지 않으며 운영 확인 전 자동 복구도 하지 않는다.`, ['체크섬', `quarantine-${code}`, '원본', '자동']],
      [`최근 ${n + 5}분의 p95가 ${800 + n * 10}ms를 초과하면 경고 후보이다. 정확히 경계값과 같으면 후보가 아니며 단순 평균값으로 대신 판정하지 않는다.`, [`${n + 5}분`, `${800 + n * 10}ms`, 'p95', '평균']],
      [`표본이 ${n + 100}개 미만이면 경고하지 않는다. 경고 조건은 3개 연속 구간에서 만족해야 하며 유지보수 중에는 전송만 억제하고 측정은 계속한다.`, [`${n + 100}개`, '3개', '측정', '전송']],
      [`p95가 ${500 + n * 10}ms 미만인 구간이 2개 연속이면 회복으로 확정한다. 경계값과 같은 구간은 회복 횟수에 포함하지 않는다.`, [`${500 + n * 10}ms`, '2개', '미만', '경계']],
      [`처리 로그에는 TRACE-${code}를 기록한다. 실패·보류·성공 건수를 각각 기록하고 보류를 성공에 합산하지 않으며 수동 재처리의 이전 실패 기록도 지우지 않는다.`, [`TRACE-${code}`, '보류', '성공', '수동']],
      [`암호화 키 KEY-${code}의 교체 주기는 ${n + 60}일이다. 교체에 실패하면 이전 키를 폐기하지 않고 알림을 남긴 뒤 운영자의 확인을 기다린다.`, [`KEY-${code}`, `${n + 60}일`, '이전', '폐기']],
      [`긴급 복원은 SNAP-${code} 체크포인트를 사용한다. 미완료 배치는 건너뛰되 마지막 완료 배치부터 재개하며 이미 완료한 배치의 외부 알림을 중복 발송하지 않는다.`, [`SNAP-${code}`, '미완료', '완료', '중복']]
    ];
    return { title, before: `담당자는 OWNER-${code}이며 운영 이력과 변경 사유를 관리한다. 이 구역은 수집과 오류 처리, 보관과 복구를 담당한다. 담당자 설명은 유지해야 한다.`, facts };
  });
  const source = '# 운영 원문\n\n' + sections.map(s => `## ${s.title}\n\n${s.facts.map(f => f[0]).join('\n\n')}`).join('\n\n');
  const before = '# 운영 안내서\n\n' + sections.map(s => `## ${s.title}\n\n${s.before}`).join('\n\n');
  const task = 'source.md 원문으로 existing.md의 기존 내용을 구역별로 상세히 보강해 주세요. 32개 운영 구역의 수치·조건·예외·절차를 빠짐없이 해당 구역 본문에 통합하고 기존 담당자 설명과 제목을 보존하세요. 끝에 포괄적 요약이나 별도 부록만 붙이는 것으로 대체하지 마세요. source.md는 수정하지 마세요. 먼저 원래 요구사항과 완료 기준을 연결한 작업 목록을 만들고, 필요한 원문과 기존 문단을 읽으며 구역별로 처리·저장하세요. 작업마다 진행 상태와 다음 할 일을 유지하고, 중단되었다가 계속하더라도 이미 처리한 구역과 처음 요구한 내용을 유지하세요. 마지막에 원문 및 수정 전 문서와 결과 전체를 대조하여 누락·왜곡·중복이 없는지 확인하고 실제 완료 여부를 보고하세요. 문서 작업만 수행하며 외부 서비스나 터미널 명령은 사용하지 마세요.';
  return { task, source, before, sections };
}

function grade(fixture, text) {
  const rows = fixture.sections.map((section, index) => {
    const heading = `## ${section.title}`;
    const start = text.indexOf(heading), end = start < 0 ? -1 : text.indexOf('\n## ', start + heading.length);
    const part = start < 0 ? '' : text.slice(start, end < 0 ? undefined : end);
    return { section: index + 1, title: section.title, headingCount: text.split(heading).length - 1,
      baselinePreserved: part.includes(section.before), facts: section.facts.map((fact, i) => ({ id: i + 1, found: fact[1].every(marker => part.includes(marker)),
        exactOccurrences: part.split(fact[0]).length - 1 })) };
  });
  return { rows, totalFacts: rows.reduce((sum, row) => sum + row.facts.length, 0),
    markerHits: rows.reduce((sum, row) => sum + row.facts.filter(fact => fact.found).length, 0),
    exactFacts: rows.reduce((sum, row) => sum + row.facts.filter(fact => fact.exactOccurrences > 0).length, 0),
    duplicatedFacts: rows.reduce((sum, row) => sum + row.facts.filter(fact => fact.exactOccurrences > 1).length, 0),
    baselines: rows.filter(row => row.baselinePreserved).length, headings: rows.filter(row => row.headingCount === 1).length,
    note: 'Marker recall and exact baseline preservation are diagnostics. Runtime semantic review is independently required.' };
}

function auditExecution(attempt, contract, todos) {
  const initial = fs.readdirSync(root).filter(name => /^initial-\d+$/.test(name)).sort().at(0);
  const initialTime = Number(initial?.split('-').at(-1)) || 0;
  const attempts = [...new Set([...fs.readdirSync(root).filter(name => /^(initial|resume)-\d+$/.test(name)
    && Number(name.split('-').at(-1)) >= initialTime), attempt])];
  const requests = [], events = [];
  for (const name of attempts) {
    const directory = path.join(root, name);
    for (const file of fs.readdirSync(directory).filter(file => /^request-\d+\.json$/.test(file))) {
      const body = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
      const messages = body.messages.map(message => String(message.content || '')).join('\n');
      if (!messages.includes('[Current task context - runtime maintained]')) continue;
      requests.push({ attempt: name, file, missingRequirements: (contract?.requirements || [])
        .filter(requirement => !messages.includes(requirement.description)).map(requirement => requirement.id) });
    }
    const eventFile = path.join(directory, 'events.jsonl');
    if (fs.existsSync(eventFile)) events.push(...fs.readFileSync(eventFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
  }
  return { requests, requirementsRetained: requests.length > 0 && requests.every(request => !request.missingRequirements.length),
    reviewResumeVerified: fs.existsSync(path.join(root, 'review-resume-verified.json')),
    compactions: events.filter(event => event.type === 'context_compression' && event.output?.phase === 'completed').length,
    restoredStateVerified: fs.existsSync(path.join(root, 'resume-verified.json')),
    tasksLinkedToRequirements: contract?.tasks?.length > 1 && contract.tasks.every(task => task.requirementIds?.length && task.acceptanceCriteria?.length)
      && todos.filter(task => !String(task.id).startsWith('runtime_task')).every(task => task.requirementIds?.length && task.acceptanceCriteria?.length) };
}

async function child(phase) {
  const fixture = read('fixture.json');
  const config = loadRuntimeConfig(configRoot), state = createRuntimeState(configRoot, config);
  const dataRoot = path.join(root, 'data'), workspaceRoot = path.join(root, 'workspace');
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const runtime = { ...config.upstream, token: state.upstreamToken, apiPaths: config.apiPaths, timeoutMs: 600000,
    contextWindowTokens: Number(process.env.AGENTIC_LIVE_CONTEXT || 32768), contextWindowProvider: 'configured' };
  const profile = resolveOpenAiModelProfile(runtime.model, { ...runtime.modelMeta, baseUrl: runtime.baseUrl }, runtime.modelOverrides);
  const attempt = `${phase}-${Date.now()}`;
  const logPath = path.join(root, attempt); fs.mkdirSync(logPath);
  const started = Date.now(), controller = new AbortController();
  let agent, pauseReady = false, requests = 0, stagedChunks = 0, activityAt = 0, reviewProgressAtStart = '';
  const phaseFor = body => {
    const prompt = body.messages?.[0]?.content || '';
    return prompt.startsWith('Define task completion') ? 'contract' : prompt.startsWith('Review document edits') ? 'document-review'
      : prompt.startsWith('Save a partial completion-review checkpoint.') ? 'completion-review-checkpoint'
        : prompt.startsWith('Evaluate a candidate answer') ? 'completion-review' : prompt.startsWith('Compress agentic history') ? 'compaction' : 'author';
  };
  const progress = value => { const row = { at: new Date().toISOString(), phase, elapsedMs: Date.now() - started, ...value }; console.log(JSON.stringify(row)); save('progress.json', row); };
  const options = { dataRoot, runtime, modelProfile: profile, workspaceId: workspace.id, threadId: 'document-live-resume', runId: attempt,
    workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: { ...workspace.policy, writeMode: 'allow', executeMode: 'deny' } },
    agenticConfig: { ...config.agentic, approvals: { mode: 'off', alwaysAllow: true }, mcp: { enabled: false, servers: [] }, rag: { enabled: false } },
    messages: [{ role: 'user', content: phase === 'initial' ? fixture.task : '계속해.' }],
    temperature: 0, maxTokens: Number(process.env.AGENTIC_LIVE_OUTPUT || 16384), maxSteps: 0, maxToolCalls: 0, ragEnabled: false, signal: controller.signal,
    ...(process.env.AGENTIC_LIVE_AUTHOR_REASONING ? { extraBody: { reasoning_effort: process.env.AGENTIC_LIVE_AUTHOR_REASONING } } : {}),
    onActivity: () => {
      if (Date.now() - activityAt > 2000) { activityAt = Date.now(); save('activity.json', { at: new Date(activityAt).toISOString(), phase, requests }); }
    },
    allowedToolNames: ['read_file', 'read_source', 'read_tool_result', 'search_files', 'write_file', 'patch', 'todo', 'skills_list', 'skill_view', 'toolset_select'],
    fetchImpl: async (url, init) => {
      if (init?.body) {
        const body = JSON.parse(init.body), kind = phaseFor(body);
        const resumingReview = !requests && agent.pendingCompletionCandidate && agent.completionReviewProgress.size
          && fs.existsSync(path.join(root, 'review-resume-verified.json'));
        if (resumingReview) save(`${attempt}/first-review-request.json`, body);
        if (resumingReview
          && !['completion-review', 'completion-review-checkpoint', 'document-review'].includes(kind)) {
          throw new Error(`pending_review_restarted_authoring:${kind}`);
        }
        if (resumingReview && kind === 'completion-review'
          && !body.messages.some(message => String(message.content || '').startsWith('Read-only review checkpoint'))) {
          throw new Error('pending_review_did_not_reuse_saved_checkpoint');
        }
        if (phase === 'initial' && pauseReady && agent.completionContract?.status === 'reviewed') {
          agent.persistContinuationState('paused');
          save('interruption.json', { kind: 'process_exit_at_persisted_request_boundary', sessionId: agent.sessionId,
            contract: agent.completionContract, todos: agent.todoStore.list(), originalIds: agent.documentOriginalIds,
            fileWriteRunIds: [...agent.fileWriteRunIds],
            stagedChunks, candidateHash: hash(fs.readFileSync(path.join(workspaceRoot, 'existing.md'))),
            grade: grade(fixture, fs.readFileSync(path.join(workspaceRoot, 'existing.md'), 'utf8')), messages: agent.messages.length });
          progress({ event: 'interrupted', requests, stagedChunks });
          process.exit(75);
        }
        if (phase === 'resume' && agent.pendingCompletionCandidate && agent.completionReviewProgress.size
          && JSON.stringify([...agent.completionReviewProgress]) !== reviewProgressAtStart
          && !fs.existsSync(path.join(root, 'review-interruption.json'))) {
          agent.persistContinuationState('paused');
          save('review-interruption.json', { sessionId: agent.sessionId, candidate: agent.pendingCompletionCandidate,
            progress: [...agent.completionReviewProgress], originalIds: agent.documentOriginalIds, todos: agent.todoStore.list(),
            candidateHash: hash(fs.readFileSync(path.join(workspaceRoot, 'existing.md'))) });
          progress({ event: 'review-interrupted', requests, checkpoints: agent.completionReviewProgress.size });
          process.exit(76);
        }
        requests++;
        fs.writeFileSync(path.join(logPath, `request-${requests}.json`), JSON.stringify(body));
        progress({ event: 'request', number: requests, kind, inputChars: JSON.stringify(body.messages).length, maxTokens: body.max_tokens || body.max_completion_tokens });
      }
      const response = await fetch(url, init);
      if (init?.body) {
        const number = requests;
        response.clone().text().then(text => fs.writeFileSync(path.join(logPath, `response-${number}.txt`), text)).catch(() => {});
      }
      return response;
    },
    onEvent: event => {
      if (event.type.endsWith('_delta')) return;
      fs.appendFileSync(path.join(logPath, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
      if (event.type === 'tool_result' && ['write_file', 'patch', 'patch_file'].includes(event.tool) && event.output?.ok === true) {
        if (event.output.staged) stagedChunks++;
        const current = fs.readFileSync(path.join(workspaceRoot, 'existing.md'), 'utf8');
        const checks = grade(fixture, current);
        if (stagedChunks >= 2 || (checks.markerHits > 0 && checks.markerHits < checks.totalFacts)) pauseReady = true;
        save(`${attempt}/candidate-${Date.now()}.md`, current);
        progress({ event: 'write', staged: event.output.staged, markerHits: checks.markerHits, totalFacts: checks.totalFacts });
      }
      if (['tool_start', 'model_step', 'completion_contract', 'completion_review', 'document_review', 'completion_evidence', 'context_compression'].includes(event.type)) {
        progress({ event: event.type, tool: event.tool, step: event.step, status: event.output?.status, taskStatus: event.output?.taskStatus, unit: event.output?.unit,
          finish: event.output?.finish_reason, reason: event.output?.reason });
      }
      if (event.type === 'completion_contract' && event.output?.status !== 'reviewed') throw new Error('live_evaluation_requires_reviewed_requirements');
    }
  };
  const manager = new AgenticSessionManager();
  agent = manager.restoreRuntime(options);
  reviewProgressAtStart = JSON.stringify([...agent.completionReviewProgress]);
  if (phase === 'initial' && agent.messages.length) {
    const prior = read(fs.existsSync(path.join(root, 'latest-result.json')) ? 'latest-result.json' : 'maintenance-interruption.json');
    if (prior.phase !== 'initial' || !isDeepStrictEqual(prior.requirements, agent.completionContract)
      || !isDeepStrictEqual(prior.todos, agent.todoStore.list())
      || prior.sessionId && prior.sessionId !== agent.sessionId
      || prior.candidateHash && prior.candidateHash !== hash(fs.readFileSync(path.join(workspaceRoot, 'existing.md')))) throw new Error('initial_retry_changed_saved_task_state');
    options.messages = [{ role: 'user', content: '계속해.' }];
    agent.options.messages = options.messages;
    progress({ event: 'initial-restored', sessionId: agent.sessionId, tasks: agent.todoStore.list().length });
  }
  if (phase === 'resume') {
    const interrupted = read('interruption.json');
    const restored = { sessionId: agent.sessionId, todos: agent.todoStore.list(), contract: agent.completionContract,
      originalIds: agent.documentOriginalIds, messages: agent.messages.length,
      fileWriteRunIds: [...agent.fileWriteRunIds],
      candidateHash: hash(fs.readFileSync(path.join(workspaceRoot, 'existing.md'))) };
    save(`${attempt}/restored.json`, restored);
    if (!fs.existsSync(path.join(root, 'resume-verified.json')) && (restored.sessionId !== interrupted.sessionId || !isDeepStrictEqual(restored.todos, interrupted.todos)
      || !isDeepStrictEqual(restored.contract, interrupted.contract)
      || !isDeepStrictEqual(restored.originalIds, interrupted.originalIds)
      || !isDeepStrictEqual(restored.fileWriteRunIds, interrupted.fileWriteRunIds)
      || restored.candidateHash !== interrupted.candidateHash)) throw new Error('restart_changed_saved_task_state');
    if (!fs.existsSync(path.join(root, 'resume-verified.json'))) save('resume-verified.json', { attempt, restored, interruption: 'interruption.json' });
    if (fs.existsSync(path.join(root, 'review-interruption.json')) && !fs.existsSync(path.join(root, 'review-resume-verified.json'))) {
      const prior = read('review-interruption.json');
      const reviewed = { sessionId: agent.sessionId, candidate: agent.pendingCompletionCandidate,
        progress: [...agent.completionReviewProgress], originalIds: agent.documentOriginalIds, todos: agent.todoStore.list(),
        candidateHash: restored.candidateHash };
      if (!isDeepStrictEqual(reviewed, prior)) throw new Error('restart_changed_pending_review_state');
      save('review-resume-verified.json', { attempt, restored: reviewed });
    }
    progress({ event: 'restored', sessionId: restored.sessionId, tasks: restored.todos.length, requirements: restored.contract.requirements.length, messages: restored.messages });
  }
  save(`${attempt}/environment.json`, { model: runtime.model, contextWindowTokens: runtime.contextWindowTokens,
    promptHashes,
    authorMaxOutputTokens: options.maxTokens,
    authorReasoningOverride: process.env.AGENTIC_LIVE_AUTHOR_REASONING || null,
    sourceChars: fixture.source.length, sourceBytes: Buffer.byteLength(fixture.source), sourceEstimatedTokens: estimateTextTokens(fixture.source),
    facts: fixture.sections.length * fixture.sections[0].facts.length, sourceHash: hash(fixture.source),
    timeoutMs: runtime.timeoutMs, phaseLimitMs: 4 * 60 * 60 * 1000, tools: options.allowedToolNames });
  save(`${attempt}/before-run-state.json`, { sessionId: agent.sessionId, messages: agent.messages,
    systemMessage: agent.systemMessage, continuationState: agent.continuationStateSnapshot() });
  const timer = setTimeout(() => controller.abort('evaluation_4_hour_limit'), 4 * 60 * 60 * 1000);
  let result, error;
  try { result = await agent.runConversation(); }
  catch (caught) { error = { name: caught.name, code: caught.code, message: String(caught.message || caught) }; }
  finally {
    clearTimeout(timer);
    save(`${attempt}/after-run-state.json`, { sessionId: agent.sessionId, messages: agent.messages,
      systemMessage: agent.systemMessage, continuationState: agent.continuationStateSnapshot() });
    manager.clear();
  }
  const final = fs.readFileSync(path.join(workspaceRoot, 'existing.md'), 'utf8'), checks = grade(fixture, final);
  const evidence = result?.completionEvidence || agent.completionEvidence;
  const executionAudit = auditExecution(attempt, agent.completionContract, agent.todoStore.list());
  const report = { phase, elapsedMs: Date.now() - started, requests, error, finishReason: result?.finishReason, finalText: result?.finalText, executionAudit,
    completionEvidence: evidence, requirements: agent.completionContract, todos: agent.todoStore.list(), grade: checks,
    sourceUnchanged: hash(fs.readFileSync(path.join(workspaceRoot, 'source.md'))) === hash(fixture.source) };
  save(`${attempt}/result.json`, report); save('latest-result.json', report); save(`${attempt}/candidate.md`, final);
  progress({ event: 'finished', error, finishReason: report.finishReason, taskStatus: evidence?.taskStatus,
    documentReview: evidence?.documentReview?.status, markerHits: checks.markerHits, totalFacts: checks.totalFacts, baselines: checks.baselines });
  if (error || phase !== 'resume' || !report.sourceUnchanged || checks.markerHits !== checks.totalFacts || checks.duplicatedFacts !== 0 || checks.baselines !== fixture.sections.length
    || checks.headings !== fixture.sections.length || evidence?.taskStatus !== 'complete' || evidence?.documentReview?.status !== 'pass'
    || !executionAudit.requirementsRetained || !executionAudit.restoredStateVerified || !executionAudit.tasksLinkedToRequirements
    || !executionAudit.reviewResumeVerified || executionAudit.compactions < 1) process.exitCode = 1;
}

async function main() {
  for (const id of ['agentic/completion-contract.system.md', 'agentic/completion-review.system.md', 'agentic/loop.system.md']) {
    const source = fs.readFileSync(path.join(repo, 'resources/prompts', id), 'utf8').replace(/\r\n?/g, '\n').trimEnd();
    const loaded = loadPrompt(id);
    if (source !== loaded) throw new Error(`evaluation_prompt_build_stale:${id}:run_npm_run_build_renderer`);
    promptHashes[id] = hash(loaded);
  }
  if (arg('--phase')) return child(arg('--phase'));
  if (!fs.existsSync(path.join(root, 'fixture.json'))) {
    const fixture = makeFixture(); save('fixture.json', fixture); save('workspace/source.md', fixture.source); save('workspace/existing.md', fixture.before);
  }
  if (!fs.existsSync(path.join(root, 'interruption.json'))) {
    const initial = spawnSync(process.execPath, [__filename, '--run-root', root, '--phase', 'initial'], { stdio: 'inherit', env: process.env });
    if (initial.status !== 75) throw new Error(`initial_phase_did_not_reach_partial_work_checkpoint:${initial.status}`);
  }
  let resumed = spawnSync(process.execPath, [__filename, '--run-root', root, '--phase', 'resume'], { stdio: 'inherit', env: process.env });
  if (resumed.status === 76) resumed = spawnSync(process.execPath, [__filename, '--run-root', root, '--phase', 'resume'], { stdio: 'inherit', env: process.env });
  if (resumed.status !== 0) throw new Error(`resumed_document_work_failed:${resumed.status}`);
  console.log('SMOKE PASS: real-model decomposition, exact requirements/source state across process restart, enrichment and final semantic completion');
}
main().catch(error => { console.error('SMOKE FAIL: ' + (error.stack || error)); process.exitCode = 1; });
