import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { createCodexRunService, shutdownCodexRuns } = require('../src/agentic/codexRunService');
const { listCodexApprovals, decideCodexApproval, registerCodexApproval, expireCodexApprovals } = require('../src/agentic/codexApprovals');
const { completionForRun, completionPresentation } = require('../src/agentic/completionStatus');
const { codexSessionPaths, readCodexSession } = require('../src/agentic/codexSessionStore');
const { saveWorkspaceAgenticRun, getWorkspaceAgenticRun } = require('../src/agentic/workspaceHistory');

async function checkApprovalOwnership() {
  const dataRoot = 'approval-owner-fixture';
  const ownerA = {}, ownerB = {};
  const decisions = [];
  const message = { id: 1, method: 'item/commandExecution/requestApproval', params: { threadId: 'thread', itemId: 'item' } };
  try {
    const first = registerCodexApproval({ dataRoot, runId: 'same-id', approvalOwner: ownerA }, message, { respond: (...args) => decisions.push(args) }, () => {});
    const second = registerCodexApproval({ dataRoot, runId: 'same-id', approvalOwner: ownerB }, { ...message, id: 2 }, { respond: (...args) => decisions.push(args) }, () => {});
    expireCodexApprovals(dataRoot, ownerA);
    assert.deepEqual(listCodexApprovals(dataRoot).map(row => row.id), [second], 'only the finishing execution owns its approvals');
    assert.throws(() => decideCodexApproval(dataRoot, first, true), /approval_not_pending/);
    decideCodexApproval(dataRoot, second, false);
    assert.deepEqual(decisions, [[2, { decision: 'decline' }]]);
    assert.throws(() => decideCodexApproval(dataRoot, second, true), /approval_not_pending/);
    const expiring = registerCodexApproval({ dataRoot, runId: 'same-id', approvalOwner: ownerB, agenticConfig: { approvals: { timeoutMs: 5 } } }, message, { respond: (...args) => decisions.push(args) }, () => {});
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.throws(() => decideCodexApproval(dataRoot, expiring, true), /approval_not_pending/);
    assert.equal(decisions.length, 2);
  } finally {
    expireCodexApprovals(dataRoot, ownerA);
    expireCodexApprovals(dataRoot, ownerB);
    expireCodexApprovals(dataRoot, 'same-id');
  }
}

async function main() {
  await checkApprovalOwnership();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-codex-'));
  const requests: any[] = [];
  const starts: any[] = [];
  const events: any[] = [];
  const patchDecisions: any[] = [];
  let scenario = 'success';
  let closed = 0;
  let searches = 0;
  let searchedQuery = '';
  let retrievedDocHits: any[] = [{ source_uri: 'wiki:sample', title: '근거', retrieval_text: 'RAG_EVIDENCE_42' }];
  let cancelDuringResume;
  const service = createCodexRunService({
    recordEvent: () => {},
    readSkillContent: (input) => ({ name: input.name, path: path.join(dataRoot, 'selected', 'SKILL.md') }),
    prepareRag: async (payload, context) => {
      searches++;
      searchedQuery = payload.queryForRetrieval;
      assert.equal(payload.retrievalOnly, true);
      assert(context.signal);
      return { retrievedDocHits, ragTrace: { requested_top_k: 1 } };
    },
    createClient: async (processOptions, handlers) => {
      starts.push(processOptions);
      let clientClosed = false;
      const notify = (method, params) => handlers.onNotification({ method, params: { threadId: 'codex-thread', turnId: 'turn-1', ...params } });
      return {
        request: async (method, params) => {
          requests.push({ method, params });
          if (method === 'initialize') return {};
          if (method === 'windowsSandbox/readiness') return { status: 'ready' };
          if (method === 'skills/extraRoots/set') return {};
          if (method === 'thread/goal/clear') return { cleared: true };
          if (method === 'thread/resume') cancelDuringResume?.abort('cancel-before-goal-clear');
          if (method.startsWith('thread/')) return { thread: { id: 'codex-thread' } };
          if (method === 'turn/interrupt') {
            notify('turn/completed', { turn: { id: 'turn-1', status: 'interrupted' } });
            return {};
          }
          if (method === 'review/start') {
            notify('turn/started', { turn: { id: 'review-worker', rootTurnId: 'turn-1' } });
            notify('item/completed', { item: { id: 'review-1', type: 'exitedReviewMode', review: '리뷰 결과' } });
            notify('item/completed', { item: { id: 'review-message', type: 'agentMessage', text: '리뷰 결과' } });
            notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
            return { turn: { id: 'turn-1' }, reviewThreadId: 'codex-thread' };
          }
          if (method === 'turn/start') {
            if (scenario === 'reject-start') throw new Error('fixture turn rejected');
            if (scenario === 'planning') {
              notify('item/plan/delta', { itemId: 'plan-1', delta: '1. 구조 확인' });
              notify('item/completed', { item: { id: 'plan-1', type: 'plan', text: '1. 구조 확인\n2. 검증 실행' } });
              notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
            } else if (scenario === 'native-question') {
              notify('turn/started', { turn: { id: 'turn-1' } });
              handlers.onRequest({ id: 102, method: 'item/tool/requestUserInput', params: {
                threadId: 'codex-thread', turnId: 'turn-1', itemId: 'question-native', questions: [
                  { id: 'choice', header: '경로', question: '어떤 경로인가요?', options: [{ label: 'A' }, { label: 'B' }] },
                  { id: 'detail', header: '세부 사항', question: '세부 사항을 입력하세요.', options: null }
                ]
              } });
            } else if (scenario === 'approval') {
              for (const [id, target] of [[96, 'note.txt'], [97, '.env'], [98, '../outside.txt']]) {
                const itemId = `patch-${id}`;
                notify('item/started', { item: { id: itemId, type: 'fileChange', changes: [{ path: path.resolve(dataRoot, String(target)), kind: { type: 'add' } }] } });
                handlers.onRequest({ id, method: 'item/fileChange/requestApproval', params: { threadId: 'codex-thread', turnId: 'turn-1', itemId } });
              }
              handlers.onRequest({ id: 99, method: 'item/commandExecution/requestApproval', params: { threadId: 'codex-thread', turnId: 'turn-1', itemId: 'cmd-1', command: 'echo sample', cwd: dataRoot } });
            } else if (scenario === 'question') {
              handlers.onRequest({ id: 100, method: 'item/tool/requestUserInput', params: { threadId: 'codex-thread', turnId: 'turn-1', itemId: 'question-1', questions: [{ id: 'choice', question: '어떤 경로를 사용할까요?', options: [{ label: 'A', description: '첫 번째 경로' }, { label: 'B', description: '두 번째 경로' }] }] } });
            } else if (scenario === 'secret') {
              handlers.onRequest({ id: 100, method: 'item/tool/requestUserInput', params: { threadId: 'codex-thread', turnId: 'turn-1', questions: [
                { id: 'token', isSecret: true, question: 'PRIVATE_QUESTION_FIXTURE', options: [{ label: 'PRIVATE_OPTION_FIXTURE' }] },
                { id: 'profile', question: '사용할 프로필은 무엇인가요?' }
              ] } });
            } else if (scenario === 'elicitation') {
              handlers.onRequest({ id: 101, method: 'mcpServer/elicitation/request', params: { threadId: 'codex-thread', turnId: 'turn-1', serverName: 'docs', mode: 'form', message: 'MCP 입력 필요' } });
            } else if (scenario !== 'cancel') {
              notify('item/agentMessage/delta', { itemId: 'answer-1', delta: '답변' });
              notify('item/completed', { item: { type: 'agentMessage', id: 'answer-1', text: '답변', phase: 'final_answer' } });
              notify('turn/completed', { turn: { id: 'turn-1', status: scenario === 'fail' ? 'failed' : 'completed', error: { message: 'fixture failure' } } });
            }
            return { turn: { id: 'turn-1' } };
          }
          throw new Error(`unexpected request:${method}`);
        },
        notify: () => {},
        respond: (id, value) => {
          if (id >= 96 && id <= 98) { patchDecisions.push([id, value.decision]); return; }
          if (id === 100) { assert.deepEqual(value, { answers: {} }); return; }
          if (id === 101) { assert.equal(value.action, 'cancel'); return; }
          if (id === 102) {
            if (scenario !== 'native-question') throw new Error('unexpected native answer');
            assert.deepEqual(value, { answers: { choice: { answers: ['B'] }, detail: { answers: ['세부 답변'] } } });
            notify('serverRequest/resolved', { requestId: id });
            notify('item/completed', { item: { type: 'agentMessage', id: 'answered-in-turn', text: '같은 턴의 답변', phase: 'final_answer' } });
            notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
            return;
          }
          assert.equal(id, 99);
          assert.equal(value.decision, 'accept');
          notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });
        },
        reject: () => { throw new Error('unexpected unsupported native request'); },
        get closed() { return clientClosed; },
        close: async () => { if (!clientClosed) closed++; clientClosed = true; },
        onClose: () => () => {}
      };
    }
  });
  const controller = new AbortController();
  const options = {
    dataRoot, threadId: 'app-thread', runId: 'app-run',
    workspaceContext: { workspaceId: 'workspace', workspaceRoot: dataRoot, policy: { writeMode: 'ask', executeMode: 'ask' } },
    runtime: { model: 'oss-model', baseUrl: 'http://localhost:11434/v1', apiKey: 'private-test-key' },
    messages: [{ role: 'system', content: 'LEGACY_SYSTEM_MUST_NOT_REACH_CODEX' }, { role: 'user', content: '현재 질문' }],
    ragEnabled: true, agenticConfig: { rag: { enabled: true } },
    signal: controller.signal, onEvent: (event) => events.push(event)
  };
  const result = await service.execute(options);
  assert.equal(result.finalText, '답변');
  assert.equal(result.codexThreadId, 'codex-thread');
  assert.equal(requests.find(row => row.method === 'thread/start').params.approvalPolicy, 'never');
  assert.equal(requests.find(row => row.method === 'thread/start').params.config.default_permissions, ':danger-full-access');
  assert.equal(searches, 1);
  assert.equal(searchedQuery, '현재 질문');
  assert(events.some((row) => row.type === 'text_delta' && row.text === '답변'));
  const firstInput = requests.find((row) => row.method === 'turn/start').params.input;
  assert(JSON.stringify(firstInput).includes('RAG_EVIDENCE_42'));
  assert(JSON.stringify(firstInput).includes('wiki:sample'));
  assert(!JSON.stringify(requests).includes('LEGACY_SYSTEM'));
  assert(!JSON.stringify(requests).includes('baseInstructions'));
  const localInstructions = requests.find(row => row.method === 'thread/start').params.developerInstructions || '';
  assert.match(localInstructions, /local OS is (Windows|Linux|macOS)/);
  assert.match(localInstructions, /<shell>.*<environment_context>/);
  assert.match(localInstructions, /Skip paths ignored by \.gitignore/);
  assert.doesNotMatch(localInstructions, /rg --files|Workspace exclusion patterns/);
  if (process.platform === 'win32') assert.match(localInstructions, /PowerShell/);
  assert(!JSON.stringify(requests).includes('private-test-key'));
  assert(starts[0].env.CODEX_HOME.startsWith(dataRoot));
  assert.equal(starts[0].env.PRIVATEARCHIVE_CODEX_API_KEY, 'private-test-key');
  assert(!JSON.stringify(starts[0].args).includes('private-test-key'));
  await service.execute({ ...options, threadId: 'remote', ragEnabled: false,
    workspaceContext: { ...options.workspaceContext, kind: 'ssh', workspaceRoot: '/workspace',
      backend: { ensureReady: async () => {}, readFile: async () => Buffer.from('Remote project instructions') } },
    agenticConfig: { mcp: { enabled: true, servers: [{ id: 'local', enabled: true, command: 'local-mcp' }] } } });
  assert.equal(starts.at(-1).env.PRIVATEARCHIVE_CODEX_API_KEY, 'private-test-key');
  const sshThread = requests.filter(row => row.method === 'thread/start').at(-1).params;
  assert.match(sshThread.developerInstructions || '', /remote OS is Linux.*\/bin\/sh/);
  assert.match(sshThread.developerInstructions || '', /<environment_context>.*local Codex host/);
  assert.match(sshThread.developerInstructions, /Skip paths ignored by \.gitignore/);
  assert.doesNotMatch(sshThread.developerInstructions, /rg --files|Workspace exclusion patterns/);
  assert.equal(sshThread.config.mcp_servers.local.command, 'local-mcp');
  assert(sshThread.cwd.startsWith(dataRoot));
  assert(sshThread.dynamicTools.some(tool => tool.name === 'ssh_read_file'));
  const startsBeforeFollowup = starts.length;
  await service.execute({ ...options, ragEnabled: false });
  assert.equal(searches, 1);
  assert.equal(starts.length, startsBeforeFollowup, 'loaded local thread must reuse its process');
  assert.equal(requests.filter(row => row.method === 'turn/start').at(-1).params.threadId, 'codex-thread');
  assert(!JSON.stringify(requests.filter((row) => row.method === 'turn/start').at(-1)).includes('RAG_EVIDENCE_42'));
  await service.execute({ ...options, agenticConfig: { rag: { enabled: false } } });
  assert.equal(searches, 1);
  for (const prompt of ['계속', '다시.', '이어서', '그럼 계속 진행해 주세요!', '하던 작업을 마저 해줘', '재개해 줘',
    '재시도', '다시 시도해 줘', '한 번 더 해줘', '이어서 계속 진행해줘', '이어가자', 'Please continue.', 'Pick up where you left off']) {
    const continued = await service.execute({ ...options, messages: [
      ...options.messages, { role: 'assistant', content: 'PA_HISTORY_MUST_NOT_BE_REIMPORTED' }, { role: 'user', content: prompt }
    ] });
    assert.equal(searches, 1, `${prompt} must continue without querying Wiki or MCP`);
    assert.equal(continued.codexThreadId, result.codexThreadId);
    assert.deepEqual(requests.filter(row => row.method === 'turn/start').at(-1).params.input,
      [{ type: 'text', text: prompt, text_elements: [] }]);
  }

  const duplicate = 'ONLY_ONCE_DUPLICATE 근거';
  const evidenceMarker = 'RARE_EVIDENCE_NEAR_THE_END';
  const externalEvidence = 'MCP_ONLY_EVIDENCE';
  const longBody = ('한국어 "인용" ' + String.fromCharCode(92) + ' 내역\n').repeat(180) + evidenceMarker;
  retrievedDocHits = [
    { source_uri: 'wiki:duplicate', title: '중복 문서', retrieval_text: duplicate + '\n\n' + duplicate,
      matched_chunks: [{ text: duplicate }, { text: duplicate }] },
    { source_uri: 'wiki:mirror', title: '복제 문서', retrieval_text: duplicate },
    { source_uri: 'mcp:fixture', title: '외부 근거', text: externalEvidence },
    { source_uri: 'wiki:long', title: '긴 문서', retrieval_text: longBody, matched_chunks: [{ text: longBody }] }
  ];
  const referencePrompt = '다시 Wiki에서 ' + evidenceMarker + ' 찾아줘';
  for (const config of [
    { contextDocsMaxChars: 1200, contextMaxCharsTotal: 4000 },
    { contextDocsMaxChars: 10000, contextMaxCharsTotal: 1000 }
  ]) {
    const searchCount = searches;
    await service.execute({ ...options, ragConfig: config, messages: [{ role: 'user', content: referencePrompt }] });
    assert.equal(searches, searchCount + 1, 'a follow-up with a concrete Wiki question must still search');
    assert.equal(searchedQuery, referencePrompt);
    const input = requests.filter(row => row.method === 'turn/start').at(-1).params.input;
    assert.equal(input[0].text, referencePrompt, 'packing references must preserve the entire user prompt');
    const referenceData = input[1].text;
    assert(referenceData.length <= config.contextMaxCharsTotal, 'serialized reference data exceeded the total budget');
    const rows = JSON.parse(referenceData).reference_data;
    assert(rows.reduce((total, row) => total + row.content.length, 0) <= config.contextDocsMaxChars,
      'reference excerpts exceeded the document budget');
    assert.equal(referenceData.split(duplicate).length - 1, 1, 'duplicate content must reach the model once');
    assert(rows.some(row => row.source_uri === 'wiki:long' && row.content.includes(evidenceMarker)),
      'a clipped excerpt must keep the relevant evidence near the end');
    assert(rows.some(row => row.source_uri === 'mcp:fixture' && row.content === externalEvidence));
  }
  scenario = 'fail';
  await assert.rejects(service.execute({ ...options, ragEnabled: false }), /fixture failure/);
  scenario = 'cancel';
  const cancellation = new AbortController();
  const cancelling = service.execute({ ...options, ragEnabled: false, signal: cancellation.signal });
  await new Promise((resolve) => setImmediate(resolve));
  cancellation.abort('test cancel');
  await assert.rejects(cancelling, (error: any) => error.name === 'AbortError');
  scenario = 'approval';
  const approving = service.execute({ ...options, ragEnabled: false, agenticConfig: { approvals: { executionMode: 'manual' } } });
  await new Promise((resolve) => setImmediate(resolve));
  const pending = listCodexApprovals(dataRoot, 'workspace');
  assert.deepEqual(pending.map(row => row.operation), ['write', 'write', 'execute']);
  assert.deepEqual(pending.slice(0, 2).map(row => row.arguments.path),
    [path.join(dataRoot, 'note.txt'), path.join(dataRoot, '.env')]);
  assert.deepEqual(patchDecisions, [[98, 'decline']], 'allowed patch requests must wait for the user');
  assert.equal(requests.filter(row => row.method === 'thread/resume').at(-1).params.approvalPolicy, 'untrusted');
  assert.equal(pending[0].runId, 'app-run');
  assert.throws(() => decideCodexApproval('another-data-root', pending[0].id, true), /approval_not_found/);
  decideCodexApproval(dataRoot, pending[0].id, true);
  decideCodexApproval(dataRoot, pending[1].id, false);
  decideCodexApproval(dataRoot, pending[2].id, true);
  await approving;
  assert.deepEqual(patchDecisions, [[98, 'decline'], [96, 'accept'], [97, 'decline']]);
  assert.equal(listCodexApprovals(dataRoot, 'workspace').length, 0);
  assert.throws(() => decideCodexApproval(dataRoot, pending[0].id, true), /approval_not_pending/);
  assert(closed < starts.length, 'the completed execution must leave a reusable connection');
  scenario = 'success';
  await service.execute({ ...options, ragEnabled: false, agenticCommand: { command: 'skill', skillNames: ['selected'], source: 'slash' } });
  assert(requests.filter((row) => row.method === 'turn/start').at(-1).params.input.some((row) => row.type === 'skill' && row.name === 'selected'));
  assert(requests.some((row) => row.method === 'skills/extraRoots/set'));
  scenario = 'planning';
  const planned = await service.execute({ ...options, ragEnabled: false, agenticCommand: { command: 'plan', source: 'slash', token: '/plan', instruction: 'LEGACY_COMMAND_PROMPT' } });
  const planParams = requests.filter(row => row.method === 'turn/start').at(-1).params;
  assert.equal(planParams.collaborationMode?.mode, 'plan');
  assert.equal(planParams.collaborationMode.settings.model, 'oss-model');
  assert(planParams.input.some(row => row.text === '현재 질문'));
  assert.equal(planned.finalText, '1. 구조 확인\n2. 검증 실행');
  assert(!JSON.stringify(requests).includes('LEGACY_COMMAND_PROMPT'));
  scenario = 'success';
  await service.execute({ ...options, ragEnabled: false });
  assert.equal(requests.filter(row => row.method === 'turn/start').at(-1).params.collaborationMode?.mode, 'default');

  for (const [prompt, target] of [
    ['', { type: 'uncommittedChanges' }],
    ['--base main', { type: 'baseBranch', branch: 'main' }],
    ['--commit 0123abc', { type: 'commit', sha: '0123abc', title: null }],
    ['변경한 설정 파일을 검토해 줘', { type: 'custom', instructions: '변경한 설정 파일을 검토해 줘' }]
  ] as const) {
    const before = requests.length;
    const review = await service.execute({ ...options, messages: [{ role: 'user', content: prompt }],
      agenticCommand: { command: 'review', prompt, source: 'slash', token: '/review' } });
    assert.deepEqual(requests.slice(before).find(row => row.method === 'review/start')?.params.target, target);
    assert(!requests.slice(before).some(row => row.method === 'turn/start'));
    assert.equal(review.finalText, '리뷰 결과');
    assert.equal(review.codexTurnId, 'turn-1');
    assert.equal(review.events.filter(row => row.type === 'text_delta' && row.text === '리뷰 결과').length, 1);
  }
  const beforeClear = requests.length;
  const cleared = await service.execute({ ...options, agenticCommand: { command: 'goal', prompt: 'clear' },
    messages: [{ role: 'user', content: 'clear' }] });
  assert.deepEqual(requests.slice(beforeClear).find(row => row.method === 'thread/goal/clear')?.params,
    { threadId: 'codex-thread', origin: 'user' });
  assert(!requests.slice(beforeClear).some(row => row.method === 'turn/start'));
  assert.match(cleared.finalText, /목표를 삭제/);
  cancelDuringResume = new AbortController();
  const beforeCancelClear = requests.length;
  await assert.rejects(service.execute({ ...options, signal: cancelDuringResume.signal,
    agenticCommand: { command: 'goal', prompt: 'clear' }, messages: [{ role: 'user', content: 'clear' }] }), /cancel-before-goal-clear/);
  assert(!requests.slice(beforeCancelClear).some(row => row.method.startsWith('thread/goal/')), 'cancel before resume must leave the goal untouched');
  cancelDuringResume = null;

  let answerUserInput;
  let receiveQuestion;
  const requestedQuestion = new Promise<any>(resolve => { receiveQuestion = resolve; });
  scenario = 'native-question';
  const beforeQuestion = requests.length;
  const liveQuestion = service.execute({ ...options, ragEnabled: false, runId: 'native-question',
    onUserInputReady: answer => { answerUserInput = answer; },
    onEvent: event => { if (event.type === 'codex_user_input_requested') receiveQuestion(event.output); }
  });
  const inputRequest = await Promise.race([requestedQuestion, liveQuestion.then(() => assert.fail('turn ended before the user answered'))]);
  assert.equal(inputRequest.questions.length, 2);
  assert.throws(() => answerUserInput({ requestId: inputRequest.requestId, answers: { choice: 'C', detail: '세부 답변' } }), /agentic_user_input_invalid/);
  answerUserInput({ requestId: inputRequest.requestId, answers: { choice: 'B', detail: '세부 답변' } });
  assert.throws(() => answerUserInput({ requestId: inputRequest.requestId, answers: {} }), /agentic_user_input_expired/);
  const inTurnReply = await liveQuestion;
  assert.equal(inTurnReply.finalText, '같은 턴의 답변');
  assert.equal(inTurnReply.codexTurnId, 'turn-1');
  assert.equal(requests.slice(beforeQuestion).filter(row => row.method === 'turn/start').length, 1);
  assert(!requests.slice(beforeQuestion).some(row => row.method === 'turn/interrupt'));
  assert(inTurnReply.events.some(row => row.type === 'codex_user_input_resolved'));

  scenario = 'question';
  const question = await service.execute({ ...options, runId: 'question', ragEnabled: false });
  assert(question.finalText.includes('어떤 경로를 사용할까요?'));
  assert(question.finalText.includes('첫 번째 경로'));
  assert.equal(question.status, 'completed', 'the interrupted native turn must release its execution slot');
  assert.equal(completionForRun(question)?.taskStatus, 'needs_reply', 'a native question must survive completion projection');
  saveWorkspaceAgenticRun(dataRoot, { ...question, runId: 'question', threadId: 'app-thread' });
  const stored = getWorkspaceAgenticRun(dataRoot, 'question');
  assert.deepEqual(stored.completionEvidence.userInput, { kind: 'question' });
  assert.equal(completionPresentation(completionForRun({ ...stored, events: [] })).title, '답변 필요');
  const sessionFile = codexSessionPaths(options).file;
  assert.equal(readCodexSession(sessionFile).pendingUserInput.runId, 'question');
  assert(events.some(row => row.type === 'text_delta' && row.text.includes('어떤 경로를 사용할까요?')));
  assert(requests.some(row => row.method === 'turn/interrupt'));
  await shutdownCodexRuns();
  const beforeReply = requests.length;
  await assert.rejects(service.execute({ ...options, messages: [{ role: 'user', content: '   ' }] }), /prompt_required/);
  assert.equal(requests.length, beforeReply, 'blank input must leave the stored native question open');
  scenario = 'reject-start';
  await assert.rejects(service.execute({ ...options, runId: 'rejected-reply', ragEnabled: false }), /fixture turn rejected/);
  assert.equal(readCodexSession(sessionFile).pendingUserInput.runId, 'question', 'a rejected turn cannot consume the pending question');
  assert(!events.some(row => row.type === 'codex_user_input_answered' && row.output.runId === 'question'));
  scenario = 'success';
  const answered = await service.execute({ ...options, runId: 'answer', ragEnabled: false, messages: [{ role: 'user', content: 'A 경로' }] });
  assert(requests.slice(beforeReply).some(row => row.method === 'thread/resume' && row.params.threadId === question.codexThreadId));
  assert.equal(requests.filter(row => row.method === 'turn/start').at(-1).params.threadId, question.codexThreadId);
  assert.deepEqual(requests.filter(row => row.method === 'turn/start').at(-1).params.input, [{ type: 'text', text: 'A 경로', text_elements: [] }]);
  assert.equal(completionForRun(answered).answeredRunId, 'question');
  assert.equal(readCodexSession(sessionFile).pendingUserInput, undefined);
  scenario = 'secret';
  const secret = await service.execute({ ...options, runId: 'secret', ragEnabled: false });
  assert.equal(completionForRun(secret).userInput.kind, 'secret');
  assert.doesNotMatch(JSON.stringify(secret), /PRIVATE_(?:QUESTION|OPTION)_FIXTURE/);
  assert.match(secret.finalText, /자격 증명 설정/);
  assert.match(secret.finalText, /사용할 프로필/);
  scenario = 'elicitation';
  const elicitation = await service.execute({ ...options, runId: 'mcp', ragEnabled: false, messages: [{ role: 'user', content: '설정을 완료했고 개인 프로필을 사용합니다.' }] });
  assert.match(elicitation.finalText, /MCP 입력 필요/);
  assert.equal(completionForRun(elicitation).userInput.kind, 'elicitation');
  assert.equal(completionForRun(elicitation).answeredRunId, 'secret', 'a reply can immediately yield another question');
  assert.equal(readCodexSession(sessionFile).pendingUserInput.runId, 'mcp');
  scenario = 'success';
  const readOnly = { ...options, threadId: 'readonly-approval', ragEnabled: false,
    workspaceContext: { ...options.workspaceContext, policy: { writeMode: 'deny', executeMode: 'ask' } } };
  await service.execute(readOnly);
  const beforeApprovalChange = requests.length;
  await service.execute({ ...readOnly, agenticConfig: { approvals: { executionMode: 'manual' } } });
  assert(requests.slice(beforeApprovalChange).some(row => row.method === 'thread/resume' && row.params.approvalPolicy === 'untrusted'),
    'changing approval mode must reconfigure a loaded read-only thread even without MCP');
  await shutdownCodexRuns();
  assert.equal(closed, starts.length, 'shutdown must close retained connections');
  fs.rmSync(dataRoot, { recursive: true, force: true });
  console.log('PASS: Codex lifecycle, RAG propagation, prompt ownership, resume, approval and cancellation');
}

void main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
