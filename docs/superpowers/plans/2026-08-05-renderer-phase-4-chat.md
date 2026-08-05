# Renderer Phase 4 Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract every Chat-owned renderer responsibility from `renderer/app.ts` behind one explicit, side-effect-free Chat feature facade without changing visible UI, preload contracts, state mutation order, callback order, or event timing.

**Architecture:** `renderer/app.ts` remains the sole renderer entry and composition root. It constructs the shared model service, then `createChatFeature()` with the single renderer state, shared attachment/model APIs, and named Shell/Knowledge/Admin ports. Seven focused files under `renderer/features/chat/` own history, RAG, message presentation, workspace presentation, controllers, events, and feature composition; `index.ts` is the only Chat export consumed by `app.ts`.

**Tech Stack:** Electron 41, TypeScript 5.9, CommonJS, esbuild browser IIFE, Node.js `vm`, browser DOM/File APIs, repository smoke scripts, PowerShell verification commands.

## Global Constraints

- Preserve all user-visible behavior, DOM IDs, selectors, generated markup order, strings, CSS hooks, focus behavior, accessibility attributes, and scroll behavior.
- Preserve preload API names, payloads, call order, request IDs, stream ownership checks, retry order, optional API checks, error propagation, and existing `try/catch/finally` boundaries.
- Preserve state defaults, the single mutable state object, mutation order, animation-frame scheduling, prompt restoration, and the 2,500 ms jobs poll interval.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS browser IIFE output.
- Add no dependency, framework, state library, generic registry, event bus, service locator, or global Context object.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, provider, or main-process behavior.
- Do not move Knowledge, Agentic, Admin, or Shell implementation. Keep Shell conversation-find and global resize/beforeunload listeners in `app.ts` until Phase 7.
- Chat may call Knowledge only through named callbacks constructed in `app.ts`; no Chat module may import another feature, `renderer/state.ts`, or `renderer/app.ts`.
- Preserve UTF-8 Korean source text and the repository's two-space, semicolon, single-quote TypeScript style.
- Do not edit generated `build/`, `dist/`, or `output/` artifacts directly.
- Do not version-bump, release, push, or deploy as part of Phase 4.
- Every production change starts with a failing ownership/API smoke, ends with targeted build/behavior checks passing, and is committed separately.
- The superseded `docs/superpowers/plans/2026-08-03-renderer-app-leaf-first-refactor.md` is reference-only and must not be executed.

## Locked File Map

| File | Responsibility |
|---|---|
| `renderer/features/chat/history.ts` | Thread grouping/search values, history normalization/compaction, pending-stream ownership, and prompt-resource values. |
| `renderer/features/chat/rag.ts` | RAG trace/audit transformation, timing/prelude presentation, citation maps, and compaction notices. |
| `renderer/features/chat/messages-view.ts` | Empty/message DOM, Markdown viewer payloads, Wiki filing modal, citation modal, and message scroll restoration. |
| `renderer/features/chat/view.ts` | Workspace mount, model/session controls, composer/attachments, status, thread rail, workspace scroll, and conversation rendering. |
| `renderer/features/chat/controller.ts` | History refresh, payload preparation, compaction retry, send/cancel, Chat stream handling, prompt-resource loading, and initial defaults. |
| `renderer/features/chat/events.ts` | Chat host and control listener registration; no Shell global listener ownership. |
| `renderer/features/chat/index.ts` | Internal composition and the only public Chat feature factory. |
| `renderer/app.ts` | Chat construction, named cross-feature ports, lifecycle calls, preload subscription dispatch, bootstrap, and remaining non-Chat implementation. |
| `scripts/smoke-renderer-chat.ts` | Real-module construction, exact facade API, history/RAG behavior, DOM/event binding, and callback-order contracts. |
| `scripts/smoke-renderer-architecture.ts` | Exact declaration ownership, exports, factory APIs, dependency direction, unresolved identifiers, and sole entry. |
| `scripts/smoke-renderer-admin.ts` | Admin-to-Chat port compatibility after facade wiring. |
| `scripts/smoke-chat-model-sync.ts` | Chat/model service notification and selection behavior. |
| `scripts/smoke-renderer-bootstrap-resilience.ts` | Bootstrap and stream subscription ordering through the Chat facade. |
| `package.json` | `smoke:renderer-chat` command. |
| `scripts/smoke-all.ts` | Include the Chat behavior suite in the full local gate. |

---

### Task 1: Extract Chat history and RAG units

**Files:**
- Create: `renderer/features/chat/history.ts`
- Create: `renderer/features/chat/rag.ts`
- Create: `scripts/smoke-renderer-chat.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- `createChatHistory({ state, compactConversationText, clipConversationText })` returns `recentLimit`, `activeThreadLimit`, `setPromptResources`, `answerPolicyMessage`, `latestThreadPreview`, `threadDisplayTitle`, `threadSearchText`, `parseAssistantFromCompletion`, `parseAssistantFromSse`, `normalizePayloadMessage`, `currentThreadPayloadMessages`, `splitHistoryForCompaction`, `buildCompactionSummaryMessage`, `buildChatAttempts`, `isPayloadTooLargeResponse`, `parseContextCapacityError`, `getThreadGroups`, `historyMessageKey`, `mergeHistoryMessages`, `resolveActiveThreadId`, `clearPendingStream`, `messageThreadId`, `pendingMessagesForThread`, `visiblePendingMessages`, `messageClientRequestId`, `hasMatchingHistoryMessage`, `beginPendingStream`, `releaseActiveChatRequest`, and `finalizeCanceledPendingChat`.
- `createChatRag({ state, showNotice, renderStatus })` returns `renderRagSearchDebugDetails`, `renderRagTraceSummary`, `ragTraceCompactionNoticeKey`, `resetCompactionNotice`, `maybeShowRagCompactionNotice`, `applyRagTraceToDebug`, `messageRagTrace`, `messageThinkingContent`, `messageAttachments`, `stripDuplicateThinkingContent`, `messageCitationAudit`, `messageAgenticEvents`, `agenticPreludeEventLabel`, `agenticPrelude`, `ragTraceTimingParts`, `mcpSearchStateLabel`, `ragTracePrelude`, `citationAuditTimingParts`, and `citationAuditPrelude`.

- [x] **Step 1: Add failing module ownership assertions**

Add the new module paths and factories to `scripts/smoke-renderer-architecture.ts` before the production files exist:

```ts
['renderer/features/chat/history.ts', ['createChatHistory']],
['renderer/features/chat/rag.ts', ['createChatRag']]
```

Run: `npm.cmd run smoke:renderer-architecture`
Expected: FAIL because `renderer/features/chat/history.ts` is absent.

- [x] **Step 2: Add literal history/RAG behavior fixtures**

Create `scripts/smoke-renderer-chat.ts`, load both real modules with `loadRendererModule()`, assert construction touches no browser API, assert exact returned keys, and cover these literal contracts:

```ts
history.setPromptResources({ answerPolicy: 'policy', recentSummary: 'recent', fullSummary: 'full' });
assert(history.answerPolicyMessage().content === 'policy', 'answer policy changed');
assert(history.messageThreadId({ thread_id: ' t-1 ' }) === 't-1', 'thread id normalization changed');
assert(history.pendingMessagesForThread('t-1').length === 1, 'pending thread filtering changed');
assert(rag.messageRagTrace({ rag_trace: { query: 'q' } }).query === 'q', 'RAG trace projection changed');
assert(rag.messageAttachments({ attachments: [{ name: 'a' }] }).length === 1, 'attachment projection changed');
```

- [x] **Step 3: Move history constants and declarations verbatim**

Move `CHAT_HISTORY_COMPACTION`, `HISTORY_RECENT_LIMIT`, `HISTORY_ACTIVE_THREAD_LIMIT`, `WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE`, prompt-resource storage, and every history interface declaration into the history factory. Keep `createNewThreadId`, `persistActiveThreadId`, `refreshHistory`, prompt focus, and preload calls for the controller task.

- [x] **Step 4: Move RAG and citation declarations verbatim**

Import format, citation, and Agentic-event primitives directly from `../../shared/*`. Keep citation ordering, trace timing labels, MCP metadata, audit presentation, and the single compaction-notice dedupe value unchanged.

- [x] **Step 5: Instantiate the two units and verify**

Destructure their methods under the current names in `app.ts`, remove the original declarations, then run:

```powershell
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:context
npm.cmd run smoke:citation-audit
```

Expected: all commands pass with zero unresolved renderer identifiers.

- [x] **Step 6: Commit the leaf units**

```powershell
git add -- renderer/features/chat/history.ts renderer/features/chat/rag.ts renderer/app.ts scripts/smoke-renderer-chat.ts scripts/smoke-renderer-architecture.ts package.json scripts/smoke-all.ts
git commit -m "refactor(renderer): extract chat history and rag"
```

### Task 2: Extract Chat message presentation

**Files:**
- Create: `renderer/features/chat/messages-view.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-chat.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `createChatMessagesView({ state, history, rag, ports, conversationFind, scroll })` returns `emptyConversationHtml`, `bindEmptyConversationActions`, `mountChatWikiSaveActions`, `chatWikiDraftTitle`, `closeChatWikiDraftModal`, `buildChatWikiDraft`, `showChatWikiDraftModal`, `renderMessages`, `closeChatCitationModal`, `citationMetaHtml`, `showChatCitationModal`, and `handleChatCitationClick`.
- `ports` contains only `getWikiDoc`, `createWikiDoc`, `wikiDocSourceLinks`, `wikiTypeFromPath`, `openKnowledgeDoc`, and `onWikiDraftSaved`; these are lazy callbacks and are not invoked during factory construction.

- [x] **Step 1: Add the failing messages-view contract**

Add `renderer/features/chat/messages-view.ts` ownership/export/factory assertions and run `npm.cmd run smoke:renderer-architecture`.
Expected: FAIL on the missing module.

- [x] **Step 2: Move empty/message Markdown rendering**

Move the current message mapping, fallback HTML, Wiki action mounting, animation-frame remount, scroll restoration, and conversation-find highlight scheduling without changing operation order.

- [x] **Step 3: Move Wiki filing and citation modals**

Move the exact modal markup and handlers. Replace direct Knowledge calls with the six named ports while retaining payload keys, source-link ordering, warning text, focus behavior, Escape behavior, and error boundaries.

- [x] **Step 4: Verify message/citation behavior and commit**

Run:

```powershell
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:citation-audit
npm.cmd run smoke:markdown-security
npm.cmd run smoke:workspace-ui
```

Commit:

```powershell
git add -- renderer/features/chat/messages-view.ts renderer/app.ts scripts/smoke-renderer-chat.ts scripts/smoke-renderer-architecture.ts
git commit -m "refactor(renderer): extract chat message presentation"
```

### Task 3: Extract the Chat workspace view

**Files:**
- Create: `renderer/features/chat/view.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-chat.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `createChatView({ state, modelService, history, messagesView, attachmentService, dom, ports })` returns `mount`, `showNotice`, `mergeWorkspaceConversationRenderOptions`, `scheduleWorkspaceConversationRender`, `flushWorkspaceConversationRender`, `workspacePromptElement`, `setActiveWorkspacePromptValue`, `workspaceChatControlsExpanded`, `resizeWorkspacePrompt`, `workspaceChatScrollElement`, `rememberWorkspaceChatScroll`, `afterConversationRender`, `renderWorkspaceTuningUi`, `currentWorkspaceMode`, `renderStatusSummary`, `syncWorkspaceStatusPanel`, `syncChatComposerState`, `normalizeSessionTuningValue`, `hasDuplicateChatAttachment`, `addChatAttachmentFiles`, `removeChatAttachment`, `renderChatAttachmentPreview`, `currentSessionPresetKey`, `filteredThreads`, `renderSessionPresetButtons`, `renderModelSelect`, `renderThreadList`, `renderWorkspaceSidebar`, `renderWorkspaceModeUi`, `renderWorkspaceConversation`, and `syncChatControls`.
- Shell ports are `conversationFindToolbarHtml`, `conversationFindState`, `syncConversationFindHighlights`, and `nextPaintFrame`; they remain lazy named callbacks.
- Implementation note: the internal view factory also retains named projection and scroll-policy helpers consumed by `messages-view.ts` and `controller.ts`. They stay private to `createChatFeature`; only the exact 24-port facade below crosses the feature boundary. Task 5 intentionally resolves the mutual view/controller/message dependencies with lazy named closures, and the construction-silence smoke guards DOM, preload callbacks, timers, and animation frames against early invocation.

- [x] **Step 1: Add the failing view ownership/API contract**

Add `renderer/features/chat/view.ts` and exact factory members to the architecture smoke, then run it and confirm the missing-module failure.

- [x] **Step 2: Move workspace mount and state-only rendering**

Move only the `workspace.innerHTML` block from `renderViews()` into `mount()`. Keep Agentic, Knowledge, Admin mounting and `updateView()` in `app.ts`, replacing Chat calls with view/facade calls.

- [x] **Step 3: Move status, controls, composer, attachments, thread rail, and scroll logic**

Keep shared file decoding in `shared/attachments.ts` and generic scroll primitives in `shared/dom.ts`. Inject `resizePromptElement` and `nextPaintFrame` because Agentic/Shell still use them. Preserve requestAnimationFrame counts, pinned-scroll rules, focus, attachment limits, and notices exactly.

- [x] **Step 4: Verify view behavior and commit**

Run:

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:chat-model-sync
```

Commit with `refactor(renderer): extract chat workspace view`.

### Task 4: Extract the Chat controller

**Files:**
- Create: `renderer/features/chat/controller.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-chat.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `createChatController({ state, getAppApi, getCurrentConfig, modelService, history, rag, view, attachmentService, ports })` returns `sessionPresets`, `sessionPresetLabels`, `createNewThreadId`, `persistActiveThreadId`, `applyInitialChatDefaults`, `applySessionPreset`, `buildPayload`, `estimateJsonPayloadBytes`, `prepareRagPayloadForSend`, `submitChatWithCompactionFallback`, `refreshHistory`, `refreshHistoryPreservingPending`, `restoreWorkspacePromptFocusAfterRequest`, `isChatAbortError`, `cancelActiveChat`, `handleChatStream`, `sendChat`, and `loadPromptResources`.
- Controller ports are `selectHistoryReviewThread`, `onHistoryChanged`, and `renderAdminOpsSummary`; they are invoked in the current history refresh order.

- [x] **Step 1: Add failing controller ownership/API assertions**

Require `createChatController` and every public member above. Run the architecture smoke and confirm the missing-module failure.

- [x] **Step 2: Move defaults, payload, history, cancellation, stream, and send bodies**

Move `SESSION_PRESETS`, `SESSION_PRESET_LABELS`, `WORKSPACE_CHAT_MAX_TOKENS`, prepared-RAG limits, thread persistence, initial defaults, payload building, preflight, history refresh/merge, request ownership, cancellation, send, stream, and prompt-resource loading. Preserve all payload keys and exact retry order.

- [x] **Step 3: Replace direct Admin calls with ordered ports**

Keep the existing sequence `selectHistoryReviewThread` before state persistence and `onHistoryChanged` after Chat/status rendering. No controller port may run during construction.

- [x] **Step 4: Verify lifecycle behavior and commit**

Run build, Chat/architecture smokes, bootstrap resilience, history, continuation, stream resilience, context, attachments, and model-sync smokes. Commit with `refactor(renderer): extract chat controller`.

### Task 5: Compose and wire the Chat facade

**Files:**
- Create: `renderer/features/chat/index.ts`
- Modify: `renderer/app.ts`
- Modify: `renderer/features/admin/index.ts`
- Modify: `scripts/smoke-renderer-chat.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `createChatFeature(dependencies)` constructs history, RAG, messages view, view, and controller without browser/preload/timer side effects.
- The exact public facade is `mount`, `render`, `bindEvents`, `showNotice`, `workspacePromptElement`, `resizePrompt`, `renderSidebar`, `renderConversation`, `renderStatus`, `syncControls`, `onModelsChanged`, `threadDisplayTitle`, `createNewThreadId`, `persistActiveThreadId`, `applyInitialDefaults`, `applySessionPreset`, `refreshHistory`, `pendingMessagesForThread`, `clearPendingStream`, `cancel`, `send`, `handleStream`, `handleCitationClick`, and `loadPromptResources`.

- [x] **Step 1: Add failing facade and construction-silence assertions**

Assert the exact public keys above and use a browser-global proxy to prove factory construction does not touch DOM, preload, timers, or animation frames.

- [x] **Step 2: Construct Chat before Admin and wire lazy cycles**

Declare `let chatFeature = null; let adminFeature = null;`, create the model service with lazy Chat/Admin notifications, construct Chat, then construct Admin with the existing named Chat methods sourced from `chatFeature`. Factories must finish before `renderViews()` or `bindEvents()`.

- [x] **Step 3: Route lifecycle and stream calls through the facade**

Use `chatFeature.mount()` inside `renderViews()`, facade render calls in `updateView()`, `chatFeature.handleStream` for the preload Chat stream, and facade bootstrap methods for prompt loading, defaults, model refresh, and history refresh.

- [x] **Step 4: Verify facade wiring and commit**

Run Chat/Admin/architecture/services/bootstrap/model-sync/workspace smokes and commit with `refactor(renderer): compose chat feature`.

### Task 6: Move Chat event registration

**Files:**
- Create: `renderer/features/chat/events.ts`
- Modify: `renderer/features/chat/index.ts`
- Modify: `renderer/app.ts`
- Modify: `scripts/smoke-renderer-chat.ts`
- Modify: `scripts/smoke-renderer-architecture.ts`

**Interfaces:**
- `bindChatEvents({ state, view, controller, history, modelService, attachmentService })` owns the workspace-host thread click/input handlers; model, RAG, stream, Top-K, model refresh, status/control toggles; send/cancel; attachment input/remove; prompt clear/input/keydown/paste; Chat message scroll/save; workspace scroll; and session preset button handlers.
- Window `resize`, `beforeunload`, and `chat:citation-click` remain registered in `app.ts`; their bodies call facade methods where Chat behavior is needed.

- [x] **Step 1: Add failing event ownership and one-bind behavior assertions**

Assert `bindChatEvents` is the only exported event symbol and bind against a fake DOM that records event target/type/order.

- [x] **Step 2: Move Chat listener bodies verbatim**

Preserve listener order, async boundaries, IME guard, attachment-pending guard, request cancellation branch, scroll options, prompt focus, and session preset ordering.

- [x] **Step 3: Bind through the facade at the existing position**

Replace the Chat block inside `bindEvents()` with `chatFeature.bindEvents()` between Agentic and Knowledge registration. Keep the three global listeners in their existing relative order.

- [x] **Step 4: Verify events and commit**

Run Chat/architecture/workspace/attachment-paste/bootstrap smokes and commit with `refactor(renderer): extract chat events`.

### Task 7: Lock Phase 4 ownership and run the phase gate

**Files:**
- Modify: `scripts/smoke-renderer-architecture.ts`
- Modify: module-aware Chat/history/RAG/source smokes only where they still require `renderer/app.ts` ownership
- Modify: `docs/superpowers/plans/2026-08-05-renderer-phase-4-chat.md`

**Interfaces:**
- Every Chat-owned declaration is present exactly once in its locked file.
- `renderer/app.ts` contains Chat construction/wiring and global-listener delegation only; no Chat transformation, rendering, controller, or Chat-host event implementation remains.

- [x] **Step 1: Add the complete exact ownership matrix**

Lock every factory/private declaration to its Chat file, exact CommonJS exports, exact factory APIs, zero unresolved identifiers, zero dependency violations, and sole renderer entry.

- [x] **Step 2: Migrate remaining expected-module source assertions**

Use `rendererFunctionSource()` or the exact Chat module source. Do not concatenate renderer files and do not leave duplicate compatibility implementations in `app.ts`.

- [x] **Step 3: Run targeted and full verification**

```powershell
npm.cmd run build
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:renderer-architecture
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-bootstrap-resilience
npm.cmd run smoke:renderer-module-runtime
npm.cmd run smoke:renderer-services
npm.cmd run smoke:workspace-ui
npm.cmd run smoke:chat-model-sync
npm.cmd run smoke:chat-attachments
npm.cmd run smoke:chat-attachment-paste-ui
npm.cmd run smoke:history
npm.cmd run smoke:context
npm.cmd run smoke:citation-audit
npm.cmd run smoke:llm-continuation
npm.cmd run smoke:llm-stream-resilience
npm.cmd run smoke:markdown-security
npm.cmd run smoke:all
git diff --check
```

Expected: every command exits 0; `smoke:all` reports all suites passing, including the new Chat suite.

- [x] **Step 4: Commit the phase gate**

```powershell
git add -- renderer scripts package.json docs/superpowers/plans/2026-08-05-renderer-phase-4-chat.md
git commit -m "test(renderer): lock chat feature ownership"
```
