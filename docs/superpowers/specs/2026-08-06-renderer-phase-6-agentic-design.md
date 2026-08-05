# Renderer Phase 6 Agentic Extraction Design

## Status

Approved in conversation on 2026-08-06. This design is written from `main` at
commit `d7a4d0b`, after Renderer Phase 5 completed, and specializes Phase 6 of
`2026-08-03-renderer-app-modularization-master-design.md`.

## Objective

Move all renderer-side Agentic implementation out of `renderer/app.ts` into an
explicit `renderer/features/agentic/` feature without changing observable
behavior. Phase 6 ends with Agentic transformations, presentation, state
policy, preload operations, event handlers, and the smoke hook owned by the
Agentic feature. `renderer/app.ts` retains only construction, named
cross-feature wiring, ordered lifecycle calls, and Shell behavior assigned to
Phase 7.

This is a behavior-preserving extraction. Phase 6 does not redesign Agentic,
clean up product behavior, change persistence, or combine the Shell phase.

## Current State

At the Phase 6 baseline:

- `renderer/app.ts` still contains the complete renderer-side Agentic feature,
  including command parsing, run/event transformation, transcript rendering,
  live DOM patching, attachments, Git, workspace selection, approvals,
  start/cancel/stream handling, event delegation, and the renderer smoke hook;
- the Agentic implementation occupies most of the remaining feature code in
  the composition root, which is approximately 5,500 physical source lines;
- shared Agentic primitives already live in
  `renderer/shared/agentic-events.ts`, `attachments.ts`,
  `conversation-text.ts`, `storage.ts`, and `models.ts`;
- Chat consumes `handleAgenticStream` and `agenticEventLabel` through named
  callbacks currently wired in `renderer/app.ts`;
- the model service directly triggers `renderAgenticView()` after model
  changes;
- Shell conversation-find, navigation, quick-view, resize, and active-view
  coordination still interact with Agentic DOM or rendering and remain in
  `renderer/app.ts` until Phase 7; and
- several Agentic source smokes still assert that declarations live in
  `renderer/app.ts`, so they must be retargeted to exact Phase 6 owners.

## Scope

Phase 6 includes:

- Agentic command and run identity transformations;
- canonical event merging, transcript segment construction, replay
  deduplication, error grouping, and user-facing event summaries;
- transcript HTML, Markdown mount lifecycle, live output/reasoning patching,
  lazy code hydration, partial rendering, scrolling, and find reveal support;
- Git status, diff, init, commit, worktree, and Git modal behavior;
- workspace selection, workspace open actions, stored workspace/thread restore,
  thread model locking, and run history selection;
- Agentic attachments, composer command draft behavior, approvals, run start,
  cancellation, stream handling, and final reconciliation;
- Agentic view markup, model control, run/todo/context panels, composer state,
  and prompt sizing;
- Agentic host event registration and the existing renderer smoke hook;
- one exact Agentic facade and the app/model/Chat/Shell wiring that consumes
  it; and
- exact source ownership, dependency, construction-silence, event-order, and
  phase-boundary verification.

## Non-Goals

Phase 6 does not:

- change UI text, DOM structure, selectors, CSS, focus behavior, accessibility
  attributes, layout, or workflows;
- change preload API names, IPC payloads, main-process behavior, provider
  behavior, prompts, model policy, database records, or stored preference keys;
- change event retention caps, replay rules, transcript segment IDs, run
  shapes, request IDs, or approval/cancellation semantics;
- optimize rendering, replace mutable state, add a framework or dependency,
  or migrate renderer TypeScript strictness;
- extract Shell navigation, conversation find, shutdown, global resize,
  before-unload, quick-view, or final view coordination assigned to Phase 7;
  or
- version-bump, push, package, release, or deploy.

## Architecture

Phase 6 adds the following modules:

```text
renderer/features/agentic/
├── transcript.ts
├── transcript-view.ts
├── git.ts
├── workspace.ts
├── run-controller.ts
├── view.ts
├── events.ts
├── smoke-hook.ts
└── index.ts
```

The extraction order is semantic and incremental:

1. transcript transformations;
2. transcript DOM and live-render lifecycle;
3. Git and workspace policy;
4. view composition;
5. run, approval, cancellation, and stream control;
6. Agentic events and smoke hook; and
7. the exact feature facade and final app boundary.

The dependency direction remains:

```text
renderer/app.ts -> renderer/features/agentic/* -> renderer/shared/*
                -> renderer/state.ts          -> renderer/shared/*
```

Agentic modules may import their own siblings and `renderer/shared/*`. They may
not import Chat, Admin, Knowledge, Shell, `renderer/app.ts`, or
`renderer/state.ts`. The shared modules may not import Agentic. Cross-feature
behavior is supplied through named constructor dependencies and facade ports;
there is no generic context, event bus, service locator, support namespace, or
operation-dispatch API.

## Module Responsibilities

### `transcript.ts`

Owns policy-free or state-parameterized Agentic command/run/event
transformation:

- command aliases, display normalization, badges, run IDs, thread/workspace
  identity, and time/title helpers;
- local/remote run merge behavior and canonical event lists;
- transcript segment construction, upsert/append logic, recovery messages,
  final-text deduplication, superseded-text recovery, and error grouping;
- event labels, summaries, output text, step activity summaries, and message
  projection; and
- exact event retention, merge keys, segment IDs, and text normalization.

It exports only `createAgenticTranscript(dependencies)`. Its lower-level
helpers remain inside the factory API unless another Agentic module consumes a
named method.

### `transcript-view.ts`

Owns transcript-specific DOM and rendering behavior:

- lazy code registry, hydration, cleanup, toggle handling, and find reveal;
- transcript segment, step activity, error group, and live-thinking markup;
- Markdown unmount, DOM replacement, mount, and citation-free Agentic viewer
  options;
- full and partial run-message rendering;
- output scroll intent, pinning, jump-to-latest state, mutation observation,
  and position restoration; and
- coalesced animation-frame rendering and incremental assistant/reasoning text
  patches with the existing counters.

It exports only `createAgenticTranscriptView(dependencies)`. It receives the
transcript API, state, format/DOM helpers, and the Markdown viewer accessor as
explicit dependencies.

### `git.ts`

Owns Agentic Git presentation and operations:

- status labels, tones, counts, scope controls, file rows, worktree rows,
  panel, and modal markup;
- status/diff refresh, repository initialization, commit, worktree, and other
  current Git actions; and
- selected path/scope, modal, busy, error, commit message, worktree name, and
  worktree base state transitions.

It exports only `createAgenticGit(dependencies)`. Existing confirmation,
preload optional checks, payloads, notices, and render ordering remain intact.

### `workspace.ts`

Owns Agentic workspace, thread, and model-lock policy:

- `createAgenticThreadId()`, returning the current
  `agentic-${Date.now()}` format;
- thread model lookup, locked-state calculation, and selected-model
  resolution;
- workspace selection/application, open actions, stored workspace/thread
  restore, and workspace-open event rows;
- run selection and run-history refresh; and
- starting a new Agentic conversation.

It exports `createAgenticWorkspace(dependencies)` and the pure
`createAgenticThreadId()` initializer. `renderer/features/agentic/index.ts`
re-exports the initializer because `renderer/app.ts` must create the initial
state before the feature factory can be constructed. This is the only
non-factory Agentic export and must remain side-effect free except for the
single `Date.now()` read made by an explicit call.

The app preserves the existing initialization order:

```text
load stored Agentic thread ID
  -> call createAgenticThreadId() only when no stored ID exists
  -> create the single renderer state
  -> construct shared services and features
```

### `run-controller.ts`

Owns stateful Agentic actions:

- attachment duplicate detection, preparation, removal, and composer reset;
- command draft application and run mutation helpers;
- approval refresh, decision, continuation, and approval button dispatch;
- run start, optimistic row creation, stream request ownership, result merge,
  model-mismatch recovery, and final cleanup;
- cancellation and cancel error handling; and
- Agentic stream event filtering, append/patch scheduling, approval refresh,
  terminal reconciliation, and render flushing.

It exports only `createAgenticRunController(dependencies)`. It receives
workspace, transcript, transcript-view, Git, view callbacks, shared attachment
helpers, model service methods, `getAppApi`, and named notice/render callbacks.
No controller action runs during construction.

### `view.ts`

Owns the Agentic feature view outside transcript-specific DOM:

- command menu, run list, approval panels, workspace actions, todo/context
  panels, answer viewer, Git panels, and model control;
- Agentic host markup, composer, attachments, prompt focus capture/restore,
  prompt sizing, and view render orchestration; and
- `mount()`, which clears the existing `#view-agentic` host once and performs
  the same initial render previously owned by `renderViews()`.

It exports only `createAgenticView(dependencies)`. It uses the transcript-view,
Git, workspace, and model APIs through named dependencies and does not own run
or preload policy.

### `events.ts`

Owns only Agentic host listeners and exposes two exact functions:

- `bindAgenticToggleEvent({ host, actions })` registers the capture-phase
  lazy-details `toggle` listener; and
- `bindAgenticEvents({ host, state, actions })` registers the current click,
  input, change, keydown, and paste delegates in their current order.

The split is intentional and temporary. Phase 6 preserves the current global
registration order:

```text
Shell navigation and conversation-find listeners
  -> Agentic capture toggle listener
  -> Shell quick-view listeners
  -> Agentic click/input/change/keydown/paste listeners
  -> Chat, Knowledge, and Admin feature listeners
  -> Shell global resize/before-unload/citation listeners
```

Both bind functions are idempotent for the stable Agentic host. They do not
register Shell or other feature listeners.

### `smoke-hook.ts`

Owns `agenticSmokeRenderHookEnabled()` and the current global renderer smoke
hook installation. It preserves the current/legacy storage keys, global
property name, methods, inputs, stream defaults, snapshot fields, counters,
scroll data, and cleanup behavior. It receives all transcript, view, and
controller operations explicitly and performs no work until
`installSmokeHook()` is called by bootstrap.

### `index.ts`

Constructs the Agentic internals in this order:

1. transcript;
2. workspace;
3. Git;
4. transcript view;
5. feature view;
6. run controller; and
7. event and smoke-hook adapters.

Cycles are resolved only with lazy named closures. A factory must not invoke a
lazy callback while being constructed.

## Exact Public Surface

`renderer/features/agentic/index.ts` has exactly two exports:

- `createAgenticFeature`; and
- `createAgenticThreadId`.

`createAgenticFeature(dependencies)` returns exactly these 11 enumerable
string-keyed facade members:

- lifecycle: `mount`, `render`, `bindToggleEvent`, `bindEvents`;
- Shell/model ports: `resizePrompt`, `revealFindMatches`, `onModelsChanged`;
- Chat/bootstrap ports: `eventLabel`, `handleStream`,
  `restoreWorkspaceSelection`, `installSmokeHook`.

No internal transcript, Git, workspace, view, controller, event, or hook API is
spread onto the facade. No symbol, non-enumerable property, support object, or
generic dispatch method may expand the public surface.

The two event binding methods remain separate only through Phase 6. Phase 7
may replace them with one Shell-coordinated binding sequence after it owns
quick-view registration.

## Composition and Data Flow

`renderer/app.ts` imports only `renderer/features/agentic/index.ts`, creates the
initial thread ID, constructs one Agentic feature, and wires named consumers:

- the model service calls `agenticFeature.onModelsChanged()`;
- Chat receives lazy callbacks to `agenticFeature.handleStream()` and
  `agenticFeature.eventLabel()`;
- `renderViews()` calls `agenticFeature.mount()` in the existing order after
  Chat and before Knowledge and Admin;
- `updateView()` calls `agenticFeature.render()` in the existing position;
- Shell conversation find calls `agenticFeature.revealFindMatches()` for the
  Agentic surface;
- Shell/global resize calls `agenticFeature.resizePrompt()` in the existing
  operation order;
- `bindEvents()` calls `bindToggleEvent()` before Shell quick-view registration
  and `bindEvents()` immediately after it;
- bootstrap calls `installSmokeHook()` in its current position; and
- the existing `Promise.allSettled` bootstrap list calls
  `restoreWorkspaceSelection()` in the same slot.

Normal Agentic flow remains:

```text
Agentic DOM event
  -> Agentic event adapter
  -> workspace/Git/run controller operation
  -> preload API
  -> existing state mutation order
  -> transcript/view render or live patch
  -> optional named Chat/model/Shell callback
```

No Agentic module imports another feature. Chat never sees Agentic internals,
and Agentic never imports Chat.

## Composition-Root Boundary

After Phase 6, `renderer/app.ts` may contain only these Agentic-related
composition or Phase 7 Shell concerns:

- the index import, initial thread-ID call, one `agenticFeature` binding, and
  exact constructor/facade calls described above;
- the generic `state.view === 'agentic'` active-view decision;
- Shell conversation-find access to `#agenticMessages` and
  `#agenticTaskPrompt`;
- Shell navigation/focus access to the Agentic view or prompt;
- the Shell quick-view ordering point; and
- generic view metadata/menu entries for the Agentic destination.

The app may not retain:

- an Agentic command, run, transcript, Git, workspace, attachment, approval,
  model-lock, stream, render, or smoke-hook implementation body;
- `data-agentic-*` action or presentation literals;
- an Agentic host listener;
- direct `state.agentic*` access after the initial state options object;
- a direct Agentic preload method call; or
- an import of any Agentic submodule other than `features/agentic/index.ts`.

Architecture tests use structural AST checks and exact allowlists for the
remaining Shell selectors. A generically named function or alternate quote
style must not bypass the boundary.

## Construction, Mount, and Event Guarantees

Feature construction is silent. Creating the factory must not:

- read or mutate the DOM;
- read or write storage;
- call the preload bridge, model service, Markdown viewer, or supplied
  callback;
- register a listener, observer, timer, interval, animation frame, or
  microtask; or
- mutate the supplied state object.

All such work occurs only through explicit facade calls. Bootstrap preserves
the current sequence:

1. Chat mount;
2. Agentic mount;
3. Knowledge mount;
4. Admin mount;
5. active-view update;
6. ordered event binding and smoke-hook installation;
7. Chat/Admin synchronization;
8. preload validation and subscriptions;
9. prompt/config loading;
10. the existing `Promise.allSettled` refresh list; and
11. the 2,500 ms jobs poller.

## Behavior, Error, and Timing Preservation

The extraction preserves:

- all Korean and English user-facing strings and every HTML/data/ARIA
  attribute;
- attachment limits, MIME handling, dedupe keys, user-content construction,
  and metadata payloads;
- command tokens, aliases, display prompts, run titles, event labels, and todo
  summaries;
- run IDs, thread/workspace IDs, request IDs, stream ownership, pending row
  shapes, run ordering, and 100-row limits;
- event canonicalization, delta merge keys, retention, segment IDs, replay
  buffering, final-text reconciliation, grouped errors, and recovery messages;
- workspace restore, model lock, rejected-model recovery, approval continuation,
  cancellation, and Git payload behavior;
- every existing `try/catch/finally`, optional API branch, notice tone, fire-and-
  forget catch, and first/last state mutation relative to rendering;
- Markdown unmount -> DOM replacement -> mount order;
- request-animation-frame coalescing, partial/full render decisions, live patch
  counters, mutation observation, scroll intent windows, pinning, and focus
  restoration; and
- listener registration order, capture options, keyboard composition guards,
  `preventDefault`, `stopPropagation`, and asynchronous call style.

The refactor must not introduce a common error wrapper, broader catch, new
retry, changed timeout, extra render, or reordered preload call.

## Verification Design

Phase 6 adds `scripts/smoke-renderer-agentic.ts` and registers
`smoke:renderer-agentic`. The focused smoke verifies:

- exact module exports, factory APIs, the two index exports, and the exact
  11-member facade;
- factory construction silence across DOM, storage, callbacks, preload,
  Markdown viewer, listeners, observers, timers, and animation frames;
- `createAgenticThreadId()` format and one-call behavior;
- representative transcript merge, segment, replay, and error grouping;
- representative workspace/model-lock, attachment, approval, cancel, and
  stream ownership operations;
- Markdown unmount/replace/mount order and live patch scheduling;
- capture toggle plus click/input/change/keydown/paste listener order and
  exactly-once binding; and
- the smoke hook's exact installed name and snapshot surface.

`scripts/smoke-renderer-architecture.ts` gains exact Phase 6 declaration
owners, module exports, factory members, dependencies, facade members, sole
entry imports, and the structural composition-root boundary. Mutation fixtures
must reject at least:

- an Agentic submodule import from `app.ts`;
- a generically named app function containing a `data-agentic-*` literal;
- a generically named Agentic host listener;
- direct `state.agentic*` access;
- direct Agentic preload property or element access; and
- an internal Agentic API leaked through the public facade.

Existing source assertions in `smoke-agentic-entry-contract.ts`,
`smoke-agentic-workspace-ui.ts`, `smoke-agentic-rendering.ts`,
`smoke-chat-text-attachments.ts`, and related renderer smokes are retargeted to
the exact owning declaration or module. A test may not concatenate renderer
source or accept duplicate/dead compatibility code.

Each extraction task runs build plus focused tests for the code moved. The
phase gate runs, at minimum:

- renderer source-index, architecture, module-runtime, shared, state,
  services, Admin, Chat, Knowledge, Agentic, and bootstrap smokes;
- Agentic entry contract, workspace UI, rendering, thinking-history merge,
  completion UI, workspace history, approval resume/safety, cancellation, Git,
  attachment, model-lock, error-surface, UI encoding, and smoke-hook coverage;
- Markdown security and relevant conversation-find/focus UI smokes; and
- `npm.cmd run smoke:all` as the final gate.

No real-LLM test is required because Phase 6 changes no prompt, provider,
transport, persistence, model selection, or backend runtime behavior.

## Completion Criteria

Phase 6 is complete when:

- all nine Agentic files exist with their exact responsibilities and allowed
  dependency directions;
- `renderer/app.ts` contains no Agentic implementation, action literals, host
  listeners, feature-state access, direct Agentic preload call, or submodule
  bypass outside the exact Shell/composition allowlist;
- the index exports only `createAgenticFeature` and
  `createAgenticThreadId`;
- the feature facade contains exactly the approved 11 methods;
- Chat, model service, Shell, bootstrap, and source smokes consume only the
  facade or the one pre-state pure initializer;
- construction is side-effect free and event binding is idempotent while
  preserving registration order;
- all targeted static and runtime gates pass; and
- `npm.cmd run smoke:all` passes from a clean worktree.
