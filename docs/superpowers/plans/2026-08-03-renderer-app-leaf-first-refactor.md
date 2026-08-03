# Renderer App Leaf-First Refactor Implementation Plan

> **SUPERSEDED — DO NOT EXECUTE.** The underlying design and task breakdown have been
> replaced by `docs/superpowers/specs/2026-08-03-renderer-app-modularization-master-design.md`.
> New phase-specific plans must be written from the current code after each phase gate.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the 19,135-line `renderer/app.ts` into explicit core, Chat, Knowledge, Agentic, Admin, and shell modules without changing observable UI behavior.

**Architecture:** Keep `renderer/app.ts` as the single esbuild entry and final composition root. Extract state-independent leaves first, split the delegated event binder next, then move each feature behind a factory that receives the shared mutable state and explicit cross-feature callbacks; no feature may import another feature.

**Tech Stack:** Electron 41, TypeScript, CommonJS, esbuild browser IIFE bundle, DOM APIs, repository smoke scripts.

## Global Constraints

- Preserve user-visible behavior and UI completely.
- Keep every DOM ID, selector, generated HTML fragment, user-facing string, and CSS hook unchanged.
- Keep preload API names, request payloads, call order, and error propagation unchanged.
- Keep state defaults and the existing single mutable state object.
- Keep `requestAnimationFrame`, polling interval, stream ownership, and scroll restoration timing unchanged.
- Keep the smoke-only `window` hook names, inputs, and return shapes unchanged.
- Keep `renderer/app.ts` as the only esbuild entry point and the final browser output as an IIFE.
- Use CommonJS, 2-space indentation, semicolons, and single quotes.
- Do not add dependencies, a state-management library, a frontend framework, or a new renderer privilege.
- Preserve source text as UTF-8. Do not round-trip Korean UI strings through a mis-decoding shell or formatter.
- Source line references describe `renderer/app.ts` at commit `fa37e91`; after earlier moves shift lines, the named declaration boundaries are authoritative.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, or main-process behavior.
- Each task must leave the renderer buildable and its targeted smoke tests passing before commit.
- Do not push or create a release as part of this plan.

## Locked File Structure

### Core

- `renderer/core/state.ts`: create the single renderer state object with all current defaults.
- `renderer/core/context.ts`: hold the state reference and registered feature callback APIs.
- `renderer/core/format.ts`: generic escaping, formatting, structured-text, and delimited-value helpers.
- `renderer/core/storage.ts`: current and legacy localStorage compatibility helpers.
- `renderer/core/dom.ts`: generic DOM lookup, notice, focus, and scroll helpers.
- `renderer/core/attachments.ts`: image/text file decoding, clipboard normalization, and payload conversion shared by Chat and Agentic.
- `renderer/core/models.ts`: model catalog normalization, selection, and capability helpers shared by Chat, Agentic, and Admin.

### Shell

- `renderer/features/shell/view.ts`: menu, global view hosts, navigation, status shell, and conversation-find UI.
- `renderer/features/shell/events.ts`: navigation, quick-view, global keyboard, and conversation-find listeners.
- `renderer/features/shell/shutdown.ts`: shutdown overlay state and progress rendering.
- `renderer/features/shell/index.ts`: construct and expose the shell feature API.

### Admin

- `renderer/features/admin/view.ts`: Admin HTML, status cards, history review, Skills, MCP, vector, and configuration rendering.
- `renderer/features/admin/controller.ts`: Admin refresh, save, token, Skills, MCP, process, job, and vector actions.
- `renderer/features/admin/events.ts`: Admin and job listeners.
- `renderer/features/admin/index.ts`: construct and expose the Admin feature API.

### Chat

- `renderer/features/chat/history.ts`: message normalization, compaction, pending-message merge, and request attempts.
- `renderer/features/chat/rag.ts`: RAG trace, citation, audit, and citation-modal transformations.
- `renderer/features/chat/view.ts`: thread list, Chat conversation, composer, attachment preview, and status rendering.
- `renderer/features/chat/controller.ts`: model refresh, history refresh, send/cancel, stream, prompt resources, and thread persistence.
- `renderer/features/chat/events.ts`: Chat and thread listeners.
- `renderer/features/chat/index.ts`: construct and expose the Chat feature API.

### Knowledge

- `renderer/features/knowledge/tree.ts`: Wiki filtering, paths, tree construction, pagination, and folder transforms.
- `renderer/features/knowledge/review.ts`: materialized drafts, change-set normalization, coverage, and apply payload handling.
- `renderer/features/knowledge/view.ts`: Knowledge navigator, details, import, revisions, lint, relations, and workbench rendering.
- `renderer/features/knowledge/controller.ts`: Wiki list/detail loading, CRUD, materialize, import/export, jobs, and stream handling.
- `renderer/features/knowledge/events.ts`: Knowledge delegated listeners.
- `renderer/features/knowledge/index.ts`: construct and expose the Knowledge feature API.

### Agentic

- `renderer/features/agentic/transcript.ts`: event merging, transcript segmentation, labels, summaries, and message mapping.
- `renderer/features/agentic/view.ts`: run list, transcript DOM, context panel, approvals, composer, and scroll rendering.
- `renderer/features/agentic/git.ts`: Agentic Git state rendering and actions.
- `renderer/features/agentic/controller.ts`: workspace/thread selection, run lifecycle, approval continuation, attachments, and stream handling.
- `renderer/features/agentic/events.ts`: Agentic delegated listeners.
- `renderer/features/agentic/smoke-hook.ts`: the existing renderer-only Agentic smoke hook.
- `renderer/features/agentic/index.ts`: construct and expose the Agentic feature API.

### Test Infrastructure

- `scripts/renderer-source.ts`: enumerate and read all renderer `.ts` source modules in stable order.
- `scripts/smoke-renderer-module-boundaries.ts`: enforce the entry point, dependency direction, required modules, event binders, and final `app.ts` line budget.

---

### Task 1: Add renderer source-tree and boundary smoke infrastructure

**Files:**
- Create: `scripts/renderer-source.ts`
- Create: `scripts/smoke-renderer-module-boundaries.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Produces: `rendererSourceFiles(repoRoot: string): string[]`.
- Produces: `readRendererSourceTree(repoRoot: string): string`.
- Produces: `npm.cmd run smoke:renderer-modules`.

- [ ] **Step 1: Write the failing source-tree smoke**

Create `scripts/smoke-renderer-module-boundaries.ts` with a temporary nested renderer fixture and the real entry-point assertion:

```ts
/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rendererSourceFiles, readRendererSourceTree } = require('./renderer-source');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-source-'));
  try {
    fs.mkdirSync(path.join(fixtureRoot, 'renderer', 'features', 'chat'), { recursive: true });
    fs.writeFileSync(path.join(fixtureRoot, 'renderer', 'app.ts'), 'const entry = true;\n', 'utf8');
    fs.writeFileSync(path.join(fixtureRoot, 'renderer', 'features', 'chat', 'view.ts'), 'const nested = true;\n', 'utf8');
    const files = rendererSourceFiles(fixtureRoot);
    assert(files.length === 2, 'renderer source helper should include nested TypeScript modules');
    assert(files[0].endsWith(path.join('renderer', 'app.ts')), 'renderer app entry should sort first');
    const source = readRendererSourceTree(fixtureRoot);
    assert(source.includes('const entry = true;') && source.includes('const nested = true;'), 'renderer source tree should concatenate every module');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }

  const repoRoot = path.resolve(__dirname, '..', '..');
  const buildScript = fs.readFileSync(path.join(repoRoot, 'scripts', 'build-renderer.ts'), 'utf8');
  assert(/entryPoints:\s*\[path\.join\(rootDir, 'renderer', 'app\.ts'\)\]/.test(buildScript), 'renderer app.ts must remain the sole esbuild entry');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
```

- [ ] **Step 2: Add the command and verify RED**

Add this package script:

```json
"smoke:renderer-modules": "npm run build:node && node build/scripts/smoke-renderer-module-boundaries.js"
```

Run: `npm.cmd run smoke:renderer-modules`

Expected: FAIL during TypeScript compilation because `scripts/renderer-source.ts` does not exist.

- [ ] **Step 3: Implement stable recursive renderer source discovery**

Create `scripts/renderer-source.ts`:

```ts
const fs = require('node:fs');
const path = require('node:path');

function collectTypeScriptFiles(dir, output = []) {
  if (!fs.existsSync(dir)) return output;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolutePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTypeScriptFiles(absolutePath, output);
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      output.push(absolutePath);
    }
  }
  return output;
}

function rendererSourceFiles(repoRoot) {
  const rendererRoot = path.join(repoRoot, 'renderer');
  return collectTypeScriptFiles(rendererRoot)
    .sort((left, right) => {
      const leftRelative = path.relative(rendererRoot, left).replace(/\\/g, '/');
      const rightRelative = path.relative(rendererRoot, right).replace(/\\/g, '/');
      return leftRelative.localeCompare(rightRelative, 'en');
    });
}

function readRendererSourceTree(repoRoot) {
  return rendererSourceFiles(repoRoot)
    .map((absolutePath) => {
      const relativePath = path.relative(repoRoot, absolutePath).replace(/\\/g, '/');
      return `// SOURCE: ${relativePath}\n${fs.readFileSync(absolutePath, 'utf8')}`;
    })
    .join('\n\n');
}

module.exports = {
  rendererSourceFiles,
  readRendererSourceTree
};
```

- [ ] **Step 4: Add the boundary smoke to the full suite**

Insert `nodeScript('smoke-renderer-module-boundaries')` immediately after `nodeScript('smoke-renderer-bootstrap-resilience')` in `scripts/smoke-all.ts`.

- [ ] **Step 5: Run the smoke to verify GREEN**

Run: `npm.cmd run smoke:renderer-modules`

Expected: PASS with `{"ok":true}`.

- [ ] **Step 6: Commit the test infrastructure**

```powershell
git add -- scripts/renderer-source.ts scripts/smoke-renderer-module-boundaries.ts scripts/smoke-all.ts package.json
git commit -m "test(renderer): add module boundary smoke"
```

### Task 2: Make source-inspection smokes module-aware

**Files:**
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`
- Modify: `scripts/smoke-agentic-entry-contract.ts`
- Modify: `scripts/smoke-agentic-ui-encoding.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts`
- Modify: `scripts/smoke-chat-model-sync.ts`
- Modify: `scripts/smoke-chat-text-attachments.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `scripts/smoke-prompt-resources.ts`
- Modify: `scripts/smoke-renderer-bootstrap-resilience.ts`
- Modify: `scripts/smoke-reranker-bundled-model.ts`
- Modify: `scripts/smoke-wiki-replacement-plan.ts`
- Modify: `scripts/smoke-workspace-ui.ts`
- Test: `scripts/renderer-source.ts`

**Interfaces:**
- Consumes: `readRendererSourceTree(repoRoot)` from Task 1.
- Preserves: every existing assertion and function-source extraction helper in the listed smokes.

- [ ] **Step 1: Add a nested-source assertion to one existing smoke and verify RED**

In `scripts/smoke-agentic-entry-contract.ts`, temporarily read the renderer through `readRendererSourceTree(rootDir)` and assert the aggregate contains the marker `SOURCE: renderer/app.ts`. Before importing the helper, run `npm.cmd run smoke:agentic-entry-contract`.

Expected: FAIL because the current smoke still reads only `renderer/app.ts` and has no source marker.

- [ ] **Step 2: Replace direct `renderer/app.ts` reads**

For each listed smoke, add:

```ts
const { readRendererSourceTree } = require('./renderer-source');
```

Replace only the expression that reads `renderer/app.ts`:

```ts
const appText = readRendererSourceTree(repoRoot);
```

Keep the local variable name used by that smoke (`app`, `renderer`, `source`, or `appText`) so all existing regex and `functionSource` assertions remain byte-for-byte unchanged. Keep separate reads of `renderer/index.html`, CSS, preload, IPC, and Markdown viewer files unchanged.

- [ ] **Step 3: Verify no smoke still assumes a monolithic source file**

Run:

```powershell
rg -n "readFileSync\([^\n]*renderer|renderer[\\/]',?\s*'app\.ts|readRepoFile\('renderer',\s*'app\.ts'|read\('renderer/app\.ts'" scripts -g '*.ts'
```

Expected: only `scripts/build-renderer.ts` and `scripts/renderer-source.ts` may contain the entry path; no smoke file may read the monolith directly.

- [ ] **Step 4: Run the affected static and UI contract smokes**

Run:

```powershell
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-ui-encoding
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:reranker-bundled-model
npm.cmd run smoke:wiki-replacement-plan
```

Expected: every command exits 0 with all prior assertion counts unchanged or increased only by the source-tree marker check.

- [ ] **Step 5: Commit the smoke migration**

```powershell
git add -- scripts/smoke-admin-diagnostics-ui.ts scripts/smoke-agentic-entry-contract.ts scripts/smoke-agentic-ui-encoding.ts scripts/smoke-agentic-workspace-ui.ts scripts/smoke-chat-model-sync.ts scripts/smoke-chat-text-attachments.ts scripts/smoke-knowledge-wiki-ui.ts scripts/smoke-prompt-resources.ts scripts/smoke-renderer-bootstrap-resilience.ts scripts/smoke-reranker-bundled-model.ts scripts/smoke-wiki-replacement-plan.ts scripts/smoke-workspace-ui.ts
git commit -m "test(renderer): scan modular source tree"
```

### Task 3: Extract the renderer state and callback context

**Files:**
- Create: `renderer/core/state.ts`
- Create: `renderer/core/context.ts`
- Modify: `renderer/app.ts:273-489`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-agentic-entry-contract.ts`

**Interfaces:**
- Produces: `createRendererState(): object` with every existing state property and default.
- Produces: `createRendererContext(state): { state, features }`.
- Produces: `registerRendererFeature(context, key, api)` and `rendererFeature(context, key)`.

- [ ] **Step 1: Add failing module assertions**

Extend `scripts/smoke-renderer-module-boundaries.ts`:

```ts
for (const relativePath of ['renderer/core/state.ts', 'renderer/core/context.ts']) {
  assert(fs.existsSync(path.join(repoRoot, relativePath)), `missing renderer module: ${relativePath}`);
}
```

Run: `npm.cmd run smoke:renderer-modules`

Expected: FAIL with `missing renderer module: renderer/core/state.ts`.

- [ ] **Step 2: Move the state factory without changing defaults**

Move `createConversationFindState()` and the complete current state property list into `renderer/core/state.ts`. Use these exact boundary edits so the property body itself remains untouched:

```diff
-const state = {
+function createRendererState() {
+  return {
```

```diff
-};
+  };
+}
+
module.exports = { createRendererState };
```

Keep every property in the same order and with an identical initializer. Do not rename, reorder, normalize, or infer a default.

- [ ] **Step 3: Add the callback context implementation**

Create `renderer/core/context.ts`:

```ts
const FEATURE_KEYS = new Set(['shell', 'chat', 'knowledge', 'agentic', 'admin']);

function createRendererContext(state) {
  return {
    state,
    features: {
      shell: null,
      chat: null,
      knowledge: null,
      agentic: null,
      admin: null
    }
  };
}

function registerRendererFeature(context, key, api) {
  if (!FEATURE_KEYS.has(key)) throw new Error(`renderer_feature_invalid:${key}`);
  if (!api || typeof api !== 'object') throw new Error(`renderer_feature_api_invalid:${key}`);
  context.features[key] = api;
  return api;
}

function rendererFeature(context, key) {
  const feature = context?.features?.[key];
  if (!feature) throw new Error(`renderer_feature_not_ready:${key}`);
  return feature;
}

module.exports = {
  createRendererContext,
  registerRendererFeature,
  rendererFeature
};
```

- [ ] **Step 4: Construct the same state once in `app.ts`**

At the top of `renderer/app.ts`, add:

```ts
const { createRendererState } = require('./core/state');
const { createRendererContext, registerRendererFeature, rendererFeature } = require('./core/context');
```

Replace the removed literal with:

```ts
const state = createRendererState();
const rendererContext = createRendererContext(state);
```

Do not register features yet; the imports are intentionally ready for the later factories.

- [ ] **Step 5: Verify defaults and renderer behavior**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-modules
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:workspace-ui
```

Expected: all commands pass; source-inspection smokes find state defaults in `renderer/core/state.ts` through the aggregate helper.

- [ ] **Step 6: Commit the state boundary**

```powershell
git add -- renderer/core/state.ts renderer/core/context.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract shared state context"
```

### Task 4: Extract shared format, storage, and DOM leaves

**Files:**
- Create: `renderer/core/format.ts`
- Create: `renderer/core/storage.ts`
- Create: `renderer/core/dom.ts`
- Modify: `renderer/app.ts:557-648, 918-950, 1043-1077, 1340-1389, 1427-1599, 2406-2423, 2478-2484, 2724-2805`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`

**Interfaces:**
- Produces from `format.ts`: `esc`, `escAttr`, `deepClone`, `formatTime`, `formatNumber`, `formatCharsCompact`, `formatBytesCompact`, `isoToMs`, `safeDateLabel`, `parseStructuredText`, `compactJsonPreview`, `parseTags`, `parseDelimitedValues`, `serializeDelimitedValues`, and `clipConversationText`.
- Produces from `storage.ts`: all current/legacy key constants plus `readStoragePreference`, `writeStoragePreference`, `saveStoredActiveThreadId`, `saveStoredAgenticThreadId`, `saveStoredAgenticWorkspaceId`, `loadStoredAgenticThreadId`, and `loadStoredAgenticWorkspaceId`.
- Produces from `dom.ts`: `setInfo`, `setValue`, `setChecked`, `setNotice`, `showChatNotice`, `showIngestNotice`, `showAdminNotice`, `getAppApi`, `showRendererBootstrapWarning`, `focusElementWithoutScroll`, `scrollScrollableToBottom`, `scrollMaxTop`, `elementHasVerticalScroll`, `elementAllowsVerticalScroll`, and `restoreScrollablePosition`.

- [ ] **Step 1: Require the new leaf modules in the boundary smoke and verify RED**

Add `renderer/core/format.ts`, `renderer/core/storage.ts`, and `renderer/core/dom.ts` to the required path array introduced in Task 3.

Run: `npm.cmd run smoke:renderer-modules`

Expected: FAIL on the first missing module.

- [ ] **Step 2: Move generic formatting declarations verbatim**

Move exactly the functions listed in the `format.ts` interface into `renderer/core/format.ts`. Keep function names and bodies unchanged. End the module with:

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
  serializeDelimitedValues,
  clipConversationText
};
```

- [ ] **Step 3: Move storage compatibility declarations verbatim**

Move the eight current/legacy storage key constants and the seven functions listed in the `storage.ts` interface into `renderer/core/storage.ts`. Preserve the best-effort `try/catch` blocks. Export every moved constant and function with its existing name.

- [ ] **Step 4: Move generic DOM declarations verbatim**

Move only the functions listed in the `dom.ts` interface into `renderer/core/dom.ts`. Do not move stateful busy-state, prompt autosize, conversation-find, Chat scroll, or Agentic scroll functions. Export the moved functions with their existing names.

- [ ] **Step 5: Replace declarations with CommonJS destructuring**

In `renderer/app.ts`, require all three modules and destructure the same names:

```ts
const format = require('./core/format');
const storage = require('./core/storage');
const dom = require('./core/dom');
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
  serializeDelimitedValues,
  clipConversationText
} = format;
const {
  LAST_ACTIVE_THREAD_STORAGE_KEY,
  LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LAST_AGENTIC_THREAD_STORAGE_KEY,
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  saveStoredActiveThreadId,
  saveStoredAgenticThreadId,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticThreadId,
  loadStoredAgenticWorkspaceId
} = storage;
const {
  setInfo,
  setValue,
  setChecked,
  setNotice,
  showChatNotice,
  showIngestNotice,
  showAdminNotice,
  getAppApi,
  showRendererBootstrapWarning,
  focusElementWithoutScroll,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  restoreScrollablePosition
} = dom;
```

- [ ] **Step 6: Enforce core dependency direction**

Extend `smoke-renderer-module-boundaries.ts` to read every file under `renderer/core` and fail if its text contains a relative import or require path containing `/features/` or `/app`:

```ts
for (const absolutePath of rendererSourceFiles(repoRoot).filter((file) => file.includes(`${path.sep}renderer${path.sep}core${path.sep}`))) {
  const source = fs.readFileSync(absolutePath, 'utf8');
  assert(!/require\(['"][^'"]*(?:features|app)(?:[\\/.'"])/.test(source), `core dependency points outward: ${path.relative(repoRoot, absolutePath)}`);
}
```

- [ ] **Step 7: Build and run shared-contract smokes**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-modules
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: every command exits 0 with no changed UI contract assertion.

- [ ] **Step 8: Commit the leaf extraction**

```powershell
git add -- renderer/core/format.ts renderer/core/storage.ts renderer/core/dom.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract shared renderer leaves"
```

### Task 5: Extract shared attachment processing

**Files:**
- Create: `renderer/core/attachments.ts`
- Modify: `renderer/app.ts:89-261, 2812-3130, 11560-11622`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-chat-text-attachments.ts`
- Test: `scripts/smoke-chat-attachment-paste-ui.ts`

**Interfaces:**
- Produces attachment constants with their current names.
- Produces: `chatFileExtension`, `normalizeChatTextMime`, `readFileAsArrayBuffer`, `isProbablyBinaryBuffer`, `dataUrlByteSize`, `readFileAsDataUrl`, `loadImageFromDataUrl`, `scaledImageSize`, `canvasDataUrl`, `jpegDataUrlUnderLimit`, `renderImageDataUrl`, `prepareChatImageAttachment`, `chatAttachmentMetadata`, `chatAttachmentDuplicateKey`, `buildUserMessageContent`, `isChatImageFile`, `isChatTextFile`, `chatAttachmentFileDedupKey`, `chatAttachmentFileDedupKeys`, `uniqueChatClipboardFiles`, `chatImageExtensionForMime`, `chatClipboardImageFile`, `chatAttachmentFileFromClipboardItem`, `chatAttachmentFilesFromClipboard`, `attachmentPromptAttr`, `formatTextAttachmentForPrompt`, `buildPromptWithTextAttachments`, and `prepareChatTextAttachment`.

- [ ] **Step 1: Add the failing attachment-module assertion**

Add `renderer/core/attachments.ts` to the boundary smoke required paths and run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL with `missing renderer module: renderer/core/attachments.ts`.

- [ ] **Step 2: Move attachment constants and pure file transforms**

Move the complete attachment MIME, extension, filename, accept, count, byte, edge, and default-prompt constants from the top of `app.ts`. Move every function listed in the task interface. Keep `hasDuplicateChatAttachment`, `hasDuplicateAgenticAttachment`, `addChatAttachmentFiles`, `addAgenticAttachmentFiles`, removal functions, and preview renderers in `app.ts` because they still mutate feature state.

At the top of `attachments.ts`, import `escAttr`:

```ts
const { escAttr } = require('./format');
```

Export every moved constant and function with its current name.

- [ ] **Step 3: Import the attachment API without renaming callers**

Require `./core/attachments` in `app.ts` and destructure the moved names so every existing call site remains unchanged. Do not reorder the asynchronous `FileReader`, image decode, canvas encode, clipboard dedupe, or text decode paths.

- [ ] **Step 4: Run attachment regressions**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; Chat and Agentic accept the same file types and preserve the same byte/count limits.

- [ ] **Step 5: Commit the attachment leaf**

```powershell
git add -- renderer/core/attachments.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract attachment processing"
```

### Task 6: Extract shared model catalog services

**Files:**
- Create: `renderer/core/models.ts`
- Modify: `renderer/app.ts:2696-2700, 4117-4223, 4250-4269`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-chat-model-sync.ts`
- Test: `scripts/smoke-agentic-workspace-ui.ts`

**Interfaces:**
- Produces: `createModelServices(dependencies)`.
- `dependencies` contains only `state`.
- The returned API exposes `currentConfig`, `fallbackModelId`, `fallbackModelRecord`, `availableModelRecords`, `availableAdminModelRecords`, `normalizeStoredModelMeta`, `findModelRecord`, `agenticCapableModelRecords`, `defaultAgenticModelId`, `findAdminModelRecord`, and `formatModelMetaValue`.

- [ ] **Step 1: Add the failing model-module assertion**

Add `renderer/core/models.ts` to the required module paths and run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL with the missing model module.

- [ ] **Step 2: Create the state-backed model service**

Move `currentConfig()` and every function named in the produced API into a factory closure in `models.ts`. Import `formatNumber` from `./format`. Leave `agenticThreadModel`, `agenticModelLocked`, and `resolveAgenticModelSelection` in `app.ts` until Task 22 because those functions depend on Agentic run identity.

Use this exact outer API:

```ts
function createModelServices(dependencies) {
  const { state } = dependencies;

  return {
    currentConfig,
    fallbackModelId,
    fallbackModelRecord,
    availableModelRecords,
    availableAdminModelRecords,
    normalizeStoredModelMeta,
    findModelRecord,
    agenticCapableModelRecords,
    defaultAgenticModelId,
    findAdminModelRecord,
    formatModelMetaValue
  };
}

module.exports = { createModelServices };
```

- [ ] **Step 3: Instantiate once and retain existing local names**

In `app.ts`, create the service near state initialization and destructure its returned API under the same names:

```ts
const { createModelServices } = require('./core/models');
const modelServices = createModelServices({ state });
const {
  currentConfig,
  fallbackModelId,
  fallbackModelRecord,
  availableModelRecords,
  availableAdminModelRecords,
  normalizeStoredModelMeta,
  findModelRecord,
  agenticCapableModelRecords,
  defaultAgenticModelId,
  findAdminModelRecord,
  formatModelMetaValue
} = modelServices;
```

- [ ] **Step 4: Verify model selection contracts**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:openai-model-profile
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; configured model fallback and Agentic thread locking remain unchanged.

- [ ] **Step 5: Commit model services**

```powershell
git add -- renderer/core/models.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract model catalog services"
```

### Task 7: Extract shell event registration

**Files:**
- Create: `renderer/features/shell/events.ts`
- Modify: `renderer/app.ts:16809-16869`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-workspace-ui.ts`

**Interfaces:**
- Produces: `bindShellEvents({ state, actions }): void`.
- `actions` exposes `setPrimaryNavigationOpen`, `focusElementWithoutScroll`, `handleConversationFindKeydown`, `openConversationFind`, `moveConversationFind`, `closeConversationFind`, and `updateConversationFindQuery`.
- The quick-view loop remains temporarily in `app.ts` so its registration stays between the Agentic toggle listener and the remaining Agentic delegated listeners.

- [ ] **Step 1: Assert the shell event module and binder before creating them**

Add `renderer/features/shell/events.ts` to required paths and add:

```ts
assert(/function\s+bindShellEvents\s*\(/.test(readRendererSourceTree(repoRoot)), 'shell event binder missing');
```

Run: `npm.cmd run smoke:renderer-modules`

Expected: FAIL on the missing module.

- [ ] **Step 2: Move navigation and conversation-find listeners verbatim**

Move the initial `bindEvents()` statements from the `openNavBtn` listener through the delegated `[data-conversation-find-input]` input listener into `bindShellEvents`. Preserve statement order and handler bodies. The function signature is `function bindShellEvents({ state, actions })`; immediately inside it, destructure the seven named callbacks from `actions`, then place the existing listener statements unchanged. End the file with:

```ts
module.exports = { bindShellEvents };
```

- [ ] **Step 3: Call the shell binder at the same point**

Require the binder in `app.ts` and replace the moved statements with:

```ts
bindShellEvents({
  state,
  actions: {
    setPrimaryNavigationOpen,
    focusElementWithoutScroll,
    handleConversationFindKeydown,
    openConversationFind,
    moveConversationFind,
    closeConversationFind,
    updateConversationFindQuery
  }
});
```

- [ ] **Step 4: Verify navigation and find behavior**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; Escape, navigation focus, and conversation-find behavior remain unchanged.

- [ ] **Step 5: Commit the shell binder**

```powershell
git add -- renderer/features/shell/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract shell event binder"
```

### Task 8: Extract Agentic event registration

**Files:**
- Create: `renderer/features/agentic/events.ts`
- Modify: `renderer/app.ts:16870, 16876-17056`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-agentic-workspace-ui.ts`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Produces: `bindAgenticToggleEvent({ actions }): void`.
- Produces: `bindAgenticEvents({ state, actions }): void`.
- `actions` uses the existing names referenced by the moved handlers, including attachment, model, Git, run, approval, prompt resize, render, and workspace callbacks.

- [ ] **Step 1: Add failing Agentic event boundary assertions**

Require `renderer/features/agentic/events.ts` and assert both function declarations exist in the aggregate source. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL because the module is absent.

- [ ] **Step 2: Move the toggle listener separately**

Move only the `view-agentic` capture-phase `toggle` listener into `bindAgenticToggleEvent`. Its action object contains only `handleAgenticLazyDetailsToggle`:

```ts
function bindAgenticToggleEvent({ actions }) {
  document.getElementById('view-agentic')?.addEventListener('toggle', actions.handleAgenticLazyDetailsToggle, true);
}
```

- [ ] **Step 3: Move the remaining Agentic delegated listeners verbatim**

Move the `view-agentic` click, input, change, keydown, and paste listeners into `bindAgenticEvents`. Keep the exact order and bodies. At function entry destructure these existing callbacks from `actions`: `handleAgenticApprovalClick`, `resetAgenticOutputScrollState`, `renderAgenticView`, `openSelectedAgenticWorkspace`, `refreshAgenticGit`, `initSelectedAgenticGitRepository`, `runSelectedAgenticGitAction`, `selectAgenticWorkspace`, `startNewAgenticConversation`, `applyAgenticCommandDraft`, `removeAgenticAttachment`, `startAgenticRun`, `cancelAgenticRun`, `addAgenticAttachmentFiles`, `agenticModelLocked`, `agenticCapableModelRecords`, `resizeAgenticPrompt`, and `chatAttachmentFilesFromClipboard`.

Export both binders:

```ts
module.exports = {
  bindAgenticToggleEvent,
  bindAgenticEvents
};
```

- [ ] **Step 4: Preserve the exact registration sequence in `bindEvents()`**

Replace the moved code so the sequence remains:

```ts
bindShellEvents(shellEventContext);
bindAgenticToggleEvent(agenticEventContext);
document.querySelectorAll('[data-quick-view]').forEach((button) => {
  button.addEventListener('click', () => setView(button.dataset.quickView));
});
bindAgenticEvents(agenticEventContext);
```

Build `agenticEventContext` immediately above `bindEvents()` with `state` and an `actions` object containing exactly the callbacks listed in Step 3 plus `handleAgenticLazyDetailsToggle`.

- [ ] **Step 5: Verify Agentic input, attachments, Git, and transcript events**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged Agentic event assertions.

- [ ] **Step 6: Commit the Agentic binder**

```powershell
git add -- renderer/features/agentic/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract agentic event binder"
```

### Task 9: Extract Chat event registration

**Files:**
- Create: `renderer/features/chat/events.ts`
- Modify: `renderer/app.ts:17058-17237`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-workspace-ui.ts`
- Test: `scripts/smoke-chat-attachment-paste-ui.ts`

**Interfaces:**
- Produces: `bindChatEvents({ state, actions }): void`.
- Owns the current `view-workspace`, model, RAG, stream, Top-K, model refresh, status toggle, composer, attachment, scroll, resize, beforeunload, citation, and preset listeners.

- [ ] **Step 1: Add a failing Chat event module assertion**

Require `renderer/features/chat/events.ts` and assert `function bindChatEvents(` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the absent module.

- [ ] **Step 2: Move the complete Chat listener block verbatim**

Move from `const workspaceViewHost = document.getElementById('view-workspace');` through the session preset button loop into `bindChatEvents`. Preserve every `await`, `preventDefault`, IME guard, pending-attachment guard, scroll update, beforeunload draft check, citation event, and listener order.

The action object must expose exactly these existing names: `createNewThreadId`, `persistActiveThreadId`, `hasDirtyWikiSourceDrafts`, `wikiEditorFormIsDirty`, `showChatNotice`, `workspacePromptElement`, `focusElementWithoutScroll`, `setActiveWorkspacePromptValue`, `workspaceChatControlsExpanded`, `resizeWorkspacePrompt`, `resizeAgenticPrompt`, `workspaceChatScrollElement`, `rememberWorkspaceChatScroll`, `renderWorkspaceTuningUi`, `currentWorkspaceMode`, `renderStatusSummary`, `syncWorkspaceStatusPanel`, `normalizeSessionTuningValue`, `chatAttachmentFilesFromClipboard`, `addChatAttachmentFiles`, `removeChatAttachment`, `renderChatAttachmentPreview`, `fallbackModelId`, `applySessionPreset`, `renderModelSelect`, `renderWorkspaceSidebar`, `showChatWikiDraftModal`, `handleChatCitationClick`, `renderWorkspaceModeUi`, `renderWorkspaceConversation`, `syncChatControls`, `refreshRuntimeModels`, `clearPendingStream`, `pendingMessagesForThread`, `cancelActiveChat`, and `sendChat`.

- [ ] **Step 3: Replace the block with one binder call**

Create a `chatEventContext` with `state` and the exact action map from Step 2, then call:

```ts
bindChatEvents(chatEventContext);
```

- [ ] **Step 4: Verify the Chat interaction contract**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:conversation-find
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; Enter, IME, paste, thread switching, RAG toggling, scroll, and citation behavior remain unchanged.

- [ ] **Step 5: Commit the Chat binder**

```powershell
git add -- renderer/features/chat/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract chat event binder"
```

### Task 10: Extract Knowledge event registration

**Files:**
- Create: `renderer/features/knowledge/events.ts`
- Modify: `renderer/app.ts:17238-18518`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Produces: `bindKnowledgeEvents({ state, actions }): void`.
- Owns every current `view-knowledge` scroll, toggle, input, change, keydown, focusout, click, and Knowledge resize listener.

- [ ] **Step 1: Add the failing Knowledge binder assertion**

Require `renderer/features/knowledge/events.ts` and assert `function bindKnowledgeEvents(` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the absent module.

- [ ] **Step 2: Move the delegated Knowledge listener block without editing behavior**

Move the block beginning with `const knowledgeView = document.getElementById('view-knowledge');` and ending with the Knowledge-only resize listener. Keep every dataset key, filter draft update, IME guard, dirty-draft confirmation, folder operation, materialize action, import/export action, revision restore, lint, modal, chip, selection, and notice body unchanged.

The action object must expose exactly these existing names: `formatNumber`, `updateWikiRawBodySizeMeter`, `wikiDocManagementMode`, `wikiSourceDraftIsDirty`, `rememberWikiEditorDraftFromForm`, `clearWikiEditorBaseline`, `rememberWikiSourceDraft`, `syncWikiSourceDirtyUi`, `confirmWikiSourceNavigation`, `showIngestNotice`, `withUiBusy`, `parseTags`, `parseDelimitedValues`, `serializeDelimitedValues`, `isKnowledgeStackMode`, `setKnowledgeMobilePane`, `chipFieldLimitForId`, `chipFieldValuesFromId`, `renderChipItemsHtml`, `wikiImportErrorMessage`, `wikiKbImportErrorMessage`, `wikiPageCategory`, `wikiSortOrder`, `wikiSortablePagesForCategory`, `canDeleteWikiDoc`, `clearWikiEditorMode`, `wikiTreeLayer`, `wikiPathLayer`, `loadWikiTreeChildren`, `refreshWikiStateAfterDocMove`, `refreshWikiStateAfterDocBulkMove`, `refreshWikiStateAfterDocBulkDelete`, `loadMoreWikiTreeDocs`, `handleKnowledgeTreeScroll`, `loadMoreWikiFilterDocs`, `wikiDocByPath`, `loadWikiDocDetail`, `activeMaterializedDocForRaw`, `rememberWikiChangeSet`, `hydrateWikiChangeSetCurrentDocs`, `resetToRawSourceDetail`, `wikiDirectCreateDraftFromSource`, `wikiFolderDescendantDocCount`, `wikiDocFileName`, `setWikiMoveDocSelected`, `selectedWikiMoveDocs`, `selectedWikiDeleteDocs`, `clearWikiMoveSelection`, `openWikiFolderDraft`, `wikiDirectSourceProvenance`, `openWikiFolderMoveDraft`, `wikiFolderDraftTargetPath`, `wikiFolderMoveTargetPath`, `rewriteWikiClientPathState`, `removeWikiClientPathState`, `focusWikiFolderDraftName`, `wikiSelectionModeEnabled`, `renderWikiChangeSetPreview`, `wikiDetailFormPayload`, `wikiTypeFromPath`, `renderKbZipStatus`, `renderKnowledgeWorkbench`, `refreshWikiState`, `refreshJobs`, `runWikiAction`, `collectMaterializedDoc`, `cancelSelectedJob`, `saveWikiRawSourceEditor`, `materializeWikiRawSource`, `cancelWikiMaterialize`, `findWikiChangeSet`, `openWikiChangeSet`, `collectWikiChangeSetDraft`, `applyWikiChangeSet`, `rejectWikiChangeSet`, `draftWikiEditWithLlm`, `loadWikiRevisions`, and `runWikiLint`. Do not convert direct `window.appApi` calls, confirmation calls, or state writes into new abstractions in this task.

- [ ] **Step 3: Replace the moved block with one binder call**

Use the signature `function bindKnowledgeEvents({ state, actions })`, destructure the complete action list from Step 2, retain the moved listeners as the function body, and end the file with:

```ts
module.exports = { bindKnowledgeEvents };
```

Pass the same complete list as shorthand properties in `knowledgeEventContext.actions`. TypeScript/esbuild must report no unresolved identifier before proceeding.

- [ ] **Step 4: Verify Knowledge interactions**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged assertion counts except the new structural assertion.

- [ ] **Step 5: Commit the Knowledge binder**

```powershell
git add -- renderer/features/knowledge/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract knowledge event binder"
```

### Task 11: Extract Admin and job event registration

**Files:**
- Create: `renderer/features/admin/events.ts`
- Modify: `renderer/app.ts:18519-18784`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- Produces: `bindAdminEvents({ state, actions }): void`.
- Owns job filters/cancel, config load/reset/save, model catalog, token visibility/save/check, Admin keyboard navigation, Skills, MCP, process, history, vector, range, overview, and settings listeners.

- [ ] **Step 1: Add the failing Admin binder assertion**

Require `renderer/features/admin/events.ts` and assert `function bindAdminEvents(` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the absent module.

- [ ] **Step 2: Move the remaining `bindEvents()` body verbatim**

Move from the `refreshJobs` listener through the `checkUpstreamToken` listener into `bindAdminEvents`. Preserve listener order, async sequencing, range synchronization, notice text, section keyboard behavior, and direct preload calls.

Import `showAdminNotice` directly from `../../core/dom`. Build the `actions` destructuring and caller shorthand object from exactly these names: `normalizeAdminSection`, `currentProfileId`, `renderAdminUi`, `renderAdminModelCatalog`, `adminSkillKey`, `renderAdminSkills`, `adminAgenticMcpJson`, `updateAdminMcpSecretWarning`, `renderAdminMcpUi`, `renderAdminOverview`, `renderJobs`, `syncConfigForm`, `buildModelCatalogRequestFromForm`, `refreshAdminModelCatalog`, `refreshAdminSkills`, `installAdminSuperpowersSkillPack`, `refreshAdminAgenticTools`, `refreshAdminAgenticMcp`, `reloadAdminAgenticMcp`, `testAdminAgenticMcpServer`, `installAdminAgenticMcpZip`, `setAdminAgenticMcpEnabled`, `setAdminAgenticMcpServerEnabled`, `removeAdminAgenticMcpServer`, `saveManualAdminAgenticMcpServer`, `installAdminAgenticMcpManifest`, `killAdminAgenticProcess`, `openAdminSkill`, `beginNewAdminSkill`, `saveAdminSkillEditor`, `importAdminSkillFolder`, `deleteAdminSkill`, `toggleAdminSkillPinned`, `toggleBuiltinAdminSkill`, `refreshConfig`, `refreshStatus`, `refreshTokenMeta`, `refreshHistory`, `refreshJobs`, `saveAdminConfig`, `prewarmAdminEmbedding`, `rebuildAdminVectorIndex`, `startAdminVectorDrain`, and `cancelSelectedJob`.

- [ ] **Step 3: Reduce `bindEvents()` to ordered binder calls**

After this task, the only body statements in `bindEvents()` are the ordered calls from Tasks 7-11 plus the deliberately retained two-line quick-view registration loop. Run `rg -n "function bindEvents" renderer/app.ts` and inspect that no feature handler body remains there.

- [ ] **Step 4: Verify Admin and job behavior**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; Admin section, Skills, MCP, vector, token, and job controls retain their current behavior.

- [ ] **Step 5: Commit the Admin binder**

```powershell
git add -- renderer/features/admin/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract admin event binder"
```

### Task 12: Extract Admin presentation

**Files:**
- Create: `renderer/features/admin/view.ts`
- Modify: `renderer/app.ts:973-1338, 4282-4295, 4321-4589, 4632-4755, 4820-5893, 10336-10400, 13864-14009`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- Produces: `createAdminView({ state, modelServices }): AdminView`.
- `AdminView` exposes `normalizeAdminSection`, `renderAdminUi`, `renderAdminOverview`, `renderAdminModelCatalog`, `renderTokenMeta`, `renderAdminSkills`, `renderAdminMcpUi`, `renderOpsSummary`, `renderJobs`, `syncConfigForm`, `adminSkillKey`, `adminAgenticMcpJson`, and `updateAdminMcpSecretWarning`.

- [ ] **Step 1: Add a failing Admin view assertion**

Require `renderer/features/admin/view.ts` and assert the aggregate source contains `function createAdminView(`. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the missing module.

- [ ] **Step 2: Move Admin-only constants and HTML leaves**

Move `ADMIN_SECTIONS` and these declaration families into the `createAdminView` closure without changing their bodies:

- metric card helpers from `metricCardHtml` through `adminOverviewCardHtml`;
- Admin section and structured-value helpers from `adminSectionKeys` through `renderAdminHistoryReview`;
- `filteredJobs`, `syncAdminRangePair`, `renderAdminUi`, `renderAdminVectorStatus`, and `renderAdminVectorProgress`;
- Admin model, token, command bar, connection, endpoint, token, RAG, vector, history, Skills, MCP, and advanced HTML/render functions;
- `renderAdminOverview`, `renderOpsSummary`, `renderJobs`, and `syncConfigForm`.

Do not move `renderSessionPresetButtons`, `renderModelSelect`, `renderSidebarSummary`, `renderMenu`, `filteredThreads`, or `applySessionPreset`; they belong to Chat or shell.

- [ ] **Step 3: Import only core dependencies**

At the top of `admin/view.ts`, require the exact helpers it uses from `../../core/format` and `../../core/dom`. Receive `state` and `modelServices` through the factory argument. Destructure model methods from the provided instance; do not construct a second model service.

- [ ] **Step 4: Return the stable Admin view API**

End the factory and module with:

```ts
  return {
    normalizeAdminSection,
    renderAdminUi,
    renderAdminOverview,
    renderAdminModelCatalog,
    renderTokenMeta,
    renderAdminSkills,
    renderAdminMcpUi,
    renderOpsSummary,
    renderJobs,
    syncConfigForm,
    adminSkillKey,
    adminAgenticMcpJson,
    updateAdminMcpSecretWarning
  };
}

module.exports = { createAdminView };
```

- [ ] **Step 5: Instantiate the view and preserve local call sites**

In `app.ts`, create the view after `modelServices`, destructure its API under the current function names, and delete the moved declarations:

```ts
const { createAdminView } = require('./features/admin/view');
const adminView = createAdminView({ state, modelServices });
const {
  normalizeAdminSection,
  renderAdminUi,
  renderAdminOverview,
  renderAdminModelCatalog,
  renderTokenMeta,
  renderAdminSkills,
  renderAdminMcpUi,
  renderOpsSummary,
  renderJobs,
  syncConfigForm,
  adminSkillKey,
  adminAgenticMcpJson,
  updateAdminMcpSecretWarning
} = adminView;
```

- [ ] **Step 6: Verify Admin rendering**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass and Admin markup assertions remain unchanged.

- [ ] **Step 7: Commit Admin presentation**

```powershell
git add -- renderer/features/admin/view.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract admin presentation"
```

### Task 13: Extract the Admin controller and compose the feature

**Files:**
- Create: `renderer/features/admin/controller.ts`
- Create: `renderer/features/admin/index.ts`
- Modify: `renderer/app.ts:2659-2722, 14011-14106, 14260-14872, 14874-14909, 15074-15151, 16277-16416`
- Modify: `renderer/features/admin/events.ts`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`

**Interfaces:**
- Produces: `createAdminController({ state, view, modelServices, callbacks }): AdminController`.
- `AdminController` exposes `currentProfileId`, `buildModelCatalogRequestFromForm`, `refreshAdminModelCatalog`, `refreshAdminSkills`, `installAdminSuperpowersSkillPack`, `refreshAdminAgenticTools`, `refreshAdminAgenticMcp`, `reloadAdminAgenticMcp`, `testAdminAgenticMcpServer`, `installAdminAgenticMcpZip`, `setAdminAgenticMcpEnabled`, `setAdminAgenticMcpServerEnabled`, `removeAdminAgenticMcpServer`, `saveManualAdminAgenticMcpServer`, `installAdminAgenticMcpManifest`, `killAdminAgenticProcess`, `openAdminSkill`, `beginNewAdminSkill`, `saveAdminSkillEditor`, `importAdminSkillFolder`, `deleteAdminSkill`, `toggleAdminSkillPinned`, `toggleBuiltinAdminSkill`, `refreshConfig`, `refreshStatus`, `refreshTokenMeta`, `refreshJobs`, `saveAdminConfig`, `prewarmAdminEmbedding`, `rebuildAdminVectorIndex`, `startAdminVectorDrain`, and `cancelSelectedJob`.
- Produces: `createAdminFeature(dependencies): AdminView & AdminController & { bindEvents }`.

- [ ] **Step 1: Add failing controller and feature assertions**

Require `renderer/features/admin/controller.ts` and `renderer/features/admin/index.ts`; assert `createAdminController` and `createAdminFeature` exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the controller module.

- [ ] **Step 2: Move Admin form and controller declarations**

Move `bytesToAdminMegabytes`, `previewMegabytesToBytes`, `ensureMegabytesToBytes`, `ensurePositiveInt`, `ensureUnitNumber`, `previewPositiveInt`, `previewUnitNumber`, `currentProfileId`, `buildAdminApiPathsFromForm`, `readConfigForm`, and every declaration named in the `AdminController` interface into `createAdminController`.

Keep function bodies, `try/catch/finally` blocks, notice text, request payloads, and sequential `await` order unchanged. Replace calls to view functions only by destructuring the identically named methods from the provided `view` object. Receive `refreshHistory` and `refreshRuntimeModels` through `callbacks`; do not import Chat.

- [ ] **Step 3: Return the exact controller API**

Return every method listed in the `AdminController` interface. Export only the factory:

```ts
module.exports = { createAdminController };
```

- [ ] **Step 4: Compose Admin view, controller, and events**

Create `renderer/features/admin/index.ts`:

```ts
const { createAdminView } = require('./view');
const { createAdminController } = require('./controller');
const { bindAdminEvents } = require('./events');

function createAdminFeature(dependencies) {
  const view = createAdminView(dependencies);
  const controller = createAdminController({ ...dependencies, view });
  const api = { ...view, ...controller };
  return {
    ...api,
    bindEvents() {
      bindAdminEvents({
        state: dependencies.state,
        actions: {
          ...api,
          refreshHistory: dependencies.callbacks.refreshHistory
        }
      });
    }
  };
}

module.exports = { createAdminFeature };
```

- [ ] **Step 5: Register the Admin feature and switch callers**

Construct `adminFeature` in `app.ts`, register it with `registerRendererFeature(rendererContext, 'admin', adminFeature)`, and replace the temporary `adminEventContext` call with `adminFeature.bindEvents()`. Destructure the controller methods still used by bootstrap or other legacy feature code so their call sites remain unchanged during later tasks.

- [ ] **Step 6: Verify Admin behavior and error paths**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:prompt-resources
npm.cmd run smoke:agentic-mcp-management
npm.cmd run smoke:mcp-process-manager
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass and bootstrap can still call the Admin refresh API.

- [ ] **Step 7: Commit the Admin feature**

```powershell
git add -- renderer/features/admin/controller.ts renderer/features/admin/index.ts renderer/features/admin/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract admin feature"
```

### Task 14: Extract Chat history and RAG leaves

**Files:**
- Create: `renderer/features/chat/history.ts`
- Create: `renderer/features/chat/rag.ts`
- Modify: `renderer/app.ts:60-78, 2018-2203, 2372-2643, 3359-3703, 9641-9709, 15153-15278`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-llm-continuation.ts`
- Test: `scripts/smoke-chat-model-sync.ts`

**Interfaces:**
- Produces: `createChatHistory({ state }): ChatHistory`.
- `ChatHistory` exposes `setPromptResources`, `answerPolicyMessage`, `parseAssistantFromCompletion`, `parseAssistantFromSse`, `compactConversationText`, `normalizePayloadMessage`, `currentThreadPayloadMessages`, `splitHistoryForCompaction`, `buildCompactionSummaryMessage`, `buildChatAttempts`, `isPayloadTooLargeResponse`, `parseContextCapacityError`, `getThreadGroups`, `historyMessageKey`, `mergeHistoryMessages`, `messageThreadId`, `pendingMessagesForThread`, `visiblePendingMessages`, `messageClientRequestId`, `hasMatchingHistoryMessage`, `beginPendingStream`, `releaseActiveChatRequest`, `finalizeCanceledPendingChat`, and `clearPendingStream`.
- Produces: `createChatRag({ state }): ChatRag`.
- `ChatRag` exposes `renderRagSearchDebugDetails`, `renderRagTraceSummary`, `ragTraceCompactionNoticeKey`, `maybeShowRagCompactionNotice`, `applyRagTraceToDebug`, `usedRagCitationIds`, `wikiPathFromCitation`, `messageRagTrace`, `messageThinkingContent`, `messageAttachments`, `stripDuplicateThinkingContent`, `messageCitationAudit`, `messageAgenticEvents`, `agenticEventErrorMessage`, `agenticPreludeEventLabel`, `ragTraceTimingParts`, `mcpSearchStateLabel`, `ragTracePrelude`, `citationAuditTimingParts`, `citationAuditPrelude`, `buildRagCitationMap`, and `buildMarkdownCitationMap`.

- [ ] **Step 1: Add failing history and RAG module assertions**

Require both new paths and assert both factory declarations exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on `renderer/features/chat/history.ts`.

- [ ] **Step 2: Move Chat history and request-attempt logic**

Move `CHAT_HISTORY_COMPACTION`, `HISTORY_RECENT_LIMIT`, `HISTORY_ACTIVE_THREAD_LIMIT`, `WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE`, `workspacePromptResources`, `workspaceAnswerPolicyMessage`, and exactly the declarations listed in `ChatHistory` into `createChatHistory`. Implement `setPromptResources({ answerPolicy, recentSummary, fullSummary })` as the sole writer for those three prompt values and `answerPolicyMessage()` as the getter used by payload construction. Import generic format helpers and receive the same state object. Preserve array-copy behavior, summary limits, message ordering, request ownership checks, and cancellation semantics.

- [ ] **Step 3: Move RAG and citation transformations**

Move exactly the declarations listed in `ChatRag` into `createChatRag`. Import `esc`, `escAttr`, and formatting helpers from core. Preserve citation ordering, timing labels, warning selection, audit metadata, and compaction notice dedupe.

- [ ] **Step 4: Instantiate both leaves and retain existing names**

In `app.ts`, construct both factories once, destructure every returned method under its current name, and remove the original declarations. Neither module may import Admin, Knowledge, Agentic, shell, or `app.ts`.

- [ ] **Step 5: Verify history, continuation, and RAG contracts**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:context
npm.cmd run smoke:citation-audit
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with identical history compaction and citation behavior.

- [ ] **Step 6: Commit Chat leaves**

```powershell
git add -- renderer/features/chat/history.ts renderer/features/chat/rag.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract chat history and rag"
```

### Task 15: Extract Chat presentation

**Files:**
- Create: `renderer/features/chat/view.ts`
- Modify: `renderer/app.ts:1458-2370, 2690-2694, 3132-3357, 4593-4630, 4757-4795, 9729-10334, 13946-13957`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-workspace-ui.ts`
- Test: `scripts/smoke-chat-text-attachments.ts`

**Interfaces:**
- Produces: `createChatView({ state, modelServices, history, rag, callbacks }): ChatView`.
- `ChatView` exposes `workspacePromptElement`, `setActiveWorkspacePromptValue`, `workspaceChatControlsExpanded`, `resizeWorkspacePrompt`, `workspaceChatScrollElement`, `rememberWorkspaceChatScroll`, `renderWorkspaceTuningUi`, `currentWorkspaceMode`, `renderStatusSummary`, `syncWorkspaceStatusPanel`, `syncChatComposerState`, `normalizeSessionTuningValue`, `renderChatAttachmentPreview`, `renderSessionPresetButtons`, `renderModelSelect`, `renderWorkspaceSidebar`, `renderWorkspaceConversation`, `renderWorkspaceModeUi`, `showChatWikiDraftModal`, `handleChatCitationClick`, and `syncChatControls`.

- [ ] **Step 1: Add the failing Chat view assertion**

Require `renderer/features/chat/view.ts` and assert `createChatView` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the absent module.

- [ ] **Step 2: Move Chat prompt, scroll, status, and attachment presentation**

Move the Chat-specific prompt autosize wrapper, workspace scroll helpers, tuning/status/composer functions, attachment preview and its state-only add/remove helpers, session preset/model rendering, thread filtering/list/sidebar rendering, Wiki draft modal, message/citation rendering, workspace mode, conversation rendering, and `syncChatControls` into `createChatView`.

Keep shared generic DOM/scroll primitives in core. Keep Agentic prompt/scroll functions and Knowledge mobile/chip functions out of this module. Receive Knowledge draft checks and Wiki draft creation through `callbacks`.

- [ ] **Step 3: Return the exact Chat view API**

Return every method listed in `ChatView`, plus `addChatAttachmentFiles` and `removeChatAttachment` because the existing event binder calls them. Export only `createChatView`.

- [ ] **Step 4: Instantiate and update the Chat event action map**

Construct `chatView` from the existing `state`, `modelServices`, `chatHistory`, and `chatRag`. Replace the corresponding temporary action-map properties in `chatEventContext` with methods from `chatView`; keep controller callbacks pointing at the still-local functions until Task 16.

- [ ] **Step 5: Verify Chat rendering and interaction**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:markdown-security
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged Chat DOM and attachment previews.

- [ ] **Step 6: Commit Chat presentation**

```powershell
git add -- renderer/features/chat/view.ts renderer/features/chat/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract chat presentation"
```

### Task 16: Extract the Chat controller and compose the feature

**Files:**
- Create: `renderer/features/chat/controller.ts`
- Create: `renderer/features/chat/index.ts`
- Modify: `renderer/app.ts:54-59, 70, 267-271, 549-552, 620-639, 3705-3826, 4111-4115, 4297-4320, 14108-14258, 14272-14297, 15080-15251, 15400-15473, 15618-15715, 18786-18806`
- Modify: `renderer/features/chat/events.ts`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`

**Interfaces:**
- Produces: `createChatController({ state, view, history, rag, modelServices, callbacks }): ChatController`.
- `ChatController` exposes `createNewThreadId`, `persistActiveThreadId`, `applyInitialChatDefaults`, `applySessionPreset`, `refreshRuntimeModels`, `refreshHistory`, `refreshHistoryPreservingPending`, `prepareRagPayloadForSend`, `submitChatWithCompactionFallback`, `cancelActiveChat`, `sendChat`, `handleChatStream`, and `loadPromptResources`.
- Produces: `createChatFeature(dependencies): ChatView & ChatHistory & ChatRag & ChatController & { bindEvents }`.

- [ ] **Step 1: Add failing controller and feature assertions**

Require `renderer/features/chat/controller.ts` and `renderer/features/chat/index.ts`; assert both factories exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the controller module.

- [ ] **Step 2: Move Chat lifecycle and API actions**

Move `SESSION_PRESETS`, `SESSION_PRESET_LABELS`, `WORKSPACE_CHAT_MAX_TOKENS`, thread persistence, initial defaults, session preset application, payload building/preflight, runtime model refresh, history refresh/merge, pending request lifecycle, cancellation, send, Chat stream handling, and prompt resource loading into `createChatController`. `loadPromptResources()` must call `history.setPromptResources({ answerPolicy, recentSummary, fullSummary })`; `buildPayload()` must read the policy through `history.answerPolicyMessage()`. Keep request payload keys, compaction retry order, stream request ownership, render coalescing, prompt restoration, notices, and error handling unchanged.

Receive Knowledge and shell operations only through the provided callback object. Do not import either feature.

- [ ] **Step 3: Compose the Chat feature**

Create `chat/index.ts` using the same pattern as Admin: construct history, RAG, view, then controller and merge their APIs. Its `bindEvents()` action map must contain the exact Task 9 contract. Source `createNewThreadId`, `persistActiveThreadId`, `applySessionPreset`, `refreshRuntimeModels`, `cancelActiveChat`, and `sendChat` from the controller; Chat render/scroll/composer names from the view; `pendingMessagesForThread` and `clearPendingStream` from history; `fallbackModelId` from `modelServices`; `chatAttachmentFilesFromClipboard` from the injected core attachment API; `focusElementWithoutScroll` and `showChatNotice` from core DOM; and `hasDirtyWikiSourceDrafts`, `wikiEditorFormIsDirty`, and `resizeAgenticPrompt` from `dependencies.callbacks`.

- [ ] **Step 4: Register Chat and update bootstrap/stream callers**

Register `chatFeature` in `rendererContext`. Replace temporary Chat event wiring with `chatFeature.bindEvents()`. Update bootstrap and preload subscription call sites to use `chatFeature.loadPromptResources`, `chatFeature.applyInitialChatDefaults`, `chatFeature.handleChatStream`, `chatFeature.refreshRuntimeModels`, and `chatFeature.refreshHistory`.

- [ ] **Step 5: Verify Chat lifecycle and failure handling**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; bootstrap ordering, stream completion, retries, and prompt resources remain unchanged.

- [ ] **Step 6: Commit the Chat feature**

```powershell
git add -- renderer/features/chat/controller.ts renderer/features/chat/index.ts renderer/features/chat/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract chat feature"
```

### Task 17: Extract Knowledge tree and change-set leaves

**Files:**
- Create: `renderer/features/knowledge/tree.ts`
- Create: `renderer/features/knowledge/review.ts`
- Modify: `renderer/app.ts:1-17, 32-41, 10402-12433, 12544-12996, 16261-16275, 16575-16584, 16625-16647`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Produces: `createKnowledgeTree({ state, callbacks }): KnowledgeTree`.
- `KnowledgeTree` exposes `wikiPageCategory`, `wikiSortOrder`, `wikiSortablePagesForCategory`, `canDeleteWikiDoc`, `clearWikiEditorMode`, `wikiTreeLayer`, `wikiPathLayer`, `wikiDocByPath`, `wikiTreeAncestorPaths`, `wikiTreeRefreshPathsForDocMove`, `wikiRowsForLayer`, `wikiDirectCreateDraftFromSource`, `wikiFolderDescendantDocCount`, `wikiDocFileName`, `setWikiMoveDocSelected`, `selectedWikiMoveDocs`, `selectedWikiDeleteDocs`, `clearWikiMoveSelection`, `openWikiFolderDraft`, `wikiDirectSourceProvenance`, `openWikiFolderMoveDraft`, `wikiFolderDraftTargetPath`, `wikiFolderMoveTargetPath`, `rewriteWikiClientPathState`, `removeWikiClientPathState`, `focusWikiFolderDraftName`, `wikiSelectionModeEnabled`, `buildWikiTree`, `renderWikiStructureList`, and `handleKnowledgeTreeScroll`.
- Produces: `createKnowledgeReview({ state, callbacks }): KnowledgeReview`.
- `KnowledgeReview` exposes `activeMaterializedDocForRaw`, `normalizeWikiChangeSetItem`, `normalizeWikiChangeSet`, `rememberWikiChangeSet`, `hydrateWikiChangeSetCurrentDocs`, `resetToRawSourceDetail`, `renderWikiChangeSetPreview`, `renderWikiChangeSetReview`, `collectMaterializedDoc`, `findWikiChangeSet`, and `collectWikiChangeSetDraft`.

- [ ] **Step 1: Add failing Knowledge leaf assertions**

Require `tree.ts` and `review.ts`; assert `createKnowledgeTree` and `createKnowledgeReview` exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the tree module.

- [ ] **Step 2: Move tree constants, path transforms, and tree rendering**

Move the Wiki tab/tree constants, path/category/sort/filter helpers, tree cache/pagination helpers, folder/move selection state helpers, tree construction, and navigator/tree rendering into `createKnowledgeTree`.

Keep API calls such as list/detail loading in `app.ts` for Task 19. Receive those calls through `callbacks` where tree scrolling or lazy expansion invokes them. Preserve thresholds exactly: large-list `1000`, initial page `40`, node page `100`, and filter page `300`.

- [ ] **Step 3: Move change-set review state and rendering**

Move the existing `require('../src/wikiChangeSetReviewState')` import from `app.ts` to `knowledge/review.ts`, adjusting it to `../../../src/wikiChangeSetReviewState`. Move materialized draft selection, normalization, coverage, editor, preview, and collection functions into `createKnowledgeReview`. Preserve omission acceptance, selected item IDs, base revision/hash checks, and generated apply payloads exactly.

- [ ] **Step 4: Return and instantiate the two APIs**

Return every method listed in the task interfaces. Instantiate `knowledgeTree` and `knowledgeReview` in `app.ts`, destructure their methods under existing names, and remove the moved declarations. Provide lazy-load/detail callbacks as closures so they resolve the still-local controller functions when invoked.

- [ ] **Step 5: Verify tree and review behavior**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-replacement-plan
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; lazy pagination, folder moves, dirty drafts, and change-set coverage remain unchanged.

- [ ] **Step 6: Commit Knowledge leaves**

```powershell
git add -- renderer/features/knowledge/tree.ts renderer/features/knowledge/review.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract knowledge tree review"
```

### Task 18: Extract Knowledge presentation

**Files:**
- Create: `renderer/features/knowledge/view.ts`
- Modify: `renderer/app.ts:667-916, 2772-2805, 10286-10292, 12392-13862`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Produces: `createKnowledgeView({ state, tree, review, callbacks }): KnowledgeView`.
- `KnowledgeView` exposes `updateWikiRawBodySizeMeter`, `wikiDocManagementMode`, `wikiSourceDraftIsDirty`, `rememberWikiEditorDraftFromForm`, `clearWikiEditorBaseline`, `rememberWikiSourceDraft`, `syncWikiSourceDirtyUi`, `confirmWikiSourceNavigation`, `isKnowledgeStackMode`, `setKnowledgeMobilePane`, `chipFieldLimitForId`, `chipFieldValuesFromId`, `renderKnowledgeSummary`, `renderChipItemsHtml`, `wikiImportErrorMessage`, `wikiKbImportErrorMessage`, `renderKbZipStatus`, `renderKnowledgeWorkbench`, `wikiDetailFormPayload`, and `wikiTypeFromPath`.

- [ ] **Step 1: Add the failing Knowledge view assertion**

Require `renderer/features/knowledge/view.ts` and assert `createKnowledgeView` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the missing view module.

- [ ] **Step 2: Move Knowledge-only presentation blocks**

Move raw body size, freshness/management badge, source/editor dirty UI, chip/mobile, navigator toolbar, document action/body, Markdown host, change-set panel mount, materialized editor, source/read detail, context, revisions, lint, relations, import, KB ZIP, workbench, and Knowledge summary rendering into `createKnowledgeView`.

Use the provided `tree` and `review` APIs for tree/change-set calculations. Keep direct `window.ChatMarkdownViewer` calls, Markdown options, DOM IDs, data attributes, HTML order, and unmount-before-render behavior unchanged.

- [ ] **Step 3: Return and instantiate the stable view API**

Return exactly the methods listed in `KnowledgeView`. Keep other rendering helpers private inside the factory. Instantiate `knowledgeView`, destructure the returned names in `app.ts`, and update `knowledgeEventContext.actions` to use the view/tree/review method references.

- [ ] **Step 4: Verify Knowledge DOM and Markdown lifecycle**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:markdown-security
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged Wiki DOM, Markdown, import, and detail contracts.

- [ ] **Step 5: Commit Knowledge presentation**

```powershell
git add -- renderer/features/knowledge/view.ts renderer/features/knowledge/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract knowledge presentation"
```

### Task 19: Extract the Knowledge controller and compose the feature

**Files:**
- Create: `renderer/features/knowledge/controller.ts`
- Create: `renderer/features/knowledge/index.ts`
- Modify: `renderer/app.ts:10549-11269, 14911-15072, 15594-15616, 16210-16807`
- Modify: `renderer/features/knowledge/events.ts`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`

**Interfaces:**
- Produces: `createKnowledgeController({ state, tree, review, view, callbacks }): KnowledgeController`.
- `KnowledgeController` exposes `loadWikiTreeChildren`, `refreshWikiStateAfterDocMove`, `refreshWikiStateAfterDocBulkMove`, `refreshWikiStateAfterDocBulkDelete`, `loadMoreWikiTreeDocs`, `loadMoreWikiFilterDocs`, `loadWikiDocDetail`, `refreshSelectedWikiDocDetail`, `refreshWikiChangeSets`, `refreshWikiState`, `syncWikiImportState`, `syncWikiKbImportState`, `syncVectorState`, `refreshKbStats`, `runWikiAction`, `saveWikiRawSourceEditor`, `materializeWikiRawSource`, `cancelWikiMaterialize`, `openWikiChangeSet`, `applyWikiChangeSet`, `rejectWikiChangeSet`, `draftWikiEditWithLlm`, `loadWikiRevisions`, `runWikiLint`, and `handleWikiMaterializeStream`.
- Produces: `createKnowledgeFeature(dependencies): KnowledgeTree & KnowledgeReview & KnowledgeView & KnowledgeController & { bindEvents }`.

- [ ] **Step 1: Add failing controller and feature assertions**

Require `knowledge/controller.ts` and `knowledge/index.ts`; assert both factory declarations exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the controller module.

- [ ] **Step 2: Move Knowledge loading and mutation actions**

Move list/tree/detail/change-set loading, incremental refresh after move/delete, Wiki refresh/import/vector synchronization, materialize stream handling, CRUD/materialize/change-set/revision/lint actions, and their exact error mapping into `createKnowledgeController`.

Keep direct API method names, payload keys, optimistic state writes, confirmation boundaries, stale-hash checks, refresh order, notice strings, and `try/catch/finally` behavior unchanged. Receive Admin `refreshJobs` and Chat/shell rendering only through callbacks.

- [ ] **Step 3: Compose the Knowledge feature**

Create `knowledge/index.ts` in this construction order: tree, review, view, controller. Use closure callbacks for tree/review operations that need controller methods after construction. Merge the four APIs. Its `bindEvents()` action map must contain the exact Task 10 contract: source Wiki/tree/review/view/controller names from the merged API; source `formatNumber`, `parseTags`, `parseDelimitedValues`, and `serializeDelimitedValues` from core format; source `showIngestNotice` from core DOM; source `withUiBusy`, `refreshJobs`, and `cancelSelectedJob` from `dependencies.callbacks`. Pass no additional feature object and import no sibling feature.

- [ ] **Step 4: Register Knowledge and update bootstrap/stream wiring**

Register `knowledgeFeature` in `rendererContext`, replace temporary Knowledge event wiring with `knowledgeFeature.bindEvents()`, update the Wiki materialize preload subscription to `knowledgeFeature.handleWikiMaterializeStream`, and update bootstrap refresh calls to the feature API.

- [ ] **Step 5: Verify Knowledge end-to-end contracts**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:wiki-lifecycle
npm.cmd run smoke:wiki-materialize
npm.cmd run smoke:wiki-import-folder
npm.cmd run smoke:wiki-kb-zip
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; Wiki loading, mutation, materialize, import/export, and jobs behavior remain unchanged.

- [ ] **Step 6: Commit the Knowledge feature**

```powershell
git add -- renderer/features/knowledge/controller.ts renderer/features/knowledge/index.ts renderer/features/knowledge/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract knowledge feature"
```

### Task 20: Extract Agentic transcript transformation

**Files:**
- Create: `renderer/features/agentic/transcript.ts`
- Modify: `renderer/app.ts:209-260, 2429-2476, 5895-5977, 6026-6064, 6141-7105, 7177-7290, 7776-8083, 8131-8601`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Produces: `createAgenticTranscript({ state }): AgenticTranscript`.
- `AgenticTranscript` exposes `agenticCommandFromPrompt`, `normalizeAgenticCommandForDisplay`, `agenticCommandFromRun`, `agenticRunDisplayPrompt`, `renderAgenticCommandBadge`, `agenticRunTitle`, `agenticRunTimeLabel`, `agenticRunIdValue`, `agenticRunThreadId`, `agenticRunWorkspaceId`, `mergeAgenticRunEventList`, `mergeAgenticFinalEventList`, `mergeAgenticRunPreservingLocal`, `agenticRunEventList`, `agenticRunTranscriptSegments`, `agenticEventLabel`, `agenticEventSummary`, `agenticEventRequiresApproval`, `agenticEventNeedsTranscriptRender`, `agenticEventCanPatchLiveTranscript`, `agenticEventOutputText`, `agenticRunMessages`, `agenticErrorGroups`, `agenticSegmentTitle`, and `agenticSegmentSummary`.

- [ ] **Step 1: Add a failing transcript module assertion**

Require `renderer/features/agentic/transcript.ts` and assert `createAgenticTranscript` exists. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the absent module.

- [ ] **Step 2: Move command, event merge, and transcript segment declarations**

Move Agentic command constants, readable text/reasoning joiners, command parsing/display, run identity/time helpers, event retention/merge/canonicalization, segment construction/upsert, error detail/recovery, label/summary, output text, message mapping, and step/error grouping into `createAgenticTranscript`.

Keep every event kind, retention cap, merge key, segment ID, newline normalization, replay dedupe rule, error grouping key, and user-visible label unchanged. Import only core format helpers; receive the state object through the factory.

- [ ] **Step 3: Return and instantiate the transcript API**

Return exactly the methods listed in `AgenticTranscript`; keep the lower-level merge, segment, label, and rendering helpers private inside the factory. Source-inspection smokes still see those private function declarations through `readRendererSourceTree`. Instantiate once in `app.ts` and destructure the returned API under the same names so the current view/controller remains unchanged.

- [ ] **Step 4: Verify transcript behavior**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-thinking-history-merge
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-error-surface
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with the same transcript segments, replay dedupe, grouped errors, and live output text.

- [ ] **Step 5: Commit Agentic transcript extraction**

```powershell
git add -- renderer/features/agentic/transcript.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract agentic transcript"
```

### Task 21: Extract Agentic view and Git modules

**Files:**
- Create: `renderer/features/agentic/view.ts`
- Create: `renderer/features/agentic/git.ts`
- Modify: `renderer/app.ts:3317-3357, 5979-5999, 7303-7774, 7908-9396`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-agentic-workspace-ui.ts`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Produces: `createAgenticGit({ state, callbacks }): AgenticGit` with `renderAgenticGitPanel`, `renderAgenticGitModal`, `refreshAgenticGit`, `initSelectedAgenticGitRepository`, and `runSelectedAgenticGitAction`.
- Produces: `createAgenticView({ state, transcript, git, modelServices, callbacks }): AgenticView`.
- `AgenticView` exposes `renderAgenticView`, `renderAgenticMessages`, `renderAgenticRunMessagesFromState`, `renderAgenticRunList`, `renderAgenticApprovalList`, `renderAgenticOutputApprovalPanel`, `renderAgenticAnswerViewer`, `renderAgenticModelControl`, `resizeAgenticPrompt`, `resetAgenticOutputScrollState`, `appendAgenticLiveOutput`, `appendAgenticLiveThinking`, and `handleAgenticLazyDetailsToggle`.

- [ ] **Step 1: Add failing view and Git module assertions**

Require both new paths and assert `createAgenticView` and `createAgenticGit` exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on `agentic/view.ts`.

- [ ] **Step 2: Move Agentic Git rendering and actions**

Move Git scope/file/worktree HTML, panel/modal rendering, refresh/init/action functions, and their state helpers into `createAgenticGit`. Keep preload calls, selected path, modal state, busy flags, confirmation prompts, commit/worktree fields, and error notices unchanged.

- [ ] **Step 3: Move Agentic presentation and live DOM mutation**

Move command menu rendering, run/approval/workspace/todo panels, lazy code hydration, transcript segment DOM, Markdown lifecycle, answer viewer, model control, prompt focus, messages, scroll pinning/jump behavior, live output/thinking patching, and `renderAgenticView` into `createAgenticView`. Call `transcript.renderAgenticCommandBadge` instead of duplicating the badge declaration.

Use the provided `transcript`, `git`, and `modelServices` APIs. Keep direct `window.ChatMarkdownViewer` calls, dataset names, animation-frame scheduling, scroll tokens, counters, and partial/full render decisions unchanged.

- [ ] **Step 4: Instantiate and update Agentic events**

Construct `agenticGit` then `agenticView`, destructure their public methods under existing names, and replace matching properties in the Agentic event action map. Keep run lifecycle callbacks local until Task 22.

- [ ] **Step 5: Verify Agentic UI, Git, and scrolling**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-git
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged transcript DOM, prompt behavior, scroll pinning, approvals, and Git UI.

- [ ] **Step 6: Commit Agentic presentation**

```powershell
git add -- renderer/features/agentic/view.ts renderer/features/agentic/git.ts renderer/features/agentic/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract agentic presentation"
```

### Task 22: Extract the Agentic controller, smoke hook, and feature composition

**Files:**
- Create: `renderer/features/agentic/controller.ts`
- Create: `renderer/features/agentic/smoke-hook.ts`
- Create: `renderer/features/agentic/index.ts`
- Modify: `renderer/app.ts:553-557, 3239-3315, 4225-4248, 6001-6439, 7148-7175, 15280-16208, 18808-18994`
- Modify: `renderer/features/agentic/events.ts`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`

**Interfaces:**
- Produces: `createAgenticController({ state, transcript, view, git, modelServices, callbacks }): AgenticController`.
- `AgenticController` exposes `createNewAgenticThreadId`, `agenticThreadModel`, `agenticModelLocked`, `resolveAgenticModelSelection`, `addAgenticAttachmentFiles`, `removeAgenticAttachment`, `applyAgenticCommandDraft`, `startNewAgenticConversation`, `selectAgenticWorkspace`, `openSelectedAgenticWorkspace`, `refreshAgenticRuns`, `restoreAgenticWorkspaceSelection`, `refreshAgenticApprovals`, `decideAgenticApproval`, `handleAgenticApprovalClick`, `startAgenticRun`, `cancelAgenticRun`, and `handleAgenticStream`.
- Produces: `installAgenticSmokeRenderHook({ state, transcript, view, controller }): void` with the existing global hook contract.
- Produces: `createAgenticFeature(dependencies): AgenticTranscript & AgenticView & AgenticGit & AgenticController & { bindEvents, installSmokeHook }`.

- [ ] **Step 1: Add failing controller, hook, and feature assertions**

Require all three new paths and assert `createAgenticController`, `installAgenticSmokeRenderHook`, and `createAgenticFeature` exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the controller module.

- [ ] **Step 2: Move Agentic state and lifecycle actions**

Move `createNewAgenticThreadId`, `agenticThreadModel`, `agenticModelLocked`, `resolveAgenticModelSelection`, attachment state mutation, command draft application, run selection/update/append helpers not already owned by transcript, final replay buffer, workspace/thread selection, run refresh, approvals, start/cancel, stream handling, and model-lock recovery into `createAgenticController`.

Keep preload payloads, pending run shape, model selection/lock logic, request ownership, continuation model choice, event append order, final reconciliation, notices, error details, and `finally` cleanup unchanged. Receive Chat attachment transforms from core and Admin/runtime model refresh through callbacks.

- [ ] **Step 3: Move the smoke hook without changing its surface**

Move `agenticSmokeRenderHookEnabled()` and the complete `installAgenticSmokeRenderHook()` body into `smoke-hook.ts`. Receive all previously closed-over operations through its argument. Keep the current localStorage enable keys, global property name, methods, snapshot fields, render counters, stream defaults, and scroll snapshot unchanged.

- [ ] **Step 4: Compose and register the Agentic feature**

Create `agentic/index.ts` in this order: transcript, Git, view, controller. Merge their APIs. Expose `bindToggleEvent()` with `bindAgenticToggleEvent({ actions: api })`. Expose `bindEvents()` with the exact Task 8 action contract: source view methods from the view API; Git methods from the Git API; lifecycle, attachment, workspace, approval, and run methods from the controller; `agenticCapableModelRecords` from `modelServices`; and `chatAttachmentFilesFromClipboard` from the injected core attachment API. Expose `installSmokeHook()` using the hook module. Register the resulting feature in `rendererContext`, replace the temporary action map, update bootstrap to call `agenticFeature.installSmokeHook()`, and point the Agentic stream/run callers at the feature API.

- [ ] **Step 5: Verify Agentic lifecycle and hook contracts**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:agentic-approval-resume
npm.cmd run smoke:agentic-cancel
npm.cmd run smoke:agentic-error-surface
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass with unchanged hook snapshots, stream ownership, approval continuation, cancellation, and final reconciliation.

- [ ] **Step 6: Commit the Agentic feature**

```powershell
git add -- renderer/features/agentic/controller.ts renderer/features/agentic/smoke-hook.ts renderer/features/agentic/index.ts renderer/features/agentic/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): extract agentic feature"
```

### Task 23: Extract shell presentation and reduce `app.ts` to the composition root

**Files:**
- Create: `renderer/features/shell/view.ts`
- Create: `renderer/features/shell/shutdown.ts`
- Create: `renderer/features/shell/index.ts`
- Modify: `renderer/app.ts:19-31, 1391-1456, 1635-2001, 4297-4311, 4757-4820, 9398-9874, 18996-19135`
- Modify: `renderer/features/shell/events.ts`
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Test: `scripts/smoke-renderer-bootstrap-resilience.ts`

**Interfaces:**
- Produces: `createShellView({ state, callbacks }): ShellView` with `renderViews`, `updateView`, `renderMenu`, `setView`, `setPrimaryNavigationOpen`, conversation-find methods, shared busy state, and global shell status methods.
- Produces: `createShutdownView(): { renderShutdownProgress }`.
- Produces: `createShellFeature(dependencies): ShellView & { renderShutdownProgress, bindEvents }`.
- Leaves in `renderer/app.ts`: imports, one state/context construction, feature callback closure map, five feature factory calls/registrations, ordered event binding, preload subscriptions, `bootstrap()`, and the terminal `bootstrap().catch(...)`.

- [ ] **Step 1: Add failing shell view, shutdown, and feature assertions**

Require all three new paths and assert `createShellView`, `createShutdownView`, and `createShellFeature` exist. Run `npm.cmd run smoke:renderer-modules`.

Expected: FAIL on the shell view module.

- [ ] **Step 2: Move global shell presentation**

Move `VIEW_META`, `MENU`, conversation-find state/UI/highlighting, busy state, navigation/view switching, global menu/sidebar shell, `renderViews`, `updateView`, and shared shell render coordination into `createShellView`. Receive Chat, Knowledge, Agentic, and Admin render operations through callbacks; do not import their modules.

- [ ] **Step 3: Move shutdown rendering verbatim**

Move `SHUTDOWN_PHASES`, `shutdownStartedAt`, `shutdownElapsedTimer`, `formatShutdownElapsed`, and `renderShutdownProgress` into `createShutdownView`. Preserve phase keys, progress percentages, text, timer interval, ARIA attributes, and completion cleanup.

- [ ] **Step 4: Compose the shell and preserve event order**

Create `shell/index.ts` from shell view, shutdown view, and shell events. Keep the final ordered event registration in `app.ts` as:

```ts
shellFeature.bindEvents();
agenticFeature.bindToggleEvent();
shellFeature.bindQuickViewEvents();
agenticFeature.bindEvents();
chatFeature.bindEvents();
knowledgeFeature.bindEvents();
adminFeature.bindEvents();
```

Expose `bindQuickViewEvents()` from shell events and `bindToggleEvent()` from Agentic so this sequence matches the original `bindEvents()` order exactly.

- [ ] **Step 5: Rewrite `app.ts` as explicit composition and bootstrap**

Construct a callback object whose methods close over `let shellFeature`, `let chatFeature`, `let knowledgeFeature`, `let agenticFeature`, and `let adminFeature`. Each callback forwards to a named method on one feature. Factories must store these closures without invoking a cross-feature callback during construction. Construct and register Admin, Chat, Knowledge, Agentic, then shell; all five registrations must finish before rendering or binding events.

Keep the bootstrap statement order exactly:

1. render static views and update the active view;
2. bind events and install the Agentic smoke hook;
3. sync Chat controls and Admin config form;
4. guard the preload bridge;
5. subscribe Chat, Wiki materialize, and shutdown streams;
6. load prompt resources;
7. load runtime config and apply initial Chat defaults;
8. run the same initial refresh list through `Promise.allSettled` in the same array order;
9. start the 2,500 ms jobs poller.

- [ ] **Step 6: Add the final line-budget and composition assertions**

In the boundary smoke, count `renderer/app.ts` lines and require at most 1,500. Also fail if `app.ts` contains declarations matching `function renderAgentic`, `function renderKnowledge`, `function renderAdmin`, `async function sendChat`, or `function handleChatStream`.

Run: `npm.cmd run smoke:renderer-modules`

Expected: PASS with the composition-only entry below the line budget.

- [ ] **Step 7: Verify bootstrap, shell, and all feature entry contracts**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-modules
```

Expected: all commands pass; preload guarding and partial bootstrap failure handling are unchanged.

- [ ] **Step 8: Commit the composition root**

```powershell
git add -- renderer/features/shell/view.ts renderer/features/shell/shutdown.ts renderer/features/shell/index.ts renderer/features/shell/events.ts renderer/features/agentic/events.ts renderer/app.ts scripts/smoke-renderer-module-boundaries.ts
git commit -m "refactor(renderer): compose modular renderer"
```

### Task 24: Enforce dependency direction and run full verification

**Files:**
- Modify: `scripts/smoke-renderer-module-boundaries.ts`
- Modify: `README.md`
- Test: all renderer modules and smoke suites

**Interfaces:**
- Enforces: `app.ts -> features -> core`.
- Enforces: no feature imports a different feature.
- Enforces: core imports neither features nor `app.ts`.
- Enforces: `renderer/app.ts` remains the sole entry and at most 1,500 lines.

- [ ] **Step 1: Write the failing cross-feature dependency fixture**

In the boundary smoke's temporary fixture, change the Chat fixture source to `require('../knowledge/view');`, create `renderer/features/knowledge/view.ts`, and update the fixture file-count assertion from `2` to `3`. Add a helper that resolves each relative CommonJS require and asserts the source and target feature directory names match.

Run: `npm.cmd run smoke:renderer-modules`

Expected: FAIL with `cross-feature renderer dependency` for the injected fixture.

- [ ] **Step 2: Implement the dependency checker and make the fixture self-verifying**

Implement these rules in the smoke:

```ts
function normalizedFeatureName(absolutePath) {
  const parts = absolutePath.split(path.sep);
  const featuresIndex = parts.lastIndexOf('features');
  return featuresIndex >= 0 ? String(parts[featuresIndex + 1] || '') : '';
}

function relativeRequires(source) {
  return [...source.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)].map((match) => match[1]);
}
```

For each renderer feature file, resolve every relative require with `path.resolve(path.dirname(file), request)`. If both source and target have non-empty feature names, assert they are equal. In the temporary fixture, catch the expected assertion and assert its message contains `cross-feature renderer dependency`; the real repository scan must not be caught.

- [ ] **Step 3: Assert all required final modules and binders**

The final required path list must include every file in the Locked File Structure section. The aggregate source must contain `bindShellEvents`, `bindChatEvents`, `bindKnowledgeEvents`, `bindAgenticEvents`, and `bindAdminEvents`.

- [ ] **Step 4: Update the repository tree documentation**

In `README.md`, replace the single `renderer/app.ts # Chat, Knowledge, Agentic, Admin UI` tree description with the final `renderer/core/` and `renderer/features/` layout. Do not change product behavior documentation or version text in this task.

- [ ] **Step 5: Run formatting and structural checks**

Run:

```powershell
git diff --check
npm.cmd run build
npm.cmd run smoke:renderer-modules
```

Expected: no whitespace errors; build and boundary smoke pass.

- [ ] **Step 6: Run targeted renderer suites**

Run:

```powershell
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run smoke:agentic-entry-contract
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-completion-ui
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:prompt-resources
```

Expected: every targeted command exits 0.

- [ ] **Step 7: Run the complete smoke suite**

Run: `npm.cmd run smoke:all`

Expected: PASS for every suite listed by `scripts/smoke-all.ts`, followed by its final JSON success summary.

- [ ] **Step 8: Inspect final scope and commit verification guards**

Run:

```powershell
git status --short
git diff --stat HEAD~1
git diff -- renderer/app.ts renderer/core renderer/features scripts/renderer-source.ts scripts/smoke-renderer-module-boundaries.ts README.md
```

Confirm no CSS, HTML, preload, IPC, main-process, generated `build/`, or unrelated user files are staged. Then commit:

```powershell
git add -- README.md scripts/smoke-renderer-module-boundaries.ts
git commit -m "test(renderer): enforce module boundaries"
```
