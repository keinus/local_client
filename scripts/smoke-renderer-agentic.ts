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
    'agenticRunThreadId', 'agenticRunWorkspaceId', 'agenticRunEventList',
    'agenticCompletionForRun', 'agenticThreadUserInput',
    'mergeAgenticRunPreservingLocal', 'agenticRunTranscriptSegments', 'agenticAssistantMessageKey', 'agenticActivityGroups',
    'agenticLatestReasoningSegment',
    'agenticEventLabel', 'agenticEventSummary', 'agenticEventOutputText',
    'agenticEventRequiresApproval', 'agenticEventNeedsTranscriptRender',
    'agenticEventCanPatchLiveTranscript', 'agenticErrorStatus',
    'agenticStreamErrorEvent', 'agenticErrorGroups',
    'agenticSegmentKind', 'agenticIsStepActivitySegment',
    'agenticErrorGroupKey', 'agenticSegmentTitle', 'agenticSegmentSummary',
    'agenticSegmentDataText',
    'agenticInlineSummary', 'agenticModelStepSummary',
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
    'resetOutputScrollState', 'captureThreadScroll', 'restoreThreadScroll', 'jumpToResult', 'outputScrollElement',
    'revealFindMatches', 'handleLazyDetailsToggle',
    'bindOutputScroll', 'snapshotRenderCounters'
  ],
  git: [
    'renderAgenticGitSummary', 'renderAgenticGitView', 'renderAgenticReviewGit', 'renderAgenticDiffPreview',
    'refreshAgenticGit', 'runSelectedAgenticGitAction',
    'initSelectedAgenticGitRepository'
  ],
  workspace: [
    'projectAction', 'backgroundEvent',
    'agenticThreadModel', 'agenticModelLocked',
    'resolveAgenticModelSelection', 'agenticRunMatchesCurrentThread',
    'selectedAgenticRun', 'activeAgenticRun', 'workspaceHasActiveRun',
    'explicitlySelectedAgenticRun', 'latestCurrentThreadAgenticRun',
    'agenticTodoPanelRun', 'applyAgenticWorkspaceSelection',
    'refreshAgenticRuns', 'searchHistory', 'showMoreHistory', 'retryHistory', 'startNewAgenticConversation',
    'selectRun', 'selectDraft',
    'selectAgenticWorkspace', 'openSelectedAgenticWorkspace',
    'restoreAgenticWorkspaceSelection'
  ],
  runWorkspaceView: [
    'agenticTodoProgress', 'agenticRunPresentation', 'renderAgenticReviewSummary',
    'agenticApprovalPresentation', 'renderAgenticRunHeader',
    'renderAgenticCenterTabs', 'renderAgenticActivityView',
    'renderAgenticWorkDocument', 'renderAgenticVerificationView',
    'agenticCommandLogRows', 'renderAgenticCommandLog', 'renderAgenticActivityTree', 'agenticVerificationRows', 'agenticVerificationSummary',
    'renderAgenticTodoInspector'
  ],
  historyView: [
    'filterAgenticHistoryRuns', 'workspaceIdentity', 'renderAgenticProjectHeader', 'renderAgenticWorkspaceActions',
    'renderAgenticHistoryList', 'renderAgenticHistoryOverlay'
  ],
  view: [
    'mount', 'render', 'resizePrompt', 'capturePrompt', 'finishComposition', 'setAttachmentPanelOpen', 'onModelsChanged',
    'renderAttachmentPreview', 'renderOutputApprovalPanel',
    'renderOutcome',
    'renderTodoPanelMount', 'renderHistoryListMount', 'syncComposerStatus', 'syncRunActivity'
  ],
  controller: [
    'hasDuplicateAttachment', 'addAttachmentFiles', 'removeAttachment',
    'applyCommandDraft', 'updateRun', 'appendRunOutput',
    'appendRunThinking', 'appendRunEvent', 'appendFinalReplayChunk',
    'takeFinalReplayText', 'clearFinalReplay', 'refreshApprovals',
    'decideApproval', 'handleApprovalClick', 'recoverRun', 'startRun', 'cancelRun',
    'answerUserInput', 'submitFollowUp', 'changeFollowUp', 'handleFollowUpState', 'handleRunEvent'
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
  if (key === 'controller') await assertControllerBehavior(loadRendererModule(repoRoot, relativePath, {
    document: { getElementById: () => null }
  })[factoryName]);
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
  view.scheduleMessagesRender();
  view.renderMessages();
  assert.equal(view.flushMessagesRender(), false, 'a synchronous redraw supersedes the scheduled frame');
  assert.deepStrictEqual(canceledFrames, [17, 17]);

  const liveFrames = [];
  const liveText = { nodeType: 3, data: '검사 결과를', appendData(text) { this.data += text; } };
  const liveHost = {
    dataset: { agenticLivePlain: 'true', agenticSegmentRunId: 'live-output' }, isConnected: true,
    firstChild: liveText, childNodes: [liveText], closest: () => ({}),
    get textContent() { return liveText.data; }
  };
  const liveBox = { scrollTop: 120, querySelector: (selector) => selector === '[data-agentic-live-output="true"]' ? liveHost : null };
  const liveModule = loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.transcriptView[0], {
    window: { requestAnimationFrame: (callback) => { liveFrames.push(callback); return liveFrames.length; } },
    document: { getElementById: (id) => id === 'agenticMessages' ? liveBox : null }
  });
  const { normalizeAgenticAssistantDisplayText } = loadRendererModule(repoRoot, 'renderer/shared/conversation-text.ts');
  const formatted = [];
  const liveView = liveModule.createAgenticTranscriptView({
    state: { agenticPinnedToBottom: false },
    normalizeAgenticAssistantDisplayText(source, options) {
      formatted.push(source);
      return normalizeAgenticAssistantDisplayText(source, options);
    },
    transcript: {
      agenticConversationRuns: () => [{ runId: 'live-output' }],
      agenticRunIdValue: (run) => run.runId,
      agenticAssistantMessageKey: () => ''
    }
  });
  assert.equal(liveView.appendLiveOutput('live-output', ' 정리하고 있습니다.'), true);
  liveFrames.shift()();
  assert.equal(liveText.data, '검사 결과를 정리하고 있습니다.', 'streaming prose must update the live text node');
  assert.equal(liveBox.scrollTop, 120, 'streaming prose must preserve the reader position');
  formatted.length = 0;
  const chunks = ['\r', '\n    ', '결과'];
  for (const chunk of chunks) {
    const nextFrame = liveFrames.length;
    assert.equal(liveView.appendLiveOutput('live-output', chunk), true);
    liveFrames[nextFrame]();
  }
  assert.equal(liveText.data, '검사 결과를 정리하고 있습니다.\n    결과');
  assert.deepEqual(formatted, chunks, 'subsequent frames must format only the new delta');

  const listeners = new Map();
  const gestureListeners = new Map();
  const frames = [];
  const restores = [];
  const box = {
    dataset: {}, isConnected: true, scrollTop: 1000, scrollHeight: 1500, clientHeight: 500,
    offsetWidth: 500, clientWidth: 480, getBoundingClientRect: () => ({ right: 500 }),
    addEventListener: (type, listener) => listeners.set(type, listener)
  };
  const scrollState: any = {
    agenticPinnedToBottom: true, agenticScrollTop: 1000,
    agenticScrollRestoreToken: 0, agenticUserScrollToken: 0,
    agenticProgrammaticScrollToken: 0, agenticProgrammaticScroll: false
  };
  const scrollModule = loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.transcriptView[0], {
    window: {
      requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; },
      addEventListener: (type, listener) => gestureListeners.set(type, listener),
      removeEventListener: (type) => gestureListeners.delete(type)
    },
    document: { getElementById: (id) => id === 'agenticMessages' ? box : null },
    performance: { now: () => 100 }
  });
  const scrollView = scrollModule.createAgenticTranscriptView({
    state: scrollState,
    transcript: { agenticConversationRuns: () => [], agenticRunMessages: () => [], shouldRenderAgenticManualMessages: () => false },
    activeAgenticRun: () => null, renderTodoPanelMount: () => undefined,
    afterConversationRender: (callback) => restores.push(callback),
    restoreScrollablePosition: (element, top) => { element.scrollTop = top; },
    scrollMaxTop: () => box.scrollHeight - box.clientHeight,
    shouldKeepScrollAtBottom: () => box.scrollTop >= box.scrollHeight - box.clientHeight - 24,
    scrollScrollableToBottom: () => { box.scrollTop = box.scrollHeight - box.clientHeight; },
    elementHasVerticalScroll: () => true,
    conversationFindState: () => ({ open: false, query: '' })
  });
  scrollView.bindOutputScroll();
  // Wheel input precedes the browser's scroll notification. A pending output
  // frame must yield now, before it can snap the reader back to the bottom.
  listeners.get('wheel')({ deltaY: -200 });
  box.scrollTop = 800;
  frames.shift()();
  assert.equal(box.scrollTop, 800, 'output arriving before the scroll event must not undo an upward wheel gesture');
  assert.equal(scrollState.agenticPinnedToBottom, false);
  assert(scrollState.agenticUserScrollToken > 0, 'user intent must invalidate queued position restores immediately');
  scrollView.resetOutputScrollState();
  box.scrollTop = 1000;
  listeners.get('wheel')({ deltaY: 200 });
  assert.equal(scrollState.agenticPinnedToBottom, true, 'scrolling down at the bottom must keep following output');
  listeners.get('wheel')({ deltaY: -200 });
  scrollState.agenticScrollTop = 1000;
  scrollView.renderMessages();
  box.scrollTop = 800;
  listeners.get('scroll')();
  restores.shift()();
  assert.equal(box.scrollTop, 800, 'a structural render must not suppress a user scroll and restore the old position');
  scrollView.resetOutputScrollState();
  box.scrollTop = 1000;
  listeners.get('keydown')({ key: 'PageDown' });
  assert.equal(scrollState.agenticPinnedToBottom, true, 'PageDown at the bottom must keep following output');
  listeners.get('keydown')({ key: 'PageUp' });
  assert.equal(scrollState.agenticPinnedToBottom, false, 'PageUp must release output following before the scroll event');
  scrollView.resetOutputScrollState();
  (box.dataset as any).agenticDetachedPinned = 'true';
  scrollView.restoreMessagesAfterViewRender(box);
  box.scrollHeight += 200;
  listeners.get('scroll')();
  assert.equal(scrollState.agenticPinnedToBottom, true, 'markdown growth after a bottom jump must not be mistaken for scrolling away');
  while (frames.length) frames.shift()();
  assert.equal(box.scrollTop, 1200, 'bottom following must catch up with asynchronous markdown layout');
  listeners.get('touchstart')();
  gestureListeners.get('pointercancel')?.({ type: 'pointercancel' });
  assert.equal(scrollState.agenticPinnedToBottom, false, 'native touch panning cancels pointer events before the touch gesture ends');
  box.scrollHeight += 200;
  box.scrollTop -= 50; // Markdown settling can change geometry without a touchmove.
  gestureListeners.get('touchend')?.({ type: 'touchend' });
  assert.equal(scrollState.agenticPinnedToBottom, true, 'a tap without scrolling must resume following new output');
  assert.equal(box.scrollTop, 1400, 'output arriving during a tap must remain visible when the tap ends');
  listeners.get('pointerdown')({ clientX: 499, pointerType: 'mouse', button: 0 });
  box.scrollTop = 800;
  gestureListeners.get('pointerup')?.({ type: 'pointerup' });
  assert.equal(scrollState.agenticPinnedToBottom, false, 'scrollbar movement must leave the reader unpinned');
  assert.equal(box.scrollTop, 800);
  assert.equal(gestureListeners.size, 0, 'gesture completion listeners must be released');

  scrollState.agenticWorkspaceId = 'project';
  scrollState.agenticThreadId = 'a';
  function openThread(workspaceId, threadId, scrollHeight) {
    scrollView.captureThreadScroll();
    scrollState.agenticWorkspaceId = workspaceId;
    scrollState.agenticThreadId = threadId;
    scrollView.restoreThreadScroll();
    box.scrollHeight = scrollHeight;
    box.scrollTop = 0;
    scrollView.renderMessages();
  }
  openThread('project', 'b', 1700);
  assert.equal(scrollState.agenticPinnedToBottom, true, 'a new conversation should follow its own output');
  openThread('project', 'a', 2600);
  assert.equal(box.scrollTop, 800, 'a streaming patch before the first animation frame must observe the restored viewport');
  while (restores.length) restores.shift()();
  assert.equal(box.scrollTop, 800, 'returning to a conversation must restore its reading position after background output');
  assert.equal(scrollState.agenticPinnedToBottom, false);
  openThread('other-project', 'a', 3000);
  assert.equal(box.scrollTop, 2500, 'a different project with the same thread ID must start at its own bottom');
  openThread('project', 'a', 2600);
  openThread('project', 'b', 2450); // Switch before A's restore frame.
  while (restores.length) restores.shift()();
  assert.equal(box.scrollTop, 1950, 'the bottom-following conversation must show the latest output');
  openThread('project', 'a', 2600);
  while (restores.length) restores.shift()();
  assert.equal(box.scrollTop, 800, 'rapid switches must not save a just-mounted empty viewport over the reader position');
  openThread('project', 'b', 2450);
  openThread('project', 'a', 600);
  while (restores.length) restores.shift()();
  box.scrollHeight = 2600;
  scrollView.renderMessages();
  while (restores.length) restores.shift()();
  assert.equal(box.scrollTop, 800, 'an early short layout must not repin the reader before streamed content settles');
  openThread('project', 'b', 2450);
  openThread('project', 'a', 600);
  listeners.get('wheel')({ deltaY: -50 });
  box.scrollTop = 50;
  listeners.get('scroll')();
  box.scrollHeight = 2600;
  scrollView.renderMessages();
  while (restores.length) restores.shift()();
  assert.equal(box.scrollTop, 50, 'a new gesture must replace a pending saved position');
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
  assertCodexCommandVerification(factory, format);
  const api = factory({
    state: {},
    transcript: {
      latestAgenticTodoOutput: (run) => run.todoOutput,
      agenticTodosFromOutput: (output) => output?.todos || [],
      agenticTodoEvidenceText: (todo) => String(todo.evidence || ''),
      agenticTodoStatusTone: (todo) => String(todo.status || ''),
      agenticTodoStatusLabel: (todo) => String(todo.status || ''),
      agenticCurrentActivity: (run) => ({
        status: run?.status || 'running', runLabel: '실행 중', activityLabel: '문서 분류 중', tone: 'info'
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
  const nativeHtml = api.renderAgenticVerificationView({ status: 'completed', events: [
    { type: 'codex_thread', output: { threadId: 'native' } },
    { type: 'tool_result', tool: 'terminal', output: { type: 'commandExecution', command: '<check>', cwd: '.', exitCode: 1, status: 'completed' } },
    { type: 'done', output: { engine: 'codex', status: 'completed' } }
  ] });
  assert.doesNotMatch(nativeHtml, /agentic-completion-evaluation/, 'completed Codex replies do not need a separate verification notice');
  assert.match(nativeHtml, /명령 실행 결과/);
  assert.match(nativeHtml, /&lt;check&gt;/);
  assert(!nativeHtml.includes('종료 평가 대기'), 'native runs must not wait for the removed completion reviewer');
  assert.deepStrictEqual(
    plainObject(api.agenticTodoProgress(run)),
    { completed: 1, total: 3, label: '1/3 완료', todos: run.todoOutput.todos }
  );
  const presentation = api.agenticRunPresentation(run, Date.parse('2026-08-08T00:03:18.000Z'));
  assert.equal(presentation.activityLabel, '문서 분류 중');
  assert.equal(api.agenticTodoProgress(run).label, '1/3 완료');
  assert.equal(presentation.elapsedLabel, '00:03:18');
  const { runAnswerTiming } = loadRendererModule(repoRoot, 'renderer/features/agentic/run-timing.ts');
  const priorReply = { status: 'completed', finalText: '준비를 마쳤습니다.',
    startedAt: '2026-08-08T00:01:03.000Z', completedAt: '2026-08-08T00:02:30.000Z', events: [
    { type: 'final_text', at: '2026-08-08T00:02:15.000Z', text: '준비를 마쳤습니다.', output: { phase: 'final_answer' } },
    { type: 'final_text', at: '2026-08-08T00:02:20.000Z', text: '진행 상황', output: { phase: 'commentary' } }
  ] };
  const timing = runAnswerTiming(priorReply, priorReply.events);
  assert.equal(timing.at, '2026-08-08T00:02:15.000Z', 'commentary must not replace the answer completion time');
  assert.equal(timing.elapsed, '00:01:27', 'elapsed time must cover the task from start to stop');
  assert.equal(runAnswerTiming(priorReply, []).at, '2026-08-08T00:02:30.000Z',
    'older completed runs with a saved answer can use their completion time');
  assert.equal(runAnswerTiming({ ...priorReply, status: 'cancelled' }, []), null);
  const longInstruction = '스텝 액티비티 상태 표시를 간결하게 정리해 주세요.\n' + '원래 지시문과 실행 기록은 그대로 보존해야 합니다. '.repeat(30);
  const compactRun = { ...run, todoOutput: { todos: [
    { status: 'in_progress', content: longInstruction },
    { status: 'pending', title: '렌더러 검사 실행', content: longInstruction },
    { status: 'pending', content: '<img src=x onerror=alert(1)> ' + '긴 제목 '.repeat(50) },
    { status: 'pending', content: '1. 상태 표시를 정리합니다. 추가 조건은 원문에 보존합니다.' }
  ] } };
  const beforeCompactRender = JSON.stringify(compactRun);
  const compactHtml = api.renderAgenticActivityTree(compactRun);
  const compactLabels = [...compactHtml.matchAll(/class="agentic-todo-content"[^>]*>([^<]*)<\/strong>/g)].map((match) => match[1]);
  assert.equal(compactLabels.length, 4);
  assert.equal(compactLabels[0], '스텝 액티비티 상태 표시를 간결하게 정리해 주세요.');
  assert.equal(compactLabels[1], '렌더러 검사 실행');
  assert.equal(compactLabels[3], '상태 표시를 정리합니다.', 'numbered instructions must retain the actual task instead of only its number');
  assert(compactLabels.every((label) => label.length <= 100), 'inspector task labels must stay compact');
  assert(compactHtml.includes(`title="${format.escAttr(longInstruction)}"`), 'full instructions must remain available in the tooltip');
  assert(!compactHtml.includes('<img'), 'task summaries must escape markup');
  assert.equal(JSON.stringify(compactRun), beforeCompactRender, 'summaries must not modify saved task instructions');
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
  const mcpApproval = api.agenticApprovalPresentation({ operation: 'mcp', cwd: '/srv/project',
    arguments: { serverName: 'playwright', command: 'playwright/browser_navigate {"url":"about:blank"}' } });
  assert.equal(mcpApproval.scope, '로컬 MCP · playwright');
  assert.match(mcpApproval.command, /browser_navigate.*about:blank/);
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

function assertCodexCommandVerification(factory, format) {
  const native = { type: 'codex_thread', output: { threadId: 'native' } };
  const start = { type: 'tool_start', tool: 'terminal', callId: 'cmd-1', input: { command: 'npm test', cwd: '.' } };
  const failed = { type: 'tool_result', tool: 'terminal', callId: 'cmd-1',
    output: { type: 'commandExecution', command: 'npm test', cwd: '.', status: 'completed', exitCode: 1 } };
  const run = { runId: 'run-1', status: 'completed', events: [native, start, failed] };
  const state = { agenticRuns: [run] };
  const { createAgenticTranscript } = loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.transcript[0]);
  const transcript = createAgenticTranscript({ state, ...format });
  const base = { state, transcript, esc: format.esc, escAttr: format.escAttr, formatNumber: String };
  const runWorkspaceView = factory(base);
  const { createAgenticView } = loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.view[0]);
  const view = createAgenticView({ ...base, runWorkspaceView, transcriptView: {}, git: {}, workspace: {}, modelService: {} });
  const summaryOnly = { status: 'completed', events: [], completionEvidence: { status: 'implemented', verified: true } };
  assert.match(view.renderOutcome(summaryOnly), /검증 통과/);
  assert.doesNotMatch(runWorkspaceView.renderAgenticVerificationView(summaryOnly), /검증 기록 없음/);
  const outcome = view.renderOutcome(run);
  assert.match(outcome, /명령 1건 · 실패 있음/, 'the outcome must flag the nonzero exit without a failure count');
  assert.doesNotMatch(outcome, /<header>/, 'completed Codex replies do not need a separate conversation heading');
  const detail = runWorkspaceView.renderAgenticVerificationView(run);
  assert.match(detail, /명령 1건 · 실패 있음/);
  assert.match(detail, /종료 코드 1/);
  const tabs = runWorkspaceView.renderAgenticCenterTabs({ verification: runWorkspaceView.agenticVerificationSummary(run) });
  assert.match(tabs, /id="agenticCenterTab-verification"[^>]+title="명령 1건 · 실패 있음"[^>]*>검증 1</);
  assert.doesNotMatch(runWorkspaceView.renderAgenticRunHeader({ run }), /명령 실패|command-failure/);
  const { createAgenticHistoryView } = loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.historyView[0]);
  const history = createAgenticHistoryView({ ...base, runIdValue: transcript.agenticRunIdValue,
    runTitle: transcript.agenticRunTitle, runTimeLabel: transcript.agenticRunTimeLabel,
    runPresentation: runWorkspaceView.agenticRunPresentation });
  assert.doesNotMatch(history.renderAgenticHistoryList(), /명령 실패|command-failure/);
  assert.doesNotMatch(view.renderOutcome({ ...run, events: [native] }), /실패 1건/);
  assert.equal(view.renderOutcome({ ...run, events: [native] }), '', 'a plain reply needs no empty result summary');
  assert.match(runWorkspaceView.renderAgenticVerificationView({ ...run, events: [native] }), /명령 실행 기록 없음/);
  const approval = { type: 'tool_result', tool: 'terminal', callId: 'cmd-1',
    output: { ok: false, approval_required: true, approval: { engine: 'codex', arguments: start.input } } };
  const waiting = { ...run, status: 'waiting_approval', events: [native, approval] };
  assert.match(runWorkspaceView.renderAgenticVerificationView(waiting), /명령 1건 · 결과 대기 1건/,
    'requesting approval must never report a command failure');
  const approvalHeader = runWorkspaceView.renderAgenticRunHeader({ run: waiting, pendingApprovals: 1 });
  assert.match(approvalHeader, /data-agentic-show-approvals/);
  assert.doesNotMatch(approvalHeader, /명령 실패/);
  assert.match(view.renderOutcome({ ...waiting, status: 'completed' }), /명령 1건 · 결과 미확인 1건/);
  const approved = { ...failed, output: { ...failed.output, exitCode: 0, ok: true } };
  assert.match(view.renderOutcome({ ...run, events: [native, start, approval, approved, approval] }), /명령 1건 · 성공 1건/);

  const ssh = { type: 'tool_result', tool: 'dynamicToolCall', callId: 'ssh-1', output: { type: 'dynamicToolCall',
    tool: 'ssh_run_command', status: 'completed', arguments: { command: 'pwd', cwd: '/project' },
    success: true, contentItems: [{ type: 'inputText', text: '{"ok":true,"exitCode":0,"stdout":"/project"}' }] } };
  const unreported = { ...failed, callId: 'cmd-2', output: { ...failed.output, status: 'completed', exitCode: null, ok: true } };
  const mixed = { ...run, status: 'running', events: [native, start, failed, failed, ssh, unreported,
    { ...start, callId: 'cmd-3', input: { command: 'npm run build' } },
    { ...ssh, callId: 'ssh-read', output: { ...ssh.output, tool: 'ssh_read_file' } }] };
  const mixedDetail = runWorkspaceView.renderAgenticVerificationView(mixed);
  assert.match(mixedDetail, /명령 4건 · 성공 1건 · 실패 있음 · 결과 대기 1건 · 결과 미확인 1건/,
    'replayed results, non-command tools and incomplete commands need distinct accounting');
  assert.match(mixedDetail, /<code>pwd<\/code>/);
  assert.match(mixedDetail, /작업 폴더: \/project/);
  assert.match(runWorkspaceView.renderAgenticVerificationView({ ...mixed, status: 'completed' }), /결과 미확인 2건/);

  const { createCodexEventProjection } = loadRendererModule(repoRoot, 'src/agentic/codexEvents.ts');
  const sshEvents = [native];
  const projection = createCodexEventProjection(event => sshEvents.push(event));
  const remoteItem = { ...ssh.output, id: 'ssh-2', contentItems: null, success: null, status: 'inProgress' };
  projection.accept('item/started', { item: remoteItem });
  assert.match(runWorkspaceView.renderAgenticVerificationView({ status: 'running', events: sshEvents }), /명령 1건 · 결과 대기 1건/);
  projection.accept('item/completed', { item: { ...remoteItem, success: false, status: 'failed',
    contentItems: [{ type: 'inputText', text: '{"ok":false,"exitCode":23,"stderr":"remote error"}' }] } });
  const remoteDetail = runWorkspaceView.renderAgenticVerificationView({ status: 'completed', events: sshEvents });
  assert.match(remoteDetail, /명령 1건 · 실패 있음/);
  assert.match(remoteDetail, /종료 코드 23/);
  assert.match(remoteDetail, /remote error/);
  const declined = { ...failed, output: { ...failed.output, exitCode: null, status: 'declined', ok: false } };
  assert.match(view.renderOutcome({ ...run, events: [native, start, declined] }), /명령 1건 · 미실행 1건/);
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
    agenticRuns: [{ runId: 'run-1', threadId: 'thread-1', status: 'running', liveOutput: '', agenticEvents: [] }],
    agenticRunId: 'run-1',
    agenticThreadId: 'thread-1',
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
  let activitySyncs = 0;
  let gitRefreshCount = 0;
  let api: any = {
    listAgenticApprovals: async () => ({ approvals: [] }),
    cancelAgenticRun: async () => ({ ok: true })
  };
  const transcript = {
    canonicalAgenticCommandName: (value) => String(value || ''),
    ...loadRendererModule(repoRoot, AGENTIC_MODULE_FACTORIES.transcript[0]).createAgenticTranscript({ state }),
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
      agenticRunMatchesCurrentThread: run => run.threadId === state.agenticThreadId,
      agenticThreadModel: () => '',
      resolveAgenticModelSelection: () => 'model-1',
      refreshAgenticRuns: async () => undefined
    },
    git: { refreshAgenticGit: async () => { gitRefreshCount += 1; } },
    view: {
      render: () => { renderCount += 1; },
      syncRunActivity: () => { activitySyncs += 1; },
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
  const syncsBeforeBatch = activitySyncs;
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 3,
    event: { type: 'tool_batch_start', step: 1, output: { count: 3 } }
  });
  assert.equal(activitySyncs, syncsBeforeBatch + 1, 'batch events must refresh the current activity immediately');
  assert.equal(scheduleCount, 1, 'batch progress must not schedule a transcript render');
  state.agenticThreadId = 'thread-evaluation';
  state.agenticRunId = state.agenticSelectedRunId = 'run-evaluation';
  for (const [index, type] of ['completion_contract', 'completion_review', 'completion_evidence', 'verification_plan'].entries()) {
    const before = renderCount;
    controller.handleRunEvent({ runId: 'run-evaluation', workspaceId: 'workspace-1', threadId: 'thread-evaluation', sequence: index + 1,
      event: { type, output: { status: 'reviewed' } } });
    assert.equal(renderCount, before + 1, `${type} must refresh the verification tab immediately`);
  }
  state.agenticThreadId = 'thread-1';
  state.agenticRunId = state.agenticSelectedRunId = 'run-1';
  const sshRun = { runId: 'run-ssh', workspaceId: 'workspace-1', threadId: 'thread-ssh' };
  const sshWrite = { type: 'tool_result', output: { type: 'dynamicToolCall', tool: 'ssh_write_file', ok: true } };
  controller.handleRunEvent({ ...sshRun, sequence: 1, event: sshWrite });
  controller.handleRunEvent({ ...sshRun, sequence: 2, event: sshWrite });
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(gitRefreshCount, 1, 'adjacent SSH writes should refresh the selected workspace once');
  controller.handleRunEvent({ ...sshRun, sequence: 3, event: sshWrite });
  state.agenticWorkspaceId = 'workspace-2';
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(gitRefreshCount, 1, 'a pending SSH Git refresh must not update another workspace');
  state.agenticWorkspaceId = 'workspace-1';
  controller.handleRunEvent({
    runId: 'run-race', workspaceId: 'workspace-1', threadId: 'thread-race', sequence: 1,
    event: { type: 'run_start', message: 'race' }
  });
  assert(state.agenticRuns.some((run) => run.runId === 'run-race'), 'an event arriving before history refresh should create a placeholder run');
  state.agenticRuns.find((run) => run.runId === 'run-1').statusDetail = '도구 응답 대기';
  state.agenticRuns.find((run) => run.runId === 'run-1').error = 'transient disconnect before retry';
  controller.handleRunEvent({
    runId: 'run-1', workspaceId: 'workspace-1', threadId: 'thread-1', sequence: 4,
    event: { type: 'run_terminal', output: { ok: true, status: 'completed', finalText: 'once', completedAt: '2026-08-11T00:00:00.000Z' } }
  });
  assert.equal(state.agenticRuns.find((run) => run.runId === 'run-1').status, 'completed');
  assert.equal(state.agenticRuns.find((run) => run.runId === 'run-1').statusDetail, 'completed', 'a terminal event must replace transient status details');
  assert.equal(state.agenticRunning, false, 'terminal event should release the active run');
  const interrupted = state.agenticRuns.find(run => run.runId === 'run-race');
  interrupted.liveOutput = '[tool stdout] log## 제목\n\n- **항목**';
  controller.handleRunEvent({
    runId: 'run-race', workspaceId: 'workspace-1', threadId: 'thread-race', sequence: 2,
    event: { type: 'run_terminal', output: { ok: false, status: 'cancelled', error: 'agentic_run_cancelled' } }
  });
  const stopped = state.agenticRuns.find(run => run.runId === 'run-race');
  assert.equal(stopped.finalText, '', 'SMOKE FAIL: cancellation must not replay mixed tool output as an answer');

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

  const requests = [];
  api.listAgenticApprovals = async () => ({ approvals: [] });
  api.startAgenticRun = async payload => { requests.push(payload); return { accepted: true }; };
  state.agenticThreadId = 'question-thread';
  state.agenticRuns = [{ runId: 'ask', threadId: 'question-thread', status: 'completed',
    events: [{ type: 'codex_user_input', output: { kind: 'question' } }] }];
  state.agenticTaskDraft = '  ';
  state.agenticAttachments = [{ name: 'reference.txt', kind: 'text' }];
  await controller.startRun({ continuation: true });
  await controller.startRun();
  assert.equal(requests.length, 0, 'neither blank continuation nor attachment defaults can answer a native question');
  assert.equal(state.agenticAttachments.length, 1, 'a rejected empty reply must preserve its attachment');
  state.agenticTaskDraft = '두 번째 항목으로 진행해 주세요.';
  await controller.startRun();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].threadId, 'question-thread');
  assert.equal(requests[0].rawPrompt, '두 번째 항목으로 진행해 주세요.');
  state.agenticRunning = false;
  const plan = { todos: [{ content: 'Verify', status: 'in_progress' }] };
  state.agenticRuns = [{ runId: 'paused', threadId: state.agenticThreadId, status: 'cancelled',
    events: [{ type: 'todo_snapshot', output: plan }] }];
  await controller.startRun({ continuation: true });
  assert.equal(requests[1].rawPrompt, '계속');
  const pending = state.agenticRuns[0];
  assert.equal(transcript.latestAgenticTodoOutput(pending), plan);
  const updated = { todos: [{ content: 'Verify', status: 'completed' }] };
  pending.agenticEvents.push({ type: 'todo_snapshot', output: updated });
  assert.equal(transcript.latestAgenticTodoOutput(pending), updated);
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
    agenticHistoryIndex: null,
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
  const { pendingAgenticUserInput } = loadRendererModule(repoRoot, 'renderer/features/agentic/user-input.ts');
  for (const [reason, detail] of [
    ['permission', '권한'], ['file_too_large', '64 KiB'], ['first_turn', '첫 요청'], ['invalid', '형식'], ['budget', '입력 한도'],
    ['empty', '전달할 내용이 없습니다'],
    ['history', '대화 기록'], ['summary', '요약 요청'], ['write', '저장']
  ]) {
    const segments = transcript.agenticRunTranscriptSegments({ runId: reason, events: [
      { type: 'workspace_memory', output: { status: 'failed', reason } }
    ] });
    assert(segments.some(row => row.kind === 'workspace_memory' && row.text.includes(detail)), reason);
  }
  const question = { type: 'codex_user_input_requested', ipcSequence: 3, output: { requestId: 'q', questions: [{ id: 'path' }] } };
  const answered = { type: 'codex_user_input_resolved', ipcSequence: 4, output: { requestId: 'q' } };
  const annotation = { type: 'local_note', message: 'keep local note after answer' };
  const resumed = { type: 'step_start', ipcSequence: 5, step: 2 };
  const backfilled = transcript.mergeAgenticRunPreservingLocal(
    { status: 'running', lastSequence: 4, events: [question, answered] },
    { status: 'running', lastSequence: 5, agenticEvents: [answered, annotation, resumed] }
  );
  const backfilledEvents = transcript.agenticRunEventList(backfilled);
  assert.equal(pendingAgenticUserInput(backfilledEvents), null, 'a delayed snapshot must not reopen an answered question');
  assert.deepEqual(plainValue(backfilledEvents), [question, answered, annotation, resumed], 'missing request must precede its local resolution and newer events');
  const approval = { type: 'tool_result', ipcSequence: 2, output: { approval_id: 'allow-1', approval_required: true } };
  const approved = { type: 'approval_resolved', ipcSequence: 4, output: { approval_id: 'allow-1', approved: true } };
  const waiting = { status: 'waiting_approval', lastSequence: 2, events: [approval] };
  const snapshot = { status: 'running', lastSequence: 4, events: [approval, approved] };
  assert.equal(transcript.mergeAgenticRunPreservingLocal(snapshot, waiting).status, 'running', 'a snapshot resolving the last live approval must resume the run');
  assert.equal(transcript.mergeAgenticRunPreservingLocal({ ...snapshot, events: [approval] }, waiting).status, 'waiting_approval',
    'the coordinator running status alone cannot resolve a pending approval');
  const secondApproval = { ...approval, ipcSequence: 3, output: { ...approval.output, approval_id: 'allow-2' } };
  assert.equal(transcript.mergeAgenticRunPreservingLocal({ ...snapshot, events: [approval, secondApproval, approved] }, waiting).status, 'waiting_approval',
    'resolving one of two pending approvals must keep the other open');
  assert.equal(transcript.mergeAgenticRunPreservingLocal(snapshot, { ...waiting, completedAt: '2026-11-19T10:00:00Z' }).status, 'waiting_approval',
    'a stale running snapshot must not reopen a settled run');
  const textEvent = (ipcSequence, text) => ({ type: 'text_delta', callId: 'reply', ipcSequence, text });
  const prefix = textEvent(1, '앞 ');
  const overlap = textEvent(2, '중간 ');
  const suffix = textEvent(3, '뒤');
  const sparse = { status: 'running', receivedFromSequence: 2, lastSequence: 3, liveOutput: '중간 뒤', agenticEvents: events.canonicalAgenticEventList([overlap, suffix]) };
  const partial = transcript.mergeAgenticRunPreservingLocal({ status: 'running', lastSequence: 1, liveOutput: '앞 ', events: [prefix] }, sparse);
  const overlapSnapshot = { status: 'running', lastSequence: 2, liveOutput: '앞 중간 ', events: [prefix, overlap] };
  const hydrated = transcript.mergeAgenticRunPreservingLocal(overlapSnapshot, sparse, [overlap, suffix]);
  for (const result of [partial, hydrated]) {
    assert.equal(result.liveOutput, '앞 중간 뒤', 'a sparse background row must append only its previously unseen output to the snapshot');
    assert.deepEqual(plainValue(transcript.agenticRunEventList(result).map(event => event.text)), ['앞 중간 뒤'], 'the hydrated transcript must coalesce the exact full message once');
  }
  const sparseArchive = transcript.mergeAgenticRunPreservingLocal(
    { status: 'running', lastSequence: 3, events: [prefix, overlap, suffix] },
    { ...sparse, liveThinking: '아직 남은 추론' }, [overlap, suffix]
  );
  assert.equal(sparseArchive.liveOutput, '앞 중간 뒤', 'archived events must supply missing snapshot text');
  assert.equal(sparseArchive.liveThinking, '아직 남은 추론', 'an omitted snapshot field must not erase locally retained reasoning');
  const legacyQuestion = { runId: 'question-1', threadId: 'thread-current', startedAt: '2026-11-19T10:00:00Z',
    status: 'completed', finalText: 'Codex 확인 요청\n\n경로를 선택하세요.\n\n후속 지시 칸에 답변을 보내면 같은 Codex 대화에서 이어서 진행합니다.',
    completionEvidence: { engine: 'codex', status: 'completed', taskStatus: 'unverified' } };
  const question2 = { runId: 'question-2', threadId: 'thread-current', startedAt: '2026-11-19T10:01:00Z',
    status: 'completed', events: [{ type: 'codex_user_input', output: { kind: 'secret' } }] };
  state.agenticRuns = [legacyQuestion];
  assert.equal(transcript.agenticCurrentActivity(legacyQuestion).runLabel, '답변 필요', 'saved native question must not look finished');
  assert.equal(transcript.agenticCurrentActivity({ ...legacyQuestion, finalText: '다음에 계속할까요?' }).runLabel, '완료',
    'an ordinary assistant question is not a native input handoff');
  state.agenticRuns = [question2, legacyQuestion];
  assert.equal(transcript.agenticCurrentActivity(legacyQuestion).runLabel, '답변 보냄');
  assert.equal(transcript.agenticThreadUserInput('thread-current')?.kind, 'secret', 'older selection must compose for the latest question');
  const failedBeforeSending = { runId: 'failed', threadId: 'thread-current', status: 'failed', startedAt: '2026-11-19T10:02:00Z' };
  state.agenticRuns.unshift(failedBeforeSending);
  assert.equal(transcript.agenticThreadUserInput('thread-current')?.kind, 'secret', 'failed connection must leave the question actionable');
  state.agenticRuns.unshift({ ...failedBeforeSending, runId: 'other', threadId: 'unrelated', status: 'completed',
    completionEvidence: { engine: 'codex', status: 'completed', taskStatus: 'unverified' } });
  assert.equal(transcript.agenticCurrentActivity(question2).status, 'needs_reply', 'unrelated threads cannot answer a question');
  state.agenticRuns = [
    { runId: 'review', threadId: 'thread-current', status: 'completed', startedAt: '2026-11-19T10:04:00Z',
      agenticCommand: { command: 'review' }, completionEvidence: { engine: 'codex', status: 'completed' } },
    { runId: 'clear-goal', threadId: 'thread-current', status: 'completed', startedAt: '2026-11-19T10:03:00Z',
      agenticCommand: { command: 'goal' }, prompt: 'clear', completionEvidence: { engine: 'codex', status: 'completed' } },
    ...state.agenticRuns
  ];
  assert.equal(transcript.agenticThreadUserInput('thread-current')?.kind, 'secret', 'review and goal removal must leave an earlier question actionable');
  state.agenticRuns.unshift({ ...failedBeforeSending, runId: 'accepted', events: [{ type: 'codex_user_input_answered', output: { runId: 'question-2' } }] });
  assert.equal(transcript.agenticCurrentActivity(question2).runLabel, '답변 보냄', 'an accepted answer remains sent even if the model fails');
  assert.equal(transcript.agenticThreadUserInput('thread-current'), null);
  state.agenticHistoryIndex = [question2, legacyQuestion];
  state.agenticRuns = [legacyQuestion];
  assert.equal(transcript.agenticCurrentActivity(legacyQuestion).runLabel, '답변 보냄', 'a selected archived question must respect the full index');
  assert.equal(transcript.agenticThreadUserInput('thread-current')?.kind, 'secret', 'a compact same-thread head remains actionable');
  state.agenticHistoryIndex = null;
  state.agenticRuns = [];
  const inTurnQuestion = { type: 'codex_user_input_requested', output: { requestId: '1', questions: [{ id: 'choice' }] } };
  assert.equal(transcript.agenticCurrentActivity({ status: 'running', events: [inTurnQuestion] }).activityLabel, '답변 대기 중');
  assert.notEqual(transcript.agenticCurrentActivity({ status: 'running', events: [inTurnQuestion,
    { type: 'codex_user_input_resolved', output: { requestId: '1' } }] }).activityLabel, '답변 대기 중');
  for (const type of ['todo_snapshot', 'tool_result']) {
    for (const cleared of [{ todos: [] }, { result: { todos: [] } }]) {
      const latest = transcript.latestAgenticTodoOutput({ events: [
        { type, tool: 'todo', output: { todos: [{ content: 'old plan', status: 'completed' }] } },
        { type, tool: 'todo', output: cleared }
      ] });
      assert.deepEqual(plainValue(latest), cleared, `clearing the plan via ${type} must replace earlier steps`);
    }
  }
  const codexHistory = transcript.agenticRunTranscriptSegments({
    runId: 'codex-history',
    status: 'completed',
    finalText: '트리 구조와 핵심 모듈입니다.\n\n- 진입점',
    events: [
      { type: 'text_delta', callId: 'progress', text: '구조를' },
      { type: 'text_delta', callId: 'progress', text: ' 살펴봅니다.' },
      { type: 'reasoning_delta', callId: 'reasoning', reasoning: '모듈' },
      { type: 'reasoning_delta', callId: 'reasoning', reasoning: '\n- 확인' },
      { type: 'text_delta', callId: 'answer', text: '트리 구조' },
      { type: 'text_delta', callId: 'answer', text: '와 핵심 모듈입니다.' },
      { type: 'text_delta', callId: 'answer', text: '\n\n' },
      { type: 'text_delta', callId: 'answer', text: '- 진입점' }
    ]
  });
  assert.deepEqual(plainValue(codexHistory.map(({ kind, text }) => ({ kind, text }))), [
    { kind: 'assistant_text', text: '구조를 살펴봅니다.' },
    { kind: 'reasoning', text: '모듈\n- 확인' },
    { kind: 'assistant_text', text: '트리 구조와 핵심 모듈입니다.\n\n- 진입점' }
  ], 'SMOKE FAIL: restored Codex deltas must preserve line breaks and render once per item');
  const { createCodexEventProjection } = require('../src/agentic/codexEvents');
  const projectedEvents = [];
  const partialMarkdown = '## 제목\n\n- **항목**\n\n    code';
  for (const events of [[], [{ type: 'text_delta', text: partialMarkdown }]]) {
    const rows = transcript.agenticRunTranscriptSegments({
      runId: 'stopped', status: 'cancelled', error: 'agentic_run_cancelled', liveOutput: partialMarkdown, events
    });
    assert.deepEqual(Array.from(rows, (row: any) => [row.kind, row.text, Boolean(row.streaming)]),
      [['assistant_text', partialMarkdown, false]], 'SMOKE FAIL: render stopped Markdown once without a cancellation error dump');
  }
  const disconnected = transcript.agenticRunTranscriptSegments({
    runId: 'disconnected', status: 'cancelled', error: 'client_disconnected',
    events: [{ type: 'text_delta', text: partialMarkdown }]
  });
  assert(disconnected.some(row => row.kind === 'error' && row.text.includes('client_disconnected')),
    'SMOKE FAIL: a real disconnect must remain visible after cancellation');
  const projection = createCodexEventProjection(event => projectedEvents.push(event));
  const answerRows = (events, finalText = '', active = false) => Array.from(
    transcript.agenticRunTranscriptSegments({ runId: 'markdown', status: active ? 'running' : 'completed', events, finalText }, { active }),
    (row: any) => row.kind === 'image_artifact' ? row.artifact.relativePath : row.text
  );
  const completeItem = (id, text, phase) => projection.accept('item/completed', { item: { type: 'agentMessage', id, phase, text } });
  projection.accept('item/agentMessage/delta', { itemId: 'note', delta: '진행 중' });
  projection.accept('item/agentMessage/delta', { itemId: 'result', delta: '- 하나 - 둘' });
  completeItem('note', '중간 보고', 'commentary');
  completeItem('result', '- 하나\n- 둘', 'final_answer');
  assert.deepEqual(answerRows(projectedEvents, '', true), ['중간 보고', '- 하나\n- 둘'],
    'SMOKE FAIL: completed item text must replace its own streamed Markdown during the run');
  completeItem('second-result', '    code()\n', 'final_answer');
  assert.deepEqual(answerRows(projectedEvents, projection.finish()), ['중간 보고', '- 하나\n- 둘', '    code()\n'],
    'SMOKE FAIL: terminal replay of multiple final items must preserve indentation without an extra combined answer');
  projection.accept('item/agentMessage/delta', { itemId: 'third', delta: '셋' });
  projection.accept('item/agentMessage/delta', { itemId: 'fourth', delta: '넷' });
  completeItem('fourth', '넷째', 'final_answer');
  completeItem('third', '셋째', 'final_answer');
  projection.accept('item/agentMessage/delta', { itemId: 'third', delta: '지연된 조각' });
  assert.deepEqual(answerRows(projectedEvents, projection.finish()), ['중간 보고', '- 하나\n- 둘', '    code()\n', '셋째', '넷째'],
    'SMOKE FAIL: out-of-order completions and late deltas must preserve each confirmed answer once');
  const snapshots = transcript.mergeAgenticRunPreservingLocal(
    { runId: 'markdown', events: [{ type: 'final_text', callId: 'answer', text: '이전', ipcSequence: 5 }] },
    { runId: 'markdown', events: [{ type: 'final_text', callId: 'answer', text: '확정', ipcSequence: 8 }] }
  );
  assert.deepEqual(answerRows(transcript.agenticRunEventList(snapshots)), ['확정'],
    'SMOKE FAIL: reopening earlier history must not roll back a newer keyed completion');
  for (const partial of ['- 하나', '- 하나 - 둘']) {
    assert.deepEqual(answerRows([{ type: 'text_delta', callId: 'old', text: partial }], '- 하나\n- 둘'), ['- 하나\n- 둘'],
      'SMOKE FAIL: older records must reconcile partial or differently formatted final Markdown');
  }
  assert.deepEqual(answerRows([], '    code()\n'), ['    code()\n'], 'SMOKE FAIL: final-only history must keep source whitespace');
  assert.equal(transcript.agenticRunAnswerText({ finalText: '    code()\n' }), '    code()\n');
  assert.equal(transcript.agenticRunThinkingText({ liveThinking: '    think()\n' }), '    think()\n');
  const failed = transcript.agenticRunTranscriptSegments({ runId: 'markdown-error', status: 'failed',
    events: [{ type: 'run_error', message: '응답 생성 실패' }], finalText: '응답 생성 실패' });
  assert.equal(failed.filter(row => row.kind === 'error').length, 1, 'SMOKE FAIL: a terminal error already present in diagnostics must render once');
  assert.equal(answerRows([{ type: 'runtime_retry', message: '연결 확인 후 재시도' }], '확인').at(-1), '확인',
    'SMOKE FAIL: an earlier diagnostic containing the answer must not hide a successful final');
  assert.deepEqual(answerRows([
    { type: 'text_delta', callId: 'img-note', text: '위\n' },
    { type: 'artifact_created', output: { artifact: { relativePath: 'output/diagram.png' } } },
    { type: 'text_delta', callId: 'img-note', text: '- 아래' },
    { type: 'final_text', callId: 'img-note', text: '위\n- 아래\n- 끝', output: { phase: 'final_answer' } }
  ], '위\n- 아래\n- 끝'), ['위\n', 'output/diagram.png', '- 아래\n- 끝'],
  'SMOKE FAIL: correcting an item split by an image must keep the image between the original text parts');
  const reasoningEvents = [
    { type: 'text_delta', callId: 'progress', text: '확인을 시작합니다.' },
    { type: 'reasoning_delta', callId: 'thinking-1', reasoning: '첫 번째' },
    { type: 'reasoning_delta', callId: 'thinking-1', reasoning: ' 판단' },
    { type: 'tool_start', callId: 'read', tool: 'read_file', input: { path: 'README.md' } },
    { type: 'tool_result', callId: 'read', tool: 'read_file', output: { ok: true } },
    { type: 'text_delta', callId: 'update', text: '결과를 확인했습니다.' },
    { type: 'reasoning_delta', callId: 'thinking-2', reasoning: '두 번째 판단' }
  ];
  const reasoningRun = { runId: 'merged-reasoning', status: 'running', events: reasoningEvents };
  const firstReasoning = transcript.agenticRunTranscriptSegments({ ...reasoningRun, events: reasoningEvents.slice(0, 3) })
    .find(row => row.kind === 'reasoning');
  for (const run of [reasoningRun, { ...reasoningRun, status: 'completed' },
    transcript.mergeAgenticRunPreservingLocal(reasoningRun, reasoningRun)]) {
    const segments = transcript.agenticRunTranscriptSegments(run, { active: run.status === 'running' });
    const reasoning = segments.filter(row => row.kind === 'reasoning');
    assert.equal(reasoning.length, 1, 'SMOKE FAIL: one response must keep one reasoning panel across activity and assistant messages');
    assert.equal(reasoning[0].text, '첫 번째 판단\n\n두 번째 판단', 'SMOKE FAIL: reasoning must append in order with a paragraph between items');
    assert.equal(reasoning[0].id, firstReasoning.id, 'SMOKE FAIL: later reasoning must reuse the first panel');
    assert.equal(transcript.agenticSegmentTitle(reasoning[0]), 'Reasoning');
    assert.deepEqual(Array.from(segments, (row: any) => row.kind), ['assistant_text', 'reasoning', 'command', 'tool_result', 'assistant_text']);
  }
  const unkeyedReasoning = transcript.agenticRunTranscriptSegments({ runId: 'unkeyed-reasoning', events: [
    { type: 'reasoning_delta', reasoning: '한' },
    { type: 'reasoning_delta', reasoning: '글' }
  ] }).filter(row => row.kind === 'reasoning');
  assert.equal(unkeyedReasoning.length, 1, 'SMOKE FAIL: unkeyed reasoning chunks must share one panel');
  assert.equal(unkeyedReasoning[0].text, '한글', 'SMOKE FAIL: token chunks must not gain paragraph breaks');
  const nextReasoning = transcript.agenticRunTranscriptSegments({ runId: 'next-response', events: [
    { type: 'reasoning_delta', step: 1, reasoning: '다음 응답' }
  ] }).find(row => row.kind === 'reasoning');
  assert.equal(nextReasoning.text, '다음 응답');
  assert.notEqual(nextReasoning.id, firstReasoning.id, 'SMOKE FAIL: separate responses must keep separate reasoning panels');
  const resumedReasoning = transcript.agenticRunTranscriptSegments({ runId: 'resumed-reasoning', events: [
    { type: 'reasoning_delta', callId: 'first', reasoning: '첫 판단' },
    { type: 'reasoning_delta', callId: 'second', reasoning: '다음 판단' },
    { type: 'reasoning_delta', callId: 'first', reasoning: '다시 확인' }
  ] }).filter(row => row.kind === 'reasoning');
  assert.equal(resumedReasoning.length, 1);
  assert.equal(resumedReasoning[0].text, '첫 판단\n\n다음 판단\n\n다시 확인',
    'SMOKE FAIL: resuming an earlier reasoning item must append at the end');
  const batchEvent = { type: 'tool_batch_start', step: 1, output: { count: 3 } };
  assert.equal(transcript.agenticCurrentActivity({ status: 'running', events: [batchEvent] }).activityLabel,
    '도구 3개 실행 중', 'batch progress belongs in the composer status');
  assert.equal(transcript.agenticEventOutputText(batchEvent), '', 'batch progress must not append to the answer');
  assert.equal(transcript.agenticEventOutputText({ type: 'tool_start', tool: 'read_file' }), '',
    'tool start progress must not append to the answer');
  assert.equal(transcript.agenticEventOutputText({ type: 'step_start', step: 1 }), '',
    'generic decision messages must not accumulate in fallback answers');
  assert.equal(events.agenticEventNeedsTranscriptRender('tool_batch_start'), false,
    'a status-only batch event must not rebuild the conversation');
  const stepRun = { runId: 'compact-activity', status: 'completed', prompt: '화면의 상태 표시 개선', events: [
    { type: 'step_start', step: 1 }, batchEvent,
    { type: 'tool_start', step: 1, tool: 'read_file', callId: 'read', input: { path: 'README.md' } },
    { type: 'step_start', step: 2 },
    { type: 'tool_start', step: 2, tool: 'terminal', callId: 'check', input: { command: 'npm test' } },
    { type: 'step_start', step: 3 },
    { type: 'text_delta', step: 3, text: '검사 결과를 정리했습니다.\n' + '세부 설명 '.repeat(100) }
  ] };
  const compactSegments = transcript.agenticRunTranscriptSegments(stepRun);
  assert(!compactSegments.some((segment) => /\[tools\]|도구 실행 중/.test(segment.text || '')),
    'batch status must not become a conversation segment');
  assert.deepEqual(Array.from(compactSegments, (segment: any) => segment.kind), ['command', 'command', 'assistant_text'],
    'step starts must not create conversation rows');
  const legacyDynamicSegments = transcript.agenticRunTranscriptSegments({ runId: 'legacy-dynamic-calls', status: 'completed', events: [
    { type: 'tool_start', tool: 'dynamicToolCall', callId: 'read', input: { path: 'README.md' } },
    { type: 'tool_start', tool: 'dynamicToolCall', callId: 'list', input: { path: '.' } },
    { type: 'tool_result', tool: 'dynamicToolCall', callId: 'list', output: { type: 'dynamicToolCall', tool: 'ssh_list_files', ok: true } },
    { type: 'tool_result', tool: 'dynamicToolCall', callId: 'read', output: { type: 'dynamicToolCall', tool: 'ssh_read_file', ok: true } }
  ] });
  assert.deepEqual(Array.from(legacyDynamicSegments, transcript.agenticSegmentTitle),
    ['Command - ssh_read_file', 'Command - ssh_list_files', 'Result - ssh_list_files', 'Result - ssh_read_file'],
    'SMOKE FAIL: saved dynamic tool results must identify their own commands when results arrive out of order');
  const legacySegments = transcript.agenticRunTranscriptSegments({ runId: 'legacy-calls', status: 'completed', events: [
    { type: 'tool_start', tool: 'terminal', input: { command: 'echo first' } },
    { type: 'tool_delta', tool: 'terminal', output: { text: 'first output' } },
    { type: 'tool_result', tool: 'terminal', output: { ok: false, error: 'first failed' } },
    { type: 'tool_result', tool: 'terminal', output: { ok: false, error: 'unidentified failure' } }
  ] });
  const legacyGroups = transcript.agenticActivityGroups(legacySegments);
  const legacyCard = legacyGroups.get(legacySegments[0]);
  assert.deepEqual(plainValue(legacyCard.calls.map(call => ({ status: call.status, rows: call.segments.map(row => row.kind) }))), [
    { status: 'failed', rows: ['command', 'tool_stream', 'tool_result', 'error'] },
    { status: 'failed', rows: ['tool_result', 'error'] }
  ], 'legacy tool failures must count once per call and keep their diagnostics');
  const longEvents = Array.from({ length: 160 }, (_, index) => {
    const step = index + 1;
    return [
      { type: 'step_start', step },
      { type: 'reasoning_delta', step, reasoning: `inspect ${step}` },
      { type: 'text_delta', step, text: `progress ${step}` },
      { type: 'tool_start', step, tool: 'terminal', callId: `long-${step}`, input: { command: `echo ${step}` } },
      { type: 'tool_result', step, tool: 'terminal', callId: `long-${step}`, output: { ok: true, stdout: `result ${step}` } }
    ];
  }).flat();
  let retained = [];
  for (const event of longEvents) retained = events.mergeAgenticRunEventList(retained, event);
  assert.equal(retained.length, 800, 'long live runs must retain early steps, reasoning, text and commands');
  const restoredEvents = events.mergeAgenticEventListsPreservingLocal(retained, longEvents);
  assert.equal(restoredEvents.length, 800, 'history refresh must preserve all steps without duplicate events');
  const longSegments = transcript.agenticRunTranscriptSegments({ runId: 'long-run', status: 'running', events: restoredEvents });
  assert.equal(longSegments.filter(row => row.kind === 'command').length, 160);
  assert(longSegments.some(row => row.kind === 'command' && row.step === 1 && row.input.command === 'echo 1'));
  assert(longSegments.some(row => row.kind === 'tool_result' && row.step === 160));
  for (const activityCount of [230, 240, 300]) {
    let busyStepEvents = events.mergeAgenticRunEventList([], { type: 'reasoning_delta', step: 1, reasoning: 'Initial reasoning before many activities.' });
    for (let index = 0; index < 10; index += 1) {
      busyStepEvents = events.mergeAgenticRunEventList(busyStepEvents,
        { type: 'context_compression', step: 1, output: { status: 'completed', index } });
    }
    for (let index = 0; index < activityCount; index += 1) {
      busyStepEvents = events.mergeAgenticRunEventList(busyStepEvents,
        { type: 'tool_result', step: 1, tool: 'terminal', callId: `busy-${index}`, output: { ok: true, stdout: `activity ${index}` } });
    }
    for (const event of [
      { type: 'reasoning_delta', step: 1, reasoning: ' Reasoning after the activities.' },
      { type: 'step_start', step: 2 },
      { type: 'reasoning_delta', step: 2, reasoning: 'Next step reasoning.' },
      { type: 'text_delta', step: 2, text: 'Next step result.' }
    ]) busyStepEvents = events.mergeAgenticRunEventList(busyStepEvents, event);
    const busyRun = { runId: `busy-step-${activityCount}`, status: 'running', events: busyStepEvents };
    for (const run of [busyRun, transcript.mergeAgenticRunPreservingLocal(busyRun, busyRun)]) {
      const segments = transcript.agenticRunTranscriptSegments(run, { active: true });
      assert.equal(segments.filter(row => row.kind === 'tool_result' && row.step === 1).length, activityCount);
      assert.equal(segments.filter(row => row.kind === 'reasoning').length, 1,
        'SMOKE FAIL: later steps must append to the same reasoning panel');
      assert(segments.some(row => row.kind === 'reasoning' && row.text.includes('Initial reasoning') && row.text.includes('Reasoning after')),
        `${activityCount} activities must not evict the same step's reasoning`);
      assert(segments.some(row => row.kind === 'reasoning' && row.text.endsWith('\n\nNext step reasoning.')),
        `${activityCount} activities must not discard newly arriving reasoning`);
      assert(segments.some(row => row.kind === 'assistant_text' && row.step === 2 && row.text === 'Next step result.'),
        `${activityCount} activities must not discard the next result`);
    }
  }
  const pendingReview: any = { runId: 'review-progress', status: 'running', agenticEvents: [
    { type: 'model_step', step: 1, output: { finish_reason: 'stop' } },
    { type: 'completion_review', step: 1, output: { status: 'started' } }
  ] };
  assert.equal(transcript.agenticCurrentActivity(pendingReview).activityLabel, '종료 검토 중');
  for (const [event, label] of [
    [{ type: 'reasoning_delta', reasoning: 'inspect the search' }, '추론 중'],
    [{ type: 'text_delta', text: '검색 결과를 확인했습니다.' }, '응답 작성 중'],
    [{ type: 'step_text_delta', text: '다음 검색을 시작합니다.' }, '응답 작성 중'],
    [{ type: 'tool_call_delta', tool: 'search_files' }, '도구 호출 준비 중']
  ]) {
    assert.equal(transcript.agenticCurrentActivity({ status: 'running', events: [
      { type: 'tool_result', tool: 'read_file', output: { ok: true } }, event
    ] }).activityLabel, label, 'live model activity must replace the previous tool result');
  }
  let interleavedActivity = [];
  for (const event of [
    { type: 'reasoning_delta', step: 1, ipcSequence: 1, reasoning: 'first' },
    { type: 'text_delta', step: 1, ipcSequence: 2, text: 'progress' },
    { type: 'reasoning_delta', step: 1, ipcSequence: 3, reasoning: 'continued' }
  ]) interleavedActivity = events.mergeAgenticRunEventList(interleavedActivity, event);
  assert.equal(transcript.agenticCurrentActivity({ status: 'running', events: interleavedActivity }).activityLabel,
    '추론 중', 'coalesced deltas must use arrival sequence rather than their original array positions');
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
  const shellError = 'Get-ChildItem : \'D:\\study\\castrelyx\\agent\\dist\' 경로에 대한 액세스가 거부되었습니다.\r\n' +
    '    + FullyQualifiedErrorId : DirUnauthorizedAccessError,Microsoft.PowerShell.Commands.GetChildItemCommand\r\n\r\nCount\r\n-----\r\n   56';
  for (const scenario of [
    { name: 'native combined output', output: { aggregatedOutput: shellError, stdout: shellError }, expected: shellError },
    { name: 'combined output only', output: { aggregatedOutput: shellError }, expected: shellError },
    { name: 'stdout with blank other streams', output: { stderr: ' \r\n', aggregatedOutput: '\n', stdout: shellError }, expected: shellError },
    { name: 'stderr takes precedence', output: { stderr: 'stderr failure', aggregatedOutput: shellError, stdout: shellError }, expected: 'stderr failure' },
    { name: 'explicit message takes precedence', output: { message: 'explicit failure', stderr: shellError }, expected: 'explicit failure' },
    { name: 'empty output', output: { stderr: ' \r\n', aggregatedOutput: '\n', stdout: ' \t' }, expected: '구체적인 원인이 기록되지 않았습니다.' }
  ]) {
    const failure = {
      type: 'tool_result', step: 2, tool: 'terminal', callId: 'shell-error',
      input: { command: 'Get-ChildItem -Recurse -File -Depth 3', cwd: 'D:\\study\\castrelyx\\agent' },
      output: { ok: false, status: 'failed', type: 'commandExecution', exitCode: 1, ...scenario.output }
    };
    const failureSegments = transcript.agenticRunTranscriptSegments({
      runId: `shell-error-${scenario.name}`, status: 'failed', agenticEvents: [failure]
    });
    for (const detail of [
      failureSegments.find((segment) => segment.kind === 'error')?.text,
      transcript.agenticRunAnswerText({ status: 'failed', errorLog: [failure] })
    ]) {
      assert.ok(String(detail).includes(`원인 / 오류 근거: ${scenario.expected}`),
        `SMOKE FAIL: ${scenario.name} must expose the recorded failure evidence in live and restored errors`);
      assert.ok(String(detail).includes('종료 코드: 1'), 'SMOKE FAIL: failure evidence must retain the exit code');
    }
  }
  assert.equal(transcript.agenticRunIdValue({ run_id: 'run-1' }), 'run-1');
  assert.equal(transcript.agenticRunThreadId({ thread_id: 'thread-1' }), 'thread-1');
  assert.equal(transcript.agenticRunWorkspaceId({ workspace_id: 'workspace-1' }), 'workspace-1');
  const artifactSegments = transcript.agenticRunTranscriptSegments({
    artifacts: [
      { id: 'duplicate', relativePath: 'output/old.png' },
      { id: 'fallback', relativePath: 'output/legacy.gif' }
    ],
    agenticEvents: [
      { type: 'artifact_created', output: { artifact: { id: 'one', relativePath: 'output/old.png', mimeType: 'image/png' } } },
      { type: 'text_delta', text: 'Text after the first image.' },
      { type: 'artifact_created', output: { artifacts: [
        { id: 'two', relativePath: 'output/old.png', mimeType: 'image/png', sha256: 'new' },
        { id: 'another', relativePath: 'output/another.webp' }
      ] } },
      { type: 'artifact_created', output: { artifact: { id: 'ignored', relativePath: '../notes.txt', mimeType: 'text/plain' } } }
    ]
  });
  assert.deepEqual(plainValue(artifactSegments.map((segment) => segment.artifact?.id || segment.text)),
    ['two', 'Text after the first image.', 'another', 'fallback'],
    'image events should stay at their first position with current metadata, followed by any legacy images with no event');
  const imageOnlyHistory = transcript.agenticRunTranscriptSegments({
    liveOutput: 'Saved response without text events.',
    agenticEvents: [{ type: 'artifact_created', output: { artifact: { relativePath: 'output/capture.png' } } }]
  });
  assert.equal(imageOnlyHistory[0]?.text, 'Saved response without text events.',
    'an image event must not hide the saved response when text events are absent');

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
    runId: 'run-race', status: 'running', statusDetail: '응답 대기', lastSequence: 4
  }, {
    runId: 'run-race', status: 'completed', statusDetail: 'completed', completedAt: '2026-08-11T00:00:00.000Z', lastSequence: 5
  });
  assert.equal(terminalRaceMerge.status, 'completed', 'an in-flight running snapshot must not overwrite a local terminal event');
  assert.equal(terminalRaceMerge.lastSequence, 5);
  assert.equal(terminalRaceMerge.statusDetail, 'completed', 'status and detail must come from the same authoritative snapshot');
  const refreshedTerminal = transcript.mergeAgenticRunPreservingLocal({ runId: 'run-refresh', status: 'completed', lastSequence: 6 },
    { runId: 'run-refresh', status: 'running', statusDetail: '응답 대기', lastSequence: 5 });
  assert.equal(refreshedTerminal.statusDetail, 'completed', 'a sparse terminal refresh must clear old live details');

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
    ['command', 'tool_result', 'assistant_text']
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
      // Panel resize handles use bubbling events, including their own arrow keys.
      ['pointerdown', undefined],
      ['focusin', undefined],
      ['keydown', undefined],
      ['focusout', undefined],
      ['click', undefined],
      ['submit', undefined],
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
