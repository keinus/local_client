/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const stateDefaults = require('./fixtures/renderer-state-defaults');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertExactKeys(value, expectedKeys, message) {
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: ${JSON.stringify(actual)}`
  );
}

function constructionGuard() {
  const touches = [];
  let active = true;
  function touch(name) {
    if (!active) return;
    touches.push(name);
    throw new Error(`renderer state construction touched ${name}`);
  }
  function browserGlobal(name) {
    return new Proxy({}, {
      get(_target, property) {
        touch(`${name}.${String(property)}`);
        return undefined;
      },
      set(_target, property) {
        touch(`${name}.${String(property)}`);
        return true;
      }
    });
  }
  function timer(name, operation) {
    return (...args) => {
      touch(name);
      return operation(...args);
    };
  }
  return {
    globals: {
      window: browserGlobal('window'),
      document: browserGlobal('document'),
      setTimeout: timer('setTimeout', setTimeout),
      clearTimeout: timer('clearTimeout', clearTimeout),
      setInterval: timer('setInterval', setInterval),
      clearInterval: timer('clearInterval', clearInterval),
      requestAnimationFrame: timer('requestAnimationFrame', () => 0),
      cancelAnimationFrame: timer('cancelAnimationFrame', () => undefined)
    },
    assertSilent() {
      assert(touches.length === 0, `renderer state construction side effects: ${JSON.stringify(touches)}`);
      active = false;
    }
  };
}

function main() {
  const guard = constructionGuard();
  const stateModule = loadRendererModule(repoRoot, 'renderer/state.ts', guard.globals);
  assertExactKeys(
    stateModule,
    ['createConversationFindState', 'createRendererState'],
    'renderer state module exports changed'
  );
  const { createRendererState } = stateModule;
  const first = createRendererState({ initialAgenticThreadId: ' agentic-fixed ' });
  guard.assertSilent();
  assert(Object.keys(first).length === 245, `state property count changed: ${Object.keys(first).length}`);
  assert(JSON.stringify(first) === JSON.stringify(stateDefaults), 'state defaults or property order changed');
  assert(first.workspaceConversationRailCollapsed === false, 'Chat rail should start expanded');
  assert(first.workspaceConversationDrawerOpen === false, 'Chat drawer should start closed');
  assert(first.workspaceComposerMenuOpen === false, 'Chat composer menu should start closed');
  assert(first.wikiExplorerWidth === 232, 'Wiki explorer should start at the 232px catalog width');
  assert(first.wikiExplorerCollapsed === false, 'Wiki explorer should start expanded');
  assert(first.wikiSearchActiveIndex === -1, 'Wiki search should start without an active result');
  assert(first.wikiDocumentInfoDrawerOpen === false, 'document info drawer should start closed');
  assert(first.wikiExplorerDrawerOpen === false, 'responsive explorer drawer should start closed');
  assert(first.wikiLibraryLoading === false, 'knowledge library should start idle');
  assert(first.wikiDocLoadingPath === '', 'document reader should start without a pending load');
  assert(first.wikiDocErrorByPath && typeof first.wikiDocErrorByPath === 'object', 'document reader errors should start as a map');
  assert(first.wikiReaderScrollByPath && typeof first.wikiReaderScrollByPath === 'object', 'reader scroll map missing');
  assert(first.knowledgeAddData === null, 'data-add flow should be lazy');
  assert(first.knowledgeSearchMode === 'normal', 'ordinary search must remain the default');
  assert(first.knowledgeRagSearch === null, 'RAG search should start idle');
  assert(!Object.prototype.hasOwnProperty.call(first, 'wikiSourceDrawerOpen'), 'legacy Wiki Source drawer state must be absent');
  assert(!Object.prototype.hasOwnProperty.call(first, 'wikiOutlineDrawerOpen'), 'legacy Wiki outline drawer state must be absent');
  assert(first.agenticWorkspacePolicy === null, 'Agentic workspace policy default changed');
  assert(first.agenticThreadId === 'agentic-fixed', 'injected Agentic thread ID normalization changed');
  assert(first.agenticCenterView === 'conversation', 'Agentic center view default changed');
  assert(first.agenticTaskInboxOpen === false, 'Agentic task inbox drawer default changed');
  assert(first.agenticTaskSearchQuery === '', 'Agentic history search should start empty');
  assert(first.agenticWorkspaceMenuOpen === '', 'Agentic workspace menu should start closed');
  assert(first.agenticWorkInspectorOpen === false, 'Agentic inspector drawer default changed');
  assert(Object.keys(first.agenticRunLastSequenceById).length === 0, 'Agentic run sequence watermarks should start empty');

  first.messages.push({ role: 'user' });
  first.agenticInspectorSections.todos = false;
  first.agenticTaskSearchQuery = 'history query';
  first.agenticWorkspaceMenuOpen = 'canvas';
  first.agenticRunLastSequenceById['run-1'] = 3;
  first.conversationFind.workspace.query = 'mutated';
  first.wikiTreeChildrenByPath.root = [];
  const second = createRendererState({ initialAgenticThreadId: 'agentic-fixed' });
  assert(second.messages.length === 0, 'message arrays are shared across state instances');
  assert(second.agenticInspectorSections.todos === true, 'nested Agentic inspector state is shared');
  assert(second.agenticInspectorSections.git === true, 'Agentic Git inspector should start expanded');
  assert(second.agenticTaskSearchQuery === '', 'Agentic history search state is shared');
  assert(second.agenticWorkspaceMenuOpen === '', 'Agentic workspace menu state is shared');
  assert(!Object.hasOwn(second.agenticRunLastSequenceById, 'run-1'), 'Agentic run sequence watermarks are shared');
  assert(second.conversationFind.workspace.query === '', 'conversation find state is shared');
  assert(!Object.hasOwn(second.wikiTreeChildrenByPath, 'root'), 'nested maps are shared');
  console.log(JSON.stringify({ ok: true, properties: Object.keys(first).length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
