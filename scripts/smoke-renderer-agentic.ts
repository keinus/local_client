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
  'eventLabel', 'handleStream', 'restoreWorkspaceSelection',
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
    'canonicalAgenticCommandName', 'agenticCommandFromPrompt',
    'normalizeAgenticCommandForDisplay', 'agenticCommandFromRun',
    'agenticRunDisplayPrompt', 'renderAgenticCommandBadge',
    'agenticRunTitle', 'agenticRunTimeLabel', 'agenticRunIdValue',
    'agenticRunThreadId', 'agenticRunWorkspaceId', 'agenticRunEventList',
    'mergeAgenticRunPreservingLocal', 'agenticRunTranscriptSegments',
    'agenticEventLabel', 'agenticEventSummary', 'agenticEventOutputText',
    'agenticEventRequiresApproval', 'agenticEventNeedsTranscriptRender',
    'agenticEventCanPatchLiveTranscript', 'agenticErrorGroups',
    'agenticSegmentKind', 'agenticSegmentTitle', 'agenticSegmentSummary',
    'agenticStepActivitySummary', 'agenticStepActivityTone',
    'agenticTodosFromOutput', 'agenticTodoEvidenceText',
    'agenticTodoStatusTone', 'agenticTodoStatusLabel',
    'agenticToolInputSummary', 'agenticToolResultSummary',
    'latestAgenticTodoOutput', 'agenticCurrentActivity',
    'agenticRunAnswerText', 'agenticRunThinkingText', 'isAgenticRunLive',
    'agenticInputBlocked', 'agenticConversationRuns', 'agenticRunMessages',
    'agenticConversationMessages'
  ],
  transcriptView: [
    'scheduleMessagesRender', 'flushMessagesRender',
    'renderRunMessagesFromState', 'renderMessages',
    'unmountMessages', 'detachMessagesForViewRender',
    'appendLiveOutput', 'appendLiveThinking',
    'resetOutputScrollState', 'outputScrollElement',
    'revealFindMatches', 'handleLazyDetailsToggle',
    'bindOutputScroll', 'snapshotRenderCounters'
  ],
  git: [
    'renderAgenticGitPanel', 'renderAgenticGitModal',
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
    'selectAgenticWorkspace', 'openSelectedAgenticWorkspace',
    'restoreAgenticWorkspaceSelection'
  ],
  view: [
    'mount', 'render', 'resizePrompt', 'onModelsChanged',
    'renderAttachmentPreview', 'renderOutputApprovalPanel',
    'renderTodoPanelMount'
  ],
  controller: [
    'hasDuplicateAttachment', 'addAttachmentFiles', 'removeAttachment',
    'applyCommandDraft', 'updateRun', 'appendRunOutput',
    'appendRunThinking', 'appendRunEvent', 'appendFinalReplayChunk',
    'takeFinalReplayText', 'clearFinalReplay', 'refreshApprovals',
    'decideApproval', 'handleApprovalClick', 'startRun', 'cancelRun',
    'handleStream'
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
  view: ['transcript', 'transcriptView', 'git', 'workspace', 'view'],
  controller: ['transcript', 'transcriptView', 'git', 'workspace', 'view', 'controller'],
  final: ['transcript', 'transcriptView', 'git', 'workspace', 'view', 'controller']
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

function assertFactoryContract(sources, key) {
  const [relativePath, factoryName] = AGENTIC_MODULE_FACTORIES[key];
  assertSourceModuleContract(sources, relativePath, moduleExportsFor(key));
  const guard = constructionGuard();
  const moduleApi = loadRendererModule(repoRoot, relativePath, guard.globals);
  const factory = moduleApi[factoryName];
  assert.equal(typeof factory, 'function', `renderer factory missing:${relativePath}:${factoryName}`);
  const api = factory(guard.dependencies);
  guard.assertSilent(factoryName);
  assertExactKeys(api, AGENTIC_FACTORY_MEMBERS[key], `${factoryName} API changed`);
}

function assertAuxiliaryContracts(sources) {
  for (const [relativePath, expectedExports] of Object.values(AGENTIC_AUXILIARY_EXPORTS)) {
    assertSourceModuleContract(sources, relativePath, expectedExports);
  }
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

function assertFinalContracts(sources) {
  assertAuxiliaryContracts(sources);
  assertSourceModuleContract(
    sources,
    AGENTIC_MODULE_FACTORIES.index[0],
    AGENTIC_INDEX_EXPORTS
  );
  assertFactoryContract(sources, 'index');
  const recorder = eventTargetRecorder();
  assert.deepStrictEqual(recorder.registrations, [], 'event recorder must start empty');
}

function main() {
  const stage = String(process.argv[2] || 'final').trim();
  const moduleKeys = STAGE_MODULES[stage];
  assert(moduleKeys, `unknown Agentic renderer smoke stage:${stage}`);
  checkExactKeyGuard();
  const sources = readRendererSources(repoRoot);
  for (const key of moduleKeys) assertFactoryContract(sources, key);
  if (stage === 'final') assertFinalContracts(sources);
  console.log(JSON.stringify({ ok: true, stage, modules: moduleKeys.length }));
}

main();
