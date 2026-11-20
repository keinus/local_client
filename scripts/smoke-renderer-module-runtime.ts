/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

// Required behavior and capture phases are stable; unrelated listener order is not.
const knowledgeRequiredEvents = [
  ['view', 'cancel', true],
  ['window', 'app:navigate-back', null],
  ['window', 'popstate', null],
  ['window', 'keydown', true],
  ['view', 'scroll', { passive: true, capture: true }],
  ['view', 'pointerdown', null],
  ['window', 'pointermove', null],
  ['window', 'pointerup', null],
  ['window', 'pointercancel', null],
  ['window', 'blur', null],
  ['view', 'lostpointercapture', null],
  ['view', 'toggle', true],
  ['view', 'input', null],
  ['view', 'change', null],
  ['view', 'keydown', null],
  ['view', 'focusout', null],
  ['view', 'click', null],
  ['window', 'resize', null]
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertRequiredEventBindings(registrations, required, label) {
  const capture = (options) => options === true || options?.capture === true;
  for (const [target, type, options] of required) {
    assert(registrations.some(([actualTarget, actualType, actualOptions]) =>
      actualTarget === target && actualType === type
      && capture(actualOptions) === capture(options)
      && (options?.passive !== true || actualOptions?.passive === true)
    ), `${label} required event missing:${target}:${type}:${JSON.stringify(options)}`);
  }
}

function checkKnowledgeEventBinding(repoRoot) {
  const registrations = [];
  const resizeHost = {
    addEventListener(type, _listener, options = null) {
      registrations.push(['window', type, options]);
    }
  };
  const host = {
    ownerDocument: { defaultView: resizeHost },
    addEventListener(type, _listener, options = null) {
      registrations.push(['view', type, options]);
    }
  };
  const { bindKnowledgeEvents } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/events.ts'
  );

  assert(bindKnowledgeEvents({ host, state: {}, actions: {} }) === true, 'Knowledge first bind must initialize the host');
  const firstBindCount = registrations.length;
  assert(bindKnowledgeEvents({ host, state: {}, actions: {} }) === false, 'Knowledge second bind must be rejected');
  assert(registrations.length === firstBindCount, 'Knowledge listeners were registered twice');
  assertRequiredEventBindings(registrations, knowledgeRequiredEvents, 'Knowledge');
}

function checkAgenticEventBinding(repoRoot) {
  const registrations = [];
  const listeners = new Map();
  const calls = [];
  let activeElement = null;
  const menuItem = (name) => ({
    name,
    focus() {
      activeElement = this;
      calls.push(['menu-focus', name]);
    },
    closest(selector) {
      return selector === '[data-agentic-workspace-menu]' ? workspaceMenu : null;
    }
  });
  const menuItems = [menuItem('explorer'), menuItem('vscode'), menuItem('picker')];
  const workspaceMenu = {
    querySelectorAll(selector) {
      return selector === '[role="menuitem"]:not([disabled])' ? menuItems : [];
    }
  };
  const canvasMenuTrigger = {
    getAttribute(name) {
      return name === 'data-agentic-workspace-menu-toggle' ? 'canvas' : '';
    },
    focus() {
      activeElement = this;
      calls.push(['menu-trigger-focus', 'canvas']);
    }
  };
  const host = {
    addEventListener(type, listener, options = null) {
      registrations.push(['view', type, options]);
      listeners.set(type, listener);
    },
    querySelector(selector) {
      if (['[data-agentic-task-inbox]', '[data-agentic-work-inspector]'].includes(selector)) {
        const focusTarget = {
          getClientRects() { return [{}]; },
          focus() {
            activeElement = this;
            calls.push(['drawer-focus', selector]);
          }
        };
        return {
          getClientRects() { return [{}]; },
          querySelectorAll() { return [focusTarget]; },
          contains(element) { return element === focusTarget; }
        };
      }
      if (selector === '[data-agentic-workspace-menu="canvas"]') return workspaceMenu;
      if (selector === '[data-agentic-workspace-menu-toggle="canvas"]') return canvasMenuTrigger;
      return null;
    }
  };
  const actions = new Proxy({}, {
    get(_target, property) {
      if (property === 'handleApprovalClick') return (button) => calls.push(['approval', button.id]);
      if (property === 'startRun') return () => calls.push(['start']);
      if (property === 'recoverRun') return (id, mode) => calls.push(['recover', id, mode]);
      if (property === 'openConnectionSettings') return () => calls.push(['connection-settings']);
      if (property === 'handleLazyDetailsToggle') return () => calls.push(['toggle']);
      if (property === 'selectCenterView') return (viewName, focus) => calls.push(['center', viewName, focus]);
      if (property === 'render') return (options) => calls.push(['render', options]);
      if (property === 'searchHistory') return query => calls.push(['history-search', query]);
      if (property === 'resetOutputScrollState') return () => calls.push(['reset-output-scroll']);
      if (property === 'selectRun') return (runId) => calls.push(['select-run', runId]);
      return () => undefined;
    }
  });
  const centerTabs = [
    { getAttribute: () => 'conversation' },
    { getAttribute: () => 'changes' },
    { getAttribute: () => 'activity' }
  ];
  const { bindAgenticToggleEvent, bindAgenticEvents } = loadRendererModule(
    repoRoot,
    'renderer/features/agentic/events.ts',
    {
      document: {
        getElementById(id) {
          if (id === 'agenticTaskInboxToggle' || id === 'agenticInspectorToggle') {
            return { focus() { calls.push(['trigger-focus', id]); } };
          }
          return null;
        },
        querySelectorAll() { return centerTabs; },
        querySelector(selector) {
          if (selector === '[data-agentic-run-header]') {
            return { focus() { calls.push(['run-header-focus']); } };
          }
          return null;
        },
        get activeElement() { return activeElement; }
      },
      queueMicrotask(callback) { callback(); },
      window: {
        innerWidth: 720,
        addEventListener(type, _listener, options = null) {
          registrations.push(['window', type, options]);
        },
        requestAnimationFrame() { return 1; }
      }
    }
  );
  const state: any = {
    agenticTaskInboxOpen: false,
    agenticTaskSearchQuery: '',
    agenticWorkspaceMenuOpen: '',
    agenticSelectedRunId: '',
    agenticWorkInspectorOpen: false
  };
  const dependencies = {
    host,
    state,
    actions,
    attachmentFilesFromClipboard: () => []
  };
  bindAgenticToggleEvent(dependencies);
  bindAgenticEvents(dependencies);
  const firstBindCount = registrations.length;
  bindAgenticToggleEvent(dependencies);
  bindAgenticEvents(dependencies);
  assert(registrations.length === firstBindCount, 'Agentic listeners were registered twice');
  assertRequiredEventBindings(registrations, [
    ['view', 'toggle', true],
    ['view', 'click', null],
    ['view', 'input', null],
    ['view', 'change', null],
    ['view', 'keydown', true],
    ['view', 'paste', true],
    ['view', 'select', true],
    ['view', 'compositionstart', null],
    ['view', 'compositionend', null],
    ['window', 'resize', null]
  ], 'Agentic');

  const approvalButton = { id: 'approval-1' };
  listeners.get('click')({
    target: {
      closest(selector) {
        return selector === '[data-agentic-approval]' ? approvalButton : null;
      }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  listeners.get('keydown')({
    target: { id: 'agenticTaskPrompt' },
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    keyCode: 13,
    preventDefault() {}
  });
  const centerButton = {
    getAttribute(name) {
      return name === 'data-agentic-center-view' ? 'activity' : '';
    }
  };
  listeners.get('click')({
    target: {
      closest(selector) {
        return selector === '[data-agentic-center-view]' ? centerButton : null;
      }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  listeners.get('click')({
    target: {
      closest(selector) {
        return selector === '[data-agentic-recover-run]' ? { dataset: { agenticRecoverRun: 'failed-401', agenticRecoveryMode: 'retry' } } : null;
      }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  listeners.get('click')({
    target: { closest: selector => selector === '[data-agentic-connection-settings]' ? {} : null },
    preventDefault() {}
  });
  listeners.get('click')({
    target: {
      closest(selector) {
        return selector === '[data-agentic-task-inbox-toggle]' ? {} : null;
      }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  assert(state.agenticTaskInboxOpen === true && state.agenticWorkInspectorOpen === false, 'task inbox drawer state did not open exclusively');
  listeners.get('keydown')({
    target: {},
    key: 'Escape',
    preventDefault() {}
  });
  assert(state.agenticTaskInboxOpen === false && state.agenticWorkInspectorOpen === false, 'Escape did not close Agentic drawers');
  assert(
    JSON.stringify(calls) === JSON.stringify([
      ['approval', 'approval-1'],
      ['start'],
      ['center', 'activity', true],
      ['recover', 'failed-401', 'retry'],
      ['connection-settings'],
      ['render', { preserveMessages: true }],
      ['drawer-focus', '[data-agentic-task-inbox]'],
      ['render', { preserveMessages: true }],
      ['trigger-focus', 'agenticTaskInboxToggle']
    ]),
    `Agentic named action routing changed:${JSON.stringify(calls)}`
  );

  calls.length = 0;
  listeners.get('input')({
    target: {
      value: '관리자',
      matches(selector) { return selector === '[data-agentic-task-search]'; }
    }
  });
  assert(calls.some(([name, query]) => name === 'history-search' && query === '관리자'), 'history search input did not reach the project history');

  calls.length = 0;
  listeners.get('click')({
    target: {
      closest(selector) {
        return selector === '[data-agentic-workspace-menu-toggle]' ? canvasMenuTrigger : null;
      }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  assert(state.agenticWorkspaceMenuOpen === 'canvas', 'workspace menu did not open beside its trigger');
  assert(calls.some(([name, anchor]) => name === 'menu-focus' && anchor === 'explorer'), 'workspace menu did not focus its first enabled item');

  listeners.get('keydown')({
    target: menuItems[0],
    key: 'End',
    preventDefault() {}
  });
  assert(activeElement === menuItems[2], 'End did not focus the last workspace menu item');
  listeners.get('keydown')({
    target: menuItems[2],
    key: 'Escape',
    preventDefault() {},
    stopPropagation() {}
  });
  assert(state.agenticWorkspaceMenuOpen === '', 'Escape did not close the workspace menu');
  assert(activeElement === canvasMenuTrigger, 'Escape did not restore workspace menu trigger focus');

  calls.length = 0;
  state.agenticTaskInboxOpen = true;
  state.agenticTaskSearchQuery = '관리자';
  state.agenticWorkspaceMenuOpen = 'history';
  const runButton = {
    getAttribute(name) { return name === 'data-agentic-run-id' ? 'run-2' : ''; }
  };
  listeners.get('click')({
    target: {
      closest(selector) { return selector === '[data-agentic-run-id]' ? runButton : null; }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  assert(JSON.stringify(calls.filter(([name]) => name === 'select-run')) === JSON.stringify([['select-run', 'run-2']]),
    'history click must delegate the selected run exactly once to the workspace controller');
  assert(calls.some(([name]) => name === 'run-header-focus'), 'run selection did not move focus to the run header');

  state.agenticTaskInboxOpen = true;
  listeners.get('click')({
    target: {
      closest(selector) { return selector === '[data-agentic-history-close]' ? {} : null; }
    },
    preventDefault() {},
    stopPropagation() {}
  });
  assert(state.agenticTaskInboxOpen === false, 'history close button did not close the overlay');
}

function main() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-module-runtime-'));
  try {
    fs.mkdirSync(path.join(fixtureRoot, 'renderer'), { recursive: true });
    fs.writeFileSync(
      path.join(fixtureRoot, 'renderer', 'dependency.ts'),
      "function suffix(value: string) { return `${value}-dependency`; }\nmodule.exports = { suffix };\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(fixtureRoot, 'renderer', 'entry.ts'),
      "const { suffix } = require('./dependency');\nfunction readMarker() { return suffix(window.marker); }\nmodule.exports = { readMarker };\n",
      'utf8'
    );
    const entry = loadRendererModule(fixtureRoot, 'renderer/entry.ts', {
      window: { marker: 'browser' }
    });
    assert(entry.readMarker() === 'browser-dependency', 'bundled renderer module contract mismatch');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  checkKnowledgeEventBinding(repoRoot);
  checkAgenticEventBinding(repoRoot);
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
