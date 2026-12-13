/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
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

function assertExactKeyOrder(value, expectedKeys, message) {
  const actual = Object.keys(value);
  assert(
    JSON.stringify(actual) === JSON.stringify(expectedKeys),
    `${message}: ${JSON.stringify(actual)}`
  );
}

function assertThrows(operation, expectedMessage) {
  let caught = null;
  try {
    operation();
  } catch (err) {
    caught = err;
  }
  assert(caught, `expected error containing ${expectedMessage}`);
  assert(
    String(caught?.message || caught).includes(expectedMessage),
    `expected error containing ${expectedMessage}, got ${caught?.message || caught}`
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
  assertExactKeyOrder(conversationFind, [
    'conversationFindState',
    'conversationFindToolbarHtml',
    'syncConversationFindHighlights',
    'syncVisibleConversationFindHighlights',
    'handleConversationFindKeydown',
    'openConversationFind',
    'closeConversationFind',
    'updateConversationFindQuery',
    'moveConversationFind'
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
      return { matchCount: 2, activeIndex: options.activeIndex };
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
  workspaceFind.activeIndex = 0;
  calls.length = 0;
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Enter',
    isComposing: false,
    keyCode: 13,
    shiftKey: false,
    preventDefault() { prevented += 1; }
  });
  assert(
    prevented === 1
      && workspaceFind.activeIndex === 1
      && calls.includes('apply:chatMessages:workspace:needle:1:true'),
    `Enter find direction changed:${JSON.stringify(calls)}`
  );

  calls.length = 0;
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Enter',
    isComposing: false,
    keyCode: 13,
    shiftKey: true,
    preventDefault() { prevented += 1; }
  });
  assert(
    prevented === 2
      && workspaceFind.activeIndex === 0
      && calls.includes('apply:chatMessages:workspace:needle:0:true'),
    `Shift+Enter find direction changed:${JSON.stringify(calls)}`
  );

  workspaceFind.returnFocusId = 'returnButton';
  conversationFind.handleConversationFindKeydown({
    target: findInput,
    key: 'Escape',
    preventDefault() { prevented += 1; }
  });
  assert(workspaceFind.open === false, 'Escape did not close conversation find');
  assert(calls.includes('focus:returnButton'), 'conversation find focus restoration changed');
}

function assertSubsequence(actual, expected, message) {
  let index = 0;
  for (const value of actual) {
    if (value === expected[index]) index += 1;
  }
  assert(index === expected.length, `${message}: ${JSON.stringify(actual)}`);
}

function navigationDependencies(overrides: any = {}) {
  return {
    state: { view: 'workspace', uiBusyCount: 0, status: null },
    esc: String,
    formatNumber: String,
    afterConversationRender: (operation) => operation(),
    getKnowledgeStatCount: () => 0,
    activeJobCount: () => 0,
    confirmKnowledgeNavigation: () => true,
    showAdminNotice: () => undefined,
    showChatNotice: () => undefined,
    mountChat: () => undefined,
    mountAgentic: () => undefined,
    mountKnowledge: () => undefined,
    mountAdmin: () => undefined,
    renderChatSidebar: () => undefined,
    renderChatWorkspaceMode: () => undefined,
    renderAgentic: () => undefined,
    renderKnowledge: () => undefined,
    renderAdmin: () => undefined,
    renderChatConversation: () => undefined,
    syncVisibleConversationFindHighlights: () => undefined,
    ...overrides
  };
}

function checkNavigationConstruction() {
  const guard = constructionGuard();
  const navigationModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/navigation.ts',
    guard.globals
  );
  assertExactKeys(navigationModule, ['createShellNavigation'], 'navigation exports changed');
  const base = navigationDependencies();
  const guarded = {};
  for (const [name, value] of Object.entries(base)) {
    guarded[name] = typeof value === 'function' ? guard.boundary(name, value) : value;
  }
  const navigation = navigationModule.createShellNavigation(guarded);
  guard.assertSilent('navigation');
  assertExactKeyOrder(navigation, [
    'mount',
    'render',
    'setView',
    'setPrimaryNavigationOpen',
    'renderSidebarSummary',
    'showBootstrapWarning',
    'withUiBusy',
    'nextPaintFrame',
    'resizePromptElement'
  ], 'navigation API changed');
}

async function checkNavigationBehavior() {
  const calls = [];
  function classList(name) {
    const values = new Set();
    return {
      toggle(token, force) {
        calls.push(`${name}:toggle:${token}:${force}`);
        if (force) values.add(token);
        else values.delete(token);
      },
      contains(token) {
        return values.has(token);
      },
      add(token) {
        calls.push(`${name}:add:${token}`);
        values.add(token);
      }
    };
  }
  const root = { classList: classList('root') };
  const body = {
    classList: classList('body'),
    dataset: {} as Record<string, string>,
    attributes: {},
    setAttribute(name, value) {
      calls.push(`body:set:${name}:${value}`);
      this.attributes[name] = value;
    },
    removeAttribute(name) {
      calls.push(`body:remove:${name}`);
      delete this.attributes[name];
    }
  };
  const knowledgeView = { inert: false, classList: classList('view-knowledge') };
  let menuHtml = '';
  let menuWrites = 0;
  let menuButtons = [];
  function menuButton(view) {
    return {
      dataset: { view },
      classList: classList(`menu-${view}`),
      attributes: {},
      addEventListener(type, listener) {
        calls.push(`menu-${view}:listen:${type}`);
        this.listener = listener;
      },
      setAttribute(name, value) {
        calls.push(`menu-${view}:set:${name}:${value}`);
        this.attributes[name] = value;
      },
      removeAttribute(name) {
        calls.push(`menu-${view}:remove:${name}`);
        delete this.attributes[name];
      }
    };
  }
  const menu = {
    get innerHTML() {
      return menuHtml;
    },
    set innerHTML(value) {
      menuHtml = value;
      menuWrites += 1;
      menuButtons = Array.from(value.matchAll(/data-view="([^"]+)"/g), (match) => menuButton(match[1]));
    },
    querySelectorAll(selector) {
      calls.push(`menu:query:${selector}`);
      return selector === '.menu-item' ? menuButtons : [];
    }
  };
  const sidebarSummary = { innerHTML: '' };
  function navFooterButton(name) {
    return {
      dataset: {},
      addEventListener(type, listener) {
        calls.push(`${name}:listen:${type}`);
        this.listener = listener;
      }
    };
  }
  const settingsFooterButton = navFooterButton('settings-footer');
  const helpFooterButton = navFooterButton('help-footer');
  const openNavBtn = {
    attributes: {},
    setAttribute(name, value) {
      calls.push(`open-nav:set:${name}:${value}`);
      this.attributes[name] = value;
    }
  };
  const elements = {
    'view-workspace': { classList: classList('view-workspace') },
    'view-agentic': { classList: classList('view-agentic') },
    'view-knowledge': knowledgeView,
    'view-admin': { classList: classList('view-admin') },
    menu,
    sidebarSummary,
    openNavBtn
  };
  const document = {
    documentElement: root,
    body,
    getElementById(id) {
      calls.push(`get:${id}`);
      return elements[id] || null;
    },
    querySelector(selector) {
      if (selector === '[data-nav-open-settings]') return settingsFooterButton;
      if (selector === '[data-nav-open-help]') return helpFooterButton;
      return null;
    }
  };
  const window = {
    innerHeight: 1000,
    requestAnimationFrame(operation) {
      calls.push('raf');
      operation();
      return 1;
    },
    setTimeout(operation, delay) {
      calls.push(`timeout:${delay}`);
      operation();
      return 2;
    }
  };
  const state = {
    view: 'workspace',
    uiBusyCount: 0,
    status: {
      upstream: {
        appliedBaseUrl: 'http://ready',
        appliedTokenConfigured: true,
        storedTokenExists: false
      }
    }
  };
  let allowNavigation = true;
  const consoleOverride = {
    warn(value) { calls.push(`warn:${value}`); },
    log: console.log,
    error: console.error
  };
  const navigationModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/navigation.ts',
    { document, window, console: consoleOverride }
  );
  const navigation = navigationModule.createShellNavigation(navigationDependencies({
    state,
    afterConversationRender(operation, frames) {
      calls.push(`after:${frames}`);
      operation();
    },
    getKnowledgeStatCount(_group, layer) {
      return layer === 'raw' ? 3 : 2;
    },
    activeJobCount: () => 1,
    confirmKnowledgeNavigation() {
      calls.push('confirm-knowledge');
      return allowNavigation;
    },
    showAdminNotice(text, tone) { calls.push(`admin-notice:${text}:${tone}`); },
    showChatNotice(text, tone) { calls.push(`chat-notice:${text}:${tone}`); },
    mountChat: () => calls.push('mount-chat'),
    mountAgentic: () => calls.push('mount-agentic'),
    mountKnowledge: () => calls.push('mount-knowledge'),
    mountAdmin: () => calls.push('mount-admin'),
    renderChatSidebar: () => calls.push('render-chat-sidebar'),
    renderChatWorkspaceMode: () => calls.push('render-chat-workspace'),
    renderAgentic: () => calls.push('render-agentic'),
    renderKnowledge: () => calls.push('render-knowledge'),
    renderAdmin: () => calls.push('render-admin'),
    renderChatConversation: () => calls.push('render-chat-conversation'),
    syncVisibleConversationFindHighlights: (options) => calls.push(`sync-find:${options.scroll}`)
  }));

  calls.length = 0;
  navigation.mount();
  assert(
    JSON.stringify(calls) === JSON.stringify([
      'get:sideNav', 'get:openNavBtn', 'body:toggle:nav-open:false', 'open-nav:set:aria-expanded:false',
      'settings-footer:listen:click', 'help-footer:listen:click',
      'mount-chat', 'mount-agentic', 'mount-knowledge', 'mount-admin'
    ]),
    `Shell mount order changed:${JSON.stringify(calls)}`
  );

  calls.length = 0;
  navigation.render();
  assert(body.dataset.activeView === 'workspace', `Shell active view dataset changed: ${body.dataset.activeView}`);
  assert(menuWrites === 1, `Shell menu should mount once, got ${menuWrites} writes`);
  assert(
    JSON.stringify(calls.filter((entry) => entry.startsWith('render-'))) === JSON.stringify([
      'render-chat-sidebar', 'render-chat-workspace', 'render-chat-conversation'
    ]),
    `workspace navigation rendered inactive features:${JSON.stringify(calls)}`
  );
  assertSubsequence(calls, ['after:2', 'sync-find:false'], 'workspace find sync order changed');
  assert(menuButtons.map((button) => button.dataset.view).join(',') === 'workspace,agentic,knowledge,admin',
    'Git management must live in Agentic rather than primary navigation');

  state.view = 'knowledge';
  allowNavigation = false;
  navigation.setView('workspace');
  assert(state.view === 'knowledge', 'rejected Knowledge navigation mutated the active view');
  allowNavigation = true;
  calls.length = 0;
  navigation.setView('operations');
  assert(state.view === 'admin', 'operations view alias changed');
  assert(body.dataset.activeView === 'admin', `Shell admin view dataset changed: ${body.dataset.activeView}`);
  assert(menuWrites === 1, `Shell menu DOM was rebuilt ${menuWrites} times`);
  assert(
    JSON.stringify(calls.filter((entry) => entry.startsWith('render-'))) === JSON.stringify(['render-admin']),
    `Admin navigation rendered inactive features:${JSON.stringify(calls)}`
  );
  assert(menuButtons.find((button) => button.dataset.view === 'admin')?.attributes['aria-current'] === 'page',
    'Admin navigation item was not synchronized on the stable menu');

  navigation.setView('missing');
  assert(state.view === 'workspace', 'invalid view fallback changed');
  assert(menuWrites === 1, `Unknown-view fallback rebuilt the Shell menu: ${menuWrites}`);

  navigation.renderSidebarSummary();
  const upstreamIndex = sidebarSummary.innerHTML.indexOf('Upstream');
  const wikiIndex = sidebarSummary.innerHTML.indexOf('Wiki');
  const jobsIndex = sidebarSummary.innerHTML.indexOf('Jobs');
  assert(upstreamIndex >= 0 && upstreamIndex < wikiIndex && wikiIndex < jobsIndex, 'sidebar metric order changed');
  assert(sidebarSummary.innerHTML.includes('저장된 문서'), 'sidebar Wiki metric must describe saved documents');
  assert(!sidebarSummary.innerHTML.includes('raw sources'), 'sidebar must not advertise retired Source management');

  calls.length = 0;
  navigation.showBootstrapWarning(' bridge ', 'danger');
  assert(
    JSON.stringify(calls) === JSON.stringify([
      'warn:[PrivateArchive renderer] bridge',
      'admin-notice:bridge:danger',
      'chat-notice:bridge:danger'
    ]),
    `bootstrap warning order changed:${JSON.stringify(calls)}`
  );

  calls.length = 0;
  const busyResult = await navigation.withUiBusy(async () => {
    calls.push(`operation:busy:${state.uiBusyCount}`);
    return 'done';
  });
  assert(busyResult === 'done', 'busy operation result changed');
  assert(state.uiBusyCount === 0 && knowledgeView.inert === false, 'busy state did not release');
  assertSubsequence(calls, ['root:toggle:app-busy:true', 'raf', 'operation:busy:1', 'root:toggle:app-busy:false'], 'busy paint/release order changed');

  let rejected = false;
  try {
    await navigation.withUiBusy(async () => {
      throw new Error('busy-failure');
    });
  } catch (err) {
    rejected = err.message === 'busy-failure';
  }
  assert(rejected && state.uiBusyCount === 0, 'busy failure did not release state');

  let longReads = 0;
  const longPrompt = {
    value: 'x'.repeat(32 * 1024),
    style: {
      height: '',
      overflowY: '',
      setProperty(name, value) { this[name] = value; }
    },
    get scrollHeight() {
      longReads += 1;
      return 999;
    }
  };
  navigation.resizePromptElement(longPrompt);
  assert(longReads === 0 && longPrompt.style.height === '400px' && longPrompt.style.overflowY === 'auto', 'long prompt fast path changed');

  let shortReads = 0;
  const shortPrompt = {
    value: 'short',
    style: {
      height: '',
      overflowY: '',
      setProperty(name, value) { this[name] = value; }
    },
    get scrollHeight() {
      shortReads += 1;
      return 160;
    }
  };
  navigation.resizePromptElement(shortPrompt);
  assert(shortReads === 1 && shortPrompt.style.height === '160px' && shortPrompt.style.overflowY === 'hidden', 'short prompt sizing changed');
}

async function checkGitWorkspaces() {
  const { createGitWorkspaceAdapter } = loadRendererModule(repoRoot, 'renderer/shared/git-workspaces.ts');
  const local = { id: 'local', kind: 'local', displayName: 'app', rootLabel: 'D:/app' };
  const remote = { id: 'ssh', kind: 'ssh', displayName: 'app', rootLabel: '/app', connectionState: 'connected' };
  const chosen = { id: 'other', kind: 'local', displayName: 'other', rootLabel: 'D:/other' };
  const state = { agenticWorkspaceId: remote.id, agenticThreadId: 'active-thread' };
  let workspaces = [local, remote];
  let storedId = local.id;
  let canceled = false;
  const api = {
    listAgenticWorkspaces: async (options) => {
      assert(options.gitOnly === true, 'Git must include folders opened for this session');
      return { ok: true, workspaces };
    },
    selectAgenticWorkspace: async (options) => {
      assert(options.gitOnly === true, 'Git should not create Agentic metadata in the selected folder');
      return { canceled, workspace: canceled ? null : chosen };
    }
  };
  const adapter = createGitWorkspaceAdapter({
    state,
    getAppApi: () => api,
    loadStoredAgenticWorkspaceId: () => storedId
  });
  const initial = await adapter.listWorkspaces();
  assert(initial.workspaceId === remote.id && initial.workspaces.length === 2,
    'Git must initially use the active workspace and retain SSH entries');
  assert((await adapter.listWorkspaces(local.id)).workspaceId === local.id, 'Git lost its independent repository selection');
  assert((await adapter.browseWorkspace()).id === chosen.id, 'Git folder picker did not return the registered workspace');
  canceled = true;
  assert((await adapter.browseWorkspace()) === null, 'Canceling the folder picker must leave the selection alone');
  assert(state.agenticWorkspaceId === remote.id && state.agenticThreadId === 'active-thread', 'Git changed Agentic selection');
  state.agenticWorkspaceId = '';
  storedId = remote.id;
  assert((await adapter.listWorkspaces()).workspaceId === remote.id, 'Git opened before Agentic restore lost the saved workspace');
  workspaces = [local];
  assert((await adapter.listWorkspaces('removed')).workspaceId === local.id, 'Removed Git workspace should fall back to a registered one');
  workspaces = [];
  assert((await adapter.listWorkspaces(local.id)).workspaceId === '', 'Git must not act on a stale workspace ID');
}

async function checkNextPaintFallback() {
  const calls = [];
  const navigationModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/navigation.ts',
    {
      document: {},
      window: {
        setTimeout(operation, delay) {
          calls.push(`timeout:${delay}`);
          operation();
          return 1;
        }
      }
    }
  );
  const navigation = navigationModule.createShellNavigation(navigationDependencies());
  await navigation.nextPaintFrame();
  assert(JSON.stringify(calls) === JSON.stringify(['timeout:50']), 'paint fallback timing changed');
}

function checkShutdownConstruction() {
  const guard = constructionGuard();
  const shutdownModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/shutdown.ts',
    guard.globals
  );
  assertExactKeys(shutdownModule, ['createShutdownView'], 'shutdown exports changed');
  const shutdown = shutdownModule.createShutdownView();
  guard.assertSilent('shutdown');
  assertExactKeyOrder(shutdown, ['renderShutdownProgress'], 'shutdown API changed');
}

function checkShutdownBehavior() {
  const calls = [];
  const overlay: any = { hidden: true, dataset: {} };
  const title = { textContent: '' };
  const detail = { textContent: '' };
  const status = { textContent: '' };
  const elapsed = { textContent: '' };
  const progressNode = {
    attributes: {},
    setAttribute(name, value) {
      calls.push(`progress:${name}:${value}`);
      this.attributes[name] = value;
    }
  };
  const progressBar = { style: { width: '' } };
  const elements = {
    shutdownOverlay: overlay,
    shutdownTitle: title,
    shutdownDetail: detail,
    shutdownStatus: status,
    shutdownElapsed: elapsed,
    shutdownProgress: progressNode,
    shutdownProgressBar: progressBar
  };
  const document = {
    documentElement: {
      classList: {
        add(name) { calls.push(`root:add:${name}`); }
      }
    },
    getElementById(id) {
      calls.push(`get:${id}`);
      return elements[id] || null;
    }
  };
  let now = 100000;
  let intervalHandler = null;
  let intervalCreates = 0;
  let intervalClears = 0;
  const shutdownModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/shutdown.ts',
    {
      document,
      Date: { now: () => now },
      setInterval(operation, delay) {
        calls.push(`interval:${delay}`);
        intervalHandler = operation;
        intervalCreates += 1;
        return 17;
      },
      clearInterval(id) {
        calls.push(`clear-interval:${id}`);
        intervalClears += 1;
      }
    }
  );
  const shutdown = shutdownModule.createShutdownView();
  const phases = [
    ['starting', 5],
    ['canceling_jobs', 18],
    ['stopping_chat', 32],
    ['canceling_queue', 44],
    ['waiting_for_embedding', 58],
    ['stopping_embedding', 72],
    ['closing_storage', 86],
    ['closing_database', 94]
  ];
  for (const [phase, percentage] of phases) {
    shutdown.renderShutdownProgress({ phase, elapsedMs: 65000 });
    assert(overlay.dataset.phase === phase, `shutdown phase changed:${phase}`);
    assert(progressNode.attributes['aria-valuenow'] === String(percentage), `shutdown progress changed:${phase}`);
    assert(progressBar.style.width === `${percentage}%`, `shutdown width changed:${phase}`);
  }
  assert(intervalCreates === 1, `shutdown interval duplicated:${intervalCreates}`);
  assert(overlay.hidden === false, 'shutdown overlay did not open');
  assert(elapsed.textContent === '1분 5초', `shutdown elapsed format changed:${elapsed.textContent}`);
  assert(typeof intervalHandler === 'function', 'shutdown elapsed interval missing');
  now += 1000;
  intervalHandler();
  assert(elapsed.textContent === '1분 6초', `shutdown elapsed tick changed:${elapsed.textContent}`);

  shutdown.renderShutdownProgress({ phase: 'complete' });
  assert(progressNode.attributes['aria-valuenow'] === '100', 'shutdown completion progress changed');
  assert(progressBar.style.width === '100%', 'shutdown completion width changed');
  assert(intervalClears === 1 && calls.includes('clear-interval:17'), 'shutdown interval cleanup changed');

  shutdown.renderShutdownProgress({ phase: 'complete' });
  assert(intervalClears === 1, 'shutdown interval cleared more than once');
}

function eventDependencies(overrides: any = {}) {
  return {
    setPrimaryNavigationOpen: () => undefined,
    focusElementWithoutScroll: () => true,
    handleConversationFindKeydown: () => undefined,
    openConversationFind: () => undefined,
    moveConversationFind: () => undefined,
    closeConversationFind: () => undefined,
    updateConversationFindQuery: () => undefined,
    setView: () => undefined,
    renderChatWorkspaceMode: () => undefined,
    resizeChatPrompt: () => undefined,
    resizeAgenticPrompt: () => undefined,
    confirmKnowledgeNavigation: () => true,
    handleChatCitationClick: () => undefined,
    ...overrides
  };
}

function checkEventsConstruction() {
  const guard = constructionGuard();
  const eventsModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/events.ts',
    guard.globals
  );
  assertExactKeys(eventsModule, ['createShellEvents'], 'events exports changed');
  const base = eventDependencies();
  const guarded = {};
  for (const [name, value] of Object.entries(base)) {
    guarded[name] = guard.boundary(name, value);
  }
  const events = eventsModule.createShellEvents(guarded);
  guard.assertSilent('events');
  assertExactKeyOrder(events, [
    'bindNavigationEvents',
    'bindQuickViewEvents',
    'bindGlobalEvents'
  ], 'events API changed');
}

function eventGuardFixture(eventsModule, binderName) {
  let registrations = 0;
  const eventHost = () => ({
    dataset: { quickView: 'workspace' },
    addEventListener() { registrations += 1; },
    focus() {}
  });
  const elements = {
    openNavBtn: eventHost(),
    closeNavBtn: eventHost(),
    navScrim: eventHost()
  };
  const quickViews = [eventHost(), eventHost()];
  const document = {
    body: { classList: { contains: () => false } },
    getElementById(id) { return elements[id] || null; },
    querySelectorAll(selector) {
      return selector === '[data-quick-view]' ? quickViews : [];
    },
    addEventListener() { registrations += 1; },
    elementFromPoint() { return null; }
  };
  const window = {
    requestAnimationFrame() {},
    addEventListener() { registrations += 1; }
  };
  const moduleWithGlobals = eventsModule({ document, window });
  const events = moduleWithGlobals.createShellEvents(eventDependencies());
  events[binderName]();
  const firstCount = registrations;
  events[binderName]();
  assert(firstCount > 0, `${binderName} did not register listeners`);
  assert(
    registrations === firstCount,
    `${binderName} guard changed:${firstCount}:${registrations}`
  );
}

function checkEventGuardMutations() {
  const relativePath = 'renderer/features/shell/events.ts';
  const source = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
  const mutations = [
    ['bindNavigationEvents', /    if \(boundNavigationHosts\.has\(document\)\) return;\r?\n/],
    ['bindQuickViewEvents', /    if \(boundQuickViewHosts\.has\(document\)\) return;\r?\n/],
    ['bindGlobalEvents', /    if \(boundGlobalHosts\.has\(window\)\) return;\r?\n/]
  ];
  for (const [binderName, guardPattern] of mutations) {
    const mutatedSource = source.replace(guardPattern, '');
    assert(mutatedSource !== source, `${binderName} guard mutation did not apply`);
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-shell-events-'));
    try {
      const absolutePath = path.join(fixtureRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, mutatedSource, 'utf8');
      assertThrows(
        () => eventGuardFixture(
          (globals) => loadRendererModule(fixtureRoot, relativePath, globals),
          binderName
        ),
        `${binderName} guard changed`
      );
    } finally {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
  }
}

async function checkEventsBehavior() {
  const registrations = [];
  const calls = [];
  const documentHandlers: Record<string, any[]> = {};
  const windowHandlers: Record<string, any[]> = {};
  function eventHost(name, extra: any = {}) {
    return {
      ...extra,
      handlers: {},
      addEventListener(type, handler) {
        registrations.push(`${name}:${type}`);
        this.handlers[type] = handler;
      }
    };
  }
  const openNavBtn = eventHost('openNavBtn', {
    id: 'openNavBtn',
    focus() { calls.push('focus-open-nav'); }
  });
  const closeNavBtn = eventHost('closeNavBtn');
  const navScrim = eventHost('navScrim');
  const quickWorkspace = eventHost('quick-workspace', { dataset: { quickView: 'workspace' } });
  const quickAdmin = eventHost('quick-admin', { dataset: { quickView: 'admin' } });
  const document = {
    body: {
      classList: {
        contains(name) {
          calls.push(`contains:${name}`);
          return true;
        }
      }
    },
    getElementById(id) {
      return { openNavBtn, closeNavBtn, navScrim }[id] || null;
    },
    querySelectorAll(selector) {
      calls.push(`query-all:${selector}`);
      return selector === '[data-quick-view]' ? [quickWorkspace, quickAdmin] : [];
    },
    addEventListener(type, handler) {
      registrations.push(`document:${type}`);
      documentHandlers[type] = documentHandlers[type] || [];
      documentHandlers[type].push(handler);
    },
    elementFromPoint(x, y) {
      calls.push(`point:${x}:${y}`);
      return {
        closest(selector) {
          calls.push(`closest-prompt:${selector}`);
          return { id: 'chatPrompt' };
        }
      };
    }
  };
  const window = {
    requestAnimationFrame(operation) {
      calls.push('raf');
      operation();
    },
    addEventListener(type, handler) {
      registrations.push(`window:${type}`);
      windowHandlers[type] = windowHandlers[type] || [];
      windowHandlers[type].push(handler);
    }
  };
  let allowNavigation = true;
  const eventsModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/events.ts',
    { document, window, queueMicrotask: (operation) => operation() }
  );
  const events = eventsModule.createShellEvents(eventDependencies({
    setPrimaryNavigationOpen(open) { calls.push(`set-nav:${open}`); },
    focusElementWithoutScroll(element) {
      calls.push(`focus:${element?.id || ''}`);
      return Boolean(element);
    },
    handleConversationFindKeydown(event) { calls.push(`find-key:${event.key}`); },
    openConversationFind(surface) { calls.push(`find-open:${surface}`); },
    moveConversationFind(surface, delta) { calls.push(`find-move:${surface}:${delta}`); },
    closeConversationFind(surface) { calls.push(`find-close:${surface}`); },
    updateConversationFindQuery(surface, value) { calls.push(`find-input:${surface}:${value}`); },
    setView(view) { calls.push(`set-view:${view}`); },
    renderChatWorkspaceMode() { calls.push('resize-chat-workspace'); },
    resizeChatPrompt() { calls.push('resize-chat-prompt'); },
    resizeAgenticPrompt() { calls.push('resize-agentic-prompt'); },
    confirmKnowledgeNavigation() {
      calls.push('confirm-unload');
      return allowNavigation;
    },
    handleChatCitationClick(event) {
      calls.push(`citation:${event.detail}`);
      return Promise.resolve();
    }
  }));

  events.bindNavigationEvents();
  const navigationRegistrations = JSON.stringify(registrations);
  events.bindNavigationEvents();
  assert(
    JSON.stringify(registrations) === navigationRegistrations
      && navigationRegistrations === JSON.stringify([
      'openNavBtn:click',
      'closeNavBtn:click',
      'navScrim:click',
      'document:keydown',
      'document:keydown',
      'document:click',
      'document:input'
    ]),
    `navigation listener order/guard changed:${JSON.stringify(registrations)}`
  );

  events.bindQuickViewEvents();
  const quickViewRegistrations = JSON.stringify(registrations);
  events.bindQuickViewEvents();
  assert(
    JSON.stringify(registrations) === quickViewRegistrations
      && quickViewRegistrations === JSON.stringify([
        'openNavBtn:click',
        'closeNavBtn:click',
        'navScrim:click',
        'document:keydown',
        'document:keydown',
        'document:click',
        'document:input',
        'quick-workspace:click',
        'quick-admin:click'
      ]),
    `quick-view listener order/guard changed:${JSON.stringify(registrations)}`
  );

  events.bindGlobalEvents();
  const globalRegistrations = JSON.stringify(registrations);
  events.bindGlobalEvents();
  assert(
    JSON.stringify(registrations) === globalRegistrations
      && globalRegistrations === JSON.stringify([
        'openNavBtn:click',
        'closeNavBtn:click',
        'navScrim:click',
        'document:keydown',
        'document:keydown',
        'document:click',
        'document:input',
        'quick-workspace:click',
        'quick-admin:click',
        'window:resize',
        'window:beforeunload',
        'window:chat:citation-click'
      ]),
    `global listener order/guard changed:${JSON.stringify(registrations)}`
  );

  calls.length = 0;
  windowHandlers.resize[0]();
  assert(
    JSON.stringify(calls) === JSON.stringify([
      'resize-chat-workspace', 'resize-chat-prompt', 'resize-agentic-prompt'
    ]),
    `resize handler order changed:${JSON.stringify(calls)}`
  );

  calls.length = 0;
  const allowedUnload: any = {
    preventDefault() { calls.push('prevent-unload'); },
    returnValue: null
  };
  windowHandlers.beforeunload[0](allowedUnload);
  assert(JSON.stringify(calls) === JSON.stringify(['confirm-unload']), 'allowed unload was canceled');
  allowNavigation = false;
  windowHandlers.beforeunload[0](allowedUnload);
  assert(calls.includes('prevent-unload') && allowedUnload.returnValue === '', 'rejected unload fields changed');

  calls.length = 0;
  windowHandlers['chat:citation-click'][0]({ detail: 'D1' });
  assert(JSON.stringify(calls) === JSON.stringify(['citation:D1']), 'citation dispatch changed');

  calls.length = 0;
  navScrim.handlers.click({ clientX: 0, clientY: 0, detail: 0 });
  assert(JSON.stringify(calls) === JSON.stringify(['set-nav:false', 'focus:openNavBtn']), 'keyboard scrim dismissal changed');
  calls.length = 0;
  navScrim.handlers.click({ clientX: 10, clientY: 20, detail: 1 });
  assertSubsequence(calls, ['set-nav:false', 'raf', 'point:10:20', 'focus:chatPrompt'], 'pointer scrim focus order changed');

  calls.length = 0;
  quickAdmin.handlers.click();
  assert(JSON.stringify(calls) === JSON.stringify(['set-view:admin']), 'quick-view dispatch changed');

  const clickHandler = documentHandlers.click[0];
  calls.length = 0;
  clickHandler({
    target: {
      closest(selector) {
        return selector === '[data-conversation-find-next]'
          ? { dataset: { conversationFindNext: 'workspace' } }
          : null;
      }
    },
    preventDefault() { calls.push('prevent-find'); }
  });
  assert(JSON.stringify(calls) === JSON.stringify(['prevent-find', 'find-move:workspace:1']), 'delegated find-next changed');
}

function shellDependencies(overrides: any = {}) {
  return {
    ...navigationDependencies(),
    ...eventDependencies(),
    createConversationFindState: createFindState,
    escAttr: String,
    focusElementWithoutScroll: () => true,
    getMarkdownViewer: () => null,
    revealAgenticFindMatches: () => undefined,
    ...overrides
  };
}

function checkShellFacadeConstruction() {
  const guard = constructionGuard();
  const shellModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/index.ts',
    guard.globals
  );
  assertExactKeys(shellModule, ['createShellFeature'], 'Shell index exports changed');
  const base = shellDependencies();
  const guarded = {};
  for (const [name, value] of Object.entries(base)) {
    guarded[name] = typeof value === 'function' ? guard.boundary(name, value) : value;
  }
  const shell = shellModule.createShellFeature(guarded);
  guard.assertSilent('Shell facade');
  assert(
    JSON.stringify(Object.keys(shell)) === JSON.stringify([
      'mount',
      'render',
      'setView',
      'renderSidebarSummary',
      'showBootstrapWarning',
      'withUiBusy',
      'nextPaintFrame',
      'resizePromptElement',
      'conversationFindState',
      'conversationFindToolbarHtml',
      'syncConversationFindHighlights',
      'bindNavigationEvents',
      'bindQuickViewEvents',
      'bindGlobalEvents',
      'renderShutdownProgress',
      'applyTheme',
      'getTheme'
    ]),
    `Shell facade member order changed:${JSON.stringify(Object.keys(shell))}`
  );
  assert(!('setPrimaryNavigationOpen' in shell), 'Shell exposed internal navigation API');
  assert(!('syncVisibleConversationFindHighlights' in shell), 'Shell exposed internal find API');
}

function checkShellFacadeDelegation() {
  const calls = [];
  const document = {
    documentElement: { classList: { toggle() {}, add() {} }, dataset: {}, style: {} },
    body: {
      dataset: {},
      classList: { toggle() {}, contains() { return false; } },
      setAttribute() {},
      removeAttribute() {}
    },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const window = {
    innerHeight: 1000,
    requestAnimationFrame(operation) { operation(); },
    setTimeout(operation) { operation(); },
    addEventListener() {}
  };
  const shellModule = loadRendererModule(
    repoRoot,
    'renderer/features/shell/index.ts',
    { document, window }
  );
  const shell = shellModule.createShellFeature(shellDependencies({
    mountChat: () => calls.push('mount-chat'),
    mountAgentic: () => calls.push('mount-agentic'),
    mountKnowledge: () => calls.push('mount-knowledge'),
    mountAdmin: () => calls.push('mount-admin')
  }));
  shell.mount();
  assert(
    JSON.stringify(calls) === JSON.stringify([
      'mount-chat', 'mount-agentic', 'mount-knowledge', 'mount-admin'
    ]),
    `Shell facade mount delegation changed:${JSON.stringify(calls)}`
  );
  assert(shell.conversationFindState('invalid').open === false, 'Shell find facade delegation changed');
  assert(shell.getTheme() === 'light', 'Shell default theme changed');
  assert(shell.applyTheme('dark', { persist: false }) === 'dark', 'Shell theme delegation changed');
  assert(shell.getTheme() === 'dark', 'Shell active theme did not update');
  shell.bindQuickViewEvents();
  shell.renderShutdownProgress({ phase: 'starting' });
}

async function main() {
  checkConversationFindConstruction();
  checkConversationFindBehavior();
  checkNavigationConstruction();
  await checkNavigationBehavior();
  await checkGitWorkspaces();
  await checkNextPaintFallback();
  checkShutdownConstruction();
  checkShutdownBehavior();
  checkEventsConstruction();
  checkEventGuardMutations();
  await checkEventsBehavior();
  checkShellFacadeConstruction();
  checkShellFacadeDelegation();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
