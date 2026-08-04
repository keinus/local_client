# Renderer Phase 2 Shared and State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the approved renderer-wide Shared modules, the exact 198-property renderer state factory, and the model/job services from `renderer/app.ts` without changing any user-visible behavior, preload contract, render order, or timer ownership.

**Architecture:** `renderer/app.ts` remains the sole browser-IIFE composition root and imports declarations under their existing names. Stateless helpers move into focused CommonJS modules under `renderer/shared/`; `renderer/state.ts` creates a fresh state object from an injected initial Agentic thread ID; model and job factories receive state, preload accessors, and render/error callbacks explicitly. Four Node smoke suites bundle and execute the real renderer modules, while the existing AST and dependency gates prove exact ownership and prevent accidental free identifiers.

**Tech Stack:** Electron 41, TypeScript 5.9, CommonJS, esbuild, Node.js `vm`, browser DOM/File APIs, repository smoke scripts, PowerShell verification commands.

## Global Constraints

- Preserve all user-visible behavior and UI.
- Preserve DOM IDs, selectors, generated markup order, strings, CSS hooks, focus behavior, accessibility attributes, state defaults, and mutation order.
- Preserve preload API names, payloads, call order, optional API checks, error propagation, and existing `try/catch/finally` boundaries.
- Preserve stream ownership, animation-frame behavior, scroll restoration, timers, bootstrap order, and the 2,500 ms jobs poll interval.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS browser IIFE output.
- Add no dependency, framework, state library, generic registry, event bus, service locator, or global Context object.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, provider, or main-process behavior.
- Do not move feature presentation, controller, event binding, or feature-only policy in Phase 2.
- Shared modules may import Shared modules only. They may not import `app.ts`, `state.ts`, a feature, or `src/*`.
- `renderer/state.ts` may import Shared helpers, but this plan injects `initialAgenticThreadId` so construction has no storage or feature side effect.
- Preserve UTF-8 Korean source text and the repository's CommonJS, two-space, semicolon, and single-quote TypeScript style.
- Do not edit generated `build/`, `dist/`, or `output/` artifacts directly.
- Do not push, version-bump, package, or release as part of this phase.
- Every production change starts with a failing behavioral or ownership smoke, ends with the targeted build/architecture checks passing, and is committed separately.
- The superseded `docs/superpowers/plans/2026-08-03-renderer-app-leaf-first-refactor.md` must not be executed.

## Locked File Map

| File | Responsibility |
|---|---|
| `scripts/renderer-module-runtime.ts` | Bundle one real renderer CommonJS module and execute it in an isolated `vm` context with supplied browser globals. |
| `scripts/smoke-renderer-module-runtime.ts` | Contract-test the renderer module runtime itself. |
| `scripts/smoke-renderer-shared.ts` | Literal behavioral contracts for format, conversation text, DOM, citations, Agentic event semantics, and attachments. |
| `scripts/fixtures/renderer-state-defaults.ts` | Hand-reviewed deterministic 198-property state baseline. |
| `scripts/smoke-renderer-state.ts` | Exact state defaults, injected ID, construction silence, and fresh nested value contracts. |
| `scripts/smoke-renderer-services.ts` | Model/job preload payload, mutation, fallback, callback-order, error, and construction-silence contracts. |
| `renderer/shared/format.ts` | Policy-free escaping, cloning, formatting, parsing, date, and delimited-value helpers. |
| `renderer/shared/conversation-text.ts` | Conversation compaction, chunk joining, display normalization, and clipping. |
| `renderer/shared/storage.ts` | Current/legacy local-storage keys and best-effort preference compatibility. |
| `renderer/state.ts` | `createConversationFindState()` and `createRendererState({ initialAgenticThreadId })`. |
| `renderer/shared/dom.ts` | Policy-free element assignment, notice, focus, and scrolling primitives. |
| `renderer/shared/citations.ts` | Citation ID recognition and citation-map construction. |
| `renderer/shared/agentic-events.ts` | Stateless Agentic event error, retention, merge, fingerprint, approval, and transcript predicates. |
| `renderer/shared/attachments.ts` | Stateless attachment constants, MIME/file/clipboard transforms, image preparation, metadata, and text prompt serialization. |
| `renderer/shared/models.ts` | Explicit state-backed model catalog service. |
| `renderer/shared/jobs.ts` | Explicit state-backed job refresh/cancellation service. |
| `renderer/app.ts` | Sole composition root plus all feature presentation, policy, event binding, bootstrap, stream, and timer ownership. |

## Locked Production Interfaces

`renderer/state.ts` exports:

```ts
module.exports = {
  createConversationFindState,
  createRendererState
};
```

`renderer/shared/models.ts` exports only its factory:

```ts
module.exports = { createModelService };
```

The returned model service has these members:

```ts
{
  fallbackModelId,
  fallbackModelRecord,
  availableModelRecords,
  availableAdminModelRecords,
  normalizeStoredModelMeta,
  findModelRecord,
  findAdminModelRecord,
  agenticCapableModelRecords,
  defaultAgenticModelId,
  refreshRuntimeModels,
  refreshAdminModelCatalog
}
```

`renderer/shared/jobs.ts` exports only `createJobService`; the returned service has `refreshJobs` and `cancelSelectedJob`.

---

### Task 1: Add a real renderer-module behavior-test runtime

**Files:**
- Create: `scripts/renderer-module-runtime.ts`
- Create: `scripts/smoke-renderer-module-runtime.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces: `loadRendererModule(repoRoot: string, relativePath: string, globals?: object): any`.
- Produces: `npm.cmd run smoke:renderer-module-runtime`.
- The helper compiles in memory and never writes generated renderer fixtures into the repository.

- [ ] **Step 1: Write the failing runtime contract**

Create `scripts/smoke-renderer-module-runtime.ts` with a temporary TypeScript module pair. The test proves relative imports, TypeScript syntax, supplied browser globals, and CommonJS exports all work:

```ts
/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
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
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
```

- [ ] **Step 2: Register the command and verify RED**

Add to `package.json`:

```json
"smoke:renderer-module-runtime": "npm run build:node && node build/scripts/smoke-renderer-module-runtime.js"
```

Insert after `nodeScript('smoke-renderer-architecture')` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-renderer-module-runtime'),
```

Run: `npm.cmd run smoke:renderer-module-runtime`

Expected: FAIL with `Cannot find module './renderer-module-runtime'`.

- [ ] **Step 3: Implement the isolated in-memory runtime**

Create `scripts/renderer-module-runtime.ts`:

```ts
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadRendererModule(repoRoot, relativePath, globals = {}) {
  const result = esbuild.buildSync({
    absWorkingDir: repoRoot,
    entryPoints: [relativePath],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    write: false,
    logLevel: 'silent'
  });
  const output = result.outputFiles?.[0]?.text || '';
  if (!output) throw new Error(`renderer_module_output_missing:${relativePath}`);
  const moduleRecord = { exports: {} };
  const context = {
    module: moduleRecord,
    exports: moduleRecord.exports,
    require,
    __filename: path.join(repoRoot, relativePath),
    __dirname: path.dirname(path.join(repoRoot, relativePath)),
    console,
    Buffer,
    TextDecoder,
    TextEncoder,
    ArrayBuffer,
    Uint8Array,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...globals
  };
  vm.runInNewContext(output, context, { filename: relativePath });
  return moduleRecord.exports;
}

module.exports = { loadRendererModule };
```

- [ ] **Step 4: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-architecture
git diff --check
```

Expected: both smokes print `{"ok":true}` and `git diff --check` is silent.

Commit:

```powershell
git add -- scripts/renderer-module-runtime.ts scripts/smoke-renderer-module-runtime.ts scripts/smoke-all.ts package.json
git commit -m "test(renderer): add module behavior runtime"
```

### Task 2: Extract format and conversation-text primitives

**Files:**
- Create: `renderer/shared/format.ts`
- Create: `renderer/shared/conversation-text.ts`
- Create: `scripts/smoke-renderer-shared.ts`
- Modify: `renderer/app.ts` at the current declarations `esc` through `serializeDelimitedValues`, `compactConversationText` through `clipConversationText`, and the top-level imports
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `loadRendererModule()` from Task 1.
- Produces the exact `format.ts` and `conversation-text.ts` exports listed below.
- `conversation-text.ts` has no imports; `format.ts` has no imports.

- [ ] **Step 1: Write literal format and text behavior contracts**

Create `scripts/smoke-renderer-shared.ts`. Its first version loads the two not-yet-created modules and asserts hand-derived values:

```ts
/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertJson(actual, expected, message) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}: ${JSON.stringify(actual)}`);
}

async function main() {
  const format = loadRendererModule(repoRoot, 'renderer/shared/format.ts');
  const text = loadRendererModule(repoRoot, 'renderer/shared/conversation-text.ts');

  assert(format.esc(`&<>"'`) === '&amp;&lt;&gt;&quot;&#39;', 'HTML escaping changed');
  assert(format.escAttr('`') === '&#96;', 'attribute escaping changed');
  const original = { nested: { value: 1 } };
  const cloned = format.deepClone(original);
  cloned.nested.value = 2;
  assert(original.nested.value === 1, 'deep clone retained a nested reference');
  assert(format.formatNumber(Number.NaN) === '-', 'non-finite number fallback changed');
  assert(format.formatCharsCompact(1500) === '1.5k chars', 'character compaction changed');
  assert(format.formatBytesCompact(1536) === '1.5 KB', 'byte compaction changed');
  assert(format.isoToMs('not-a-date') === 0, 'invalid ISO fallback changed');
  assert(format.safeDateLabel('not-a-date') === '-', 'safe date fallback changed');
  assertJson(format.parseStructuredText('```json\n{"ok":true}\n```'), { ok: true, value: { ok: true } }, 'fenced JSON parsing changed');
  assertJson(format.parseStructuredText('not-json'), { ok: false, value: null }, 'non-JSON parse fallback changed');
  assertJson(format.parseDelimitedValues(' a, b\na,a ', 2), ['a', 'b'], 'delimited value order/dedup changed');
  assert(format.serializeDelimitedValues(['a', 'a', 'b'], 32) === 'a, b', 'delimited serialization changed');
  assert(format.compactJsonPreview({ value: '1234567890' }, 24).endsWith('... truncated ...'), 'JSON preview clipping changed');

  assert(text.compactConversationText('  alpha\n beta  ') === 'alpha beta', 'conversation compaction changed');
  assert(text.appendReadableTextChunk('alpha', 'beta') === 'alphabeta', 'ASCII stream chunk joining changed');
  assert(text.appendReadableTextChunk('안녕', 'world') === '안녕 world', 'mixed stream chunk joining changed');
  assert(text.appendAgenticReasoningChunk('한국', '어') === '한국어', 'Korean reasoning chunk joining changed');
  assert(text.normalizeAgenticAssistantDisplayText('\n\nanswer  \n\n\n') === 'answer\n\n', 'assistant display normalization changed');
  assert(text.clipConversationText('alpha beta gamma', 11) === 'alpha beta…', 'conversation clipping changed');
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
```

- [ ] **Step 2: Register the suite and verify RED**

Add:

```json
"smoke:renderer-shared": "npm run build:node && node build/scripts/smoke-renderer-shared.js"
```

Insert after `nodeScript('smoke-renderer-module-runtime')` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-renderer-shared'),
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/format.ts` does not exist.

- [ ] **Step 3: Create `format.ts` from the audited declaration set**

Move these existing bodies without altering their branches or strings: `esc`, `deepClone`, `formatTime`, `formatNumber`, `formatCharsCompact`, `formatBytesCompact`, `parseStructuredText`, `compactJsonPreview`, `parseTags`, `parseDelimitedValues`, `serializeDelimitedValues`, `isoToMs`, `safeDateLabel`, and `escAttr`. Keep `parseTags()` calling the local `parseDelimitedValues()`, `safeDateLabel()` calling local `formatTime()`/`isoToMs()`, and `escAttr()` calling local `esc()`.

End `renderer/shared/format.ts` with this exact API:

```ts
module.exports = {
  esc,
  escAttr,
  deepClone,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  isoToMs,
  safeDateLabel,
  parseStructuredText,
  compactJsonPreview,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues
};
```

- [ ] **Step 4: Create `conversation-text.ts` from the audited declaration set**

Move the five existing bodies without behavioral edits and export exactly:

```ts
module.exports = {
  compactConversationText,
  appendReadableTextChunk,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  clipConversationText
};
```

- [ ] **Step 5: Wire the composition root and delete duplicate bodies**

Add these destructuring imports near the existing top-level `require` declarations in `renderer/app.ts`:

```ts
const {
  esc,
  escAttr,
  deepClone,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  isoToMs,
  safeDateLabel,
  parseStructuredText,
  compactJsonPreview,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues
} = require('./shared/format');
const {
  compactConversationText,
  appendReadableTextChunk,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  clipConversationText
} = require('./shared/conversation-text');
```

Delete only the moved declarations from `app.ts`; do not move `wikiStatCount`, `structuredSummary`, Chat history compaction, or Agentic transcript presentation.

- [ ] **Step 6: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Expected: every command succeeds; the renderer browser IIFE still builds from `renderer/app.ts` only.

Commit:

```powershell
git add -- renderer/shared/format.ts renderer/shared/conversation-text.ts renderer/app.ts scripts/smoke-renderer-shared.ts scripts/smoke-all.ts package.json
git commit -m "refactor(renderer): extract shared text primitives"
```

### Task 3: Extract storage compatibility and the exact renderer state factory

**Files:**
- Create: `renderer/shared/storage.ts`
- Create: `renderer/state.ts`
- Create: `scripts/fixtures/renderer-state-defaults.ts`
- Create: `scripts/smoke-renderer-state.ts`
- Modify: `renderer/app.ts` at storage constants/functions and the `state` initializer
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces the eight concrete current/legacy storage key constants and seven storage functions from the approved spec.
- Produces `createConversationFindState()` and `createRendererState({ initialAgenticThreadId })`.
- Produces `npm.cmd run smoke:renderer-state`.
- State construction performs no storage read, DOM access, preload call, callback, render, or timer registration.

- [ ] **Step 1: Extend Shared smoke with storage migration contracts**

Add an in-memory `localStorage` and these assertions to `scripts/smoke-renderer-shared.ts` before its success output:

```ts
  const values = new Map();
  const localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); }
  };
  const storage = loadRendererModule(repoRoot, 'renderer/shared/storage.ts', {
    window: { localStorage }
  });
  values.set(storage.LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY, ' legacy-thread ');
  assert(storage.loadStoredAgenticThreadId() === 'legacy-thread', 'legacy Agentic thread read changed');
  assert(values.get(storage.LAST_AGENTIC_THREAD_STORAGE_KEY) === 'legacy-thread', 'legacy Agentic thread migration changed');
  storage.saveStoredAgenticWorkspaceId(' workspace-1 ');
  assert(values.get(storage.LAST_AGENTIC_WORKSPACE_STORAGE_KEY) === 'workspace-1', 'current workspace write changed');
  assert(values.get(storage.LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY) === 'workspace-1', 'legacy workspace mirror changed');
  storage.saveStoredAgenticWorkspaceId('');
  assert(!values.has(storage.LAST_AGENTIC_WORKSPACE_STORAGE_KEY), 'current workspace clear changed');
  assert(!values.has(storage.LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY), 'legacy workspace clear changed');
  const throwingStorage = loadRendererModule(repoRoot, 'renderer/shared/storage.ts', {
    window: {
      localStorage: {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('blocked'); },
        removeItem() { throw new Error('blocked'); }
      }
    }
  });
  assert(throwingStorage.loadStoredAgenticThreadId() === '', 'best-effort storage read changed');
  throwingStorage.saveStoredAgenticThreadId('ignored');
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/storage.ts` does not exist.

- [ ] **Step 2: Extract `storage.ts` and wire it into `app.ts`**

Move the two private prefixes, the eight concrete current/legacy key constants, and the seven approved storage functions. Export the concrete keys and functions exactly:

```ts
module.exports = {
  LAST_ACTIVE_THREAD_STORAGE_KEY,
  LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LAST_AGENTIC_THREAD_STORAGE_KEY,
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  readStoragePreference,
  writeStoragePreference,
  saveStoredActiveThreadId,
  saveStoredAgenticThreadId,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticThreadId,
  loadStoredAgenticWorkspaceId
};
```

Import the same names in `app.ts`. Keep `persistActiveThreadId()` in `app.ts` because it calls preload and mutates Chat history metadata. Run `npm.cmd run smoke:renderer-shared`; it must now pass.

- [ ] **Step 3: Create the independent 198-property baseline fixture**

Create `scripts/fixtures/renderer-state-defaults.ts` as a literal CommonJS object copied from the pre-extraction `state` initializer. Preserve all 198 property names, order, primitive values, empty arrays, empty objects, `null`s, and nested `agenticContextPanels`. Replace only:

```ts
agenticThreadId: 'agentic-fixed'
```

Represent the two computed conversation-find values as literal objects, each with:

```ts
{
  open: false,
  query: '',
  activeIndex: 0,
  matchCount: 0,
  returnFocusId: ''
}
```

Export the literal with `module.exports = stateDefaults;`. Do not import production state code or call a production helper from the fixture.

- [ ] **Step 4: Write the failing state contract**

Create `scripts/smoke-renderer-state.ts`:

```ts
/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');
const stateDefaults = require('./fixtures/renderer-state-defaults');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  let sideEffects = 0;
  const { createRendererState } = loadRendererModule(repoRoot, 'renderer/state.ts', {
    window: new Proxy({}, { get() { sideEffects += 1; return undefined; } }),
    document: new Proxy({}, { get() { sideEffects += 1; return undefined; } })
  });
  const first = createRendererState({ initialAgenticThreadId: ' agentic-fixed ' });
  assert(Object.keys(first).length === 198, `state property count changed: ${Object.keys(first).length}`);
  assert(JSON.stringify(first) === JSON.stringify(stateDefaults), 'state defaults or property order changed');
  assert(first.agenticThreadId === 'agentic-fixed', 'injected Agentic thread ID normalization changed');
  assert(sideEffects === 0, `state construction touched browser globals ${sideEffects} times`);

  first.messages.push({ role: 'user' });
  first.agenticContextPanels.git = true;
  first.conversationFind.workspace.query = 'mutated';
  first.wikiTreeChildrenByPath.root = [];
  const second = createRendererState({ initialAgenticThreadId: 'agentic-fixed' });
  assert(second.messages.length === 0, 'message arrays are shared across state instances');
  assert(second.agenticContextPanels.git === false, 'nested panel state is shared');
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
```

Register:

```json
"smoke:renderer-state": "npm run build:node && node build/scripts/smoke-renderer-state.js"
```

Insert after `nodeScript('smoke-renderer-shared')` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-renderer-state'),
```

Run: `npm.cmd run smoke:renderer-state`

Expected: FAIL because `renderer/state.ts` does not exist.

- [ ] **Step 5: Implement `state.ts` and compose it exactly once**

Move `createConversationFindState()` to `renderer/state.ts`. Wrap the original object initializer in:

```ts
function createRendererState(options: any = {}) {
  const initialAgenticThreadId = String(options.initialAgenticThreadId || '').trim();
  return {
```

Keep the complete original object body immediately after that opening. Replace the original `agenticThreadId` expression with `agenticThreadId: initialAgenticThreadId`, then replace the original object's final `};` with:

```ts
  };
}
```

The returned object must contain `agenticThreadId: initialAgenticThreadId`; retain both `createConversationFindState()` calls so each invocation gets fresh find-state objects. The committed file contains the complete original initializer with no elision.

In `renderer/app.ts`, replace the object with:

```ts
const { createRendererState } = require('./state');

const state = createRendererState({
  initialAgenticThreadId: loadStoredAgenticThreadId() || createNewAgenticThreadId()
});
```

Keep this construction at the same bootstrap location, after `createNewAgenticThreadId` and storage functions are available through function hoisting/imports and before any state consumer runs.

- [ ] **Step 6: Retarget the Agentic state ownership contract**

In `scripts/smoke-agentic-entry-contract.ts`, replace `'state'` in the declaration list with `'createRendererState'`. Keep all existing regex assertions for `agenticWorkspaceId`, `agenticRuns`, `agenticRunEvents`, and other Agentic defaults; they must now inspect the owning factory instead of the composition-root variable declaration.

- [ ] **Step 7: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:conversation-find
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Expected: all checks pass and the state smoke reports `properties:198`.

Commit:

```powershell
git add -- renderer/shared/storage.ts renderer/state.ts renderer/app.ts scripts/fixtures/renderer-state-defaults.ts scripts/smoke-renderer-state.ts scripts/smoke-renderer-shared.ts scripts/smoke-agentic-entry-contract.ts scripts/smoke-all.ts package.json
git commit -m "refactor(renderer): extract storage and state"
```

### Task 4: Extract policy-free DOM primitives

**Files:**
- Create: `renderer/shared/dom.ts`
- Modify: `renderer/app.ts` at `setInfo`, `setValue`, `setChecked`, `setNotice`, focus, and scroll helper declarations
- Modify: `scripts/smoke-renderer-shared.ts`

**Interfaces:**
- Produces exactly `setInfo`, `setValue`, `setChecked`, `setNotice`, `focusElementWithoutScroll`, `scrollScrollableToBottom`, `scrollMaxTop`, `elementHasVerticalScroll`, `elementAllowsVerticalScroll`, `scrollDistanceFromBottom`, `shouldKeepScrollAtBottom`, and `restoreScrollablePosition`.
- Feature-target wrappers remain in `app.ts`.

- [ ] **Step 1: Add failing DOM side-effect contracts**

Add a small controlled DOM fixture to `scripts/smoke-renderer-shared.ts`:

```ts
  const noticePanel = { hidden: true, classList: { hidden: true, toggle(_name, force) { this.hidden = force; } } };
  const elements = {
    info: { textContent: '' },
    value: { value: '' },
    checked: { checked: false },
    ingestResultNotice: {
      textContent: '',
      className: '',
      closest() { return noticePanel; }
    }
  };
  let activeElement = null;
  const document = {
    getElementById(id) { return elements[id] || null; },
    get activeElement() { return activeElement; }
  };
  const dom = loadRendererModule(repoRoot, 'renderer/shared/dom.ts', {
    document,
    window: { getComputedStyle: (el) => el.computedStyle }
  });
  dom.setInfo('info', { ok: true });
  dom.setValue('value', 42);
  dom.setChecked('checked', 1);
  dom.setNotice('ingestResultNotice', '완료', 'good');
  assert(elements.info.textContent === '{\n  "ok": true\n}', 'info JSON rendering changed');
  assert(elements.value.value === '42', 'element value assignment changed');
  assert(elements.checked.checked === true, 'checkbox assignment changed');
  assert(elements.ingestResultNotice.className === 'notice good', 'notice class changed');
  assert(noticePanel.hidden === false && noticePanel.classList.hidden === false, 'ingest notice panel visibility changed');

  const focusable = { disabled: false, focus() { activeElement = this; } };
  assert(dom.focusElementWithoutScroll(focusable) === true, 'focus-without-scroll result changed');
  const scrollBox = { scrollHeight: 200, clientHeight: 50, scrollTop: 145, computedStyle: { overflowY: 'auto' } };
  assert(dom.scrollMaxTop(scrollBox) === 150, 'scroll max changed');
  assert(dom.scrollDistanceFromBottom(scrollBox) === 5, 'scroll distance changed');
  assert(dom.shouldKeepScrollAtBottom(scrollBox, 8) === true, 'bottom pin threshold changed');
  assert(dom.elementHasVerticalScroll(scrollBox) === true, 'vertical scroll detection changed');
  assert(dom.elementAllowsVerticalScroll(scrollBox) === true, 'overflow policy detection changed');
  dom.restoreScrollablePosition(scrollBox, 999);
  assert(scrollBox.scrollTop === 150, 'scroll restoration clamp changed');
  const fallbackScrollBox = { scrollHeight: 90, scrollTop: 0, scrollTo() { throw new Error('unsupported'); } };
  dom.scrollScrollableToBottom(fallbackScrollBox);
  assert(fallbackScrollBox.scrollTop === 90, 'scroll-to-bottom fallback changed');
  dom.setNotice('ingestResultNotice', '', 'neutral');
  assert(noticePanel.hidden === true && noticePanel.classList.hidden === true, 'empty ingest notice panel visibility changed');
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/dom.ts` does not exist.

- [ ] **Step 2: Move the audited DOM bodies and export them**

Move the twelve listed declarations without changing their fallback branches. Preserve `setNotice()`'s special `ingestResultNotice` panel hide/class toggle behavior and the `focus({ preventScroll: true })` fallback call.

End the module with:

```ts
module.exports = {
  setInfo,
  setValue,
  setChecked,
  setNotice,
  focusElementWithoutScroll,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  scrollDistanceFromBottom,
  shouldKeepScrollAtBottom,
  restoreScrollablePosition
};
```

Import those names in `renderer/app.ts` and delete their original bodies. Keep `showChatNotice`, `showIngestNotice`, `showAdminNotice`, `showRendererBootstrapWarning`, `workspaceChatScrollElement`, `markWorkspaceChatProgrammaticScroll`, and all stateful scroll wrappers in `app.ts`.

- [ ] **Step 3: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:conversation-find
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/shared/dom.ts renderer/app.ts scripts/smoke-renderer-shared.ts
git commit -m "refactor(renderer): extract DOM primitives"
```

### Task 5: Extract citations and dependency-audited Agentic event semantics

**Files:**
- Create: `renderer/shared/citations.ts`
- Create: `renderer/shared/agentic-events.ts`
- Modify: `renderer/app.ts` at citation and Agentic event value declarations
- Modify: `scripts/smoke-renderer-shared.ts`

**Interfaces:**
- `citations.ts` exports the five approved citation functions.
- `agentic-events.ts` imports only `appendAgenticReasoningChunk` from `./conversation-text` and exports the seventeen approved event-value functions.
- Labels, summaries, HTML, transcript groups, state mutation, and live DOM patching remain in `app.ts`.

- [ ] **Step 1: Add failing citation contracts**

Add to `scripts/smoke-renderer-shared.ts`:

```ts
  const citations = loadRendererModule(repoRoot, 'renderer/shared/citations.ts');
  assert(citations.normalizeRagCitationId(' d007 ') === 'D7', 'citation ID normalization changed');
  assert(citations.normalizeRagCitationId('doc7') === '', 'invalid citation acceptance changed');
  assert(citations.wikiPathFromCitation({ source_uri: 'wiki:guide/setup', section_path: 'ignored' }) === 'guide/setup', 'wiki source URI parsing changed');
  assert(citations.wikiPathFromCitation({ section_path: 'fallback/path' }) === 'fallback/path', 'citation section fallback changed');
  const citationMap = citations.buildRagCitationMap({
    included_hits: [
      { citation_id: 'D1', source_uri: 'wiki:a', title: 'A' },
      { citation_id: 'D2', source_uri: 'wiki:b', title: 'B' }
    ]
  }, 'used [D2] only');
  assertJson(Object.keys(citationMap), ['D2'], 'unused RAG citations are no longer filtered');
  assertJson(Object.keys(citations.buildMarkdownCitationMap(
    'one [D3, D1] [[guide/setup|Setup]] L2-4\nnext 【D2】 [[guide/next]]'
  )), ['D3', 'D1', 'D2'], 'markdown citation order changed');
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/citations.ts` does not exist.

- [ ] **Step 2: Extract citation value semantics**

Move `normalizeRagCitationId`, `usedRagCitationIds`, `wikiPathFromCitation`, `buildRagCitationMap`, and `buildMarkdownCitationMap` together so private dependencies stay local. Export only the approved five public names:

```ts
module.exports = {
  normalizeRagCitationId,
  usedRagCitationIds,
  wikiPathFromCitation,
  buildRagCitationMap,
  buildMarkdownCitationMap
};
```

Import them under the same names in `app.ts`. Keep citation modal rendering, document opening, RAG trace presentation, and Knowledge navigation local.

- [ ] **Step 3: Add failing Agentic event value contracts**

Add to the same smoke:

```ts
  const events = loadRendererModule(repoRoot, 'renderer/shared/agentic-events.ts');
  assert(events.agenticEventErrorMessage({ type: 'runtime_error', output: { message: 'broken' } }) === 'broken', 'nested Agentic error extraction changed');
  assert(events.agenticEventRequiresApproval({ type: 'tool_result', output: { approval_required: true } }) === true, 'approval predicate changed');
  assert(events.agenticEventNeedsTranscriptRender('tool_result') === true, 'transcript render predicate changed');
  assert(events.agenticEventCanPatchLiveTranscript('reasoning_delta') === true, 'live patch predicate changed');
  assert(events.agenticEventCanPatchLiveTranscript('tool_result') === false, 'non-delta live patch predicate changed');
  const mergedDelta = events.mergeAgenticFinalEventList([
    { type: 'reasoning_delta', step: 1, delta: '한국' },
    { type: 'reasoning_delta', step: 1, delta: '어' }
  ]);
  assert(mergedDelta.length === 1, 'mergeable reasoning deltas no longer fold');
  assert(mergedDelta[0].reasoning === '한국어', 'reasoning delta content changed');
  const preserved = events.mergeAgenticEventListsPreservingLocal(
    [{ type: 'stream_error', message: 'local-only' }],
    [{ type: 'run_completed', message: 'remote' }]
  );
  assert(preserved.some((row) => row.message === 'local-only'), 'local terminal event was dropped');
  assert(preserved.some((row) => row.message === 'remote'), 'remote event was dropped');
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/agentic-events.ts` does not exist.

- [ ] **Step 4: Move the complete Agentic event dependency cluster**

Move these exact declarations: `agenticEventErrorMessage`, `agenticMergeableDeltaEvent`, `agenticAlwaysRetainEvent`, `trimAgenticEventRows`, `agenticDeltaMergeKey`, `mergeAgenticRunEventList`, `mergeAgenticFinalEventList`, `agenticEventFingerprint`, `agenticTerminalErrorMergeKey`, `canonicalAgenticEventList`, `agenticTextDeltaEvent`, `agenticTextDeltaValue`, `mergeAgenticTextDeltaSnapshots`, `mergeAgenticEventListsPreservingLocal`, `agenticEventNeedsTranscriptRender`, `agenticEventCanPatchLiveTranscript`, and `agenticEventRequiresApproval`.

Import the only cross-module dependency explicitly:

```ts
const { appendAgenticReasoningChunk } = require('./conversation-text');
```

Export all moved declarations under their existing names:

```ts
module.exports = {
  agenticEventErrorMessage,
  agenticMergeableDeltaEvent,
  agenticAlwaysRetainEvent,
  trimAgenticEventRows,
  agenticDeltaMergeKey,
  mergeAgenticRunEventList,
  mergeAgenticFinalEventList,
  agenticEventFingerprint,
  agenticTerminalErrorMergeKey,
  canonicalAgenticEventList,
  agenticTextDeltaEvent,
  agenticTextDeltaValue,
  mergeAgenticTextDeltaSnapshots,
  mergeAgenticEventListsPreservingLocal,
  agenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript,
  agenticEventRequiresApproval
};
```

Before deleting each body from `app.ts`, run the AST unresolved-identifier check; if a moved function references another lexical helper, move that private helper into `agentic-events.ts` rather than leaving a free identifier. Do not move `agenticEventLabel`, `agenticEventSummary`, transcript HTML/group builders, live transcript patchers, or state mutation.

- [ ] **Step 5: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-ui-encoding
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/shared/citations.ts renderer/shared/agentic-events.ts renderer/app.ts scripts/smoke-renderer-shared.ts
git commit -m "refactor(renderer): extract citation and event semantics"
```

### Task 6: Extract shared attachment file/value operations

**Files:**
- Create: `renderer/shared/attachments.ts`
- Modify: `renderer/app.ts` at attachment constants and approved file/value declarations
- Modify: `scripts/smoke-renderer-shared.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts` only if an exact owner path must be added while preserving every existing assertion

**Interfaces:**
- Produces the image/text constants, accepted file types, preparation functions, metadata functions, duplicate/file keys, clipboard normalization, and prompt serialization listed in this task.
- The module has no state, preload, notice, or feature-render dependency.
- `BYTES_PER_MB` is exported because non-attachment renderer policy still consumes the same constant.

- [ ] **Step 1: Add failing pure attachment contracts**

Add to `scripts/smoke-renderer-shared.ts`:

```ts
  const attachments = loadRendererModule(repoRoot, 'renderer/shared/attachments.ts', {
    document: { createElement() { throw new Error('canvas should not be used by pure cases'); } },
    window: {},
    File: class File {},
    FileReader: class FileReader {},
    Image: class Image {}
  });
  assert(attachments.normalizeChatImageMime('IMAGE/JPG') === 'image/jpeg', 'image MIME alias changed');
  assert(attachments.normalizeChatTextMime('', 'Dockerfile') === 'text/plain', 'known text filename recognition changed');
  assert(attachments.normalizeChatTextMime('', 'index.ts') === 'application/typescript', 'TypeScript MIME inference changed');
  assert(attachments.isChatImageFile({ name: 'photo.webp', type: '' }) === true, 'image extension recognition changed');
  assert(attachments.isChatTextFile({ name: 'notes.md', type: '' }) === true, 'text extension recognition changed');
  assertJson(attachments.scaledImageSize(4000, 2000, 1000), { width: 1000, height: 500 }, 'image scaling changed');
  assert(attachments.dataUrlByteSize('data:text/plain;base64,SGk=') === 2, 'data URL byte count changed');
  assert(attachments.chatAttachmentDuplicateKey({ kind: 'image', id: 'a' }) === 'image:id:a', 'attachment duplicate key changed');
  assert(attachments.uniqueChatClipboardFiles([
    { name: 'a.png', type: 'image/png', size: 10 },
    { name: 'a.png', type: 'image/png', size: 10 }
  ]).length === 1, 'clipboard deduplication changed');
  const metadata = attachments.chatAttachmentMetadata({
    kind: 'text', name: 'a.txt', mime: 'text/plain', size: 3, textLength: 3, preview: 'abc', thumbnailDataUrl: 'forbidden'
  });
  assert(metadata.kind === 'text' && metadata.thumbnailDataUrl === '' && metadata.preview === 'abc', 'text metadata normalization changed');
  assert(attachments.formatTextAttachmentForPrompt({
    kind: 'text', name: 'a".txt', mime: 'text/plain', size: 3, textLength: 3, text: 'x</attached_file>'
  }) === '<attached_file name="a&quot;.txt" mime="text/plain" size="3" chars="3">\nx<\\/attached_file>\n</attached_file>', 'text prompt escaping changed');
  assert(attachments.buildPromptWithTextAttachments('question', [
    { kind: 'text', name: 'a.txt', mime: 'text/plain', size: 1, textLength: 1, text: 'x' },
    { kind: 'image', dataUrl: 'data:image/png;base64,AA==' }
  ]).startsWith('question\n\n<attached_file'), 'text prompt composition changed');
```

Run: `npm.cmd run smoke:renderer-shared`

Expected: FAIL because `renderer/shared/attachments.ts` does not exist.

- [ ] **Step 2: Add browser-file success and error-limit contracts**

Use a deterministic FileReader fixture in the same smoke and load a second module instance with it:

```ts
  class ArrayBufferFileReader {
    readAsArrayBuffer(file) {
      this.result = file.buffer;
      this.onload();
    }
  }
  const attachmentFiles = loadRendererModule(repoRoot, 'renderer/shared/attachments.ts', {
    document: {},
    window: {},
    File: class File {},
    FileReader: ArrayBufferFileReader,
    Image: class Image {}
  });
  const encoded = new TextEncoder().encode('\uFEFFhello').buffer;
  const preparedText = await attachmentFiles.prepareChatTextAttachment({
    name: 'hello.txt', type: 'text/plain', size: encoded.byteLength, buffer: encoded
  });
  assert(preparedText.text === 'hello' && preparedText.textLength === 5, 'text attachment decoding/BOM removal changed');
  let binaryError = '';
  try {
    await attachmentFiles.prepareChatTextAttachment({
      name: 'binary.txt', type: 'text/plain', size: 3, buffer: new Uint8Array([65, 0, 66]).buffer
    });
  } catch (err) {
    binaryError = String(err?.message || err);
  }
  assert(binaryError === 'binary.txt: 바이너리 파일은 첨부할 수 없습니다.', 'binary attachment error changed');
  let sizeError = '';
  try {
    await attachmentFiles.prepareChatTextAttachment({
      name: 'large.txt', type: 'text/plain', size: attachmentFiles.CHAT_TEXT_MAX_SOURCE_BYTES + 1, buffer: new ArrayBuffer(0)
    });
  } catch (err) {
    sizeError = String(err?.message || err);
  }
  assert(sizeError === 'large.txt: 1MB 이하 텍스트 파일만 첨부할 수 있습니다.', 'text attachment size error changed');
  let imageSizeError = '';
  try {
    await attachmentFiles.prepareChatImageAttachment({
      name: 'large.png', type: 'image/png', size: attachmentFiles.CHAT_IMAGE_MAX_SOURCE_BYTES + 1
    });
  } catch (err) {
    imageSizeError = String(err?.message || err);
  }
  assert(imageSizeError === 'large.png: 8MB 이하 이미지만 첨부할 수 있습니다.', 'image attachment size error changed');
```

- [ ] **Step 3: Move attachment constants and the complete private dependency cluster**

Move these constants together: `BYTES_PER_MB`, `CHAT_IMAGE_MIME_TYPES`, `CHAT_TEXT_MIME_TYPES`, `CHAT_TEXT_EXTENSIONS`, `CHAT_TEXT_FILENAMES`, `CHAT_ATTACHMENT_ACCEPT`, `CHAT_TEXT_ATTACHMENT_ACCEPT`, `CHAT_ATTACHMENT_MAX_COUNT`, `CHAT_IMAGE_MAX_SOURCE_BYTES`, `CHAT_IMAGE_MAX_OUTPUT_BYTES`, `CHAT_IMAGE_MAX_EDGE`, `CHAT_IMAGE_THUMB_MAX_EDGE`, `CHAT_IMAGE_DEFAULT_PROMPT`, `CHAT_TEXT_DEFAULT_PROMPT`, `CHAT_TEXT_MAX_SOURCE_BYTES`, and `CHAT_TEXT_PREVIEW_MAX_CHARS`.

Move these operations with their private dependencies: `normalizeChatImageMime`, `chatFileBaseName`, `chatFileExtension`, `normalizeChatTextMime`, `readFileAsArrayBuffer`, `isProbablyBinaryBuffer`, `dataUrlByteSize`, `readFileAsDataUrl`, `loadImageFromDataUrl`, `scaledImageSize`, `drawImageToCanvas`, `jpegDataUrlUnderLimit`, `renderImageDataUrl`, `prepareChatImageAttachment`, `chatAttachmentMetadata`, `chatAttachmentMetadataList`, `chatAttachmentDuplicateKey`, `buildUserMessageContent`, `isChatImageFile`, `isChatTextFile`, `chatAttachmentFileDedupKey`, `chatAttachmentFileDedupKeys`, `uniqueChatClipboardFiles`, `chatImageExtensionForMime`, `chatClipboardImageFile`, `chatAttachmentFileFromClipboardItem`, `chatAttachmentFilesFromClipboard`, `attachmentPromptAttr`, `safeAttachedFileContent`, `formatTextAttachmentForPrompt`, `buildPromptWithTextAttachments`, and `prepareChatTextAttachment`.

Export every moved constant currently referenced by `app.ts` and all listed public operations. Import them under their original names in `app.ts` and delete the original declarations. Keep `hasDuplicateChatAttachment`, `hasDuplicateAgenticAttachment`, both feature add/remove/render flows, notice calls, preload persistence, and feature prompt defaults/selection policy in `app.ts`.

End `renderer/shared/attachments.ts` with this exact export list:

```ts
module.exports = {
  BYTES_PER_MB,
  CHAT_IMAGE_MIME_TYPES,
  CHAT_TEXT_MIME_TYPES,
  CHAT_TEXT_EXTENSIONS,
  CHAT_TEXT_FILENAMES,
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_TEXT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT,
  CHAT_IMAGE_MAX_SOURCE_BYTES,
  CHAT_IMAGE_MAX_OUTPUT_BYTES,
  CHAT_IMAGE_MAX_EDGE,
  CHAT_IMAGE_THUMB_MAX_EDGE,
  CHAT_IMAGE_DEFAULT_PROMPT,
  CHAT_TEXT_DEFAULT_PROMPT,
  CHAT_TEXT_MAX_SOURCE_BYTES,
  CHAT_TEXT_PREVIEW_MAX_CHARS,
  normalizeChatImageMime,
  chatFileBaseName,
  chatFileExtension,
  normalizeChatTextMime,
  readFileAsArrayBuffer,
  isProbablyBinaryBuffer,
  dataUrlByteSize,
  readFileAsDataUrl,
  loadImageFromDataUrl,
  scaledImageSize,
  drawImageToCanvas,
  jpegDataUrlUnderLimit,
  renderImageDataUrl,
  prepareChatImageAttachment,
  chatAttachmentMetadata,
  chatAttachmentMetadataList,
  chatAttachmentDuplicateKey,
  buildUserMessageContent,
  isChatImageFile,
  isChatTextFile,
  chatAttachmentFileDedupKey,
  chatAttachmentFileDedupKeys,
  uniqueChatClipboardFiles,
  chatImageExtensionForMime,
  chatClipboardImageFile,
  chatAttachmentFileFromClipboardItem,
  chatAttachmentFilesFromClipboard,
  attachmentPromptAttr,
  safeAttachedFileContent,
  formatTextAttachmentForPrompt,
  buildPromptWithTextAttachments,
  prepareChatTextAttachment
};
```

- [ ] **Step 4: Retarget exact attachment ownership without weakening behavior checks**

If `scripts/smoke-chat-text-attachments.ts` assumes declarations live in `app.ts`, use `rendererDeclarationSources()` with the same declaration names; the Phase 1 locator will find the new exact owner. Add explicit ownership checks with `rendererDeclaration()` only where needed:

```ts
const preparedOwner = rendererDeclaration(rendererSources, 'prepareChatTextAttachment');
assert(preparedOwner.relativePath === 'renderer/shared/attachments.ts', 'text attachment preparation owner mismatch');
const addOwner = rendererDeclaration(rendererSources, 'addChatAttachmentFiles');
assert(addOwner.relativePath === 'renderer/app.ts', 'Chat attachment controller moved during Shared phase');
```

- [ ] **Step 5: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/shared/attachments.ts renderer/app.ts scripts/smoke-renderer-shared.ts scripts/smoke-chat-text-attachments.ts
git commit -m "refactor(renderer): extract attachment primitives"
```

### Task 7: Extract the explicit model catalog service

**Files:**
- Create: `renderer/shared/models.ts`
- Create: `scripts/smoke-renderer-services.ts`
- Modify: `renderer/app.ts` at model catalog declarations, refresh methods, and service composition
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `state`, `getAppApi`, `getCurrentConfig`, `onRuntimeModelsChanged`, and `onAdminModelsChanged` exactly as factory arguments.
- Produces: the eleven value/refresh functions in the Locked Production Interfaces section.
- Factory construction is silent: zero preload calls and zero callbacks.

- [ ] **Step 1: Write model factory silence, value, success, fallback, and error contracts**

Create `scripts/smoke-renderer-services.ts` with the real service and recorded boundaries:

```ts
/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function modelState() {
  return {
    view: 'agentic',
    model: 'saved-model',
    modelOptions: [],
    modelOptionsLoading: false,
    modelOptionsError: '',
    modelOptionsSourceUrl: '',
    adminModelOptions: [],
    adminModelOptionsLoading: false,
    adminModelOptionsError: '',
    adminModelOptionsSourceUrl: '',
    configSnapshot: null
  };
}

async function checkModels() {
  const { createModelService } = loadRendererModule(repoRoot, 'renderer/shared/models.ts');
  const state = modelState();
  const calls = [];
  let response = { models: [{ id: 'qwen', label: 'Qwen' }], sourceUrl: 'http://models', error: '' };
  const api = {
    async listProviderModels(payload) {
      calls.push(['api', payload, state.modelOptionsLoading]);
      if (response instanceof Error) throw response;
      return response;
    }
  };
  const service = createModelService({
    state,
    getAppApi: () => api,
    getCurrentConfig: () => ({ upstream: { model: 'saved-model', modelMeta: { label: 'Saved' } } }),
    onRuntimeModelsChanged: () => calls.push(['runtime', state.modelOptionsLoading, state.modelOptions.length]),
    onAdminModelsChanged: () => calls.push(['admin', state.adminModelOptionsLoading, state.adminModelOptions.length])
  });
  assert(calls.length === 0, 'model service construction has side effects');
  assert(service.fallbackModelId() === 'saved-model', 'fallback model ID changed');
  assert(service.fallbackModelRecord().label === 'Saved', 'fallback model metadata changed');
  const normalized = service.normalizeStoredModelMeta({
    id: ' model-a ',
    families: [' qwen ', ''],
    profile: { supportsNativeToolCalls: true, recommendedForAgentic: false, warnings: [' caution '] }
  });
  assert(normalized.id === 'model-a', 'stored model ID normalization changed');
  assert(JSON.stringify(normalized.families) === JSON.stringify(['qwen']), 'stored model family normalization changed');
  assert(normalized.supportsNativeToolCalls === true, 'nested model capability fallback changed');
  assert(normalized.recommendedForAgentic === false, 'Agentic recommendation normalization changed');
  state.modelOptions = [
    { id: 'blocked', recommendedForAgentic: false },
    { id: 'agent', recommendedForAgentic: true }
  ];
  state.configSnapshot = { saved: { upstream: { model: 'agent' } } };
  assert(service.agenticCapableModelRecords().map((row) => row.id).join(',') === 'agent', 'Agentic model filtering changed');
  assert(service.defaultAgenticModelId() === 'agent', 'default Agentic model selection changed');
  state.modelOptions = [];
  state.configSnapshot = null;
  await service.refreshRuntimeModels();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['runtime', true, 0],
    ['api', undefined, true],
    ['runtime', false, 1]
  ]), `runtime model callback order changed: ${JSON.stringify(calls)}`);
  assert(state.modelOptions[0].id === 'qwen' && state.modelOptionsSourceUrl === 'http://models', 'runtime model success state changed');

  calls.length = 0;
  state.modelOptions = [];
  response = { models: [], sourceUrl: 'http://models', error: '' };
  await service.refreshRuntimeModels();
  assert(state.modelOptions.length === 1 && state.modelOptions[0].id === 'saved-model', 'empty runtime catalog fallback changed');

  calls.length = 0;
  state.modelOptions = [{ id: 'prior' }];
  response = { models: [], sourceUrl: 'http://models', error: 'offline' };
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'runtime error response no longer preserves prior models');
  assert(state.modelOptionsError === 'offline', 'runtime error response text changed');

  calls.length = 0;
  response = new Error('runtime failed');
  await service.refreshRuntimeModels();
  assert(state.modelOptions[0].id === 'prior', 'thrown runtime request no longer preserves prior models');
  assert(state.modelOptionsError === 'runtime failed', 'thrown runtime request error changed');

  calls.length = 0;
  await service.refreshAdminModelCatalog({ strict: true, baseUrl: '' });
  assert(state.adminModelOptionsError === '백엔드 URL을 입력하세요.', 'strict missing URL text changed');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['admin', true, 0],
    ['admin', false, 1]
  ]), `strict admin callback order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  response = { models: [], sourceUrl: 'http://admin-models', error: '' };
  await service.refreshAdminModelCatalog({ baseUrl: 'http://backend' });
  assert(state.adminModelOptions.length === 1 && state.adminModelOptions[0].id === 'saved-model', 'empty admin catalog fallback changed');
  assert(state.adminModelOptionsSourceUrl === 'http://admin-models', 'admin model source URL changed');

  calls.length = 0;
  response = new Error('catalog failed');
  await service.refreshAdminModelCatalog({ baseUrl: 'http://backend' });
  assert(state.adminModelOptionsError === 'catalog failed', 'admin thrown error text changed');
  assert(state.adminModelOptions.length === 1 && state.adminModelOptions[0].id === 'saved-model', 'admin thrown error fallback changed');
  assert(calls[0][0] === 'admin' && calls[0][1] === true, 'admin loading notification order changed');
  assert(calls.at(-1)[0] === 'admin' && calls.at(-1)[1] === false, 'admin final notification order changed');
}

async function main() {
  await checkModels();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
});
```

Register:

```json
"smoke:renderer-services": "npm run build:node && node build/scripts/smoke-renderer-services.js"
```

Insert after `nodeScript('smoke-renderer-state')` in `scripts/smoke-all.ts`:

```ts
nodeScript('smoke-renderer-services'),
```

Run: `npm.cmd run smoke:renderer-services`

Expected: FAIL because `renderer/shared/models.ts` does not exist.

- [ ] **Step 2: Implement the model factory with exact current mutation boundaries**

Move `fallbackModelId`, `fallbackModelRecord`, `availableModelRecords`, `availableAdminModelRecords`, `normalizeStoredModelMeta`, `findModelRecord`, `findAdminModelRecord`, `agenticCapableModelRecords`, `defaultAgenticModelId`, `refreshRuntimeModels`, and `refreshAdminModelCatalog` inside:

```ts
function createModelService({
  state,
  getAppApi,
  getCurrentConfig,
  onRuntimeModelsChanged,
  onAdminModelsChanged
}) {
```

Place the eleven exact moved function bodies after the factory opening. End the factory and module with:

```ts
  return {
    fallbackModelId,
    fallbackModelRecord,
    availableModelRecords,
    availableAdminModelRecords,
    normalizeStoredModelMeta,
    findModelRecord,
    findAdminModelRecord,
    agenticCapableModelRecords,
    defaultAgenticModelId,
    refreshRuntimeModels,
    refreshAdminModelCatalog
  };
}

module.exports = { createModelService };
```

Replace `currentConfig()` with `getCurrentConfig()` and `window.appApi` with `getAppApi()` inside the moved bodies. Replace each current render call with the matching injected callback at the same position:

- Runtime refresh calls `onRuntimeModelsChanged()` immediately after setting loading/error/source and again in `finally` after loading becomes false.
- Admin refresh calls `onAdminModelsChanged()` at loading start, in the strict empty-URL early-return branch after loading becomes false/error is assigned, and in `finally` for request branches.
- Preserve the current previous-list fallback ternary, fallback record construction, API payloads, `err.message`, and `try/catch/finally` boundaries.

- [ ] **Step 3: Compose the model service without moving feature policy**

After `state` exists and before the first model consumer executes, add:

```ts
const { createModelService } = require('./shared/models');

const {
  fallbackModelId,
  fallbackModelRecord,
  availableModelRecords,
  availableAdminModelRecords,
  normalizeStoredModelMeta,
  findModelRecord,
  findAdminModelRecord,
  agenticCapableModelRecords,
  defaultAgenticModelId,
  refreshRuntimeModels,
  refreshAdminModelCatalog
} = createModelService({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  onRuntimeModelsChanged() {
    renderModelSelect();
    if (!state.modelOptionsLoading && state.view === 'agentic') renderAgenticView();
  },
  onAdminModelsChanged() {
    renderAdminModelCatalog();
  }
});
```

The runtime callback condition preserves the original initial render followed by final Agentic render: at loading start it renders only the selector; after loading becomes false it renders the selector then Agentic view. Keep `buildModelCatalogRequestFromForm`, `agenticThreadModel`, `agenticModelLocked`, `resolveAgenticModelSelection`, and `formatModelMetaValue` in `app.ts`.

- [ ] **Step 4: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-services
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/shared/models.ts renderer/app.ts scripts/smoke-renderer-services.ts scripts/smoke-all.ts package.json
git commit -m "refactor(renderer): extract model service"
```

### Task 8: Extract the explicit job refresh/cancellation service

**Files:**
- Create: `renderer/shared/jobs.ts`
- Modify: `renderer/app.ts` at `refreshJobs`, `cancelSelectedJob`, and job service composition
- Modify: `scripts/smoke-renderer-services.ts`

**Interfaces:**
- Consumes: `state`, `getAppApi`, `terminalStatuses`, async `onJobsChanged({ jobs, activeJob })`, and `onCancelError(error)`.
- Produces: `refreshJobs()` and `cancelSelectedJob(jobId)`.
- Job polling, timer clearing, `jobsPollTimer`, and the 2,500 ms interval remain in `app.ts`.

- [ ] **Step 1: Add failing job factory and sequencing contracts**

Add this function to `scripts/smoke-renderer-services.ts`, invoke it after `checkModels()`, and retain the model checks:

```ts
async function checkJobs() {
  const { createJobService } = loadRendererModule(repoRoot, 'renderer/shared/jobs.ts');
  const state = { jobs: [] };
  const calls = [];
  let listResult = [
    { job_id: 'done', status: 'completed' },
    { job_id: 'active', status: 'running' }
  ];
  let cancelError = null;
  const api = {
    async listJobs(payload) {
      calls.push(['list', payload]);
      return listResult;
    },
    async cancelJob(payload) {
      calls.push(['cancel', payload]);
      if (cancelError) throw cancelError;
    }
  };
  const service = createJobService({
    state,
    getAppApi: () => api,
    terminalStatuses: new Set(['completed', 'failed', 'canceled']),
    async onJobsChanged({ jobs, activeJob }) {
      calls.push(['changed', jobs.length, activeJob?.job_id || '']);
    },
    onCancelError(error) {
      calls.push(['error', error.message]);
    }
  });
  assert(calls.length === 0, 'job service construction has side effects');
  await service.refreshJobs();
  assert(JSON.stringify(calls) === JSON.stringify([
    ['list', { limit: 50 }],
    ['changed', 2, 'active']
  ]), `job refresh order changed: ${JSON.stringify(calls)}`);
  assert(state.jobs === listResult, 'job list assignment identity changed');

  calls.length = 0;
  listResult = [];
  await service.cancelSelectedJob('active');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active' }],
    ['list', { limit: 50 }],
    ['changed', 0, '']
  ]), `job cancel/refresh order changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  cancelError = new Error('cancel failed');
  await service.cancelSelectedJob('active');
  assert(JSON.stringify(calls) === JSON.stringify([
    ['cancel', { jobId: 'active' }],
    ['error', 'cancel failed']
  ]), `job cancel error boundary changed: ${JSON.stringify(calls)}`);

  calls.length = 0;
  await service.cancelSelectedJob('');
  assert(calls.length === 0, 'empty job ID no longer returns early');
}
```

Run: `npm.cmd run smoke:renderer-services`

Expected: FAIL because `renderer/shared/jobs.ts` does not exist.

- [ ] **Step 2: Implement the job service with exact preload boundaries**

Create:

```ts
function createJobService({
  state,
  getAppApi,
  terminalStatuses,
  onJobsChanged,
  onCancelError
}) {
  async function refreshJobs() {
    state.jobs = (await getAppApi().listJobs({ limit: 50 })) || [];
    const activeJob = state.jobs.find((job) => !terminalStatuses.has(String(job.status || '')));
    await onJobsChanged({ jobs: state.jobs, activeJob });
  }

  async function cancelSelectedJob(jobId) {
    if (!jobId) return;
    try {
      await getAppApi().cancelJob({ jobId });
      await refreshJobs();
    } catch (err) {
      onCancelError(err);
    }
  }

  return { refreshJobs, cancelSelectedJob };
}

module.exports = { createJobService };
```

- [ ] **Step 3: Recreate the exact feature callback order in `app.ts`**

Compose after state and before job consumers:

```ts
const { createJobService } = require('./shared/jobs');

const { refreshJobs, cancelSelectedJob } = createJobService({
  state,
  getAppApi,
  terminalStatuses: TERMINAL_JOB_STATUSES,
  async onJobsChanged({ activeJob }) {
    const cancelEl = document.getElementById('cancelJobId');
    if (cancelEl && activeJob?.job_id) cancelEl.value = activeJob.job_id;
    setValue('jobFilter', state.jobFilter);
    await syncWikiImportState();
    await syncWikiKbImportState();
    await syncVectorState();
    renderWikiImportStatus();
    renderKbZipStatus();
    renderAdminVectorStatus();
    renderJobs();
    renderOpsSummary();
    setInfo('jobsRaw', state.jobs);
  },
  onCancelError(err) {
    setInfo('jobsRaw', '오류: ' + err.message);
  }
});
```

Delete the original two bodies. Do not move any sync/render function, `jobsPollTimer`, timer cleanup, or the `setInterval(..., 2500)` call.

- [ ] **Step 4: Verify GREEN and commit**

Run:

```powershell
npm.cmd run smoke:renderer-services
npm.cmd run smoke:job-manager
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run build
git diff --check
```

Commit:

```powershell
git add -- renderer/shared/jobs.ts renderer/app.ts scripts/smoke-renderer-services.ts
git commit -m "refactor(renderer): extract job service"
```

### Task 9: Lock exact Phase 2 ownership and module APIs

**Files:**
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: source-contract smokes that identify a moved declaration's owning path
- Modify: `scripts/smoke-renderer-state.ts`
- Modify: `scripts/smoke-renderer-services.ts`

**Interfaces:**
- Consumes: Phase 1 `rendererDeclaration()`, `commonJsExportNames()`, `assertRendererModuleApi()`, unresolved-identifier, dependency-direction, and sole-entry checks.
- Produces one static Phase 2 owner table that rejects missing declarations, duplicates, wrong files, and premature feature movement.

- [ ] **Step 1: Add the failing exact-owner table**

In `scripts/smoke-renderer-architecture.ts`, import `rendererDeclaration` and `commonJsExportNames` from `./renderer-ast`. Add:

```ts
function assertDeclarationOwners(sources, relativePath, names) {
  for (const name of names) {
    const declaration = rendererDeclaration(sources, name);
    assert(
      declaration.relativePath === relativePath,
      `renderer declaration owner mismatch:${name}:${declaration.relativePath}:${relativePath}`
    );
  }
}

function assertExactExports(sources, relativePath, expectedNames) {
  const actual = commonJsExportNames(sources, relativePath).sort();
  const expected = [...expectedNames].sort();
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `renderer module exports mismatch:${relativePath}:${JSON.stringify(actual)}`
  );
}
```

Define and evaluate this owner table against the real renderer source map:

```ts
const phase2OwnerContracts = [
  ['renderer/shared/format.ts', [
    'esc', 'escAttr', 'deepClone', 'formatTime', 'formatNumber', 'formatCharsCompact',
    'formatBytesCompact', 'isoToMs', 'safeDateLabel', 'parseStructuredText',
    'compactJsonPreview', 'parseTags', 'parseDelimitedValues', 'serializeDelimitedValues'
  ]],
  ['renderer/shared/conversation-text.ts', [
    'compactConversationText', 'appendReadableTextChunk', 'appendAgenticReasoningChunk',
    'normalizeAgenticAssistantDisplayText', 'clipConversationText'
  ]],
  ['renderer/shared/storage.ts', [
    'STORAGE_KEY_PREFIX', 'LEGACY_STORAGE_KEY_PREFIX',
    'LAST_ACTIVE_THREAD_STORAGE_KEY', 'LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LAST_AGENTIC_THREAD_STORAGE_KEY', 'AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY', 'LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY', 'LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'readStoragePreference', 'writeStoragePreference', 'saveStoredActiveThreadId',
    'saveStoredAgenticThreadId', 'saveStoredAgenticWorkspaceId',
    'loadStoredAgenticThreadId', 'loadStoredAgenticWorkspaceId'
  ]],
  ['renderer/state.ts', ['createConversationFindState', 'createRendererState']],
  ['renderer/shared/dom.ts', [
    'setInfo', 'setValue', 'setChecked', 'setNotice', 'focusElementWithoutScroll',
    'scrollScrollableToBottom', 'scrollMaxTop', 'elementHasVerticalScroll',
    'elementAllowsVerticalScroll', 'scrollDistanceFromBottom',
    'shouldKeepScrollAtBottom', 'restoreScrollablePosition'
  ]],
  ['renderer/shared/citations.ts', [
    'normalizeRagCitationId', 'usedRagCitationIds', 'wikiPathFromCitation',
    'buildRagCitationMap', 'buildMarkdownCitationMap'
  ]],
  ['renderer/shared/agentic-events.ts', [
    'agenticEventErrorMessage', 'agenticMergeableDeltaEvent', 'agenticAlwaysRetainEvent',
    'trimAgenticEventRows', 'agenticDeltaMergeKey', 'mergeAgenticRunEventList',
    'mergeAgenticFinalEventList', 'agenticEventFingerprint', 'agenticTerminalErrorMergeKey',
    'canonicalAgenticEventList', 'agenticTextDeltaEvent', 'agenticTextDeltaValue',
    'mergeAgenticTextDeltaSnapshots', 'mergeAgenticEventListsPreservingLocal',
    'agenticEventNeedsTranscriptRender', 'agenticEventCanPatchLiveTranscript',
    'agenticEventRequiresApproval'
  ]],
  ['renderer/shared/attachments.ts', [
    'BYTES_PER_MB', 'CHAT_IMAGE_MIME_TYPES', 'CHAT_TEXT_MIME_TYPES',
    'CHAT_TEXT_EXTENSIONS', 'CHAT_TEXT_FILENAMES', 'CHAT_ATTACHMENT_ACCEPT',
    'CHAT_TEXT_ATTACHMENT_ACCEPT', 'CHAT_ATTACHMENT_MAX_COUNT',
    'CHAT_IMAGE_MAX_SOURCE_BYTES', 'CHAT_IMAGE_MAX_OUTPUT_BYTES', 'CHAT_IMAGE_MAX_EDGE',
    'CHAT_IMAGE_THUMB_MAX_EDGE', 'CHAT_IMAGE_DEFAULT_PROMPT', 'CHAT_TEXT_DEFAULT_PROMPT',
    'CHAT_TEXT_MAX_SOURCE_BYTES', 'CHAT_TEXT_PREVIEW_MAX_CHARS',
    'normalizeChatImageMime', 'chatFileBaseName', 'chatFileExtension',
    'normalizeChatTextMime', 'readFileAsArrayBuffer', 'isProbablyBinaryBuffer',
    'dataUrlByteSize', 'readFileAsDataUrl', 'loadImageFromDataUrl', 'scaledImageSize',
    'drawImageToCanvas', 'jpegDataUrlUnderLimit', 'renderImageDataUrl',
    'prepareChatImageAttachment', 'chatAttachmentMetadata', 'chatAttachmentMetadataList',
    'chatAttachmentDuplicateKey', 'buildUserMessageContent', 'isChatImageFile',
    'isChatTextFile', 'chatAttachmentFileDedupKey', 'chatAttachmentFileDedupKeys',
    'uniqueChatClipboardFiles', 'chatImageExtensionForMime', 'chatClipboardImageFile',
    'chatAttachmentFileFromClipboardItem', 'chatAttachmentFilesFromClipboard',
    'attachmentPromptAttr', 'safeAttachedFileContent', 'formatTextAttachmentForPrompt',
    'buildPromptWithTextAttachments', 'prepareChatTextAttachment'
  ]],
  ['renderer/shared/models.ts', [
    'createModelService', 'fallbackModelId', 'fallbackModelRecord', 'availableModelRecords',
    'availableAdminModelRecords', 'normalizeStoredModelMeta', 'findModelRecord',
    'findAdminModelRecord', 'agenticCapableModelRecords', 'defaultAgenticModelId',
    'refreshRuntimeModels', 'refreshAdminModelCatalog'
  ]],
  ['renderer/shared/jobs.ts', ['createJobService', 'refreshJobs', 'cancelSelectedJob']],
  ['renderer/app.ts', [
    'persistActiveThreadId', 'showChatNotice', 'showIngestNotice', 'showAdminNotice',
    'agenticThreadModel', 'agenticModelLocked', 'resolveAgenticModelSelection',
    'hasDuplicateChatAttachment', 'hasDuplicateAgenticAttachment',
    'addChatAttachmentFiles', 'addAgenticAttachmentFiles', 'bindEvents', 'bootstrap'
  ]]
];

for (const [relativePath, names] of phase2OwnerContracts) {
  assertDeclarationOwners(sources, relativePath, names);
}
```

Then lock the module export surfaces. The private storage prefixes stay private; model/job service methods are factory members rather than top-level CommonJS exports:

```ts
const ownerNames = Object.fromEntries(phase2OwnerContracts);
const phase2ExportContracts = [
  ['renderer/shared/format.ts', ownerNames['renderer/shared/format.ts']],
  ['renderer/shared/conversation-text.ts', ownerNames['renderer/shared/conversation-text.ts']],
  ['renderer/shared/storage.ts', [
    'LAST_ACTIVE_THREAD_STORAGE_KEY', 'LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LAST_AGENTIC_THREAD_STORAGE_KEY', 'AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY', 'LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY',
    'LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY', 'LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY',
    'readStoragePreference', 'writeStoragePreference', 'saveStoredActiveThreadId',
    'saveStoredAgenticThreadId', 'saveStoredAgenticWorkspaceId',
    'loadStoredAgenticThreadId', 'loadStoredAgenticWorkspaceId'
  ]],
  ['renderer/state.ts', ownerNames['renderer/state.ts']],
  ['renderer/shared/dom.ts', ownerNames['renderer/shared/dom.ts']],
  ['renderer/shared/citations.ts', ownerNames['renderer/shared/citations.ts']],
  ['renderer/shared/agentic-events.ts', ownerNames['renderer/shared/agentic-events.ts']],
  ['renderer/shared/attachments.ts', ownerNames['renderer/shared/attachments.ts']],
  ['renderer/shared/models.ts', ['createModelService']],
  ['renderer/shared/jobs.ts', ['createJobService']]
];

for (const [relativePath, names] of phase2ExportContracts) {
  assertExactExports(sources, relativePath, names);
}
```

For factory modules, add exact API checks:

```ts
assertRendererModuleApi(sources, {
  relativePath: 'renderer/shared/models.ts',
  factoryName: 'createModelService',
  members: [
    'fallbackModelId',
    'fallbackModelRecord',
    'availableModelRecords',
    'availableAdminModelRecords',
    'normalizeStoredModelMeta',
    'findModelRecord',
    'findAdminModelRecord',
    'agenticCapableModelRecords',
    'defaultAgenticModelId',
    'refreshRuntimeModels',
    'refreshAdminModelCatalog'
  ]
});
assertRendererModuleApi(sources, {
  relativePath: 'renderer/shared/jobs.ts',
  factoryName: 'createJobService',
  members: ['refreshJobs', 'cancelSelectedJob']
});
```

Run: `npm.cmd run smoke:renderer-architecture`

Expected: FAIL until every owner/export list reflects the completed Phase 2 graph; any duplicated compatibility body must be removed rather than added to the allowlist.

- [ ] **Step 2: Complete export lists and fix ownership-only regressions**

Set exact CommonJS export lists to the interfaces in the approved design and this plan. If an existing source-contract smoke still requests a moved function from `renderer/app.ts`, retarget its expected path or use exact declaration lookup; preserve every behavioral regex and renderer-wide absence assertion.

Do not add wrappers in `app.ts` to satisfy an old owner assumption. The only accepted composition aliases are destructured module/service members.

- [ ] **Step 3: Prove factory construction silence against hostile boundaries**

Extend state/service smokes so factory construction occurs while `getAppApi`, render callbacks, and browser-global proxies increment counters or throw. Call no returned service method until after asserting all counters are zero. This locks the approved rule that factories store dependencies but do not preload, render, schedule timers, or touch DOM at construction.

- [ ] **Step 4: Run the complete static and targeted behavioral gate**

Run:

```powershell
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-state
npm.cmd run smoke:renderer-services
npm.cmd run smoke:renderer-source-index
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:reranker-bundled-model
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-ui-encoding
npm.cmd run smoke:agentic-workspace-registry
npm.cmd run build
git diff --check
```

Expected: all commands exit zero, unresolved identifier count is zero, dependency violation count is zero, and `renderer/app.ts` is still the only renderer entry.

- [ ] **Step 5: Commit the Phase 2 ownership gate**

```powershell
git add -- scripts/smoke-renderer-architecture.ts scripts/smoke-renderer-state.ts scripts/smoke-renderer-services.ts
git commit -m "test(renderer): lock phase 2 module ownership"
```

### Task 10: Run Electron, full-suite, and real-Qwen phase gates

**Files:**
- No production files expected
- Modify only a failing test or production owner file when a reproduced regression requires a scoped fix

**Interfaces:**
- Consumes all Phase 2 modules and the existing Electron/CDP and real-model smoke harnesses.
- Produces evidence that Chat, Admin, Knowledge/Wiki, Agentic, attachment/focus, and conversation-find user flows remain operational.

- [ ] **Step 1: Run four self-launching targeted Electron smokes and one Agentic workspace source contract**

Run the four self-launching Electron UI smokes:

```powershell
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:knowledge-kb-lifecycle-ui
```

Run the Node-only Agentic workspace static source contract:

```powershell
npm.cmd run smoke:agentic-workspace-ui
```

Expected: all four runtime UI smokes exit zero, and the static source contract exits zero with `{"ok":true,"checks":236}`. If a runtime UI smoke fails, reproduce it alone and identify the first behavior/order difference. If the static contract fails, reproduce it alone and identify the first source ownership or contract mismatch. Add a focused assertion to the relevant Phase 2 smoke, fix only that regression, and rerun the affected targeted gate.

- [ ] **Step 2: Run the external-CDP Workspace and Admin flows against one isolated app**

In PowerShell terminal A, use a worktree-local data directory and start Electron:

```powershell
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-phase-2-ui'
New-Item -ItemType Directory -Force -Path $env:PORTABLE_EXECUTABLE_DIR | Out-Null
npm.cmd run build
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

While that process is open, run in terminal B:

```powershell
node build/scripts/smoke-workspace-ui.js --port 9222
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: both scripts exit zero. Close the Electron window normally after both checks; do not delete or reuse another development profile.

- [ ] **Step 3: Run the complete local suite**

Run:

```powershell
npm.cmd run smoke:all
```

Expected: `{"ok":true,"suites":123}`. The baseline 119 suites plus `smoke-renderer-module-runtime`, `smoke-renderer-shared`, `smoke-renderer-state`, and `smoke-renderer-services` account for 123.

- [ ] **Step 4: Run the required real `qwen/qwen3.6-27b` gates**

Build once, set the explicit local-model endpoint, and invoke the already compiled real-model scripts without rebuilding between cases:

```powershell
npm.cmd run build
$env:REAL_LLM_BASE_URL = 'http://192.168.50.20:1234'
$env:REAL_LLM_MODEL = 'qwen/qwen3.6-27b'
$env:REAL_LLM_API_KEY = 'lm-studio'
node build/scripts/run-electron-node.js build/scripts/smoke-rag-chat-40-docs-real-llm.js
node build/scripts/run-electron-node.js build/scripts/smoke-rag-chat-40-docs-real-llm-natural.js
node build/scripts/run-electron-node.js build/scripts/smoke-agentic-real-llm.js
node build/scripts/run-electron-node.js build/scripts/smoke-wiki-real-llm.js
```

Expected: strict 40-document Chat, natural Chat, Agentic tool-use, and Wiki materialize/apply scripts each exit zero using `qwen/qwen3.6-27b`. A network or model-server failure is reported separately from a product regression; do not weaken assertions to accommodate an unavailable endpoint.

- [ ] **Step 5: Audit generated artifacts, repository status, and final diff**

Run:

```powershell
git diff --check
git status --short
git diff --stat 3cb4359...HEAD
git log --oneline 3cb4359..HEAD
```

Expected: no tracked `build/`, `dist/`, or `output/` artifacts; no secrets or endpoint credentials in source; only the approved spec, plan, renderer modules, smoke infrastructure, and contract updates are present. The worktree may be clean after the last scoped regression commit.

## Completion Checklist

- [ ] All ten approved production module files exist and follow `app -> state -> shared` / `app -> shared` dependency direction.
- [ ] Every moved declaration has one exact owner and no duplicate compatibility body.
- [ ] `renderer/app.ts` remains the sole renderer entry and all feature presentation/controllers/events remain local.
- [ ] State has exactly 198 properties, preserves order/defaults, creates fresh nested values, and construction is side-effect free.
- [ ] Model and job factories are silent during construction and preserve preload payload, mutation, callback, error, and fallback order.
- [ ] The 2,500 ms jobs interval, bootstrap, streams, animation frames, and scroll ownership remain in `app.ts`.
- [ ] Targeted static/behavior/UI checks and all 123 local suites pass.
- [ ] Real Chat strict/natural, Agentic, and Wiki tests pass against `http://192.168.50.20:1234` with `qwen/qwen3.6-27b`.
- [ ] `git diff --check` is silent and generated artifacts, credentials, release, version bump, and push remain out of scope.
