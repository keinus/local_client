# Cross-Surface Slate Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved low-saturation slate-blue dark workbench system to Admin, Chat, Agentic, and Knowledge while preserving every existing renderer, preload, IPC, security, and feature behavior contract.

**Architecture:** Promote the approved palette into the shared v3 token layer, then migrate the persistent shell and each feature-owned stylesheet in isolated, test-first tasks. Keep the existing feature markup, state, event delegation, and facade boundaries authoritative; add markup only if an existing styling hook cannot express the approved command-bar or landmark grouping. Finish with one cross-surface Electron/CDP gate that verifies computed colors, focus, overflow, responsive transitions, and opt-in screenshots against the approved visual.

**Tech Stack:** Electron 41, TypeScript 5.9 in CommonJS style, renderer-owned HTML/CSS, existing DOM rendering utilities, esbuild, Node smoke scripts, Chrome DevTools Protocol, Git.

## Global Constraints

- Source of truth: `docs/superpowers/specs/2026-08-12-cross-surface-slate-redesign-design.md`.
- Accepted visual: `docs/superpowers/specs/assets/2026-08-12-cross-surface-slate-redesign.png`.
- Use these exact shared colors: background `#0c1118`, navigation `#0f1621`, surface `#131b26`, raised surface `#1a2533`, hover `#202d3d`, border `#304054`, strong border `#41556d`, accent `#6f8fb7`, accent strong `#94afd0`, selected tint `rgba(111, 143, 183, 0.16)`, primary text `#eef2f7`, muted text `#9ba8b8`, faint text `#748297`, warning `#c59a5a`, danger `#d4777b`.
- Remove green, emerald, teal, cyan, and fluorescent accents from Admin, Chat, Agentic, Knowledge, and the persistent shell. Success uses slate accent plus an icon or label.
- Preserve the persistent 246px global navigation and the existing Chat, Agentic, Knowledge, and Admin information architecture.
- Preserve every existing DOM ID, `data-*` action attribute, ARIA relationship, renderer facade, callback order, preload method, IPC payload, state shape, data model, and error boundary.
- Do not add a framework, state library, icon package, font, runtime dependency, route, config key, or product feature.
- Do not weaken Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity`.
- Keep CommonJS modules, two-space indentation, semicolons, single quotes, and UTF-8 Korean copy.
- Do not edit generated `build/`, `dist/`, or `output/` files directly. Generate them with repository scripts.
- Preserve the user's untracked `PersonalArchive-0.6.27-app.asar.zip` and `PersonalArchive-0.6.28-app.asar.zip`; never stage them.
- Follow red-green-refactor for every task: add the named failing assertion, observe `SMOKE FAIL:`, make the smallest production change, rerun focused gates, run `git diff --check`, and commit only the task's intentional files.
- Keep visual QA captures under `output/cross-surface-slate-redesign/` and do not commit them.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `renderer/index.html` | Advertise the app's dark color scheme to Chromium. |
| `renderer/styles-v3/00-tokens.css` | Own the exact shared slate palette, semantic colors, radii, focus ring, and legacy token bridge. |
| `renderer/styles-v3/10-base.css` | Apply dark page/background/text defaults without changing renderer behavior. |
| `renderer/styles-v3/20-primitives.css` | Apply shared control, notice, field, and focus states to the slate tokens. |
| `renderer/styles-v3/30-shell.css` | Style the persistent global navigation and shell using the shared palette. |
| `renderer/styles-v3/40-chat.css` | Own Chat conversation rail, command-bar treatment, dark transcript, citations, and composer. |
| `renderer/styles-v3/50-agentic.css` | Own Agentic run header, center canvas, transcript/activity states, composer, and inspector. |
| `renderer/styles-v3/60-knowledge.css` | Own Knowledge toolbar, explorer, dark document/editor surfaces, relation panels, and sync/import states. |
| `renderer/styles-v3/70-admin.css` | Preserve the Admin control deck while delegating its palette to shared slate tokens. |
| `renderer/styles-v3/80-markdown.css` | Make Chat/Agentic/Knowledge prose, tables, code, quotes, links, citations, and copy actions readable on dark surfaces. |
| `renderer/styles-v3/90-responsive.css` | Preserve existing drawers and collapse transitions; fix only verified cross-surface overflow. |
| `scripts/smoke-slate-theme.ts` | Static contract for exact shared tokens, feature dark surfaces, forbidden legacy accents, and capture hooks. |
| `scripts/smoke-admin-diagnostics-ui.ts` | Retarget existing Admin visual constants from emerald graphite to slate graphite. |
| `scripts/smoke-workspace-ui.ts` | Add live Chat computed-color, focus, and dark-prose contrast assertions to existing interaction coverage. |
| `scripts/smoke-agentic-workspace-ui.ts` | Add Agentic selector/state ownership assertions for the dark run workspace. |
| `scripts/smoke-knowledge-wiki-ui.ts` | Add Knowledge selector/state ownership assertions for the dark document workbench. |
| `scripts/smoke-cross-surface-ui.ts` | Drive all four views through CDP at approved viewports and optionally capture screenshots. |
| `scripts/smoke-all.ts` | Include the non-interactive slate-theme contract in the complete suite. |
| `package.json` | Expose `smoke:slate-theme` and `smoke:cross-surface-ui`. |

No production TypeScript view file is scheduled for modification. Existing markup already exposes the approved layout hooks: `.conversation-stage-head`, `.agentic-run-header`, `.knowledge-shell-header`, `.admin-command-bar`, the feature rails, canvases, composers, and inspectors. If implementation proves one hook insufficient, stop at that task's review checkpoint and amend this plan before changing markup.

---

### Task 1: Establish the Shared Slate Theme Contract

**Files:**
- Create: `scripts/smoke-slate-theme.ts`
- Modify: `package.json:8-210`
- Modify: `scripts/smoke-all.ts:10-165`
- Modify: `renderer/index.html:4-8`
- Modify: `renderer/styles-v3/00-tokens.css:1-97`
- Modify: `renderer/styles-v3/10-base.css:1-224`
- Modify: `renderer/styles-v3/20-primitives.css:1-247`
- Modify: `renderer/styles-v3/30-shell.css:1-258`

**Interfaces:**
- Consumes: existing `--v3-*` semantic token names and their legacy aliases.
- Produces: the exact shared slate values consumed by Tasks 2-5 and `npm run smoke:slate-theme`.

- [ ] **Step 1: Create the failing shared-theme smoke**

Create `scripts/smoke-slate-theme.ts` with the following foundation:

```ts
/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, expected, message) {
  assert(source.includes(expected), message);
}

function assertExcludesAny(source, values, label) {
  for (const value of values) {
    assert(!source.toLowerCase().includes(String(value).toLowerCase()), `${label} retained ${value}`);
  }
}

const LEGACY_SHELL_ACCENTS = Object.freeze([
  '#3f837b', '#2f6f68', '#4d968d', '#34766f',
  'rgba(63, 131, 123', 'rgba(105, 181, 171'
]);

function checkSharedTheme() {
  const html = read('renderer/index.html');
  const tokens = read('renderer/styles-v3/00-tokens.css');
  const shell = read('renderer/styles-v3/30-shell.css');
  const expectedTokens = {
    '--v3-bg': '#0c1118',
    '--v3-surface': '#131b26',
    '--v3-surface-soft': '#1a2533',
    '--v3-surface-strong': '#202d3d',
    '--v3-nav': '#0f1621',
    '--v3-line': '#304054',
    '--v3-line-strong': '#41556d',
    '--v3-text': '#eef2f7',
    '--v3-text-soft': '#9ba8b8',
    '--v3-text-faint': '#748297',
    '--v3-accent': '#6f8fb7',
    '--v3-accent-strong': '#94afd0',
    '--v3-warning': '#c59a5a',
    '--v3-danger': '#d4777b'
  };
  for (const [name, value] of Object.entries(expectedTokens)) {
    assertIncludes(tokens, `${name}: ${value};`, `shared token changed: ${name}`);
  }
  assertIncludes(tokens, '--v3-accent-soft: rgba(111, 143, 183, 0.16);', 'selected tint changed');
  assertIncludes(tokens, '--v3-success: var(--v3-accent);', 'success should reuse slate accent');
  assertIncludes(html, '<meta name="color-scheme" content="dark" />', 'Chromium dark color scheme missing');
  assertExcludesAny(`${tokens}\n${shell}`, LEGACY_SHELL_ACCENTS, 'shared shell');
}

function main() {
  checkSharedTheme();
  console.log(JSON.stringify({ ok: true, theme: 'slate', surfaces: ['shared', 'shell'] }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
```

Add this script to `package.json`:

```json
"smoke:slate-theme": "npm run build:node && node build/scripts/smoke-slate-theme.js",
```

Insert `nodeScript('smoke-slate-theme')` in `scripts/smoke-all.ts` immediately after `smoke-admin-diagnostics-ui`.

- [ ] **Step 2: Run the contract and verify it fails on the current light/emerald tokens**

Run:

```powershell
npm.cmd run smoke:slate-theme
```

Expected: exit nonzero with `SMOKE FAIL: shared token changed: --v3-bg`.

- [ ] **Step 3: Replace shared tokens and the color-scheme declaration**

Change the top-level palette in `00-tokens.css` to:

```css
:root {
  color-scheme: dark;

  --v3-bg: #0c1118;
  --v3-surface: #131b26;
  --v3-surface-soft: #1a2533;
  --v3-surface-strong: #202d3d;
  --v3-nav: #0f1621;
  --v3-nav-soft: #1a2533;
  --v3-line: #304054;
  --v3-line-strong: #41556d;
  --v3-text: #eef2f7;
  --v3-text-soft: #9ba8b8;
  --v3-text-faint: #748297;
  --v3-nav-text: #eef2f7;
  --v3-nav-muted: #9ba8b8;
  --v3-accent: #6f8fb7;
  --v3-accent-strong: #94afd0;
  --v3-accent-soft: rgba(111, 143, 183, 0.16);
  --v3-success: var(--v3-accent);
  --v3-success-soft: var(--v3-accent-soft);
  --v3-warning: #c59a5a;
  --v3-warning-soft: rgba(197, 154, 90, 0.14);
  --v3-danger: #d4777b;
  --v3-danger-soft: rgba(212, 119, 123, 0.14);
  --v3-focus-ring: 0 0 0 3px rgba(148, 175, 208, 0.24);
}
```

Keep the existing typography, spacing, width, motion, z-index, and legacy alias declarations below this palette. Change the HTML meta tag to `content="dark"`.

- [ ] **Step 4: Retarget base primitives and the persistent shell**

Ensure `10-base.css` and `20-primitives.css` use only semantic variables for page, control, notice, field, focus, disabled, warning, and danger colors. In `30-shell.css`, replace the brand and selected-menu treatments with:

```css
.brand-mark {
  color: var(--v3-nav-text);
  background: var(--v3-accent);
}

.menu button.active,
.menu button[aria-current='page'] {
  border-color: rgba(148, 175, 208, 0.42);
  color: var(--v3-nav-text);
  background: var(--v3-accent-soft);
}

.menu button.active .menu-detail,
.menu button[aria-current='page'] .menu-detail {
  color: var(--v3-accent-strong);
}
```

Remove the old teal brand gradient and hard-coded teal active states. Preserve `.side-nav` width and layout declarations.

- [ ] **Step 5: Run shared gates**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-shared
npm.cmd run smoke:renderer-shell
npm.cmd run build:renderer
git diff --check
```

Expected: all commands exit zero; the slate smoke reports `surfaces:["shared","shell"]`; no generated file is staged.

- [ ] **Step 6: Commit the shared theme foundation**

```powershell
git add -- package.json scripts/smoke-all.ts scripts/smoke-slate-theme.ts renderer/index.html renderer/styles-v3/00-tokens.css renderer/styles-v3/10-base.css renderer/styles-v3/20-primitives.css renderer/styles-v3/30-shell.css
git commit -m "feat(renderer): define slate workbench theme"
```

---

### Task 2: Migrate Admin from Emerald to Slate

**Files:**
- Modify: `renderer/styles-v3/70-admin.css:1-1113`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts:25-70`
- Test: `scripts/smoke-admin-ui.ts`

**Interfaces:**
- Consumes: shared slate tokens from Task 1 and the existing Admin control-deck DOM.
- Produces: an unchanged Admin layout whose local aliases delegate to shared slate semantics.

- [ ] **Step 1: Add failing Admin palette assertions**

Add this constant and function to `smoke-slate-theme.ts`, then call it from `main()`:

```ts
const LEGACY_ADMIN_ACCENTS = Object.freeze([
  '#39b88f', '#52cfa5', 'rgba(57, 184, 143', 'rgba(82, 207, 165',
  'linear-gradient(90deg, rgba(57, 184, 143'
]);

function checkAdminTheme() {
  const admin = read('renderer/styles-v3/70-admin.css');
  assertIncludes(admin, '--admin-bg: var(--v3-bg);', 'Admin background should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent: var(--v3-accent);', 'Admin accent should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent-strong: var(--v3-accent-strong);', 'Admin strong accent changed');
  assertIncludes(admin, '--admin-accent-soft: var(--v3-accent-soft);', 'Admin selected tint changed');
  assertExcludesAny(admin, LEGACY_ADMIN_ACCENTS, 'Admin');
}
```

Change `main()` output to include `admin` after the function passes. Update `smoke-admin-diagnostics-ui.ts` assertions to require `--admin-bg: var(--v3-bg)`, `--admin-accent: var(--v3-accent)`, and absence of the old emerald literals.

- [ ] **Step 2: Run the static gates and verify failure**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: both exit nonzero with `SMOKE FAIL:` because Admin still defines emerald local tokens.

- [ ] **Step 3: Delegate Admin palette aliases and remove bright treatments**

Replace the Admin-local palette header with:

```css
#view-admin {
  --admin-bg: var(--v3-bg);
  --admin-surface: var(--v3-surface);
  --admin-surface-raised: var(--v3-surface-soft);
  --admin-surface-hover: var(--v3-surface-strong);
  --admin-border: var(--v3-line);
  --admin-border-strong: var(--v3-line-strong);
  --admin-accent: var(--v3-accent);
  --admin-accent-strong: var(--v3-accent-strong);
  --admin-accent-soft: var(--v3-accent-soft);
  --admin-text: var(--v3-text);
  --admin-muted: var(--v3-text-soft);
  --admin-faint: var(--v3-text-faint);
  --admin-warning: var(--v3-warning);
  --admin-danger: var(--v3-danger);
  color-scheme: dark;
  color: var(--admin-text);
  background: var(--admin-bg);
}
```

Replace every remaining emerald `rgba(...)`, highlight gradient, focus keyframe, active border, notice, progress, and status value with shared slate variables or `rgba(148, 175, 208, ...)`. Replace the dirty-row gradient with a flat selected tint:

```css
.admin-setting-dirty {
  border-color: rgba(148, 175, 208, 0.34);
  background: var(--admin-accent-soft);
}
```

Keep warning and danger semantics on `--admin-warning` and `--admin-danger`. Keep the 216px navigation, main/status-rail columns, 34-36px controls, search, dirty, and responsive selectors unchanged.

- [ ] **Step 4: Run Admin runtime and layout gates**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-admin
npm.cmd run build:renderer
git diff --check
```

Then launch an isolated Electron instance in Terminal A:

```powershell
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-slate-admin'
$env:PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE = '1'
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

Run in Terminal B:

```powershell
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: all existing Admin search, dirty, save, focus, 1180px rail, and 900px drawer assertions pass with the new palette.

- [ ] **Step 5: Commit the Admin palette migration**

```powershell
git add -- renderer/styles-v3/70-admin.css scripts/smoke-slate-theme.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "feat(admin): adopt slate control deck palette"
```

---

### Task 3: Convert Chat and Shared Markdown to the Dark Workbench

**Files:**
- Modify: `renderer/styles-v3/40-chat.css:1-986`
- Modify: `renderer/styles-v3/80-markdown.css:1-858`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-workspace-ui.ts:1-891`
- Test: `scripts/smoke-renderer-chat.ts`

**Interfaces:**
- Consumes: shared slate tokens, existing `.workspace-focused-shell` markup, existing Chat interaction smoke hook, and Markdown viewer class contract.
- Produces: a dark conversation rail, command-bar header, open answer canvas, dark Markdown, citations, and composer without changing Chat state or events.

- [ ] **Step 1: Add failing Chat and Markdown palette assertions**

Add and invoke the following in `smoke-slate-theme.ts`:

```ts
const LEGACY_CHAT_ACCENTS = Object.freeze([
  '#3f837b', '#2f6f68', 'rgba(63, 131, 123', '#fbfcfc', '#edf7f5'
]);

function checkChatTheme() {
  const chat = read('renderer/styles-v3/40-chat.css');
  const markdown = read('renderer/styles-v3/80-markdown.css');
  assertIncludes(chat, '#view-workspace {', 'Chat theme scope missing');
  assertIncludes(chat, 'background: var(--v3-bg);', 'Chat root should use slate background');
  assertIncludes(chat, '.conversation-stage-head', 'Chat command bar selector missing');
  assertIncludes(chat, '.workspace-message-stage', 'Chat message canvas selector missing');
  assertIncludes(markdown, 'color: var(--v3-text);', 'Markdown text should use slate text');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|edf7f5)/i.test(`${chat}\n${markdown}`), 'Chat retained a light work surface');
  assertExcludesAny(`${chat}\n${markdown}`, LEGACY_CHAT_ACCENTS, 'Chat');
}
```

In `smoke-workspace-ui.ts`, extend the desktop expression result with computed values for `.workspace-main-canvas`, `.workspace-conversation-rail`, `.conversation-stage-head`, `.workspace-message-stage`, `.composer-shell`, and the focused `#chatPrompt`. Add these assertions after the existing desktop layout assertions:

```ts
assert(desktop.chatCanvasBackground === 'rgb(12, 17, 24)', `Chat canvas color changed: ${desktop.chatCanvasBackground}`);
assert(desktop.chatRailBackground === 'rgb(15, 22, 33)', `Chat rail color changed: ${desktop.chatRailBackground}`);
assert(desktop.chatHeaderBorder === 'rgb(48, 64, 84)', `Chat command bar border changed: ${desktop.chatHeaderBorder}`);
assert(desktop.composerBackground !== 'rgb(255, 255, 255)', 'Chat composer returned to a light surface');
assert(desktop.promptFocusOutlineWidth === '2px', `Chat prompt focus outline changed: ${desktop.promptFocusOutlineWidth}`);
```

- [ ] **Step 2: Run static and renderer smokes and verify failure**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-chat
```

Expected: the slate smoke fails because Chat and Markdown still contain light and teal surfaces; the renderer behavior smoke remains green.

- [ ] **Step 3: Scope Chat to the shared dark palette**

Start `40-chat.css` with:

```css
#view-workspace {
  color-scheme: dark;
  color: var(--v3-text);
  background: var(--v3-bg);
}

.workspace-focused-shell,
.workspace-main-canvas,
.workspace-message-stage {
  color: var(--v3-text);
  background: var(--v3-bg);
}

.workspace-conversation-rail {
  border-right: 1px solid var(--v3-line);
  background: var(--v3-nav);
}

.conversation-stage-head {
  min-height: 72px;
  border-bottom: 1px solid var(--v3-line);
  background: rgba(12, 17, 24, 0.96);
}

.workspace-context-panel,
.composer-shell {
  border-color: var(--v3-line);
  background: var(--v3-surface);
}
```

Replace light transcript, selected thread, user message, status, citation strip, composer, popover, and context-panel backgrounds with `--v3-bg`, `--v3-surface`, `--v3-surface-soft`, or `--v3-accent-soft` according to hierarchy. Preserve the current 300-320px conversation rail and all collapse/drawer geometry checked by `smoke-workspace-ui.ts`.

- [ ] **Step 4: Convert shared Markdown surfaces without changing the viewer bundle contract**

In `80-markdown.css`, use:

```css
.chat-markdown,
.wiki-markdown,
.agentic-markdown {
  color: var(--v3-text);
}

:where(.chat-markdown, .wiki-markdown, .agentic-markdown) a {
  color: var(--v3-accent-strong);
}

:where(.chat-markdown, .wiki-markdown, .agentic-markdown) :where(table, blockquote, pre) {
  border-color: var(--v3-line);
}

:where(.chat-markdown, .wiki-markdown, .agentic-markdown) :where(th, code:not(pre code)) {
  color: var(--v3-text);
  background: var(--v3-surface-soft);
}

:where(.chat-markdown, .wiki-markdown, .agentic-markdown) pre {
  color: #dfe8f2;
  background: #0f1722;
}
```

Retain the existing sanitization, copy button placement, table wrappers, citation buttons, Mermaid sizing, and safe-HTML behavior. Change only CSS; do not edit `build/renderer/chat-markdown-viewer.bundle.js`.

- [ ] **Step 5: Run Chat build, behavior, and live UI gates**

Run:

```powershell
npm.cmd run build:chat-viewer
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:markdown-copy-placement
npm.cmd run smoke:markdown-security
git diff --check
```

Stop the Task 2 Electron process in Terminal A with `Ctrl+C`, then relaunch the freshly built renderer with the same isolated profile:

```powershell
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-slate-admin'
$env:PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE = '1'
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

With that fresh instance running on port 9222, run in Terminal B:

```powershell
node build/scripts/smoke-workspace-ui.js --port 9222
```

Expected: existing rail, context, citation, Markdown security, contrast, focus, composer growth, 900px, and 760px assertions pass; computed Chat surfaces match the slate colors.

- [ ] **Step 6: Commit the Chat workbench**

```powershell
git add -- renderer/styles-v3/40-chat.css renderer/styles-v3/80-markdown.css scripts/smoke-slate-theme.ts scripts/smoke-workspace-ui.ts
git commit -m "feat(chat): apply slate conversation workbench"
```

---

### Task 4: Convert Agentic to the Dark Run Workspace

**Files:**
- Modify: `renderer/styles-v3/50-agentic.css:1-1356`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-agentic-workspace-ui.ts:1-552`
- Test: `scripts/smoke-renderer-agentic.ts`
- Test: `scripts/smoke-agentic-rendering.ts`

**Interfaces:**
- Consumes: shared slate tokens and the existing `.agentic-focused-workspace`, run header, center stage, transcript, composer, and inspector DOM.
- Produces: a dark Agentic workspace with slate running/completed states, amber approvals, coral failures, and unchanged run behavior.

- [ ] **Step 1: Add failing Agentic visual ownership assertions**

Add and invoke this function in `smoke-slate-theme.ts`:

```ts
const LEGACY_AGENTIC_ACCENTS = Object.freeze([
  '#1f806f', '#3b8c7c', 'rgba(31, 128, 111', '#eaf5f2', '#dcf3eb', '#edf7f4'
]);

function checkAgenticTheme() {
  const agentic = read('renderer/styles-v3/50-agentic.css');
  assertIncludes(agentic, '#view-agentic {', 'Agentic theme scope missing');
  assertIncludes(agentic, '.agentic-run-canvas', 'Agentic run canvas selector missing');
  assertIncludes(agentic, '.agentic-work-inspector', 'Agentic inspector selector missing');
  assertIncludes(agentic, '[data-agentic-run-status=', 'Agentic semantic status selector missing');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|f8faf9|f3f7f5)/i.test(agentic), 'Agentic retained a light work surface');
  assertExcludesAny(agentic, LEGACY_AGENTIC_ACCENTS, 'Agentic');
}
```

Extend `smoke-agentic-workspace-ui.ts` source assertions to require the root scope, run canvas, inspector, `[data-agentic-run-status='waiting_approval']`, `.agentic-todo-row.warning`, and `.agentic-error-group` selectors.

- [ ] **Step 2: Run Agentic static gates and verify failure**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:agentic-workspace-ui
```

Expected: `smoke:slate-theme` exits with `SMOKE FAIL: Agentic retained a light work surface`.

- [ ] **Step 3: Replace the Agentic light canvas and teal state system**

Add this scope and retarget the corresponding existing selectors:

```css
#view-agentic {
  color-scheme: dark;
  color: var(--v3-text);
  background: var(--v3-bg);
}

.agentic-focused-workspace,
.agentic-run-canvas,
.agentic-center-stage {
  color: var(--v3-text);
  background: var(--v3-bg);
}

.agentic-run-header,
.agentic-workspace-breadcrumb,
.agentic-center-bar,
.agentic-composer-panel,
.agentic-work-inspector {
  border-color: var(--v3-line);
  background: var(--v3-surface);
}

.agentic-todo-row.good,
[data-agentic-run-status='completed'] {
  color: var(--v3-accent-strong);
  background: var(--v3-accent-soft);
}

.agentic-todo-row.warning,
[data-agentic-run-status='waiting_approval'] {
  color: var(--v3-warning);
  background: var(--v3-warning-soft);
}

.agentic-error-group,
[data-agentic-run-status='failed'] {
  color: var(--v3-danger);
  background: var(--v3-danger-soft);
}
```

Convert the transcript, tool activity, approval, changes, Git, history overlay, menu, composer, code, and inspector backgrounds to the shared hierarchy. Preserve existing status classes and data attributes so state remains visible through label/icon/border in addition to color. Remove broad shadows from ordinary rows; keep elevation only on the history overlay and modal-like menus.

- [ ] **Step 4: Run Agentic runtime and rendering gates**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:agentic-rendering
npm.cmd run smoke:agentic-focused-workspace
npm.cmd run smoke:agentic-completion-ui
git diff --check
```

Expected: all commands pass; run header, transcript preservation, approval focus, todo evidence, history overlay, changes, and completion behavior remain unchanged.

- [ ] **Step 5: Commit the Agentic workspace**

```powershell
git add -- renderer/styles-v3/50-agentic.css scripts/smoke-slate-theme.ts scripts/smoke-agentic-workspace-ui.ts
git commit -m "feat(agentic): apply slate run workspace"
```

---

### Task 5: Convert Knowledge to the Dark Library Workbench

**Files:**
- Modify: `renderer/styles-v3/60-knowledge.css:1-1355`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts:1-929`
- Test: `scripts/smoke-renderer-knowledge.ts`
- Test: `scripts/smoke-knowledge-kb-lifecycle-ui.ts`

**Interfaces:**
- Consumes: shared slate and Markdown tokens plus existing Knowledge shell, explorer, document, editor, review, relation, import, and sync DOM.
- Produces: a dark Knowledge library and document canvas with unchanged Wiki/Raw behavior.

- [ ] **Step 1: Add failing Knowledge palette assertions**

Add and invoke this function in `smoke-slate-theme.ts`:

```ts
const LEGACY_KNOWLEDGE_ACCENTS = Object.freeze([
  '#3f837b', 'rgba(63, 131, 123', '#eef5f4', '#edf7f5', '#fbfcfc'
]);

function checkKnowledgeTheme() {
  const knowledge = read('renderer/styles-v3/60-knowledge.css');
  assertIncludes(knowledge, '#view-knowledge {', 'Knowledge theme scope missing');
  assertIncludes(knowledge, '.knowledge-detail-host', 'Knowledge document selector missing');
  assertIncludes(knowledge, '.wiki-explorer', 'Knowledge explorer selector missing');
  assertIncludes(knowledge, '.knowledge-editor-shell', 'Knowledge editor selector missing');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|eef5f4)/i.test(knowledge), 'Knowledge retained a light work surface');
  assertExcludesAny(knowledge, LEGACY_KNOWLEDGE_ACCENTS, 'Knowledge');
}
```

Extend `smoke-knowledge-wiki-ui.ts` to require the root scope and selectors for `.knowledge-shell-header`, `.knowledge-stage-body`, `.wiki-explorer`, `.knowledge-detail-host`, `.knowledge-editor-shell`, `.wiki-change-set-review`, and semantic `.notice` states.

- [ ] **Step 2: Run Knowledge gates and verify failure**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:knowledge-ui
```

Expected: the slate smoke fails on the current light Knowledge work surface while the existing functional smoke remains green.

- [ ] **Step 3: Apply the dark library, explorer, and document hierarchy**

Add and use these declarations:

```css
#view-knowledge {
  color-scheme: dark;
  color: var(--v3-text);
  background: var(--v3-bg);
}

.knowledge-shell-panel,
.knowledge-stage-body,
.knowledge-detail,
.knowledge-detail-host {
  color: var(--v3-text);
  background: var(--v3-bg);
}

.knowledge-shell-header,
.knowledge-sidebar,
.wiki-explorer,
.knowledge-editor-shell,
.wiki-change-set-review {
  border-color: var(--v3-line);
  background: var(--v3-surface);
}

.wiki-structure-list :where(button, [data-wiki-path]).active,
[data-knowledge-tab].active {
  border-color: rgba(148, 175, 208, 0.42);
  color: var(--v3-accent-strong);
  background: var(--v3-accent-soft);
}
```

Retarget the resizer, tree rows, search fields, document header, outline, metadata, relations, lint, freshness, editor toolbar, chips, source drawer, review panels, import progress, sync panels, tables, and code blocks. Keep the document body open and readable rather than wrapping every section in a card. Preserve the existing `--wiki-explorer-width`, resizer, collapse, mobile pane, editor baseline, and navigation-confirmation behavior.

- [ ] **Step 4: Run Knowledge runtime and lifecycle gates**

Run:

```powershell
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:knowledge-kb-lifecycle-ui
npm.cmd run build:renderer
git diff --check
```

Expected: all commands pass; Wiki/Raw switching, search, tree ownership, editor/review, import, materialize, sync, and mobile-pane contracts remain unchanged.

- [ ] **Step 5: Commit the Knowledge workbench**

```powershell
git add -- renderer/styles-v3/60-knowledge.css scripts/smoke-slate-theme.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "feat(knowledge): apply slate library workbench"
```

---

### Task 6: Add Cross-Surface Electron and Responsive Verification

**Files:**
- Create: `scripts/smoke-cross-surface-ui.ts`
- Modify: `package.json:8-210`
- Modify: `renderer/styles-v3/90-responsive.css:1-1135`
- Modify: `scripts/smoke-slate-theme.ts`

**Interfaces:**
- Consumes: `parseArgs`, `waitForDebugger`, `pickPageTarget`, and `CdpClient` from `scripts/cdp-smoke-utils.ts`.
- Produces: `npm run smoke:cross-surface-ui -- --port 9222`, verifying all four views at 1440x900, 1024x768, and 760x900.

- [ ] **Step 1: Create the failing CDP layout smoke**

Create `scripts/smoke-cross-surface-ui.ts` with this structure:

```ts
/* eslint-disable no-console */
const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const VIEW_CASES = Object.freeze([
  { key: 'workspace', root: '#view-workspace', canvas: '.workspace-main-canvas' },
  { key: 'agentic', root: '#view-agentic', canvas: '.agentic-run-canvas' },
  { key: 'knowledge', root: '#view-knowledge', canvas: '.knowledge-detail-host' },
  { key: 'admin', root: '#view-admin', canvas: '.admin-control-deck' }
]);

const VIEWPORTS = Object.freeze([
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 760, height: 900 }
]);

function snapshotExpression(view) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector('[data-view="${view.key}"]')?.click();
      await wait(120);
      const root = document.querySelector('${view.root}');
      const canvas = document.querySelector('${view.canvas}');
      if (!root || !canvas) throw new Error('missing_surface:${view.key}');
      const rootStyle = getComputedStyle(root);
      const canvasStyle = getComputedStyle(canvas);
      const focusTarget = [...root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')]
        .find((element) => {
          const style = getComputedStyle(element);
          return element.getClientRects().length > 0
            && style.visibility !== 'hidden'
            && style.display !== 'none';
        });
      focusTarget?.focus({ preventScroll: true });
      const focusStyle = focusTarget ? getComputedStyle(focusTarget) : null;
      return {
        visible: !root.classList.contains('hidden'),
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        rootBackground: rootStyle.backgroundColor,
        canvasBackground: canvasStyle.backgroundColor,
        textColor: canvasStyle.color,
        documentOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        rootOverflow: Math.max(0, root.scrollWidth - root.clientWidth),
        focusOutlineWidth: focusStyle?.outlineWidth || '',
        focusOutlineStyle: focusStyle?.outlineStyle || ''
      };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  const snapshots = [];
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    for (const viewport of VIEWPORTS) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        ...viewport,
        deviceScaleFactor: 1,
        mobile: false
      });
      for (const view of VIEW_CASES) {
        const snapshot = await client.evaluate(snapshotExpression(view));
        snapshots.push({ ...viewport, view: view.key, ...snapshot });
        assert(snapshot.visible === true, `${view.key} did not become visible`);
        assert(snapshot.bodyBackground === 'rgb(12, 17, 24)', `body palette changed in ${view.key}`);
        assert(snapshot.rootBackground !== 'rgb(255, 255, 255)', `${view.key} root is light`);
        assert(snapshot.canvasBackground !== 'rgb(255, 255, 255)', `${view.key} canvas is light`);
        assert(snapshot.documentOverflow <= 1, `${view.key} document overflow at ${viewport.width}`);
        assert(snapshot.rootOverflow <= 1, `${view.key} root overflow at ${viewport.width}`);
        assert(snapshot.focusOutlineWidth === '2px', `${view.key} focus outline missing`);
        assert(snapshot.focusOutlineStyle === 'solid', `${view.key} focus outline style changed`);
      }
    }
    console.log(JSON.stringify({ ok: true, snapshots }));
  } finally {
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
```

Add to `package.json`:

```json
"smoke:cross-surface-ui": "npm run build && node build/scripts/smoke-cross-surface-ui.js --port 9222",
```

Add a static assertion in `smoke-slate-theme.ts` that the new script includes all four view keys and all three viewport widths.

- [ ] **Step 2: Run the CDP smoke and observe the first responsive or focus failure**

Run the build, stop the previous isolated Electron process with `Ctrl+C`, relaunch it from the new build in Terminal A, and run the smoke in Terminal B:

```powershell
npm.cmd run build
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-slate-admin'
$env:PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE = '1'
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

```powershell
node build/scripts/smoke-cross-surface-ui.js --port 9222
```

Expected before responsive corrections: exit nonzero with a specific `SMOKE FAIL:` naming the first view/viewport overflow or missing focus outline. If it already passes, do not invent a responsive change; keep `90-responsive.css` unchanged and proceed to Step 4.

- [ ] **Step 3: Make only verified responsive corrections**

Use existing breakpoint blocks and feature ownership. The permitted shape is:

```css
@media (max-width: 1024px) {
  #view-workspace .workspace-main-canvas,
  #view-agentic .agentic-run-canvas,
  #view-knowledge .knowledge-detail,
  #view-admin .admin-page-host {
    min-width: 0;
  }
}

@media (max-width: 760px) {
  #view-workspace .conversation-stage-head,
  #view-agentic .agentic-run-header,
  #view-knowledge .knowledge-shell-toolbar,
  #view-admin .admin-command-bar {
    min-width: 0;
  }
}
```

Add only the feature-specific overflow, wrapping, or min-width declaration named by the failing snapshot. Do not alter the existing global-nav, Chat rail, Agentic inspector, Knowledge mobile pane, or Admin drawer state machines.

- [ ] **Step 4: Run the complete cross-surface layout gate**

Run:

```powershell
npm.cmd run smoke:slate-theme
node build/scripts/smoke-cross-surface-ui.js --port 9222
node build/scripts/smoke-workspace-ui.js --port 9222
node build/scripts/smoke-admin-ui.js --port 9222
git diff --check
```

Expected: every view is dark, focused controls show a solid 2px outline, and no root or document overflows at 1440, 1024, or 760px.

- [ ] **Step 5: Commit the responsive verification gate**

```powershell
git add -- package.json scripts/smoke-cross-surface-ui.ts scripts/smoke-slate-theme.ts renderer/styles-v3/90-responsive.css
git commit -m "test(renderer): verify slate surfaces responsively"
```

---

### Task 7: Add Opt-In Captures and Complete Visual QA

**Files:**
- Modify: `scripts/smoke-cross-surface-ui.ts`
- Modify: `scripts/smoke-slate-theme.ts`
- Modify only for a verified mismatch: `renderer/styles-v3/30-shell.css`
- Modify only for a verified mismatch: `renderer/styles-v3/40-chat.css`
- Modify only for a verified mismatch: `renderer/styles-v3/50-agentic.css`
- Modify only for a verified mismatch: `renderer/styles-v3/60-knowledge.css`
- Modify only for a verified mismatch: `renderer/styles-v3/70-admin.css`
- Modify only for a verified mismatch: `renderer/styles-v3/80-markdown.css`
- Generate, do not commit: `output/cross-surface-slate-redesign/*.png`

**Interfaces:**
- Consumes: the accepted visual, CDP view/viewport loop from Task 6, and `SLATE_UI_CAPTURE_DIR`.
- Produces: twelve deterministic view/viewport screenshots and a final fidelity ledger.

- [ ] **Step 1: Add a failing capture-contract assertion**

Add these static assertions to `smoke-slate-theme.ts`:

```ts
function checkCaptureContract() {
  const smoke = read('scripts/smoke-cross-surface-ui.ts');
  assertIncludes(smoke, 'SLATE_UI_CAPTURE_DIR', 'slate capture opt-in missing');
  assertIncludes(smoke, "client.send('Page.captureScreenshot'", 'slate screenshot capture missing');
  assertIncludes(smoke, "output', 'cross-surface-slate-redesign", 'slate capture boundary missing');
}
```

Run `npm.cmd run smoke:slate-theme` and expect `SMOKE FAIL: slate capture opt-in missing`.

- [ ] **Step 2: Implement safe, opt-in capture output**

Add `fs` and `path` imports plus this helper to `smoke-cross-surface-ui.ts`:

```ts
async function captureSurface(client, captureDir, viewport, view) {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const allowedRoot = path.resolve(repoRoot, 'output', 'cross-surface-slate-redesign');
  const resolvedDir = path.resolve(repoRoot, captureDir);
  if (resolvedDir !== allowedRoot && !resolvedDir.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new Error(`capture_directory_outside_slate_output:${resolvedDir}`);
  }
  fs.mkdirSync(resolvedDir, { recursive: true });
  const screenshot = await client.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  });
  const fileName = `${view.key}-${viewport.width}x${viewport.height}.png`;
  const filePath = path.join(resolvedDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
  assert(fs.statSync(filePath).size > 0, `empty slate capture: ${fileName}`);
  return filePath;
}
```

After each snapshot passes, call this helper only when `process.env.SLATE_UI_CAPTURE_DIR` is non-empty and include returned paths in the JSON output.

- [ ] **Step 3: Capture all approved viewports**

With the isolated Electron instance open, run:

```powershell
$env:SLATE_UI_CAPTURE_DIR = 'output/cross-surface-slate-redesign'
node build/scripts/smoke-cross-surface-ui.js --port 9222
Remove-Item Env:SLATE_UI_CAPTURE_DIR
```

Expected: twelve non-empty files exist: four views at 1440x900, 1024x768, and 760x900. None is staged.

- [ ] **Step 4: Perform the required source-to-render visual comparison**

Open the accepted concept and `admin-1440x900.png` with `view_image` in the same QA pass. Then inspect the Chat, Agentic, and Knowledge 1440x900 captures against the approved token values and the screen-specific composition in the design spec.

Write a temporary fidelity ledger outside Git with at least these rows:

| Comparison point | Concept/spec evidence | Render evidence | Result/fix |
| --- | --- | --- | --- |
| palette temperature | low-saturation slate, no green | computed/captured surface values | pass or exact CSS fix |
| persistent navigation | 246px, slate selected state | navigation capture/bounds | pass or exact CSS fix |
| command-bar rhythm | 72px Admin-derived header | four 1440 captures | pass or exact CSS fix |
| surface hierarchy | bg/surface/raised/border values | sampled/computed colors | pass or exact CSS fix |
| typography | compact controls, readable 14-16px prose | screenshots/computed styles | pass or exact CSS fix |
| semantic states | slate success, amber warning, coral failure | Admin/Agentic state captures | pass or exact CSS fix |
| Markdown/document readability | dark tables/code/links, clear dividers | Chat/Knowledge captures | pass or exact CSS fix |
| responsive behavior | no clipping at 1024/760 | narrow captures/smoke JSON | pass or exact CSS fix |

Also compare visible above-the-fold copy against current production markup. Added, renamed, removed, or reordered copy is a failure because this redesign does not authorize content changes.

- [ ] **Step 5: Fix only material visual mismatches and recapture**

For every failed ledger row, edit the owning stylesheet, rerun `npm.cmd run smoke:slate-theme` plus the owning feature smoke, rebuild, rerun the CDP gate, and recapture the affected view at the same viewport. Repeat until no material palette, layout, typography, state, border, radius, readability, or overflow mismatch remains.

- [ ] **Step 6: Run final regression gates**

Run:

```powershell
npm.cmd run build:chat-viewer
npm.cmd run smoke:slate-theme
npm.cmd run smoke:renderer-shell
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:knowledge-ui
npm.cmd run smoke:agentic-workspace-ui
npm.cmd run smoke:all
git diff --check
git status --short --branch
```

Because `smoke:all` rebuilds the renderer, stop the previous isolated Electron process with `Ctrl+C` and relaunch from that final build in Terminal A:

```powershell
$env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-slate-admin'
$env:PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE = '1'
& .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
```

Then run every live gate against the fresh instance in Terminal B:

```powershell
node build/scripts/smoke-cross-surface-ui.js --port 9222
node build/scripts/smoke-workspace-ui.js --port 9222
node build/scripts/smoke-admin-ui.js --port 9222
```

Expected: every command exits zero; status contains only intentional source/test changes and the two pre-existing untracked release ZIPs plus untracked `output/` captures.

- [ ] **Step 7: Commit capture support and any verified final fixes**

Stage only source and smoke files that actually changed:

```powershell
git add -- scripts/smoke-cross-surface-ui.ts scripts/smoke-slate-theme.ts renderer/styles-v3/30-shell.css renderer/styles-v3/40-chat.css renderer/styles-v3/50-agentic.css renderer/styles-v3/60-knowledge.css renderer/styles-v3/70-admin.css renderer/styles-v3/80-markdown.css
git diff --cached --check
git commit -m "test(renderer): complete slate visual QA"
```

Do not stage `output/`, `build/`, `dist/`, or either `PersonalArchive-*.zip` file.

---

## Final Completion Audit

Before reporting completion, verify all of the following from source, smoke output, computed styles, and captures:

- shared token values exactly match the approved slate palette;
- no legacy green, emerald, teal, cyan, or fluorescent accent remains in the four views or persistent shell;
- success states use slate plus icon/label, approvals/warnings use amber, and failure/rejection uses coral;
- Admin retains seven pages, search, modified-only filtering, draft persistence, save failure preservation, and its 1180px/900px transitions;
- Chat retains conversation navigation, model/RAG controls, streaming, citations, Markdown security, composer growth, focus, and drawer behavior;
- Agentic retains workspace selection, run header, center views, transcript preservation, approvals, todo evidence, Git/history inspector, composer, and completion states;
- Knowledge retains Wiki/Raw switching, explorer resize/collapse, document/editor/review, relations, import/materialize/sync, navigation confirmation, and mobile pane behavior;
- 1440x900, 1024x768, and 760x900 have no horizontal clipping and preserve primary actions;
- the accepted concept and latest Admin render were inspected together with `view_image`;
- at least five fidelity points were recorded and all material mismatches were fixed;
- above-the-fold production copy is unchanged;
- `smoke:all`, the live cross-surface CDP gate, Chat UI gate, and Admin UI gate pass;
- generated artifacts and the user's release ZIPs are not staged.
