# Renderer Phase 2 Shared and State Design

## Status

Approved in conversation on 2026-08-04. This is the current-state design for
Phase 2 of `2026-08-03-renderer-app-modularization-master-design.md`. It replaces
the Shared/State portions of the superseded leaf-first design and plan. Phase 2
implementation must be planned from this document rather than from the
superseded task list.

## Objective

Extract dependency-audited renderer-wide primitives, shared value transforms,
attachment decoding, citation and Agentic event helpers, the single renderer
state factory, and the model/job services from `renderer/app.ts` without changing
observable behavior. Phase 2 ends with the existing features still implemented
in `app.ts`, but consuming explicit Shared and State APIs that later feature
phases can import.

## Current Baseline

At commit `3cb4359`, the isolated Phase 2 worktree has:

- a 19,135-source-line, 871,706-byte `renderer/app.ts`;
- 858 top-level function declarations;
- one `state` object with 198 properties;
- no `renderer/state.ts`, `renderer/shared/`, or `renderer/features/` modules;
- Phase 1 source indexing, exact declaration lookup, unresolved-identifier,
  dependency-direction, module API, and sole-entry checks;
- a green clean-worktree baseline of 119 `smoke:all` suites.

## Fixed Constraints

- Preserve all user-visible behavior and UI.
- Preserve DOM IDs, selectors, generated markup order, strings, CSS hooks,
  focus behavior, accessibility attributes, state defaults, and mutation order.
- Preserve preload API names, payloads, call order, optional API checks, error
  propagation, and existing `try/catch/finally` boundaries.
- Preserve stream ownership, animation-frame behavior, scroll restoration,
  timers, bootstrap order, and the 2,500 ms jobs poll interval.
- Keep `renderer/app.ts` as the sole esbuild entry and keep CommonJS browser IIFE
  output.
- Add no dependency, framework, state library, generic registry, event bus,
  service locator, or global Context object.
- Do not modify CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`,
  preload, IPC, provider, or main-process behavior.
- Do not move feature presentation, controller, event binding, or feature-only
  policy in Phase 2.
- Preserve UTF-8 Korean source text and the repository's two-space, semicolon,
  single-quote TypeScript style.

## Dependency Direction

Phase 2 keeps the master dependency direction:

```text
renderer/app.ts -> renderer/state.ts -> renderer/shared/*
                -> renderer/shared/*
```

Shared modules may import other Shared modules only. They may not import
`app.ts`, `state.ts`, a feature, or `src/*`. `state.ts` may import Shared value
or storage helpers, but this design instead injects the initial Agentic thread
identifier so state construction has no storage or feature side effect.

Before a declaration set moves, its lexical dependencies must be enumerated and
classified as exactly one of:

1. moved to the same module;
2. imported from another Shared module;
3. supplied through the module's explicit factory arguments;
4. a browser or ECMAScript platform global.

An unclassified dependency blocks that move. No module may rely on an accidental
free identifier that esbuild would defer to browser runtime.

## Target Files and Ownership

### `renderer/shared/format.ts`

Own policy-free formatting and parsing used across renderer features. The first
approved declaration set includes escaping, cloning, number/date/byte/character
formatting, ISO time conversion, safe date labels, structured-value parsing,
compact JSON preview, and delimited-value parsing/serialization.

Expected public API:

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

Feature-specific labels, Wiki statistics, model presentation, and job
presentation do not belong here even when they call a formatting primitive.

### `renderer/shared/storage.ts`

Own the current/legacy local-storage key compatibility and best-effort stored
renderer preferences. Reading a populated legacy key writes the current key,
and clearing a value removes both current and legacy keys exactly as today.

Expected public API includes the eight existing current/legacy key constants and:

```ts
readStoragePreference(primaryKey, legacyKey = '')
writeStoragePreference(primaryKey, legacyKey, value)
saveStoredActiveThreadId(threadId)
saveStoredAgenticThreadId(threadId)
saveStoredAgenticWorkspaceId(workspaceId)
loadStoredAgenticThreadId()
loadStoredAgenticWorkspaceId()
```

`persistActiveThreadId()` remains Chat/controller policy in `app.ts`; it performs
a preload call and mutates Chat history state.

### `renderer/shared/dom.ts`

Own policy-free DOM primitives: element value/info/checked assignment, generic
notice assignment, focus without scroll, scroll-to-bottom, scroll bounds,
vertical-scroll detection, and other mechanically required private helpers.

Feature-bound wrappers such as `showChatNotice`, `showIngestNotice`, and
`showAdminNotice` stay in `app.ts` because their target IDs and message policy
belong to features. Renderer bootstrap warning presentation also stays in
`app.ts` until Shell extraction.

### `renderer/shared/attachments.ts`

Own shared attachment value and browser-file operations:

- image/text constants and accepted file types;
- data-URL byte measurement and browser image resizing dependencies;
- image and text attachment preparation;
- attachment metadata and stable duplicate keys;
- file/clipboard normalization and deduplication;
- text attachment prompt serialization.

The module is state-free. Operations that add/remove an attachment from Chat or
Agentic state, show notices, or render a feature attachment strip stay in
`app.ts` until the respective feature phases. Those operations call this
module's prepared-value API.

### `renderer/shared/conversation-text.ts`

Own renderer-wide text normalization and clipping:

```ts
compactConversationText(text)
appendReadableTextChunk(previous, chunk)
appendAgenticReasoningChunk(previous, chunk)
normalizeAgenticAssistantDisplayText(text, options = {})
clipConversationText(text, maxChars)
```

Chat history compaction strategy and prompt-resource selection remain Chat
policy. Agentic transcript segmentation remains Agentic policy.

### `renderer/shared/agentic-events.ts`

Own only event value semantics used by more than one renderer responsibility:

- Agentic event error extraction;
- mergeability and retention decisions;
- delta merge keys and merged event lists;
- event fingerprints and terminal-error merge keys;
- canonicalization and local/remote event list merging;
- approval requirement and transcript-render predicates where current Chat and
  Agentic consumers both require them.

Labels, HTML, transcript groups, progress presentation, and feature state
mutation stay in `app.ts`. The moved helpers accept complete values and have no
state, DOM, or preload dependency.

### `renderer/shared/citations.ts`

Own citation identifiers and map construction:

```ts
normalizeRagCitationId(value)
usedRagCitationIds(markdown)
wikiPathFromCitation(citation)
buildRagCitationMap(trace, markdown)
buildMarkdownCitationMap(markdown)
```

Citation modal presentation, document opening, RAG trace presentation, and
Knowledge navigation remain feature policy.

### `renderer/state.ts`

Own `createConversationFindState()` and a factory for the existing single
mutable object:

```ts
createRendererState({ initialAgenticThreadId }) -> RendererStateObject
```

The returned object contains the same 198 properties in the same order with the
same initializer values. `agenticThreadId` is the normalized supplied value;
`app.ts` computes it at the same bootstrap point with the current expression:

```ts
loadStoredAgenticThreadId() || createNewAgenticThreadId()
```

The factory creates fresh nested arrays, objects, Sets where applicable, and
conversation-find states for every call. It performs no DOM, storage, preload,
render, callback, or timer work.

### `renderer/shared/models.ts`

Own the model catalog value semantics and the two catalog refresh operations.
It is an explicit state-backed service:

```ts
createModelService({
  state,
  getAppApi,
  getCurrentConfig,
  onRuntimeModelsChanged,
  onAdminModelsChanged
}) -> {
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

The service stores callbacks but invokes none during construction. Refresh
methods preserve current loading/error/source URL mutation order, previous-list
fallback behavior, strict empty-URL validation text, and `finally` notification.
The supplied callbacks perform current Chat/Admin/Agentic renders in their
existing order. Agentic thread locking and run lookup remain Agentic policy in
`app.ts` and consume the shared catalog API.

### `renderer/shared/jobs.ts`

Own job acquisition and cancellation as a state-backed service:

```ts
createJobService({
  state,
  getAppApi,
  terminalStatuses,
  onJobsChanged,
  onCancelError
}) -> {
  refreshJobs,
  cancelSelectedJob
}
```

`refreshJobs()` calls `listJobs({ limit: 50 })`, assigns `state.jobs`, derives the
first active job, then invokes `onJobsChanged({ jobs, activeJob })`. The callback
executes the existing DOM assignment, Wiki import/KB/vector synchronization,
feature renders, ops summary, and raw debug output in the exact current order.
`cancelSelectedJob()` preserves the empty-ID early return, cancel payload,
refresh sequencing, and current error presentation through `onCancelError`.
Polling ownership and the 2,500 ms interval remain in `app.ts`.

## Composition in `renderer/app.ts`

The composition root imports Shared declarations under their existing names so
current call sites do not receive broad mechanical edits. It computes the
initial Agentic thread ID, creates the state exactly once, creates model and job
services, and destructures their named APIs.

No compatibility wrapper may duplicate a moved implementation. A temporary
constant alias to a service method is acceptable only when it preserves the
existing declaration name and the exact declaration locator is updated to the
owning module. Every moved declaration must exist exactly once across renderer
sources.

## Migration Order

1. Add behavioral contract infrastructure for Shared modules and the state
   default fixture.
2. Extract `format.ts` and `conversation-text.ts`.
3. Extract `storage.ts` and then create `state.ts` with injected initial ID.
4. Extract policy-free `dom.ts` primitives.
5. Extract `citations.ts` and the dependency-audited subset of
   `agentic-events.ts`.
6. Extract attachment value/file operations with their private dependencies.
7. Create and wire the model service.
8. Create and wire the job service.
9. Remove duplicate declarations, update exact-owner source contracts, and run
   the Phase 2 gate.

Each step ends with a build, architecture check, relevant behavioral smokes, and
an intentional commit. A later step cannot begin from a failing earlier gate.

## Error and Timing Preservation

- Function bodies and local error boundaries move verbatim where their ownership
  permits it.
- Shared pure functions add no catch or fallback behavior.
- Storage keeps best-effort feature wrappers and legacy migration behavior.
- Model refresh keeps state mutation before render notification, previous-list
  fallback on errors, and notification in `finally`.
- Job refresh keeps preload completion before state assignment and feature
  synchronization; cancellation refreshes only after a successful cancel.
- No factory calls preload, renders, callbacks, or timers during construction.
- `app.ts` retains bootstrap `Promise.allSettled`, preload stream subscriptions,
  jobs timer clearing, and interval creation.

## Test Design

### Shared behavior smoke

Add a renderer Shared behavior smoke that imports the real modules and checks
literal, hand-derived outputs for:

- escaping and formatting boundaries;
- current/legacy storage migration and clearing against a complete in-memory
  `localStorage` implementation;
- DOM value, notice, focus, and scroll effects in a controlled DOM fixture;
- conversation clipping and chunk boundary behavior;
- citation parsing and map filtering;
- Agentic error extraction and list merge edge cases;
- attachment MIME/extension recognition, deduplication, metadata, text prompt
  serialization, and browser-file error limits.

The smoke names the production mutation each assertion catches and does not
assert merely that source text moved.

### State default smoke

Add a hand-reviewed JSON/TypeScript fixture for all deterministic state defaults.
Invoke `createRendererState({ initialAgenticThreadId: 'agentic-fixed' })`, compare
the consumer-visible object against the fixture, verify the supplied ID, mutate
nested arrays/objects on one instance, and prove a second instance is fresh.

### Service behavior smoke

Call the real model and job services with specific fake preload boundaries. The
tests record API inputs, state snapshots, and callback order. Cover success,
empty lists, preserved prior model lists, strict missing URL, thrown model
requests, job refresh, cancel success, cancel failure, and construction-time
silence.

### Static gates

Extend existing architecture/source tests to require the Shared and State module
paths, verify CommonJS exports, verify exact declaration ownership, reject
duplicates, reject unresolved identifiers, and enforce allowed dependency
direction. `renderer/app.ts` remains the sole renderer entry.

### Phase gate

Run:

- `npm.cmd run build`;
- Shared, state, service, source-index, architecture, bootstrap, prompt, model,
  attachment, Chat, Admin, Knowledge, and Agentic static smokes;
- Workspace, Admin, Knowledge lifecycle, Chat attachment/focus, conversation
  find, and Agentic rendering Electron/CDP smokes;
- `npm.cmd run smoke:all`;
- real `qwen/qwen3.6-27b` Chat 40-document strict/natural, Agentic tool-use, and
  Wiki materialize/apply smokes against `http://192.168.50.20:1234`;
- `git diff --check` and a clean generated-artifact/status audit.

## Completion Criteria

- All approved Shared modules and `renderer/state.ts` exist with the dependency
  direction in this design.
- Every moved declaration exists exactly once and has no unresolved lexical
  dependency.
- The state factory returns all 198 defaults with fresh nested values and no
  side effects.
- Model and job factories are silent during construction and preserve current
  mutation/callback/error order.
- `app.ts` consumes Shared/State/service APIs without feature implementation
  being moved prematurely.
- No user-visible markup, text, focus, scroll, API payload, bootstrap ordering,
  stream behavior, or polling interval changes.
- Targeted, UI, full 119-suite, and real Qwen phase gates pass.

## Non-Goals

- Extracting Admin, Chat, Knowledge, Agentic, or Shell feature modules.
- Splitting `bindEvents()` or moving event listeners.
- Redesigning state shape, adopting immutable state, or adding a generic context.
- UI/CSS/HTML/Markdown viewer changes.
- Preload, IPC, provider, main-process, or model-service protocol changes.
- Performance optimization or new user functionality.
- Version bump, release, push, PR, or deployment.
