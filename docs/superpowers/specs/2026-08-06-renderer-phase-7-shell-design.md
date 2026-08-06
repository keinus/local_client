# Renderer Phase 7 Shell and Composition Root Design

## Status

Approved in conversation on 2026-08-06. This is the current-state design for
the final phase of the renderer modularization master design. It starts from
the completed and merged Phase 6 Agentic extraction at commit `c15861a`.

## Objective

Extract the remaining renderer Shell implementation from `renderer/app.ts`
without changing observable behavior. Phase 7 moves navigation, conversation
find, shared busy and prompt presentation, shutdown progress, global event
registration, and final view coordination behind one explicit Shell facade.

The final `renderer/app.ts` remains the sole renderer entry and contains only:

- imports and constant inputs required for composition;
- creation of the single renderer state and shared services;
- lazy named cross-feature callback wiring;
- feature and Shell factory construction;
- the exact ordered mount, render, and event-binding calls;
- preload stream subscriptions;
- bootstrap refresh orchestration and warning reporting;
- the 2,500 ms jobs poller; and
- the terminal bootstrap rejection handler.

Completion is responsibility-based. A 500-line upper bound is also enforced as
a regression tripwire, but passing the line bound does not permit Shell or
feature implementation to remain in the composition root.

## Current Baseline

At the approved Phase 7 baseline, `renderer/app.ts` has 1,141 lines and 37
top-level function declarations. The remaining functions belong to these
groups:

- composition/bootstrap bridge: `getAppApi`, `currentConfig`, `bootstrap`;
- Shell presentation: metrics, busy state, prompt sizing, navigation, menu,
  sidebar summary, mount, and active-view rendering;
- conversation find: state, toolbar, highlighting, focus, movement, and
  keyboard handling;
- Shell events: navigation/find, quick-view, resize, before-unload, and
  citation listeners;
- shutdown progress rendering; and
- two remaining cross-feature pure helpers, `slugifyClient` and `jobTone`.

Phase 6 already guarantees that Admin, Chat, Knowledge, and Agentic
implementation does not remain in `app.ts`. Phase 7 must preserve those
feature facades and remove only their transitional Shell aliases.

## Fixed Constraints

- Preserve every user-visible behavior and current UI.
- Preserve DOM IDs, selectors, markup order, Korean strings, CSS hooks, focus,
  scroll, accessibility attributes, and responsive behavior.
- Preserve the single mutable state object, state defaults, and mutation order.
- Preserve preload method names, subscription order, payloads, optional checks,
  and error propagation.
- Preserve animation-frame scheduling, the 50 ms paint fallback, shutdown
  elapsed timer behavior, and the 2,500 ms jobs polling interval.
- Preserve the exact event registration and handler execution order.
- Preserve Agentic smoke-hook globals, inputs, outputs, counters, and render
  semantics.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS modules.
- Do not change CSS, HTML, Markdown viewer, preload, IPC, main-process,
  provider, prompt, persistence, dependencies, versions, release, or product
  workflow behavior.
- Add no framework, state library, generic event bus, service locator, or
  renderer privilege.
- Use two-space indentation, single quotes, and semicolons.

## Chosen Architecture

The Shell is split by semantic responsibility:

```text
renderer/features/shell/
|- navigation.ts
|- conversation-find.ts
|- shutdown.ts
|- events.ts
`- index.ts
```

The dependency direction remains:

```text
renderer/app.ts -> renderer/features/shell/* -> renderer/shared/*
                -> renderer/features/{chat,admin,knowledge,agentic}/*
                -> renderer/state.ts -> renderer/shared/*
```

The arrows above describe composition-root dependencies. No Shell file may
import Chat, Admin, Knowledge, Agentic, `renderer/app.ts`, or
`renderer/state.ts`. Shell receives cross-feature behavior only through named
ports supplied by `app.ts`. Other features continue to import only their own
siblings and shared modules; their Shell dependencies become lazy named
callbacks to the Shell facade.

Every factory must be construction-silent: no DOM lookup, state mutation,
callback invocation, timer registration, animation frame, storage access, or
listener registration may occur before an explicit facade method is called.

## Module Ownership

### `navigation.ts`

`createShellNavigation(dependencies)` owns global Shell presentation and final
view coordination:

- `VIEW_META` and `MENU`;
- compact sidebar metric markup and navigation icon markup;
- shared busy state and Knowledge view inert handling;
- `nextPaintFrame` and `withUiBusy`;
- generic Chat/Agentic prompt autosizing and its 32 KiB fast path;
- primary navigation open/close state;
- guarded view switching through the Knowledge navigation-safety port;
- menu rendering and menu button handlers;
- sidebar summary rendering;
- bootstrap warning presentation through the Admin and Chat notice ports;
- ordered feature mounting; and
- active-view visibility plus ordered feature rendering.

The factory receives explicit state, shared formatting/DOM helpers, job and
Knowledge metrics, navigation-safety, and feature mount/render ports. It does
not import or discover another feature.

The mount order is exact:

```text
Chat -> Agentic -> Knowledge -> Admin
```

The render order is exact:

```text
active-view visibility
-> menu
-> Chat sidebar
-> Chat workspace mode
-> Agentic
-> Knowledge
-> Admin
-> Chat conversation
-> visible conversation-find highlights after conversation render
```

The module's only export is `createShellNavigation`.

### `conversation-find.ts`

`createConversationFind(dependencies)` owns the complete workspace/Agentic
conversation-find implementation:

- surface normalization and visible-surface selection;
- per-surface state creation;
- exact toolbar HTML and count labels;
- control updates;
- Markdown find apply/clear behavior;
- Agentic lazy-match reveal through one named Agentic port;
- focus capture and restoration;
- open, close, query update, previous/next movement; and
- Ctrl/Cmd+F, Enter, Shift+Enter, Escape, and IME handling.

It receives state, `createConversationFindState`, formatting and focus helpers,
the Markdown viewer accessor, `afterConversationRender`, and the Agentic reveal
port. It retains the current exact selectors for `chatMessages`,
`agenticMessages`, `chatPrompt`, and `agenticTaskPrompt`.

The module's only export is `createConversationFind`.

### `shutdown.ts`

`createShutdownView(dependencies)` owns:

- `SHUTDOWN_PHASES` with unchanged phase keys, percentages, labels, and detail
  text;
- shutdown start time and elapsed timer state;
- elapsed formatting; and
- the complete shutdown overlay render path.

It preserves DOM lookup order, dataset and ARIA writes, one-second interval
creation, and interval cleanup on `complete`. Factory construction must not
read the clock or start a timer.

The module's only export is `createShutdownView`.

### `events.ts`

`createShellEvents(dependencies)` owns three independently guarded registration
groups:

- `bindNavigationEvents`: primary navigation and delegated conversation-find
  listeners;
- `bindQuickViewEvents`: `[data-quick-view]` listeners; and
- `bindGlobalEvents`: resize, before-unload, and Chat citation listeners.

Module-level `WeakSet` guards use the stable document/window hosts so repeated
facade calls do not register duplicates. Handler bodies, optional chaining,
capture/options, focus order, and fire-and-forget behavior remain unchanged.
The module's only export is `createShellEvents`; its returned API contains
exactly `bindNavigationEvents`, `bindQuickViewEvents`, and `bindGlobalEvents`.

### `index.ts`

`createShellFeature(dependencies)` constructs navigation, conversation find,
shutdown, and event APIs without executing them. It returns an explicitly
spelled object with exactly these 15 public members:

```text
mount
render
setView
renderSidebarSummary
showBootstrapWarning
withUiBusy
nextPaintFrame
resizePromptElement
conversationFindState
conversationFindToolbarHtml
syncConversationFindHighlights
bindNavigationEvents
bindQuickViewEvents
bindGlobalEvents
renderShutdownProgress
```

`showBootstrapWarning` preserves the existing console warning and Admin/Chat
notice calls through injected named ports. No internal helper or sub-factory
object is exposed.

The index constructs its private APIs in this exact order so dependency wiring
is deterministic:

```text
conversation find -> navigation -> shutdown -> events
```

The module's only export is `createShellFeature`.

## Minimal Shared Boundary Cleanup

Two pure cross-feature helpers must leave `app.ts` for it to become a true
composition root:

- `slugifyClient` moves to `renderer/shared/format.ts`, because Chat and
  Knowledge consume it; and
- `jobTone` moves to `renderer/shared/jobs.ts` as a named pure export alongside
  `createJobService`, because Admin and Knowledge consume it.

This is the only non-Shell ownership movement in Phase 7. Their algorithms and
call sites remain unchanged. `getAppApi` and the current-config accessor may
remain as explicitly approved composition bridge callbacks because they wire
shared services and features rather than implement product presentation or
controller policy.

## Composition Root and Lazy Ports

`app.ts` keeps one variable for each feature facade and the Shell facade.
Callbacks that point to a later-created facade use named forwarding closures.
All factories store those closures without invoking them during construction.

The existing construction order is retained to reduce risk:

```text
state
-> model service
-> Agentic feature
-> job service
-> Knowledge feature
-> Chat feature
-> Admin feature
-> Shell feature
```

After Shell construction, transitional destructured feature aliases are
removed where the facade method can be called directly. Composition callbacks
remain explicit; no generic feature map, dynamic dispatch, or spread-composed
API is introduced.

Agentic smoke-hook dependencies retain their current semantics through lazy
ports:

```text
renderViews -> shellFeature.mount
updateView  -> shellFeature.render
```

## Event Ordering

`app.ts` explicitly invokes event registration in this exact order:

```text
shellFeature.bindNavigationEvents()
agenticFeature.bindToggleEvent()
shellFeature.bindQuickViewEvents()
agenticFeature.bindEvents()
chatFeature.bindEvents()
shellFeature.bindGlobalEvents()
knowledgeFeature.bindEvents()
adminFeature.bindEvents()
```

This preserves the current logical sequence:

```text
Shell navigation/find
-> Agentic toggle(capture=true)
-> Shell quick-view
-> Agentic controls
-> Chat controls
-> Shell resize/beforeunload/citation
-> Knowledge controls
-> Admin controls
```

The resize handler preserves the current operation order exactly:

```text
Chat workspace mode -> Chat prompt resize -> Agentic prompt resize
```

The before-unload handler asks Knowledge for navigation safety before setting
the browser cancellation fields. Citation events continue to dispatch to Chat
with `void` semantics.

## Bootstrap Contract

The bootstrap statement order remains:

1. Shell mount and render.
2. The exact event sequence above and Agentic smoke-hook installation.
3. Chat controls and Admin config-form synchronization.
4. Preload bridge lookup and the existing fatal warning/early return.
5. Chat, Wiki materialize, and shutdown stream subscriptions in that order.
6. Prompt resource loading.
7. Runtime config retrieval, initial Chat defaults, and repeated control/form
   synchronization inside the existing error boundary.
8. The existing `Promise.allSettled` refresh list with the same entries and
   array order.
9. First rejected initialization operation reporting without canceling sibling
   refreshes.
10. Existing jobs timer cleanup and a new 2,500 ms polling interval.

The terminal bootstrap catch continues to notify Admin and Chat with their
existing danger messages. No generic bootstrap wrapper or retry is added.

## Error, Timing, and State Preservation

- Move existing bodies and local error boundaries verbatim where possible.
- Preserve state writes relative to DOM updates, feature renders, and preload
  calls.
- Preserve navigation rejection before changing `state.view`.
- Preserve focus restoration after mobile-navigation scrim interaction.
- Preserve conversation-find highlight clearing before control updates.
- Preserve animation-frame and timeout fallback race protection.
- Preserve busy-count increment/decrement and `finally` release.
- Preserve shutdown timer creation and cleanup.
- Preserve all optional API branches and fire-and-forget catches.

## Verification Design

### Progressive Shell Contract

Add and register `smoke:renderer-shell`. Progressive stages require each Shell
module in dependency order and assert:

- exact module exports;
- exact factory member order and names;
- construction silence with throwing DOM, timer, storage, state, and callback
  guards;
- representative navigation, busy, prompt resize, conversation-find,
  shutdown, and event behavior; and
- final exact 15-member Shell facade.

### Architecture Contracts

Extend the renderer architecture smoke with exhaustive Phase 7 contracts:

- exact module-scope and direct-factory executable binding ownership;
- exact exports and factory members for all five Shell files;
- exact literal dependency lists;
- Shell-to-shared-only dependency direction;
- `app.ts` imports only `./features/shell`, never a Shell leaf;
- no Shell selectors, state policy, action literals, DOM listeners, timers,
  navigation/find/shutdown implementations, or internal Shell API calls remain
  in `app.ts`;
- the only approved app executable bindings are composition/bootstrap bridge
  callbacks and bootstrap itself;
- `app.ts` remains the sole renderer entry and is at most 500 lines; and
- mutation fixtures cover both quote styles, alternate paths, generic names,
  aliases, string-element access, delegated listeners, direct DOM ownership,
  timer reintroduction, and internal facade calls.

### Retargeted Source Assertions

Every `scripts/smoke-*.ts` assertion for a moved declaration must use the exact
Shell owner through `rendererDeclarationSources`, `rendererFunctionSource`, or
the precise module source. Only genuine composition/bootstrap assertions may
continue to inspect `renderer/app.ts`. No concatenated source or compatibility
copy is allowed.

### Behavioral Matrix

The Phase 7 gate includes at least:

- build and renderer source/architecture/runtime contracts;
- shared, state, services, Admin, Chat, Knowledge, Agentic, and Shell smokes;
- bootstrap resilience;
- workspace UI and navigation;
- conversation find and IME behavior;
- long-prompt rendering;
- Knowledge navigation safety and Wiki UI lifecycle;
- Agentic rendering, completion, smoke-hook, focus, and scroll behavior;
- shutdown and Electron security/lifecycle coverage; and
- the registered `smoke:all` suite.

After implementation, an independent review must compare the full Phase 7
range with this design and its implementation plan. Valid Critical and
Important findings are fixed, focused tests are rerun, and `smoke:all` is run
again before integration.

## Scope Gate

Allowed production changes are limited to:

- `renderer/app.ts`;
- new `renderer/features/shell/*` modules;
- the minimal shared helper ownership moves in `renderer/shared/format.ts` and
  `renderer/shared/jobs.ts`; and
- directly affected renderer smoke registrations and assertions.

CSS, HTML, Markdown viewer, preload, IPC, main-process, providers, prompts,
persistence, dependencies, versions, release, and unrelated feature behavior
are out of scope.

## Completion Criteria

- The Shell facade has exactly 15 members and construction is silent.
- Shell has no direct dependency on another feature, app, or state module.
- `app.ts` contains only approved composition/bootstrap responsibility and is
  at most 500 lines.
- No navigation, conversation-find, busy UI, prompt sizing, shutdown, or global
  listener implementation remains in `app.ts`.
- All transitional Shell aliases are removed or replaced by explicit lazy
  facade ports.
- Mount, render, event, stream subscription, refresh, timer, focus, and error
  order remain unchanged.
- Every targeted renderer/UI smoke and `smoke:all` passes.
- Independent review reports no unresolved Critical or Important findings.

## Non-Goals

- UI or workflow redesign.
- New navigation, find, shutdown, or busy-state behavior.
- Feature-facade redesign beyond the Shell ports required to remove app-owned
  implementation.
- State-management replacement or immutable-state conversion.
- Performance optimization beyond preserving current prompt fast paths.
- TypeScript strict-mode migration.
- Release, version bump, packaging, deployment, or dependency changes.
