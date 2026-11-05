/* eslint-disable no-console */
const assert = require('node:assert/strict');
const path = require('node:path');
const { readRendererSources } = require('./renderer-source-index');
const { commonJsExportNames, rendererDeclaration } = require('./renderer-ast');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

const AGENTIC_MODULE_FACTORIES = Object.freeze({
  transcript: ['renderer/features/agentic/transcript.ts', 'createAgenticTranscript'],
  transcriptView: ['renderer/features/agentic/transcript-view.ts', 'createAgenticTranscriptView'],
  git: ['renderer/features/agentic/git.ts', 'createAgenticGit'],
  workspace: ['renderer/features/agentic/workspace.ts', 'createAgenticWorkspace'],
  runWorkspaceView: ['renderer/features/agentic/run-workspace-view.ts', 'createAgenticRunWorkspaceView'],
  historyView: ['renderer/features/agentic/history-view.ts', 'createAgenticHistoryView'],
  view: ['renderer/features/agentic/view.ts', 'createAgenticView'],
  controller: ['renderer/features/agentic/run-controller.ts', 'createAgenticRunController'],
  index: ['renderer/features/agentic/index.ts', 'createAgenticFeature']
});

const AGENTIC_INDEX_EXPORTS = Object.freeze([
  'createAgenticFeature',
  'createAgenticThreadId'
]);

const AGENTIC_FACADE_MEMBERS = Object.freeze([
  'mount', 'render', 'bindToggleEvent', 'bindEvents',
  'resizePrompt', 'revealFindMatches', 'onModelsChanged',
  'eventLabel', 'handleRunEvent', 'restoreWorkspaceSelection',
  'installSmokeHook'
]);

const AGENTIC_AUXILIARY_EXPORTS = Object.freeze({
  events: [
    'renderer/features/agentic/events.ts',
    ['bindAgenticToggleEvent', 'bindAgenticEvents']
  ],
  smokeHook: [
    'renderer/features/agentic/smoke-hook.ts',
    ['createAgenticSmokeHook']
  ]
});

const AGENTIC_FACTORY_MEMBERS = Object.freeze({
  transcript: [
    'canonicalAgenticCommandName', 'agenticCommandOptions', 'agenticCommandToken', 'agenticCommandFromPrompt',
    'normalizeAgenticCommandForDisplay', 'agenticCommandFromRun',
    'agenticRunDisplayPrompt', 'renderAgenticCommandBadge',
    'agenticRunTitle', 'agenticRunTimeLabel', 'agenticRunIdValue',
    'agenticRunThreadId', 'agenticRunWorkspaceId', 'agenticRunEventList', 'agenticRunImageArtifacts',
    'mergeAgenticRunPreservingLocal', 'agenticRunTranscriptSegments',
    'agenticLatestReasoningSegment',
    'agenticEventLabel', 'agenticEventSummary', 'agenticEventOutputText',
    'agenticEventRequiresApproval', 'agenticEventNeedsTranscriptRender',
    'agenticEventCanPatchLiveTranscript', 'agenticErrorStatus',
    'agenticStreamErrorEvent', 'agenticErrorGroups',
    'agenticSegmentKind', 'agenticIsStepActivitySegment',
    'agenticErrorGroupKey', 'agenticSegmentTitle', 'agenticSegmentSummary',
    'agenticSegmentDataText',
    'agenticInlineSummary', 'agenticModelStepSummary',
    'agenticStepActivitySummary', 'agenticStepActivityTone',
    'agenticTodosFromOutput', 'agenticTodoEvidenceText',
    'agenticTodoStatusTone', 'agenticTodoStatusLabel',
    'agenticToolInputSummary', 'agenticToolResultSummary',
    'latestAgenticTodoOutput', 'agenticCurrentActivity',
    'agenticRunAnswerText', 'agenticRunThinkingText', 'isAgenticRunLive',
    'agenticInputBlocked', 'shouldRenderAgenticManualMessages',
    'agenticConversationRuns', 'agenticRunMessages',
    'agenticConversationMessages'
  ],
  transcriptView: [
    'scheduleMessagesRender', 'flushMessagesRender',
    'renderRunMessagesFromState', 'renderMessages',
    'unmountMessages', 'detachMessagesForViewRender',
    'restoreMessagesAfterViewRender',
    'appendLiveOutput', 'appendLiveThinking', 'patchStructuredEventGroup', 'discardLiveAttempt',
    'resetOutputScrollState', 'jumpToResult', 'outputScrollElement',
    'revealFindMatches', 'handleLazyDetailsToggle',
    'bindOutputScroll', 'snapshotRenderCounters'
  ],
  git: [
    'renderAgenticGitSummary', 'renderAgenticGitView',
    'refreshAgenticGit', 'runSelectedAgenticGitAction',
    'initSelectedAgenticGitRepository'
  ],
  workspace: [
    'agenticThreadModel', 'agenticModelLocked',
    'resolveAgenticModelSelection', 'agenticRunMatchesCurrentThread',
    'selectedAgenticRun', 'activeAgenticRun',
    'explicitlySelectedAgenticRun', 'latestCurrentThreadAgenticRun',
    'agenticTodoPanelRun', 'applyAgenticWorkspaceSelection',
    'refreshAgenticRuns', 'startNewAgenticConversation',
    'selectRun', 'selectDraft',
    'selectAgenticWorkspace', 'openSelectedAgenticWorkspace',
    'restoreAgenticWorkspaceSelection'
  ],
  runWorkspaceView: [
    'agenticTodoProgress', 'agenticRunPresentation',
    'agenticApprovalPresentation', 'renderAgenticRunHeader',
    'renderAgenticCenterTabs', 'renderAgenticActivityView',
    'renderAgenticWorkDocument', 'renderAgenticVerificationView',
    'agenticCommandLogRows', 'renderAgenticCommandLog', 'renderAgenticActivityTree', 'agenticVerificationRows',
    'renderAgenticTodoInspector'
  ],
  historyView: [
    'filterAgenticHistoryRuns', 'workspaceIdentity', 'renderAgenticProjectHeader', 'renderAgenticWorkspaceActions',
    'renderAgenticHistoryList', 'renderAgenticHistoryOverlay'
  ],
  view: [
    'mount', 'render', 'resizePrompt', 'capturePrompt', 'finishComposition', 'setComposerExpanded', 'setAttachmentPanelOpen', 'onModelsChanged',
    'renderAttachmentPreview', 'renderOutputApprovalPanel',
    'renderOutcome',
    'renderTodoPanelMount', 'renderHistoryListMount'
  ],
  controller: [
    'hasDuplicateAttachment', 'addAttachmentFiles', 'removeAttachment',
    'applyCommandDraft', 'updateRun', 'appendRunOutput',
    'appendRunThinking', 'appendRunEvent', 'appendFinalReplayChunk',
    'takeFinalReplayText', 'clearFinalReplay', 'refreshApprovals',
    'decideApproval', 'handleApprovalClick', 'startRun', 'cancelRun',
    'handleRunEvent'
  ],
  smokeHook: [
    'agenticSmokeRenderHookEnabled', 'installSmokeHook'
  ],
  index: AGENTIC_FACADE_MEMBERS
});

const STAGE_MODULES = Object.freeze({
  transcript: ['transcript'],
  'transcript-view': ['transcript', 'transcriptView'],
  'git-workspace': ['transcript', 'transcriptView', 'git', 'workspace'],
  view: ['transcript', 'transcriptView', 'git', 'workspace', 'runWorkspaceView', 'historyView', 'view'],
  controller: ['transcript', 'transcriptView', 'git', 'workspace', 'runWorkspaceView', 'historyView', 'view', 'controller'],
  final: ['transcript', 'transcriptView', 'git', 'workspace', 'runWorkspaceView', 'historyView', 'view', 'controller']
});

function assertExactKeys(value, expectedKeys, message) {
  const ownKeys = Reflect.ownKeys(value);
  const actual = ownKeys.filter((key) => typeof key === 'string');
  const nonEnumerable = actual.filter((key) => !Object.prototype.propertyIsEnumerable.call(value, key));
  const symbols = ownKeys.filter((key) => typeof key === 'symbol').map((key) => String(key));
  assert.deepStrictEqual(actual, [...expectedKeys], `${message}: key order changed`);
  assert.deepStrictEqual(nonEnumerable, [], `${message}: non-enumerable keys added`);
  assert.deepStrictEqual(symbols, [], `${message}: symbol keys added`);
}

function assertExactKeyGuardRejects(value, expectedKeys, label) {
  assert.throws(
    () => assertExactKeys(value, expectedKeys, 'exact key guard'),
    undefined,
    `exact key guard accepted ${label}`
  );
}

function checkExactKeyGuard() {
  const hiddenSupport = { visible: true };
  Object.defineProperty(hiddenSupport, 'support', { value: {} });
  assertExactKeyGuardRejects(hiddenSupport, ['visible'], 'non-enumerable support');

  const symbolMember = { visible: true };
  symbolMember[Symbol('hidden')] = true;
  assertExactKeyGuardRejects(symbolMember, ['visible'], 'symbol member');

  assertExactKeyGuardRejects({ second: true, first: true }, ['first', 'second'], 'key reorder');
}

function constructionGuard() {
  const touches = [];
  let active = true;

  function touch(name) {
    if (!active) return undefined;
    touches.push(name);
    throw new Error(`Agentic construction touched ${name}`);
  }

  function guardedObject(name) {
    return new Proxy({}, {
      get(_target, property) {
        return touch(`${name}.${String(property)}`);
      },
      set(_target, property) {
        touch(`${name}.${String(property)}`);
        return true;
      }
    });
  }

  function boundary(name, result: any = undefined) {
    return () => {
      touch(name);
      return result;
    };
  }

  const globals = {
    window: guardedObject('window'),
    document: guardedObject('document'),
    localStorage: guardedObject('localStorage'),
    sessionStorage: guardedObject('sessionStorage'),
    queueMicrotask: boundary('queueMicrotask'),
    setTimeout: boundary('setTimeout'),
    clearTimeout: boundary('clearTimeout'),
    setInterval: boundary('setInterval'),
    clearInterval: boundary('clearInterval'),
    requestAnimationFrame: boundary('requestAnimationFrame'),
    cancelAnimationFrame: boundary('cancelAnimationFrame'),
    MutationObserver: function MutationObserver() {
      touch('MutationObserver');
    }
  };

  const state = guardedObject('state');
  const dependencies = new Proxy({ state }, {
    get(target, property) {
      if (Object.prototype.hasOwnProperty.call(target, property)) return target[property];
      return boundary(`dependencies.${String(property)}`);
    }
  });

  return {
    globals,
    dependencies,
    assertSilent(label) {
      assert.deepStrictEqual(touches, [], `${label} construction side effects`);
      active = false;
    }
  };
}

function eventTargetRecorder() {
  const registrations = [];
  return {
    registrations,
    host: {
      addEventListener(type, listener, options) {
        registrations.push({ type, listener, options });
      }
    }
  };
}

function moduleExportsFor(key) {
  if (key === 'workspace') {
    return ['createAgenticWorkspace', 'createAgenticThreadId'];
  }
  if (key === 'index') return AGENTIC_INDEX_EXPORTS;
  const [relativePath, factoryName] = AGENTIC_MODULE_FACTORIES[key];
  assert(relativePath, `Unknown Agentic module key:${key}`);
  return [factoryName];
}

function assertSourceModuleContract(sources, relativePath, expectedExports) {
  assert(sources.has(relativePath), `renderer module missing:${relativePath}`);
  for (const exportName of expectedExports) {
    const declaration = rendererDeclaration(sources, exportName);
    const expectedOwner = relativePath === AGENTIC_MODULE_FACTORIES.index[0]
      && exportName === 'createAgenticThreadId'
      ? AGENTIC_MODULE_FACTORIES.workspace[0]
      : relativePath;
    assert.equal(
      declaration.relativePath,
      expectedOwner,
      `renderer declaration owner mismatch:${exportName}`
    );
  }
  assert.deepStrictEqual(
    commonJsExportNames(sources, relativePath),
    [...expectedExports].sort((left, right) => left.localeCompare(right, 'en')),
    `renderer module exports mismatch:${relativePath}`
  );
}

async function assertFactoryContract(sources, key) {
  const [relativePath, factoryName] = AGENTIC_MODULE_FACTORIES[key];
  assertSourceModuleContract(sources, relativePath, moduleExportsFor(key));
  const guard = constructionGuard();
  const moduleApi = loadRendererModule(repoRoot, relativePath, guard.globals);
  const factory = moduleApi[factoryName];
  assert.equal(typeof factory, 'function', `renderer factory missing:${relativePath}:${factoryName}`);
  const api = factory(guard.dependencies);
  guard.assertSilent(factoryName);
  assertExactKeys(api, AGENTIC_FACTORY_MEMBERS[key], `${factoryName} API changed`);
  if (key === 'transcript') {
    assertTranscriptBehavior(factory);
    assertTranscriptOwnershipMutation(sources);
  }
  if (key === 'transcriptView') assertTranscriptViewBehavior();
  if (key === 'workspace') assertWorkspaceModuleBehavior();
  if (key === 'runWorkspaceView') assertRunWorkspaceViewBehavior(factory);
  if (key === 'view') assertViewTodoRowsBehavior();
  if (key === 'controller') await assertControllerBehavior(factory);
}

function assertTranscriptOwnershipMutation(sources) {
  const mutatedSources = new Map(sources);
  const appPath = 'renderer/app.ts';
  mutatedSources.set(
    appPath,
    `${mutatedSources.get(appPath)}\nfunction agenticEventLabel(event) { return String(event || ''); }\n`
  );
  assert.throws(
    () => rendererDeclaration(mutatedSources, 'agenticEventLabel'),
    /renderer_declaration_duplicate:agenticEventLabel:2/,
    'Agentic transcript source contract must reject a duplicate app owner'
  );
}

function assertTranscriptViewBehavior() {
  let pendingFrame = null;
  const canceledFrames = [];
  const transcriptViewModule = loadRendererModule(
    repoRoot,
    AGENTIC_MODULE_FACTORIES.transcriptView[0],
    {
      window: {
        requestAnimationFrame(callback) {
          pendingFrame = callback;
          return 17;
        },
        cancelAnimationFrame(frameId) {
          canceledFrames.push(frameId);
        }
      },
      document: {
        getElementById() { return null; },
        querySelector() { return null; }
      },
      MutationObserver: function MutationObserver() {}
    }
  );
  const transcript = new Proxy({}, {
    get() { return () => undefined; }
  });
  const view = transcriptViewModule.createAgenticTranscriptView({
    state: {
      agenticRunId: '',
      agenticSelectedRunId: '',
      agenticRuns: [],
      agenticPinnedToBottom: true
    },
    transcript,
    activeAgenticRun: () => null,
    conversationFindState: () => ({ open: false, query: '' }),
    renderTodoPanelMount: () => undefined
  });

  assert.deepStrictEqual(
    plainObject(view.snapshotRenderCounters()),
    {
      fullRenderCount: 0,
      partialRenderCount: 0,
      liveOutputAppendCount: 0,
      liveThinkingPatchCount: 0,
      structuredGroupPatchCount: 0
    }
  );
  view.scheduleMessagesRender();
  assert.equal(typeof pendingFrame, 'function');
  assert.equal(view.flushMessagesRender(), true);
  assert.deepStrictEqual(canceledFrames, [17]);
  assert.equal(view.flushMessagesRender(), false);
}

function plainObject(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertWorkspaceModuleBehavior() {
  const originalNow = Date.now;
  let nowReads = 0;
  Date.now = () => {
    nowReads += 1;
    return 1700000000123;
  };
  try {
    const workspaceModule = loadRendererModule(
      repoRoot,
      AGENTIC_MODULE_FACTORIES.workspace[0],
      { Date }
    );
    const first = workspaceModule.createAgenticThreadId();
    assert.match(first, /^agentic-1700000000123-[a-z0-9]+$/);
    assert.equal(nowReads, 1, 'Agentic thread ID should read Date.now once per call');
    assert.notEqual(workspaceModule.createAgenticThreadId(), first, 'new tasks in the same millisecond need distinct draft keys');
    assert.equal(nowReads, 2, 'Agentic thread ID should read Date.now once on the second call');
  } finally {
    Date.now = originalNow;
  }
}

function assertRunWorkspaceViewBehavior(factory) {
  const format = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const api = factory({
    state: {},
    transcript: {
      latestAgenticTodoOutput: (run) => run.todoOutput,
      agenticTodosFromOutput: (output) => output?.todos || [],
      agenticTodoEvidenceText: (todo) => String(todo.evidence || ''),
      agenticTodoStatusTone: (todo) => String(todo.status || ''),
      agenticTodoStatusLabel: (todo) => String(todo.status || ''),
      agenticCurrentActivity: () => ({
        status: 'running', runLabel: '실행 중', activityLabel: '문서 분류 중', tone: 'info'
      }),
      agenticRunEventList: (run) => run.events || [],
      agenticRunTranscriptSegments: () => [],
      agenticIsStepActivitySegment: () => false,
      agenticSegmentTitle: () => '',
      agenticSegmentSummary: () => ''
    },
    esc: format.esc,
    escAttr: format.escAttr,
    formatNumber: String
  });
  const run = {
    status: 'running',
    startedAt: '2026-08-08T00:00:00.000Z',
    todoOutput: { todos: [
      { status: 'completed', content: '완료 항목', evidence: 'smoke passed' },
      { status: 'in_progress', content: '진행 항목' },
      { status: 'pending', content: '대기 항목' }
    ] }
  };
  assert.deepStrictEqual(
    plainObject(api.agenticTodoProgress(run)),
    { completed: 1, total: 3, label: '1/3 완료', todos: run.todoOutput.todos }
  );
  const presentation = api.agenticRunPresentation(run, Date.parse('2026-08-08T00:03:18.000Z'));
  assert.equal(presentation.activityLabel, '문서 분류 중');
  assert.equal(presentation.todoLabel, '1/3 완료');
  assert.equal(presentation.elapsedLabel, '00:03:18');
  const contract = { status: 'reviewed', requirements: [
    { id: 'change', kind: 'change', description: '요청한 기능 구현' },
    { id: 'report', kind: 'artifact', description: '결과 보고서 저장' },
    { id: 'check', kind: 'check', description: '동작 검사' }
  ] };
  const evidence: any = { taskStatus: 'incomplete', verificationStatus: 'not_run', verified: false,
    verificationPlan: { required: false, items: [] }, skippedVerificationRequirementIds: ['check'],
    assessment: { requirements: [
      { ...contract.requirements[0], status: 'satisfied', reason: '변경 파일 확인', evidenceIds: ['change-1'] },
      { ...contract.requirements[1], status: 'missing', reason: '<img src=x onerror=alert(1)> 보고서 파일 없음', evidenceIds: [] }
    ], unsupportedClaims: [{ kind: 'check', description: '근거 없는 통과 주장', evidenceIds: [] }],
    unmetUserRequests: ['요청한 사용법 누락'] } };
  const reviewedRun: any = { events: [{ type: 'completion_contract', output: contract },
    { type: 'completion_evidence', step: 3, output: evidence }] };
  const evaluationHtml = api.renderAgenticVerificationView(reviewedRun);
  assert.match(evaluationHtml, /종료 평가/, 'verification tab must include the task completion evaluation even without a plan');
  for (const text of ['요청한 기능 구현', '결과 보고서 저장', '변경 파일 확인', '보고서 파일 없음',
    '근거 없는 통과 주장', '요청한 사용법 누락', '동작 검사', '미실행', 'change-1']) assert(evaluationHtml.includes(text), text);
  assert(!evaluationHtml.includes('<img'), 'review reasons must be escaped');
  assert.match(evaluationHtml, /data-agentic-completion-status="incomplete"/);
  assert.equal(api.agenticVerificationRows(reviewedRun).length, 0, 'task criteria must not be counted as executable PASS results');
  assert.match(api.renderAgenticVerificationView({ events: [reviewedRun.events[0]] }), /결과 보고서 저장/,
    'completion criteria must be visible before evaluation');
  assert.match(api.renderAgenticVerificationView({ stats: { completionEvidence: evidence } }), /보고서 파일 없음/,
    'persisted history without events must retain the evaluation');
  assert.match(api.renderAgenticVerificationView({ status: 'completed', events: [reviewedRun.events[0]],
    stats: { completionEvidence: evidence } }), /보고서 파일 없음/, 'a retained contract must not hide the final persisted evaluation');
  const evidenceBeforeRender = JSON.stringify(evidence);
  api.renderAgenticVerificationView({ completionEvidence: evidence });
  assert.equal(JSON.stringify(evidence), evidenceBeforeRender, 'rendering must not mutate saved evaluation evidence');
  reviewedRun.events.push({ type: 'completion_review', output: { status: 'started' } });
  reviewedRun.events.push({ type: 'completion_review_progress', message: '종료 검토 중 · 요청 3회 · 근거 25%',
    output: { phase: 'completion_review', requests: 3, readChars: 1000, totalChars: 4000 } });
  assert.match(api.renderAgenticVerificationView(reviewedRun), /종료 검토 중 · 요청 3회 · 근거 25%/);
  assert.match(api.renderAgenticVerificationView(reviewedRun), /평가 중/);
  const complete = { ...evidence, taskStatus: 'complete', assessment: { requirements: evidence.assessment.requirements
    .map(row => ({ ...row, status: 'satisfied', reason: '요구사항 충족' })), unsupportedClaims: [], unmetUserRequests: [] } };
  reviewedRun.events.push({ type: 'completion_evidence', step: 5, output: complete });
  const historyHtml = api.renderAgenticVerificationView(reviewedRun);
  assert.match(historyHtml, /data-agentic-completion-status="complete"/);
  assert.match(historyHtml, /이전 종료 평가 1회/);
  assert(historyHtml.indexOf('요구사항 충족') < historyHtml.indexOf('보고서 파일 없음'), 'current evaluation precedes earlier failure details');
  assert.match(api.renderAgenticVerificationView({ completionEvidence: { taskStatus: 'unverified', review: {
    status: 'unavailable', reason: 'review_request_failed' } } }), /review_request_failed/);
  assert.match(api.renderAgenticVerificationView({ completionEvidence: { taskStatus: 'incomplete', documentReview: {
    status: 'fail', issues: ['원문 조건 누락'] } } }), /원문 조건 누락/);
  assert.match(api.renderAgenticVerificationView({ completionEvidence: { taskStatus: 'incomplete', verificationPlan: {
    items: [], unplannedFailures: [{ command: 'npm test', cwd: '.', exitCode: 1 }] } } }), /등록 외 검사: npm test/);
  const scopedHtml = api.renderAgenticVerificationView({ completionEvidence: { taskStatus: 'complete', verificationStatus: 'passed',
    assessment: { verificationNotes: ['추가 부하 검사 제안'] }, verificationPlan: {
      items: [{ id: 'passed', title: '등록 검사', status: 'passed', needsDiagnosis: ['historical-failure'], latest: { reason: '현재 코드에서 통과' } }],
      missingRequirements: [{ id: 'optional', description: '미등록 검사' }],
      unplannedFailures: [{ command: 'npm test', cwd: '.', exitCode: 1 }]
    } } });
  assert(scopedHtml.includes('1/1 PASS') && !scopedHtml.includes('1/3 PASS'), 'informational checks must not dilute the registered PASS count');
  assert(scopedHtml.includes('추가 부하 검사 제안') && scopedHtml.includes('종료 판정에서 제외'));
  assert(!scopedHtml.includes('실패 원인 분석과 다음 조치 기록이 필요합니다.'), 'a current PASS must not be downgraded for an old missing diagnosis');
  assert.deepStrictEqual(
    plainObject(api.agenticApprovalPresentation({
      operation: 'terminal', arguments: { command: 'npm.cmd test' }, cwd: 'D:\\study\\local_client'
    })),
    {
      purpose: '명령 실행', command: 'npm.cmd test', scope: 'D:\\study\\local_client',
      riskLabel: '확인 필요', riskTone: 'warning',
      reason: 'workspace에 변경 또는 실행 영향이 있어 승인이 필요합니다.'
    }
  );
}

function assertViewTodoRowsBehavior() {
  let documentReads = 0;
  const viewModule = loadRendererModule(
    repoRoot,
    AGENTIC_MODULE_FACTORIES.view[0],
    {
      document: {
        getElementById() {
          documentReads += 1;
          return null;
        },
        querySelector() {
          documentReads += 1;
          return null;
        }
      }
    }
  );
  const transcript = new Proxy({
    agenticTodosFromOutput: (output) => Array.isArray(output?.todos) ? output.todos : [],
    agenticTodoEvidenceText: (todo) => String(todo?.evidence || ''),
    agenticTodoStatusTone: (todo) => String(todo?.status || ''),
    agenticTodoStatusLabel: (todo) => String(todo?.status || '')
  }, {
    get(target, property) {
      if (Object.prototype.hasOwnProperty.call(target, property)) return target[property];
      return () => undefined;
    }
  });
  const methods = new Proxy({}, { get() { return () => undefined; } });
  const view = viewModule.createAgenticView({
    state: {},
    transcript,
    transcriptView: methods,
    git: methods,
    workspace: methods,
    runWorkspaceView: methods,
    modelService: methods,
    esc: String,
    escAttr: String,
    formatNumber: String
  });
  const html = view.renderTodoPanelMount({
    todos: [{ status: 'completed', content: 'preserve tool todo', evidence: 'smoke passed' }]
  });
  assert.match(String(html || ''), /preserve tool todo/);
  assert.match(String(html || ''), /smoke passed/);
  assert.equal(documentReads, 0, 'todo row rendering should not mount the side panel');
}

async function assertControllerBehavior(createAgenticRunController) {
  const state: any = {
    agenticAttachments: [{ name: 'duplicate.txt', kind: 'text' }],
    agenticAttachmentPendingCount: 0,
    agenticRunEvents: [],
    agenticRuns: [{ runId: 'run-1', liveOutput: '', agenticEvents: [] }],
    agenticRunId: 'run-1',
    agenticSelectedRunId: 'run-1',
    agenticRunLastSequenceById: {},
    agenticWorkspaceId: 'workspace-1',
    agenticRunning: true,
    agenticApprovals: [{ id: 'approval-existing' }],
    agenticApprovalsRefreshGeneration: 0,
    agenticApprovalsRefreshing: false,
    agenticFinalReplayChunksByRunId: {},
    agenticCanceling: false
  };
  let scheduleCount = 0;
  let structuredPatchCount = 0;
  let renderCount = 0;
  let api: any = {
    listAgenticApprovals: async () => ({ approvals: [] }),
    cancelAgenticRun: async () => ({ ok: true })
  };
  const transcript = {
    canonicalAgenticCommandName: (value) => String(value || ''),
    agenticCommandToken: (value) => value ? `/${value}` : '',
    agenticCommandFromPrompt: () => null,
    agenticRunIdValue: (run) => String(run?.runId || ''),
    agenticRunThreadId: (run) => String(run?.threadId || ''),
    agenticEventOutputText: (event) => String(event?.text || ''),
    agenticEventRequiresApproval: () => false,
    agenticEventNeedsTranscriptRender: (type) => ['text_delta', 'context_compression', 'runtime_retry'].includes(type),
    agenticEventCanPatchLiveTranscript: () => false,
    agenticStreamErrorEvent: (event) => ({ type: 'stream_error', message: event?.error || '' }),
    agenticRunEventList: (run) => Array.isArray(run?.agenticEvents) ? run.agenticEvents : [],
    selectedAgenticRun: () => state.agenticRuns[0],
    mergeAgenticFinalEventList: (left, right) => [...left, ...right]
  };
  const controller = createAgenticRunController({
    state,
    transcript,
    transcriptView: {
      scheduleMessagesRender: () => { scheduleCount += 1; },
      flushMessagesRender: () => false,
      renderRunMessagesFromState: () => true,
      renderMessages: () => undefined,
      appendLiveOutput: () => false,
      appendLiveThinking: () => false,
      patchStructuredEventGroup: () => {
        structuredPatchCount += 1;
        return true;
      },
      resetOutputScrollState: () => undefined
    },
    workspace: {
      activeAgenticRun: () => state.agenticRuns[0],
      selectedAgenticRun: () => state.agenticRuns[0],
      agenticThreadModel: () => '',
      resolveAgenticModelSelection: () => 'model-1',
      refreshAgenticRuns: async () => undefined
    },
    git: { refreshAgenticGit: async () => undefined },
    view: {
      render: () => { renderCount += 1; },
      resizePrompt: () => undefined,
      renderAttachmentPreview: () => undefined
    },
    modelService: {
      agenticCapableModelRecords: () => [{ id: 'model-1' }],
      defaultAgenticModelId: () => 'model-1'
    },
    attachments: {
      CHAT_ATTACHMENT_MAX_COUNT: 5,
      CHAT_IMAGE_DEFAULT_PROMPT: 'image',
      CHAT_TEXT_DEFAULT_PROMPT: 'text',
      isChatImageFile: () => false,
      prepareChatImageAttachment: async (file) => file,
      prepareChatTextAttachment: async (file) => ({ ...file, kind: 'text', text: 'body' }),
      chatAttachmentMetadata: (value) => ({ ...value }),
      chatAttachmentMetadataList: (values) => values,
      chatAttachmentDuplicateKey: (value) => String(value?.name || ''),
      buildPromptWithTextAttachments: (prompt) => prompt,
      buildUserMessageContent: (prompt) => prompt
    },
    events: {
      agenticEventErrorMessage: () => '',
      agenticEventIpcSequence: (event) => Math.max(0, Math.floor(Number(event?.ipcSequence || event?.ipc_sequence || 0) || 0)),
      mergeAgenticRunEventList: (rows, event) => [...rows, event],
      mergeAgenticFinalEventList: (left, right) => [...left, ...right]
    },
    storage: { saveStoredAgenticThreadId: () => undefined },
    getAppApi: () => api,
    withUiBusy: async (operation) => operation(),
    nextPaintFrame: async () => undefined,
    showNotice: () => undefined,
    createThreadId: () => 'thread-1'
  });

  await controller.addAttachmentFiles([{ name: 'duplicate.txt' }]);
  assert.equal(state.agenticAttachments.length, 1, 'duplicate attachment should not append');

  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-other', threadId: 'thread-1', sequence: 1,
    event: { type: 'text_delta', text: 'stale' }
  });
  assert.equal(state.agenticRuns[0].liveOutput, '', 'another workspace event should not mutate the run');
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 1,
    event: { type: 'text_delta', text: 'once' }
  });
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 1,
    event: { type: 'text_delta', text: 'duplicate' }
  });
  assert.equal(state.agenticRuns[0].liveOutput, 'once', 'a sequenced text delta should append once');
  assert.equal(scheduleCount, 1, 'a sequenced text delta should schedule one coalesced render');
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 2,
    event: { type: 'context_compression', step: 1, output: { strategy: 'deterministic', phase: 'completed' } }
  });
  assert.equal(structuredPatchCount, 1, 'context compression should patch its structured group once');
  assert.equal(scheduleCount, 1, 'a successful structured group patch should not schedule a transcript render');
  for (const [index, type] of ['completion_contract', 'completion_review', 'completion_evidence', 'verification_plan'].entries()) {
    const before = renderCount;
    controller.handleRunEvent({ runId: 'run-evaluation', workspaceId: 'workspace-1', threadId: 'thread-evaluation', sequence: index + 1,
      event: { type, output: { status: 'reviewed' } } });
    assert.equal(renderCount, before + 1, `${type} must refresh the verification tab immediately`);
  }
  controller.handleRunEvent({
    runId: 'run-race', workspaceId: 'workspace-1', threadId: 'thread-race', sequence: 1,
    event: { type: 'run_start', message: 'race' }
  });
  assert(state.agenticRuns.some((run) => run.runId === 'run-race'), 'an event arriving before history refresh should create a placeholder run');
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 3,
    event: { type: 'run_terminal', output: { ok: true, status: 'completed', finalText: 'once', completedAt: '2026-08-11T00:00:00.000Z' } }
  });
  assert.equal(state.agenticRuns.find((run) => run.runId === 'run-1').status, 'completed');
  assert.equal(state.agenticRunning, false, 'terminal event should release the active run');

  let resolveApprovals;
  api.listAgenticApprovals = () => new Promise((resolve) => { resolveApprovals = resolve; });
  const refreshPromise = controller.refreshApprovals();
  state.agenticWorkspaceId = 'workspace-2';
  state.agenticApprovalsRefreshGeneration += 1;
  resolveApprovals({ approvals: [{ id: 'approval-stale' }] });
  await refreshPromise;
  assert.deepStrictEqual(
    plainObject(state.agenticApprovals),
    [{ id: 'approval-existing' }],
    'stale approval refresh should preserve the current workspace state'
  );

  state.agenticWorkspaceId = 'workspace-1';
  api.cancelAgenticRun = async () => ({ ok: true });
  const renderCountBeforeSuccess = renderCount;
  await controller.cancelRun();
  assert.equal(state.agenticCanceling, false, 'successful cancellation should clear canceling state');
  assert.equal(renderCount - renderCountBeforeSuccess, 2, 'successful cancellation should render start and final state once each');
  api.cancelAgenticRun = async () => { throw new Error('cancel failed'); };
  const renderCountBeforeFailure = renderCount;
  await controller.cancelRun();
  assert.equal(state.agenticCanceling, false, 'failed cancellation should clear canceling state');
  assert.equal(renderCount - renderCountBeforeFailure, 2, 'failed cancellation should render start and final state once each');
}

function assertTranscriptBehavior(createAgenticTranscript) {
  const format = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const conversationText = loadRendererModule(repoRoot, 'renderer/shared/conversation-text.ts');
  const events = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  assert.equal(events.agenticEventIpcSequence({ ipc_sequence: 7.9 }), 7);
  const sequencedMerge = events.mergeAgenticEventListsPreservingLocal(
    [{ type: 'tool_result', ipcSequence: 4, output: { ok: true } }],
    [{ type: 'tool_result', ipcSequence: 4, output: { ok: true } }]
  );
  assert.equal(sequencedMerge.length, 1, 'matching positive IPC sequences should deduplicate snapshot events');
  const deltaSnapshot = events.mergeAgenticTextDeltaSnapshots(
    { type: 'text_delta', text: 'alpha', ipcSequence: 5 },
    { type: 'text_delta', text: 'alpha beta', ipcSequence: 8 }
  );
  assert.equal(deltaSnapshot.ipcSequence, 8, 'delta snapshot merge should preserve the greatest IPC sequence');
  const state = {
    agenticRuns: [],
    agenticThreadId: 'thread-current',
    agenticSelectedRunId: '',
    agenticRunId: '',
    agenticRunning: false,
    agenticCanceling: false,
    agenticRunLastSequenceById: {}
  };
  const transcript = createAgenticTranscript({
    state,
    activeAgenticRun: () => null,
    esc: format.esc,
    escAttr: format.escAttr,
    formatBytesCompact: format.formatBytesCompact,
    formatNumber: format.formatNumber,
    appendAgenticReasoningChunk: conversationText.appendAgenticReasoningChunk,
    clipConversationText: conversationText.clipConversationText,
    agenticEventErrorMessage: events.agenticEventErrorMessage,
    agenticEventRequiresApproval: events.agenticEventRequiresApproval,
    agenticEventNeedsTranscriptRender: events.agenticEventNeedsTranscriptRender,
    agenticEventCanPatchLiveTranscript: events.agenticEventCanPatchLiveTranscript,
    mergeAgenticEventListsPreservingLocal: events.mergeAgenticEventListsPreservingLocal
  });

  const plainValue = (value) => JSON.parse(JSON.stringify(value));
  const pendingReview: any = { runId: 'review-progress', status: 'running', agenticEvents: [
    { type: 'model_step', step: 1, output: { finish_reason: 'stop' } },
    { type: 'completion_review', step: 1, output: { status: 'started' } }
  ] };
  assert.equal(transcript.agenticCurrentActivity(pendingReview).activityLabel, '종료 검토 중');
  for (let requests = 1; requests <= 300; requests++) {
    pendingReview.agenticEvents = events.mergeAgenticRunEventList(pendingReview.agenticEvents,
      { type: 'completion_review_progress', step: 1, ipcSequence: requests,
        message: `종료 검토 중 · 요청 ${requests}회 · 근거 25%`, output: { phase: 'completion_review', requests } });
  }
  assert.equal(pendingReview.agenticEvents.length, 3, 'progress updates must not evict the review start or fill the timeline');
  assert.equal(transcript.agenticCurrentActivity(pendingReview).activityLabel, '종료 검토 중 · 요청 300회 · 근거 25%');
  const reviewSegments = transcript.agenticRunTranscriptSegments(pendingReview);
  assert(reviewSegments.some(row => row.text.includes('종료 검토 중 · 요청 300회')));
  assert.equal(transcript.agenticEventNeedsTranscriptRender('completion_review_progress'), true);
  for (const [evidence, label] of [
    [{ status: 'implemented', verified: true }, '구현 및 검증 완료'],
    [{ status: 'implemented_unverified', verified: false }, '구현됨 · 검증 미확인'],
    [{ status: 'already_satisfied', verified: true }, '이미 충족 · 검증 완료'],
    [{ status: 'incomplete', verified: false, checks: [{ exitCode: 1 }] }, '작업 미완료 · 검증 실패']
  ]) {
    const run = { runId: 'completion-evidence', status: 'completed', agenticEvents: [{ type: 'completion_evidence', output: evidence }] };
    assert.equal(transcript.agenticCurrentActivity(run).activityLabel, label, 'completed run must show the execution evidence verdict');
    assert.equal(transcript.agenticEventNeedsTranscriptRender(run.agenticEvents[0].type), true);
  }
  assert.deepStrictEqual(
    plainValue(transcript.agenticCommandFromPrompt('/plan inspect renderer')),
    { command: 'plan', label: '플랜', token: '/plan', prompt: 'inspect renderer' }
  );
  assert.deepStrictEqual(
    plainValue(transcript.normalizeAgenticCommandForDisplay('구현')),
    { command: 'implement', label: '구현', token: '/구현' }
  );
  assert.equal(transcript.agenticCommandToken('구현'), '/구현');
  assert.equal(transcript.agenticInlineSummary('alpha   beta', 50), 'alpha beta');
  assert.equal(transcript.agenticModelStepSummary({ tool_calls: 1 }), '1 tool call');
  assert.equal(transcript.agenticErrorStatus({ output: { retrying: true } }), 'retrying');
  assert.deepStrictEqual(
    plainValue(transcript.agenticStreamErrorEvent({
      error: 'stream failed',
      errorDetails: { code: 'E_STREAM' }
    })),
    {
      type: 'stream_error',
      message: 'stream failed',
      output: { ok: false, status: 'failed', error: 'stream failed', code: 'E_STREAM' }
    }
  );
  assert.equal(transcript.agenticRunIdValue({ run_id: 'run-1' }), 'run-1');
  assert.equal(transcript.agenticRunThreadId({ thread_id: 'thread-1' }), 'thread-1');
  assert.equal(transcript.agenticRunWorkspaceId({ workspace_id: 'workspace-1' }), 'workspace-1');
  const imageArtifacts = transcript.agenticRunImageArtifacts({
    agenticEvents: [
      { type: 'artifact_created', output: { artifact: { id: 'one', relativePath: 'output/old.png', mimeType: 'image/png' } } },
      { type: 'artifact_created', output: { artifact: { id: 'two', relativePath: 'output/old.png', mimeType: 'image/png', sha256: 'new' } } },
      { type: 'artifact_created', output: { artifact: { id: 'ignored', relativePath: '../notes.txt', mimeType: 'text/plain' } } }
    ]
  });
  assert.equal(imageArtifacts.length, 1, 'artifact collector should deduplicate the same workspace-relative image path');
  assert.equal(imageArtifacts[0].id, 'two', 'artifact collector should keep the newest image metadata');

  const localFinalText = 'complete local final answer preserved after truncated history refresh';
  const merged = transcript.mergeAgenticRunPreservingLocal({
    runId: 'run-merge',
    liveOutput: 'short',
    finalText: '[...agentic history truncated: 999 chars...]',
    agenticEvents: [
      { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call-1', output: { ok: true } }
    ]
  }, {
    runId: 'run-merge',
    threadId: 'thread-local',
    workspaceId: 'workspace-local',
    liveOutput: 'complete local streamed output',
    finalText: localFinalText,
    errorDetails: { phase: 'local' },
    agenticEvents: [
      { type: 'text_delta', step: 1, text: 'local delta' }
    ]
  });
  assert.equal(merged.threadId, 'thread-local');
  assert.equal(merged.workspaceId, 'workspace-local');
  assert.equal(merged.liveOutput, 'complete local streamed output');
  assert.equal(merged.finalText, localFinalText);
  assert.equal(merged.errorDetails.phase, 'local');
  assert.equal(transcript.agenticRunEventList(merged).length, 2);

  const terminalRaceMerge = transcript.mergeAgenticRunPreservingLocal({
    runId: 'run-race', status: 'running', lastSequence: 4
  }, {
    runId: 'run-race', status: 'completed', completedAt: '2026-08-11T00:00:00.000Z', lastSequence: 5
  });
  assert.equal(terminalRaceMerge.status, 'completed', 'an in-flight running snapshot must not overwrite a local terminal event');
  assert.equal(terminalRaceMerge.lastSequence, 5);

  const segments = transcript.agenticRunTranscriptSegments({
    runId: 'run-segments',
    status: 'completed',
    finalText: 'final answer',
    agenticEvents: [
      { type: 'step_start', step: 1 },
      { type: 'tool_start', step: 1, tool: 'read_file', callId: 'call-1', input: { path: 'README.md' } },
      { type: 'tool_result', step: 1, tool: 'read_file', callId: 'call-1', output: { ok: true, content: 'read ok' } },
      { type: 'text_delta', step: 1, text: 'final answer' }
    ]
  });
  assert.deepStrictEqual(
    Array.from(segments, (segment: any) => segment.kind),
    ['step_header', 'command', 'tool_result', 'assistant_text']
  );

  const groupedErrors = transcript.agenticErrorGroups([
    { kind: 'error', step: 2, text: 'first' },
    { kind: 'assistant_text', step: 2, text: 'ignored' },
    { kind: 'error', step: 2, text: 'second' },
    { kind: 'error', step: 0, text: 'run error' }
  ]);
  assert.equal(groupedErrors.size, 2);
  assert.equal(groupedErrors.get('step:2').length, 2);
  assert.equal(groupedErrors.get('run').length, 1);

  const todos = transcript.agenticTodosFromOutput({
    result: {
      todos: [
        { id: 'todo-1', content: 'Inspect renderer', status: 'completed', evidence: 'smoke passed' },
        { id: 'todo-2', content: 'Extract transcript', status: 'in_progress' }
      ]
    }
  });
  assert.equal(todos.length, 2);
  assert.equal(transcript.agenticTodoEvidenceText(todos[0]), 'smoke passed');
  assert.equal(transcript.agenticToolInputSummary('terminal', { command: 'npm test' }), 'npm test');
  assert.equal(
    transcript.agenticToolResultSummary('search_files', { results: [{}, {}], truncated: true }),
    '2 results truncated'
  );
}

function assertAuxiliaryContracts(sources) {
  for (const [relativePath, expectedExports] of Object.values(AGENTIC_AUXILIARY_EXPORTS)) {
    assertSourceModuleContract(sources, relativePath, expectedExports);
  }
  const eventsModule = loadRendererModule(
    repoRoot,
    AGENTIC_AUXILIARY_EXPORTS.events[0],
    { document: { getElementById() { return null; } }, window: { addEventListener() {} } }
  );
  const eventsSource = String(sources.get(AGENTIC_AUXILIARY_EXPORTS.events[0]) || '');
  assert.match(eventsSource, /data-agentic-center-view/, 'Agentic center view click routing missing');
  assert.match(eventsSource, /actions\.selectCenterView\(viewName,\s*true\)/, 'Agentic center view selection action missing');
  assert.match(eventsSource, /data-agentic-git-details[\s\S]*selectCenterView\('changes'/, 'Git details should open changes view');
  assert.match(eventsSource, /data-agentic-git-file[\s\S]*selectCenterView\('changes'/, 'Git file should open changes view');
  assert.match(eventsSource, /data-agentic-inspector-section/, 'Agentic inspector expansion routing missing');
  assert.match(eventsSource, /ArrowLeft|ArrowRight|Home|End/, 'Agentic tab keyboard navigation missing');
  const recorder = eventTargetRecorder();
  const actions = new Proxy({}, { get() { return () => undefined; } });
  const eventDependencies = {
    host: recorder.host,
    state: {},
    actions,
    attachmentFilesFromClipboard: () => []
  };
  eventsModule.bindAgenticToggleEvent(eventDependencies);
  eventsModule.bindAgenticToggleEvent(eventDependencies);
  eventsModule.bindAgenticEvents(eventDependencies);
  eventsModule.bindAgenticEvents(eventDependencies);
  assert.deepStrictEqual(
    recorder.registrations.map(({ type, options }) => [type, options]),
    [
      ['toggle', true],
      ['click', undefined],
      ['input', undefined],
      ['change', undefined],
      // Composer commands and attachment paste run before the editor consumes them.
      ['keydown', true],
      ['paste', true],
      ['select', true], ['keyup', true], ['pointerup', true], ['blur', true], ['scroll', true],
      ['compositionstart', undefined], ['compositionend', undefined]
    ],
    'Agentic event registration order or one-bind guard changed'
  );
  const guard = constructionGuard();
  const smokeHookModule = loadRendererModule(
    repoRoot,
    AGENTIC_AUXILIARY_EXPORTS.smokeHook[0],
    guard.globals
  );
  const smokeHook = smokeHookModule.createAgenticSmokeHook(guard.dependencies);
  guard.assertSilent('createAgenticSmokeHook');
  assertExactKeys(smokeHook, AGENTIC_FACTORY_MEMBERS.smokeHook, 'Agentic smoke hook API changed');
}

async function assertFinalContracts(sources) {
  assertAuxiliaryContracts(sources);
  assertSourceModuleContract(
    sources,
    AGENTIC_MODULE_FACTORIES.index[0],
    AGENTIC_INDEX_EXPORTS
  );
  await assertFactoryContract(sources, 'index');
}

async function main() {
  const stage = String(process.argv[2] || 'final').trim();
  const moduleKeys = STAGE_MODULES[stage];
  assert(moduleKeys, `unknown Agentic renderer smoke stage:${stage}`);
  checkExactKeyGuard();
  const sources = readRendererSources(repoRoot);
  for (const key of moduleKeys) await assertFactoryContract(sources, key);
  if (stage === 'final') await assertFinalContracts(sources);
  console.log(JSON.stringify({ ok: true, stage, modules: moduleKeys.length }));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
