/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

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
    throw new Error(`Shell construction touched ${name}`);
  }
  function boundary(name, operation) {
    return (...args) => {
      touch(name);
      return operation(...args);
    };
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
  return {
    globals: {
      window: browserGlobal('window'),
      document: browserGlobal('document'),
      setTimeout: boundary('setTimeout', setTimeout),
      clearTimeout: boundary('clearTimeout', clearTimeout),
      setInterval: boundary('setInterval', setInterval),
      clearInterval: boundary('clearInterval', clearInterval),
      requestAnimationFrame: boundary('requestAnimationFrame', () => 0),
      cancelAnimationFrame: boundary('cancelAnimationFrame', () => undefined)
    },
    boundary,
    assertSilent(serviceName) {
      assert(touches.length === 0, `${serviceName} construction side effects: ${JSON.stringify(touches)}`);
      active = false;
    }
  };
}

function createFindState() {
  return {
    open: false,
    query: '',
    activeIndex: 0,
    matchCount: 0,
    returnFocusId: ''
  };
}

function checkConversationFindConstruction() {
  const guard = constructionGuard();
  const conversationFindModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/conversation-find.ts',
    guard.globals
  );
  assertExactKeys(
    conversationFindModule,
    ['createConversationFind'],
    'conversation find exports changed'
  );
  const conversationFind = conversationFindModule.createConversationFind({
    state: { view: 'workspace' },
    createConversationFindState: guard.boundary('createConversationFindState', createFindState),
    esc: guard.boundary('esc', String),
    escAttr: guard.boundary('escAttr', String),
    formatNumber: guard.boundary('formatNumber', String),
    focusElementWithoutScroll: guard.boundary('focusElementWithoutScroll', () => true),
    afterConversationRender: guard.boundary('afterConversationRender', () => undefined),
    getMarkdownViewer: guard.boundary('getMarkdownViewer', () => null),
    revealAgenticFindMatches: guard.boundary('revealAgenticFindMatches', () => undefined)
  });
  guard.assertSilent('conversation find');
  assertExactKeys(conversationFind, [
    'closeConversationFind',
    'conversationFindState',
    'conversationFindToolbarHtml',
    'handleConversationFindKeydown',
    'moveConversationFind',
    'openConversationFind',
    'syncConversationFindHighlights',
    'syncVisibleConversationFindHighlights',
    'updateConversationFindQuery'
  ], 'conversation find API changed');
}

function checkConversationFindBehavior() {
  const calls = [];
  const chatMessages = { id: 'chatMessages' };
  const agenticMessages = { id: 'agenticMessages' };
  const chatPrompt = { id: 'chatPrompt' };
  const agenticPrompt = { id: 'agenticTaskPrompt' };
  const returnButton = { id: 'returnButton' };
  const findInput = {
    value: '',
    dataset: { conversationFindInput: 'workspace' },
    focus() { calls.push('focus-input'); },
    select() { calls.push('select-input'); },
    closest(selector) {
      return selector === '[data-conversation-find-input]' ? this : null;
    }
  };
  const elements = {
    chatMessages,
    agenticMessages,
    chatPrompt,
    agenticTaskPrompt: agenticPrompt,
    returnButton
  };
  const document = {
    activeElement: returnButton,
    getElementById(id) {
      calls.push(`get:${id}`);
      return elements[id] || null;
    },
    querySelector(selector) {
      calls.push(`query:${selector}`);
      if (selector === '[data-conversation-find-input="workspace"]') return findInput;
      return null;
    }
  };
  const viewer = {
    clearFindHighlights(container, options) {
      calls.push(`clear:${container.id}:${options.namespace}`);
    },
    applyFindHighlights(container, options) {
      calls.push(`apply:${container.id}:${options.namespace}:${options.query}:${options.activeIndex}:${options.scroll}`);
      return { matchCount: 2, activeIndex: 1 };
    }
  };
  const state = { view: 'workspace', conversationFind: {} };
  const conversationFindModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/conversation-find.ts',
    { document, window: {} }
  );
  const conversationFind = conversationFindModule.createConversationFind({
    state,
    createConversationFindState: createFindState,
    esc: (value) => String(value),
    escAttr: (value) => String(value),
    formatNumber: (value) => String(value),
    focusElementWithoutScroll(element) {
      calls.push(`focus:${element?.id || ''}`);
      return Boolean(element);
    },
    afterConversationRender(operation, frames) {
      calls.push(`after:${frames}`);
      operation();
    },
    getMarkdownViewer: () => viewer,
    revealAgenticFindMatches(container, query) {
      calls.push(`reveal:${container.id}:${query}`);
    }
  });

  const invalidOne = conversationFind.conversationFindState('invalid');
  const invalidTwo = conversationFind.conversationFindState('invalid');
  assert(invalidOne !== invalidTwo, 'invalid conversation find surfaces must return fresh state');
  assert(Object.keys(state.conversationFind).length === 0, 'invalid find surface mutated shared state');

  const workspaceFind = conversationFind.conversationFindState('workspace');
  const agenticFind = conversationFind.conversationFindState('agentic');
  assert(workspaceFind !== agenticFind, 'conversation find surfaces share state');
  workspaceFind.open = true;
  workspaceFind.query = 'needle';
  workspaceFind.matchCount = 2;
  workspaceFind.activeIndex = 1;
  const toolbar = conversationFind.conversationFindToolbarHtml('workspace');
  assert(toolbar.includes('data-conversation-find-shell="workspace"'), 'workspace find shell selector changed');
  assert(toolbar.includes('data-conversation-find-input="workspace"'), 'workspace find input selector changed');
  assert(toolbar.includes('2/2'), 'conversation find count label changed');

  calls.length = 0;
  conversationFind.syncConversationFindHighlights('workspace', { scroll: true });
  assert(
    calls.includes('apply:chatMessages:workspace:needle:1:true'),
    `workspace highlight application changed:${JSON.stringify(calls)}`
  );
  assert(workspaceFind.matchCount === 2 && workspaceFind.activeIndex === 1, 'workspace highlight result state changed');

  state.view = 'agentic';
  agenticFind.open = true;
  agenticFind.query = 'agent';
  calls.length = 0;
  conversationFind.syncConversationFindHighlights('agentic', { scroll: false });
  const revealIndex = calls.indexOf('reveal:agenticMessages:agent');
  const applyIndex = calls.indexOf('apply:agenticMessages:agentic:agent:0:false');
  assert(revealIndex >= 0 && revealIndex < applyIndex, `Agentic reveal/apply order changed:${JSON.stringify(calls)}`);

  state.view = 'workspace';
  workspaceFind.open = false;
  calls.length = 0;
  conversationFind.syncConversationFindHighlights('workspace');
  assert(calls.includes('clear:chatMessages:workspace'), 'closed find did not clear highlights');
  assert(workspaceFind.matchCount === 0 && workspaceFind.activeIndex === 0, 'closed find counters did not reset');

  let prevented = 0;
  workspaceFind.open = false;
  workspaceFind.query = '';
  conversationFind.handleConversationFindKeydown({
    target: {},
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    key: 'f',
    preventDefault() { prevented += 1; }
  });
  assert(prevented === 1 && workspaceFind.open === true, 'Ctrl+F open behavior changed');

  prevented = 0;
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Enter',
    isComposing: true,
    keyCode: 229,
    preventDefault() { prevented += 1; }
  });
  assert(prevented === 0, 'IME Enter should not move conversation find');

  workspaceFind.query = 'needle';
  workspaceFind.matchCount = 2;
  workspaceFind.activeIndex = 1;
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Enter',
    isComposing: false,
    keyCode: 13,
    shiftKey: true,
    preventDefault() { prevented += 1; }
  });
  assert(prevented === 1 && workspaceFind.activeIndex === 1, 'Shift+Enter find movement changed');

  workspaceFind.returnFocusId = 'returnButton';
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Escape',
    preventDefault() { prevented += 1; }
  });
  assert(workspaceFind.open === false, 'Escape did not close conversation find');
  assert(calls.includes('focus:returnButton'), 'conversation find focus restoration changed');
}

function main() {
  checkConversationFindConstruction();
  checkConversationFindBehavior();
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
