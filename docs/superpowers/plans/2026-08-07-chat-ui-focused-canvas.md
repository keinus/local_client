# Chat UI Focused Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Personal Archive Chat as the approved Focused Canvas with a compact Chat shell, collapsible conversation navigation, a single Context control, readable transcript, local citation sources, a single-surface composer, and transcript-first responsive behavior.

**Architecture:** Preserve `createChatFeature()` and all main/preload/IPC contracts. Add only renderer-owned view state, let Shell expose the active view for Chat-scoped compact navigation, keep layout and context composition in `chat/view.ts`, keep interaction ownership in `chat/events.ts`, and keep message/citation ownership in `chat/messages-view.ts` plus `chat-markdown-viewer.tsx`. Existing state IDs and session-setting handlers remain authoritative so the redesign changes presentation without creating a second control path.

**Tech Stack:** Electron renderer, TypeScript in CommonJS style, existing DOM utilities and ChatMarkdownViewer React bundle, CSS, Node/TypeScript smoke scripts, CDP-based Electron UI verification, Git.

## Global Constraints

- Baseline is approved design commit `ec7005e`; the source of truth is `docs/superpowers/specs/2026-08-07-chat-ui-focused-canvas-design.md` and its selected visual `docs/superpowers/specs/assets/2026-08-07-chat-ui-redesign-option-1.png`.
- Preserve every Chat preload method, IPC payload, thread persistence rule, request/cancel flow, model ID, session preset value, RAG field, Top-K range, stream behavior, attachment limit, citation event, Wiki save flow, conversation-find behavior, and scroll-restoration rule.
- Preserve the external `createChatFeature()` facade. `renderer/app.ts` remains the sole renderer entry and no Chat module imports another feature module directly.
- Preserve the existing DOM IDs used by behavior and smokes: `workspaceModelSelect`, `sessionRagEnabled`, `sessionStream`, `sessionDocTopK`, `sessionDocTopKRange`, `refreshModelListBtn`, `toggleWorkspaceChatControlsBtn`, `workspaceChatControlsPanel`, `threadSearch`, `threadList`, `newThreadBtn`, `chatPrompt`, `attachChatImageBtn`, `chatFileInput`, `sendChatBtn`, `clearChatPromptBtn`, and `chatMessages`.
- Scope compact global navigation to `body[data-active-view='workspace']`; Agentic, Knowledge, and Admin must retain their current shell appearance.
- Use the approved desktop geometry: Chat global rail `92px`, conversation rail `300–320px`, prose width at most `800px`, wide content at most `980px`, composer `104–120px` when short and at most `240px` when long.
- At `<=1024px`, remove the fixed conversation rail and expose it only as an overlay drawer. Never restore the current 760px top conversation rail.
- At `900×900` and `760×900`, keep the transcript at least `460px` high and document horizontal overflow at `0px`.
- Keep Korean-first copy. Replace visible `Copy body` with `본문 복사`; use `출처`, `모드`, `대화`, and `더보기` in the redesigned controls.
- Placeholder contrast must be at least `4.5:1`; compact interactive targets must be at least `44×44px`; `role="log"`, `aria-live="polite"`, labels, `aria-expanded`, `aria-controls`, and visible focus must remain valid.
- Do not add a framework, state library, icon library, font, runtime dependency, config key, telemetry, migration, or persistence schema.
- Do not weaken Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, or `webSecurity`.
- Do not edit generated `build/`, `dist/`, or `output/` files directly. Generate them only through repository commands.
- Use CommonJS modules, two-space indentation, single quotes, semicolons, and UTF-8 Korean copy.
- Each task follows red-green-refactor: add the named failing assertion, run it and observe `SMOKE FAIL:`, make the smallest production change, rerun focused tests, run `git diff --check`, and commit only a passing task.
- Keep unrelated user changes and `.superpowers/` artifacts out of every commit.
- `smoke-workspace-ui.js` attaches to an already-running Electron process. For CDP steps, build first and then use Terminal A:

  ```powershell
  $env:PORTABLE_EXECUTABLE_DIR = Join-Path $env:TEMP 'personal-archive-chat-focused-canvas'
  New-Item -ItemType Directory -Force -Path $env:PORTABLE_EXECUTABLE_DIR | Out-Null
  & .\node_modules\.bin\electron.cmd --remote-debugging-port=9222 .
  ```

  With that instance open, use Terminal B:

  ```powershell
  node build/scripts/smoke-workspace-ui.js --port 9222
  ```

  Stop only that validated Electron process after the CDP step. Do not rebuild while the already-open instance is under test.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `renderer/state.ts` | Renderer-only defaults for the conversation rail drawer/collapse and composer overflow menu. |
| `renderer/features/shell/navigation.ts` | Publish the active view as `body.dataset.activeView` without changing the Shell facade. |
| `renderer/features/chat/view.ts` | Focused Canvas markup, Context summary/panel, rail and composer chrome state, empty-state support, and existing control synchronization. |
| `renderer/features/chat/events.ts` | Conversation drawer, Context, composer overflow, Escape/focus behavior, and existing Chat interactions. |
| `renderer/features/chat/messages-view.ts` | Compact empty state, collapsible source strip, selected citation state, inline citation feedback, Wiki-save insertion, and citation detail flow. |
| `renderer/chat-markdown-viewer.tsx` | Korean body-copy action label and unchanged sanitized markdown/citation rendering. |
| `renderer/styles-v3/30-shell.css` | Chat-scoped compact graphite global rail. |
| `renderer/styles-v3/40-chat.css` | Conversation rail, minimal header, Context popover, transcript stage, single-surface composer, drawer and feedback presentation. |
| `renderer/styles-v3/80-markdown.css` | 800px prose/980px breakout geometry, compact user bubble, Assistant anatomy, message toolbar, source strip, and empty state. |
| `renderer/styles-v3/90-responsive.css` | `1180px`, `1024px`, and `760px` Chat-specific transitions and target sizes. |
| `scripts/smoke-renderer-state.ts` | New Chat view-state defaults. |
| `scripts/smoke-renderer-shell.ts` | Active-view dataset behavior and unchanged Shell facade. |
| `scripts/smoke-renderer-chat.ts` | Chat module APIs, event registrations, Context summary, markup ownership, and source feedback helpers. |
| `scripts/smoke-markdown-copy-placement.ts` | Localized `본문 복사` action placement. |
| `scripts/smoke-workspace-ui.ts` | Real Electron desktop/compact/narrow layout, interactions, accessibility, citation, and geometry. |

The work remains one Chat subsystem. The Shell change is a single presentation hook consumed only by Chat-scoped CSS; it does not create a second navigation subsystem.

---

### Task 1: Establish Focused Canvas View State and Shell Scope

**Files:**
- Modify: `renderer/state.ts:80-95`
- Modify: `renderer/features/shell/navigation.ts:131-224`
- Modify: `scripts/smoke-renderer-state.ts`
- Modify: `scripts/smoke-renderer-shell.ts:380-545`

**Interfaces:**
- Consumes: existing `state.view` values `workspace | agentic | knowledge | admin`.
- Produces: `state.workspaceConversationRailCollapsed: boolean`, `state.workspaceConversationDrawerOpen: boolean`, `state.workspaceComposerMenuOpen: boolean`, and `document.body.dataset.activeView`.
- Preserves: `createShellNavigation()` public key order and every existing `setView()` alias/guard.

- [ ] **Step 1: Add failing renderer-state assertions**

  In `scripts/smoke-renderer-state.ts`, add exact default checks:

  ```ts
  assert(state.workspaceConversationRailCollapsed === false, 'Chat rail should start expanded');
  assert(state.workspaceConversationDrawerOpen === false, 'Chat drawer should start closed');
  assert(state.workspaceComposerMenuOpen === false, 'Chat composer menu should start closed');
  ```

- [ ] **Step 2: Add a failing Shell active-view assertion**

  Add `dataset: {}` to the Shell behavior test's `body` stub. Immediately after `navigation.render()` assert:

  ```ts
  assert(body.dataset.activeView === 'workspace', `Shell active view dataset changed: ${body.dataset.activeView}`);
  ```

  After `navigation.setView('operations')`, call `navigation.render()` and assert `body.dataset.activeView === 'admin'`.

- [ ] **Step 3: Run focused smokes and verify the red state**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-state
  npm.cmd run smoke:renderer-shell
  ```

  Expected: `smoke:renderer-state` fails on the missing Chat defaults and `smoke:renderer-shell` fails because `body.dataset.activeView` is unset.

- [ ] **Step 4: Add the renderer-only defaults**

  Add beside `workspaceChatControlsExpanded` in `renderer/state.ts`:

  ```ts
  workspaceConversationRailCollapsed: false,
  workspaceConversationDrawerOpen: false,
  workspaceComposerMenuOpen: false,
  ```

- [ ] **Step 5: Publish the active view during Shell render**

  At the start of `render()` in `renderer/features/shell/navigation.ts`, after `state.view` has already been normalized by `setView()`:

  ```ts
  document.body.dataset.activeView = state.view;
  ```

  Do not add a new Shell export or import Chat state.

- [ ] **Step 6: Verify and commit**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-state
  npm.cmd run smoke:renderer-shell
  git diff --check
  git add -- renderer/state.ts renderer/features/shell/navigation.ts scripts/smoke-renderer-state.ts scripts/smoke-renderer-shell.ts
  git commit -m "feat(chat): scope focused canvas shell state"
  ```

  Expected: both smokes exit `0`; only the four named files are committed.

---

### Task 2: Recompose the Chat Markup Around One Context Control

**Files:**
- Modify: `renderer/features/chat/view.ts:350-470, 720-1000`
- Modify: `scripts/smoke-renderer-chat.ts:150-330`

**Interfaces:**
- Consumes: existing model helpers, `sessionPresets`, `sessionPresetLabels`, `state.model`, `state.ragEnabled`, `state.docTopK`, and `state.stream`.
- Produces: `workspaceContextSummary(): string`, `isWorkspaceConversationDrawer(): boolean`, `syncWorkspaceChromeState(): void`, `setWorkspaceConversationRailOpen(open: boolean): void`, `setWorkspaceContextOpen(open: boolean, focusTarget?: string): void`, and `setWorkspaceComposerMenuOpen(open: boolean): void` on the internal Chat view API.
- Preserves: external `createChatFeature()` facade and all existing form-control IDs.

- [ ] **Step 1: Extend the view contract test first**

  Add these keys to `checkView()`'s exact view API list in `scripts/smoke-renderer-chat.ts`:

  ```ts
  'workspaceContextSummary',
  'isWorkspaceConversationDrawer',
  'syncWorkspaceChromeState',
  'setWorkspaceConversationRailOpen',
  'setWorkspaceContextOpen',
  'setWorkspaceComposerMenuOpen',
  ```

  Add a real helper assertion using state `{ model: 'local-mvp-model', ragEnabled: true, docTopK: 20 }`, a model label `Local MVP`, and preset label `Balanced`:

  ```ts
  assert(
    view.workspaceContextSummary() === 'Balanced · Local MVP · Wiki 20',
    `Chat Context summary changed: ${view.workspaceContextSummary()}`
  );
  ```

- [ ] **Step 2: Add failing markup-owner assertions**

  Load the `mountChatView` function source with the existing renderer source helpers or add `readRendererSources()` plus `rendererFunctionSource()`. Assert that it contains:

  ```ts
  assert(source.includes('id="workspaceConversationRail"'), 'Chat conversation rail owner missing');
  assert(source.includes('id="openConversationRailBtn"'), 'Chat rail trigger missing');
  assert(source.includes('id="workspaceRailScrim"'), 'Chat rail scrim missing');
  assert(source.includes('id="workspaceContextSummary"'), 'Chat Context summary missing');
  assert(source.includes('data-workspace-context-target="sources"'), 'Composer Sources trigger missing');
  assert(source.includes('data-workspace-context-target="mode"'), 'Composer Mode trigger missing');
  assert(source.includes('id="toggleComposerMenuBtn"'), 'Composer overflow trigger missing');
  assert(!source.includes('id="conversationStatusStrip"'), 'Duplicate Chat status strip should be removed');
  assert(!source.includes('class="panel workspace-session-panel"'), 'Persistent session settings bar should be removed');
  ```

- [ ] **Step 3: Run the Chat smoke and verify it fails**

  Run `npm.cmd run smoke:renderer-chat`.

  Expected: `SMOKE FAIL:` reports the first missing Focused Canvas view helper or markup owner.

- [ ] **Step 4: Add the Context and chrome helpers**

  In `renderer/features/chat/view.ts`, implement the summary without duplicating state:

  ```ts
  function workspaceContextSummary() {
    const modelMeta = findModelRecord(state.model);
    const modelLabel = String(modelMeta?.label || modelMeta?.id || state.model || 'Model').trim() || 'Model';
    const presetKey = currentSessionPresetKey();
    const presetLabel = sessionPresetLabels[presetKey] || '사용자 설정';
    const sourcesLabel = state.ragEnabled ? `Wiki ${state.docTopK}` : 'Sources off';
    return `${presetLabel} · ${modelLabel} · ${sourcesLabel}`;
  }
  ```

  Implement `isWorkspaceConversationDrawer()` with `window.matchMedia('(max-width: 1024px)')`. `syncWorkspaceChromeState()` must update shell data attributes, panel `hidden`, `aria-expanded`, and the Context summary. Setters mutate only the renderer view-state booleans and call the sync function.

- [ ] **Step 5: Replace the persistent session panel with the approved structure**

  In `mountChatView()`:

  - Add `id="workspaceConversationRail"`, a rail-collapse button, and `workspaceRailScrim`.
  - Remove `workspace-session-panel` and place the existing model/preset/RAG form controls inside an absolutely positioned `workspaceChatControlsPanel` anchored to the minimal header.
  - Use `toggleWorkspaceChatControlsBtn` as the single Context button so the existing setting event path remains authoritative.
  - Add `workspaceContextSummary` inside that button.
  - Keep `conversationFindToolbarHtml('workspace')` in the header but remove `conversationStatusStrip`.
  - Keep `chatMessages` as the only `role="log"` element.
  - Add composer `출처`, `모드`, and `더보기` triggers. Move `clearChatPromptBtn` into the hidden composer overflow panel without changing its ID.
  - Keep `chatSystemMessage` as an initially empty, hidden action-required notice rather than `준비됨`.

  The key skeleton is:

  ```html
  <div class="workspace-shell workspace-focused-shell">
    <aside id="workspaceConversationRail" class="workspace-conversation-rail" aria-labelledby="workspaceSidebarSectionLabel">...</aside>
    <button id="workspaceRailScrim" class="workspace-rail-scrim" type="button" tabindex="-1" aria-label="대화 목록 닫기"></button>
    <div class="workspace-main-canvas">
      <header class="conversation-stage-head">
        <button id="openConversationRailBtn" type="button" aria-controls="workspaceConversationRail">대화</button>
        <div class="conversation-title-block">...</div>
        <button id="toggleWorkspaceChatControlsBtn" aria-controls="workspaceChatControlsPanel" aria-expanded="false">
          <span id="workspaceContextSummary"></span>
        </button>
        ...
      </header>
      <section id="workspaceChatControlsPanel" class="workspace-context-panel" hidden>...</section>
      <div class="workspace-message-stage"><div id="chatMessages" role="log" aria-live="polite"></div></div>
      <div class="composer-shell">...</div>
    </div>
  </div>
  ```

- [ ] **Step 6: Remove duplicate status rendering and synchronize the new surface**

  In `renderStatusSummary()`, keep global/sidebar data used elsewhere but stop building `conversationStatusStrip`. In `renderWorkspaceModeUi()` and `syncChatControls()`, call `syncWorkspaceChromeState()` after current values are synchronized. Set `workspacePromptMaxHeight()` to return at most `240`:

  ```ts
  const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.3);
  return Math.max(160, Math.min(240, viewportLimit || 240));
  ```

- [ ] **Step 7: Verify and commit**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-chat
  npm.cmd run build:node
  git diff --check
  git add -- renderer/features/chat/view.ts scripts/smoke-renderer-chat.ts
  git commit -m "feat(chat): compose focused canvas workspace"
  ```

  Expected: the Chat module smoke exits `0`, TypeScript compiles, and no external Chat facade key changes.

---

### Task 3: Wire Drawer, Context, Composer Menu, and Keyboard Behavior

**Files:**
- Modify: `renderer/features/chat/events.ts:1-215`
- Modify: `scripts/smoke-renderer-chat.ts:520-620`

**Interfaces:**
- Consumes: the six new view methods from Task 2 and existing `focusElementWithoutScroll()`.
- Produces: rail/context/menu click handlers, Escape dismissal, focus return, and compact thread-navigation dismissal.
- Preserves: send/cancel, attachment, thread, preset, model, RAG, stream, Top-K, Wiki-save, paste, and scroll handlers.

- [ ] **Step 1: Add failing event-registration expectations**

  Extend `checkEvents()` to require one registration each for:

  ```ts
  'openConversationRailBtn:click',
  'toggleConversationRailBtn:click',
  'workspaceRailScrim:click',
  'toggleComposerMenuBtn:click',
  'view-workspace:keydown',
  ```

  Keep one `view-workspace:click` delegation and all existing registrations. Make `toggleWorkspaceStatusBtn` optional and remove it from the exact list because the redesigned Chat DOM no longer owns that obsolete element.

- [ ] **Step 2: Run the Chat smoke and verify the red state**

  Run `npm.cmd run smoke:renderer-chat`.

  Expected: the event-registration assertion fails with the missing Focused Canvas controls.

- [ ] **Step 3: Destructure the new view operations**

  Add to `bindChatEvents()`:

  ```ts
  const {
    setWorkspaceConversationRailOpen,
    setWorkspaceContextOpen,
    setWorkspaceComposerMenuOpen,
    isWorkspaceConversationDrawer
  } = view;
  ```

- [ ] **Step 4: Bind the rail and popover controls**

  Use direct listeners for fixed controls and retain root delegation for dynamic content:

  ```ts
  document.getElementById('openConversationRailBtn')?.addEventListener('click', () => {
    setWorkspaceConversationRailOpen(true);
  });
  document.getElementById('toggleConversationRailBtn')?.addEventListener('click', () => {
    setWorkspaceConversationRailOpen(false);
  });
  document.getElementById('workspaceRailScrim')?.addEventListener('click', () => {
    setWorkspaceConversationRailOpen(false);
    focusElementWithoutScroll(document.getElementById('openConversationRailBtn'));
  });
  document.getElementById('toggleComposerMenuBtn')?.addEventListener('click', () => {
    setWorkspaceComposerMenuOpen(!state.workspaceComposerMenuOpen);
  });
  ```

  Change the existing `toggleWorkspaceChatControlsBtn` listener to call `setWorkspaceContextOpen(!workspaceChatControlsExpanded())`. Composer buttons with `data-workspace-context-target` call `setWorkspaceContextOpen(true, target)` and focus the matching context section.

- [ ] **Step 5: Add dismissal and focus rules**

  On `view-workspace:keydown`, Escape closes the topmost open surface in this order: composer menu, Context panel, conversation drawer. Return focus to its trigger. When a compact thread is selected or created, close the conversation drawer after navigation. A desktop rail collapse must not clear `threadQuery` or change `threadId`.

- [ ] **Step 6: Verify behavior and commit**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-chat
  npm.cmd run smoke:chat-model-sync
  npm.cmd run smoke:conversation-find
  git diff --check
  git add -- renderer/features/chat/events.ts scripts/smoke-renderer-chat.ts
  git commit -m "feat(chat): wire focused canvas controls"
  ```

  Expected: every command exits `0`; existing model/preset/find behavior remains on the original state and event paths.

---

### Task 4: Make Citations and Message Actions Local to the Answer

**Files:**
- Modify: `renderer/features/chat/messages-view.ts:35-190, 470-610`
- Modify: `renderer/chat-markdown-viewer.tsx:1710-1760`
- Modify: `scripts/smoke-renderer-chat.ts:110-210`
- Modify: `scripts/smoke-markdown-copy-placement.ts`

**Interfaces:**
- Consumes: existing `buildRagCitationMap()`, `chat:citation-click`, `getWikiDoc()`, `openKnowledgeDoc()`, and `showChatCitationModal()`.
- Produces: `revealChatCitationSource(citationId: string): HTMLElement | null` and `setChatCitationFeedback(citationId: string, text: string, tone?: string): void` on the internal messages-view API.
- Preserves: citation custom-event detail `{ citationId, citation }`, modal sanitization, MCP citation summary, and Wiki save draft behavior.

- [ ] **Step 1: Add failing messages-view API and copy-label assertions**

  Add to the exact messages-view API list:

  ```ts
  'revealChatCitationSource',
  'setChatCitationFeedback',
  ```

  Update `scripts/smoke-markdown-copy-placement.ts` to require:

  ```ts
  /<CopyButton text=\{copyContent\} label="본문 복사" className="message-action message-copy-footer" \/>/
  ```

  Also assert that `Copy body` is absent from the message block.

- [ ] **Step 2: Run focused smokes and verify they fail**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-chat
  npm.cmd run smoke:markdown-copy-placement
  ```

  Expected: the Chat API test reports missing source helpers and the copy-placement smoke reports the old English label.

- [ ] **Step 3: Rebuild the source strip as a collapsible message-owned region**

  In `mountChatWikiSaveActions()`, replace the static label/list with:

  ```html
  <section class="chat-source-strip" data-chat-source-strip="INDEX">
    <button type="button" class="chat-source-strip-toggle" data-chat-source-toggle aria-expanded="false">
      출처 N개
    </button>
    <div class="chat-source-strip-body" hidden>
      <div class="chat-source-strip-list"></div>
      <p class="chat-source-feedback" role="status" hidden></p>
    </div>
  </section>
  ```

  Give every source button `data-chat-citation-id="D1"`. Clicking the strip toggle changes `hidden` and `aria-expanded`; clicking a source still dispatches the existing citation event.

- [ ] **Step 4: Add source reveal and inline feedback helpers**

  Implement in `messages-view.ts`:

  ```ts
  function revealChatCitationSource(citationId) {
    const normalized = normalizeRagCitationId(citationId);
    const source = document.querySelector(`#chatMessages [data-chat-citation-id="${CSS.escape(normalized)}"]`);
    const strip = source?.closest('[data-chat-source-strip]');
    const body = strip?.querySelector('.chat-source-strip-body');
    const toggle = strip?.querySelector('[data-chat-source-toggle]');
    if (body) body.hidden = false;
    toggle?.setAttribute('aria-expanded', 'true');
    strip?.querySelectorAll('[data-chat-citation-id]').forEach((node) => {
      node.classList.toggle('active', node === source);
    });
    return source || null;
  }
  ```

  Use an attribute-safe fallback if `CSS.escape` is unavailable in the Electron test harness. `setChatCitationFeedback()` calls reveal, updates the nearest `.chat-source-feedback`, applies `neutral | warning | danger`, and never writes citation errors to `chatSystemMessage`.

- [ ] **Step 5: Route citation success and failure through the local source strip**

  At the beginning of `handleChatCitationClick()`, reveal the source. Replace `showChatNotice()` in the invalid, non-Wiki, missing-doc, and catch branches with `setChatCitationFeedback()`. Clear feedback before opening a valid Wiki or MCP citation modal. Keep `showChatCitationModal()` and `openKnowledgeDoc()` behavior unchanged.

- [ ] **Step 6: Localize body copy and compact the empty state**

  In `chat-markdown-viewer.tsx`, change only the visible copy action label to `본문 복사`. In `emptyConversationHtml()`, remove `START HERE`, hidden runtime meta calculations, and the long viewport explanation. Keep the same three suggestion payloads and render one Korean sentence plus compact starter actions.

- [ ] **Step 7: Verify and commit**

  Run:

  ```powershell
  npm.cmd run smoke:renderer-chat
  npm.cmd run smoke:markdown-copy-placement
  npm.cmd run smoke:markdown-security
  npm.cmd run build:chat-viewer
  git diff --check
  git add -- renderer/features/chat/messages-view.ts renderer/chat-markdown-viewer.tsx scripts/smoke-renderer-chat.ts scripts/smoke-markdown-copy-placement.ts
  git commit -m "feat(chat): localize message sources and actions"
  ```

  Expected: all commands exit `0`; safe markdown remains sanitized and citation event payloads are unchanged.

---

### Task 5: Implement the Desktop Focused Canvas Visual System

**Files:**
- Modify: `renderer/styles-v3/30-shell.css`
- Modify: `renderer/styles-v3/40-chat.css`
- Modify: `renderer/styles-v3/80-markdown.css`
- Modify: `scripts/smoke-workspace-ui.ts:40-390`

**Interfaces:**
- Consumes: `body[data-active-view='workspace']` from Task 1 and markup/data attributes from Tasks 2–4.
- Produces: the approved 1440px shell, reading column, message anatomy, source strip, Context popover, and composer geometry.
- Preserves: all non-Chat selectors and ChatMarkdownViewer table/code/Mermaid overflow behavior.

- [ ] **Step 1: Add failing desktop geometry and ownership checks to the CDP smoke**

  Update the desktop viewport to `1440×900`. Return these measurements from `buildDesktopExpression()`:

  ```ts
  activeView: document.body.dataset.activeView || '',
  globalRailWidth: rect('.side-nav')?.width || 0,
  conversationRailWidth: rect('#workspaceConversationRail')?.width || 0,
  transcriptHeight: rect('.workspace-message-stage')?.height || 0,
  composerHeight: rect('.composer-shell')?.height || 0,
  proseWidth: rect('#chatMessages .message.assistant .message-body')?.width || 0,
  userWidth: rect('#chatMessages .message.user')?.width || 0,
  assistantWidth: rect('#chatMessages .message.assistant')?.width || 0,
  duplicateStatusCards: document.querySelectorAll('.conversation-status-card, #conversationStatusStrip').length,
  contextSummary: document.getElementById('workspaceContextSummary')?.textContent?.trim() || '',
  ```

  Add assertions:

  ```ts
  assert(desktop.activeView === 'workspace', 'Chat should publish the active Shell view');
  assert(desktop.globalRailWidth <= 96, `Chat global rail too wide: ${desktop.globalRailWidth}`);
  assert(desktop.globalRailWidth + desktop.conversationRailWidth <= 430, 'Fixed Chat navigation exceeds approved width');
  assert(desktop.transcriptHeight >= 580, `Desktop transcript too short: ${desktop.transcriptHeight}`);
  assert(desktop.composerHeight <= 120, `Short composer too tall: ${desktop.composerHeight}`);
  assert(desktop.proseWidth <= 800, `Assistant prose too wide: ${desktop.proseWidth}`);
  assert(desktop.userWidth <= desktop.assistantWidth * 0.72 + 2, 'User bubble exceeds 72% of answer width');
  assert(desktop.duplicateStatusCards === 0, 'Duplicate Chat status cards remain');
  assert(/Balanced|Deep Wiki|Fast|사용자 설정/.test(desktop.contextSummary), 'Context summary is missing mode');
  ```

- [ ] **Step 2: Build and run the existing UI smoke to record the red state**

  Run `npm.cmd run build`, launch the isolated Electron fixture, then run:

  ```powershell
  node build/scripts/smoke-workspace-ui.js --port 9222
  ```

  Expected: `SMOKE FAIL:` reports the current 246px global rail or another first unmet Focused Canvas geometry assertion.

- [ ] **Step 3: Scope the compact global rail to Chat**

  In `30-shell.css`, add selectors under `body[data-active-view='workspace']` only:

  ```css
  body[data-active-view='workspace'] .app-shell {
    grid-template-columns: 92px minmax(0, 1fr);
  }

  body[data-active-view='workspace'] .side-nav {
    padding-inline: 10px;
  }

  body[data-active-view='workspace'] .brand {
    justify-content: center;
  }

  body[data-active-view='workspace'] .brand > div:not(.brand-mark),
  body[data-active-view='workspace'] .menu-item-detail,
  body[data-active-view='workspace'] .nav-overview {
    display: none;
  }
  ```

  Center the icon and short menu label without changing Agentic, Knowledge, or Admin.

- [ ] **Step 4: Replace the desktop Chat layout styles**

  In `40-chat.css`:

  - Set `workspace-shell` columns to `minmax(300px, 320px) minmax(0, 1fr)`.
  - Style the conversation list as one continuous light surface with row separators, not cards.
  - Make the main canvas rows `64px minmax(0, 1fr) auto`.
  - Make Context an anchored popover below the header with one compact group for Mode, Model, Sources, and Advanced.
  - Keep the transcript base white and remove status-card styling.
  - Style `composer-shell` as the only border/elevation surface; remove the nested textarea border and inset box shadow.
  - Keep attachment/source/mode/overflow actions in a compact footer row and send at the far right.
  - Hide `chatSystemMessage` when empty and position actionable notices directly above the composer controls.

- [ ] **Step 5: Apply the approved message geometry**

  In `80-markdown.css`:

  ```css
  #chatMessages > .message {
    width: min(980px, 100%);
    max-width: 980px;
  }

  #chatMessages > .message.assistant .message-body > :not(.markdown-table-wrap):not(.markdown-code-block):not(.mermaid-wrap) {
    max-width: 800px;
  }

  #chatMessages > .message.user {
    width: min(72%, 720px);
    margin-left: auto;
    margin-right: max(0px, calc((100% - 980px) / 2));
  }
  ```

  Use a logical-property equivalent where possible. Keep tables, code and Mermaid at up to `980px`. Style the message footer as a local toolbar, the source strip as one bordered group with row separators, and the empty starters as compact actions aligned to the prose column.

- [ ] **Step 6: Rebuild, rerun desktop UI smoke, and commit**

  Rebuild, restart the isolated fixture, then run:

  ```powershell
  node build/scripts/smoke-workspace-ui.js --port 9222
  npm.cmd run smoke:renderer-shell
  npm.cmd run smoke:renderer-chat
  git diff --check
  git add -- renderer/styles-v3/30-shell.css renderer/styles-v3/40-chat.css renderer/styles-v3/80-markdown.css scripts/smoke-workspace-ui.ts
  git commit -m "feat(chat): style focused canvas desktop"
  ```

  Expected: the 1440px geometry assertions pass; other view Shell smokes remain green.

---

### Task 6: Make 1024px and 760px Transcript-First

**Files:**
- Modify: `renderer/styles-v3/90-responsive.css:1-560`
- Modify: `scripts/smoke-workspace-ui.ts:300-500`

**Interfaces:**
- Consumes: rail drawer states and markup from Tasks 1–3.
- Produces: fixed-rail removal at `<=1024px`, overlay conversation drawer, compact header actions, source/composer stacking, `44px` targets, and geometry evidence for `900×900` and `760×900`.
- Preserves: current global navigation drawer/scrim behavior at `<=1080px`.

- [ ] **Step 1: Replace the old compact smoke with two failing viewport checks**

  Add a reusable in-page `measureFocusedLayout()` that returns:

  ```ts
  {
    viewport: { width: innerWidth, height: innerHeight },
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    transcriptHeight: Math.round(document.querySelector('.workspace-message-stage')?.getBoundingClientRect().height || 0),
    railPosition: getComputedStyle(document.getElementById('workspaceConversationRail')).position,
    railOpen: document.querySelector('.workspace-shell')?.dataset.railOpen || '',
    addTarget: rect('#attachChatImageBtn'),
    sendTarget: rect('#sendChatBtn'),
    contextTarget: rect('#toggleWorkspaceChatControlsBtn'),
    placeholderColor: getComputedStyle(document.getElementById('chatPrompt'), '::placeholder').color
  }
  ```

  Run it at `900×900` and `760×900`. Assert for both:

  ```ts
  assert(result.overflowX === 0, `Horizontal overflow at ${result.viewport.width}px`);
  assert(result.transcriptHeight >= 460, `Transcript too short at ${result.viewport.width}px: ${result.transcriptHeight}`);
  assert(result.railPosition === 'fixed', `Conversation rail should be an overlay at ${result.viewport.width}px`);
  assert(result.addTarget.width >= 44 && result.addTarget.height >= 44, 'Attachment target is too small');
  assert(result.sendTarget.width >= 44 && result.sendTarget.height >= 44, 'Send target is too small');
  ```

  Keep the existing global nav scrim hit test and add: opening `openConversationRailBtn` sets `aria-expanded="true"`, the workspace scrim receives the hit, Escape closes the drawer, and focus returns to the opener.

- [ ] **Step 2: Run the compact UI smoke and verify the red state**

  Rebuild, relaunch the isolated fixture, and run `node build/scripts/smoke-workspace-ui.js --port 9222`.

  Expected: the current fixed 236px rail or top 162px rail causes the first compact geometry assertion to fail.

- [ ] **Step 3: Remove obsolete Chat responsive rules**

  In `90-responsive.css`, delete or replace rules that:

  - keep `--v3-chat-rail-width: 236px` at 900px,
  - stack every runtime control as persistent header chrome,
  - turn the conversation rail into a top `18vh` row at 760px,
  - leave 36px composer actions at compact widths.

  Do not change Knowledge/Admin responsive blocks.

- [ ] **Step 4: Add the approved 1180/1024/760 behavior**

  At `<=1180px`, use an 84px Chat global rail and 260px conversation rail. At `<=1080px`, preserve the global navigation drawer already owned by Shell. At `<=1024px`:

  ```css
  #view-workspace .workspace-shell {
    grid-template-columns: minmax(0, 1fr);
  }

  #view-workspace .workspace-conversation-rail {
    position: fixed;
    inset: 54px auto 0 0;
    width: min(320px, 86vw);
    transform: translateX(-102%);
  }

  #view-workspace .workspace-shell[data-rail-open='true'] .workspace-conversation-rail {
    transform: translateX(0);
  }
  ```

  Make `workspaceRailScrim` active only while the drawer is open. Keep the header at no more than `58px`, hide the full conversation-find bar behind its trigger, and give the transcript the remaining flexible row. At `<=760px`, allow user bubbles up to `88%`, stack source rows, shorten labels, and set composer action/send targets to at least `44px`.

- [ ] **Step 5: Verify both compact widths and commit**

  Rebuild, restart the isolated fixture, and run:

  ```powershell
  node build/scripts/smoke-workspace-ui.js --port 9222
  npm.cmd run smoke:renderer-shell
  npm.cmd run smoke:renderer-chat
  npm.cmd run smoke:long-prompt-rendering
  git diff --check
  git add -- renderer/styles-v3/90-responsive.css scripts/smoke-workspace-ui.ts
  git commit -m "feat(chat): prioritize transcript on compact layouts"
  ```

  Expected: 1440px, 900px, and 760px assertions all pass; no horizontal overflow exists.

---

### Task 7: Verify Accessibility, Regression, and Visual Fidelity

**Files:**
- Modify if a discovered regression requires it: the owning files from Tasks 1–6 only
- Verify: `docs/superpowers/specs/assets/2026-08-07-chat-ui-redesign-option-1.png`
- Verify: `scripts/smoke-workspace-ui.ts`
- Verify: `scripts/smoke-renderer-chat.ts`
- Verify: `scripts/smoke-renderer-shell.ts`
- Verify: `scripts/smoke-markdown-copy-placement.ts`
- Verify: `scripts/smoke-chat-attachment-paste-ui.ts`
- Verify: `scripts/smoke-conversation-find.ts`

**Interfaces:**
- Consumes: the completed Focused Canvas implementation.
- Produces: passing focused/full smoke evidence and current-run desktop/compact screenshots compared against the selected visual.
- Preserves: repository source only; QA captures remain ignored under `output/`.

- [ ] **Step 1: Add final accessibility assertions to the CDP smoke**

  Require:

  ```ts
  assert(prompt.closest('label')?.querySelector('.composer-label')?.textContent?.trim() === '질문', 'Prompt label missing');
  assert(document.getElementById('chatMessages')?.getAttribute('aria-live') === 'polite', 'Message live region changed');
  assert(document.getElementById('toggleWorkspaceChatControlsBtn')?.getAttribute('aria-controls') === 'workspaceChatControlsPanel', 'Context control ownership changed');
  assert(placeholderContrast >= 4.5, `Prompt placeholder contrast is ${placeholderContrast}`);
  assert(buttonsWithoutTextOrLabel === 0, 'Unlabelled Chat buttons remain');
  ```

  Exercise keyboard opening/dismissal for Context, conversation drawer, composer menu, citation source strip, and send.

- [ ] **Step 2: Run focused static and module smokes**

  Run:

  ```powershell
  npm.cmd run build
  npm.cmd run smoke:renderer-state
  npm.cmd run smoke:renderer-shell
  npm.cmd run smoke:renderer-chat
  npm.cmd run smoke:markdown-copy-placement
  npm.cmd run smoke:markdown-security
  npm.cmd run smoke:chat-model-sync
  npm.cmd run smoke:chat-attachments
  npm.cmd run smoke:conversation-find
  npm.cmd run smoke:long-prompt-rendering
  npm.cmd run smoke:electron-security
  ```

  Expected: every command exits `0` with no `SMOKE FAIL:` output.

- [ ] **Step 3: Run the real Electron UI smoke**

  Launch the freshly built isolated CDP fixture and run:

  ```powershell
  node build/scripts/smoke-workspace-ui.js --port 9222
  npm.cmd run smoke:chat-attachment-paste-ui
  ```

  Expected: the focused layout, settings, citation, drawer, accessibility, attachment, and responsive checks all exit `0`.

- [ ] **Step 4: Capture current-run visual states**

  Save ignored PNGs under `output/chat-focused-canvas-qa-2026-08-07/` for:

  - `01-empty-1440x900.png`
  - `02-context-open-1440x900.png`
  - `03-conversation-1440x900.png`
  - `04-long-draft-1440x900.png`
  - `05-citation-source-1440x900.png`
  - `06-conversation-900x900.png`
  - `07-conversation-760x900.png`

  Each capture must be non-empty, match its stated viewport, and be opened for inspection.

- [ ] **Step 5: Compare the selected visual and implementation**

  Inspect the approved source image and the current 1440px implementation together. Check, in order: global/rail proportions, header height, Context summary, user bubble width, Assistant reading width, table breakout, source strip, composer surface, color tokens, Korean typography, borders, radii, and vertical space. Fix only visible mismatches owned by this redesign, rerun the focused smoke, and recapture the affected state.

- [ ] **Step 6: Run the full repository smoke**

  Run:

  ```powershell
  npm.cmd run smoke:all
  git diff --check
  git status --short --branch
  ```

  Expected: `smoke:all` exits `0`; the worktree contains only intentional Focused Canvas changes and ignored QA captures.

- [ ] **Step 7: Commit any final QA corrections**

  If Step 5 required source/test corrections, stage only those named files and commit:

  ```powershell
  git commit -m "fix(chat): align focused canvas visual QA"
  ```

  If no correction was needed, do not create an empty commit.

---

## Final Acceptance Checklist

- [ ] Chat uses the selected Focused Canvas information hierarchy and existing graphite/teal tokens.
- [ ] Global + conversation fixed navigation is at most `430px` on 1440px desktop.
- [ ] Model, Mode, Sources, Top-K and stream use one Context panel and the original state/handlers.
- [ ] No duplicate status cards or persistent session settings bar remain.
- [ ] Assistant prose is at most `800px`; tables/code/Mermaid can use up to `980px`.
- [ ] User messages are right-aligned and at most `72%` on desktop, `88%` at 760px.
- [ ] Citation selection expands the message-owned source strip; citation errors appear there, not below the composer.
- [ ] Composer is one visible surface, at most `120px` for a short draft and `240px` for a long draft.
- [ ] At 900×900 and 760×900 the transcript is at least `460px` high and horizontal overflow is `0px`.
- [ ] Compact conversation navigation is an overlay drawer with Escape, scrim, focus return, labels, and `44px` targets.
- [ ] Existing Chat, Shell, Markdown, attachment, model, find, long-prompt, security, and full repository smokes pass.
- [ ] Current-run screenshots have been inspected against the selected visual.
