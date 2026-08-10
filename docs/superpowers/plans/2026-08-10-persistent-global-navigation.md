# Persistent Global Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the global navigation visually and structurally stable while top-level tabs render only their active feature.

**Architecture:** The Shell continues to own view selection and host visibility. Menu creation becomes idempotent, active-state synchronization reuses existing buttons, and feature rendering is dispatched by `state.view` instead of broadcasting to every feature.

**Tech Stack:** Electron, TypeScript with CommonJS modules, DOM APIs, repository smoke scripts, CSS Grid.

## Global Constraints

- Preserve the 246px desktop Shell navigation defined by `--v3-nav-width` in every top-level view.
- Preserve the existing overlay drawer behavior at 1080px and below.
- Preserve Knowledge dirty-navigation confirmation and unknown-view fallback behavior.
- Do not change preload, IPC, persistence, dependencies, or feature-local layouts.
- Follow two-space indentation, single quotes, and semicolons.

---

### Task 1: Stable Shell menu and active-only feature rendering

**Files:**
- Modify: `scripts/smoke-renderer-shell.ts:377-545`
- Modify: `renderer/features/shell/navigation.ts:181-229`

**Interfaces:**
- Consumes: existing `state.view`, menu buttons with `data-view`, and injected feature render ports.
- Produces: idempotent `renderMenu()` behavior and view-specific render dispatch through the existing `render()` API.

- [ ] **Step 1: Write the failing Shell behavior test**

Track assignments to the fake menu's `innerHTML`, expose stable fake menu buttons from `querySelectorAll('.menu-item')`, and change the render expectations to literals:

```typescript
navigation.render();
assert(menuWrites === 1, `menu should mount once, got ${menuWrites}`);
assertSubsequence(calls, [
  'render-chat-sidebar',
  'render-chat-workspace',
  'render-chat-conversation',
  'after:2',
  'sync-find:false'
], 'workspace render order changed');
assert(!calls.includes('render-agentic'), 'workspace rendered hidden Agentic view');

calls.length = 0;
navigation.setView('admin');
assert(menuWrites === 1, `menu DOM was rebuilt ${menuWrites} times`);
assert(calls.includes('render-admin'), 'admin view was not rendered');
assert(!calls.includes('render-knowledge'), 'admin navigation rendered hidden Knowledge view');
```

- [ ] **Step 2: Run the Shell smoke and verify RED**

Run: `npm.cmd run smoke:renderer-shell`

Expected: FAIL because `render()` still calls every feature renderer and `renderMenu()` assigns `innerHTML` on every call.

- [ ] **Step 3: Implement idempotent menu creation**

Change `renderMenu()` so it creates and binds buttons only when no menu items exist, then synchronizes each existing button:

```typescript
if (!container.querySelectorAll('.menu-item').length) {
  container.innerHTML = MENU.map(menuItemHtml).join('');
  container.querySelectorAll('.menu-item').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });
}
container.querySelectorAll('.menu-item').forEach((btn) => {
  const active = state.view === btn.dataset.view;
  btn.classList.toggle('active', active);
  if (active) btn.setAttribute('aria-current', 'page');
  else btn.removeAttribute('aria-current');
});
```

- [ ] **Step 4: Dispatch only the active feature renderer**

Keep visibility synchronization before rendering, then use a `switch (state.view)` that invokes only the active feature ports. Run conversation-find highlighting after Chat or Agentic rendering only.

- [ ] **Step 5: Run the Shell smoke and verify GREEN**

Run: `npm.cmd run smoke:renderer-shell`

Expected: `{"ok":true}` with no warnings or failures.

### Task 2: Uniform global navigation styling

**Files:**
- Modify: `scripts/smoke-workspace-ui.ts:360-430,682-690`
- Modify: `renderer/styles-v3/30-shell.css:260-305`
- Modify: `renderer/styles-v3/90-responsive.css:746-755`

**Interfaces:**
- Consumes: `.app-shell`, `.side-nav`, `.brand`, `.menu-item-detail`, and `.nav-overview` layout hooks.
- Produces: one desktop navigation width and content layout across all top-level views.

- [ ] **Step 1: Change the rendered regression assertions first**

Capture whether brand copy, menu detail, and the overview are visible and replace the compact-rail assertions with:

```typescript
assert(desktop.globalRailWidth === 246, `global navigation width changed: ${desktop.globalRailWidth}`);
assert(desktop.globalBrandCopyVisible === true, 'Chat hid global brand copy');
assert(desktop.globalMenuDetailVisible === true, 'Chat hid global menu detail');
assert(desktop.globalOverviewVisible === true, 'Chat hid global overview');
```

- [ ] **Step 2: Run the rendered Electron assertion and verify RED**

Build and launch Electron with remote debugging, then run `node build/scripts/smoke-workspace-ui.js --port <port>`.

Expected: FAIL with the current 92px Chat rail or hidden global navigation content.

- [ ] **Step 3: Remove active-view Shell styling**

Delete the complete `body[data-active-view='workspace']` global-navigation block from `30-shell.css` and delete only the Chat-specific `.app-shell` column override at the 1081-1180px breakpoint in `90-responsive.css`. Keep the Chat conversation-rail breakpoint rule.

- [ ] **Step 4: Run the rendered smoke and verify GREEN**

Repeat the same build, Electron launch, and workspace smoke command.

Expected: the new persistent-navigation assertions pass together with the existing Chat layout assertions.

### Task 3: Regression and rendered interaction verification

**Files:**
- Verify: `renderer/features/shell/navigation.ts`
- Verify: `renderer/styles-v3/30-shell.css`
- Verify: `renderer/styles-v3/90-responsive.css`
- Verify: `scripts/smoke-renderer-shell.ts`
- Verify: `scripts/smoke-workspace-ui.ts`

**Interfaces:**
- Consumes: the completed Shell and CSS behavior from Tasks 1-2.
- Produces: evidence that module switching preserves the global navigation without breaking renderer contracts.

- [ ] **Step 1: Run focused renderer smoke tests**

Run:

```powershell
npm.cmd run smoke:renderer-shell
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-agentic
npm.cmd run smoke:renderer-knowledge
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-architecture
```

Expected: every command exits 0.

- [ ] **Step 2: Build the application**

Run: `npm.cmd run build`

Expected: TypeScript and renderer payload build complete with exit code 0.

- [ ] **Step 3: Verify the target flow in Electron**

At 1440x900, click `Chat -> Agentic -> Knowledge -> Admin -> Chat`. Record the `.side-nav` width and the identity of an existing menu button after every click.

Expected: width remains 246px; brand copy, menu details, and overview remain visible; the original menu button remains connected; only the selected view host is visible.

- [ ] **Step 4: Inspect the final patch**

Run: `git diff --check` and `git status --short`.

Expected: no whitespace errors and only the planned implementation/test/documentation files are changed.
