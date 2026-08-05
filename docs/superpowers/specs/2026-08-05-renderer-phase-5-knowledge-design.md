# Renderer Phase 5 Knowledge Extraction Design

Approved on 2026-08-05 through the user's blanket approval to continue all
remaining refactoring work. This design is written from `main` at commit
`1680654`, after Renderer Phase 4 completed, and specializes Phase 5 of
`2026-08-03-renderer-app-modularization-master-design.md` for the current code.

## Goal

Move all Knowledge implementation out of `renderer/app.ts` into an explicit
`renderer/features/knowledge/` feature without changing observable behavior.
The phase ends with Knowledge navigation, drafts, tree state, change-set review,
imports, presentation, mutations, streams, and events owned by the Knowledge
feature and consumed through one exact facade.

## Current State

At the baseline:

- `renderer/app.ts` is 11,472 lines and contains about 500 named top-level
  functions.
- Knowledge owns the largest remaining continuous renderer block: raw source
  draft state, tree/filter pagination, folder and bulk actions, editor state,
  change-set review, Markdown rendering, import and KB ZIP panels, API
  mutations, materialize streaming, and roughly 1,200 lines of delegated events.
- `renderer/features/knowledge/` does not exist.
- `renderer/app.ts` still imports `src/wikiChangeSetReviewState.ts`; Phase 5
  must transfer that sole browser-safe source import into Knowledge.
- Chat receives temporary callbacks implemented by local Knowledge functions,
  and Admin receives local `renderKnowledgeSummary` and
  `synchronizeKnowledgeJobs` callbacks.
- Renderer architecture, runtime, Knowledge UI, lifecycle, materialize, import,
  KB ZIP, Markdown, jobs, and bootstrap smokes already cover the behavior that
  must remain stable.

## Scope

Phase 5 owns only renderer-side Knowledge modularization. It includes:

- Wiki and Raw Source paths, tabs, filters, sort order, pagination, tree cache,
  folders, moves, bulk selection, and tree rendering;
- raw source and Wiki editor drafts, dirty-state protection, chips, form
  payloads, mobile pane state, document detail state, and editor rendering;
- materialize drafts, change-set normalization, coverage review, omission
  acceptance, apply payload construction, revision/hash guards, and review UI;
- folder import and KB ZIP job selection, progress/error/status presentation,
  and job-state synchronization;
- Knowledge summary, workbench, Markdown lifecycle, relations, revisions, lint,
  and system maintenance presentation;
- Wiki list/detail/change-set loading, CRUD, folder/bulk mutations,
  materialize, revision, lint, import, export, vector/job synchronization, and
  materialize stream handling;
- all Knowledge DOM event registration; and
- one Knowledge facade used by `renderer/app.ts`, Chat, Admin, bootstrap, and
  preload stream wiring.

Phase 5 does not change CSS, HTML, copy, IPC, preload, main-process behavior,
Wiki persistence, vector behavior, request payloads, or the Agentic and Shell
implementations. Agentic and Shell movement remains Phase 6 and Phase 7.

## Approaches Considered

### Dependency-audited incremental extraction — selected

Extract focused leaves, presentation, controller, events, and the facade in
separate testable commits. This follows the proven Admin and Chat pattern,
preserves exact declaration ownership, and localizes regressions.

### One-shot Knowledge move

Move the entire Knowledge block and its events at once. This minimizes
temporary ports but makes unresolved dependencies, listener ordering, and DOM
regressions difficult to isolate across several thousand changed lines.

### Generic feature registry or event bus

Introduce a shared registry to reduce explicit callbacks. This conflicts with
the approved architecture, hides dependency direction, and adds an abstraction
that the current renderer does not need.

## Target Structure

```text
renderer/features/knowledge/
├── index.ts
├── tree.ts
├── editor.ts
├── review.ts
├── import.ts
├── view.ts
├── controller.ts
└── events.ts
```

Every file exports only its named factory or binder. Private helpers stay
private inside the factory closure unless architecture smoke ownership requires
an exact declaration for regression protection.

### `tree.ts`

Owns Knowledge tabs and paths, category/sort/filter selectors, tree cache and
pagination selectors, folder/path transforms, move and delete selection,
folder draft state, lazy tree construction, navigator filters, tree rows, and
tree-scroll loading behavior. API calls remain controller operations passed as
lazy callbacks.

### `editor.ts`

Owns raw-source size policy and meter, freshness and management metadata,
source and Wiki editor draft state, dirty navigation checks, editor baselines,
chip fields, mobile pane policy, detail form payloads, and editor-specific DOM
state. It receives review dirty-state operations explicitly.

### `review.ts`

Owns the `../../../src/wikiChangeSetReviewState` import, materialized-document
selection, change-set normalization and hydration, draft preservation,
coverage/omission state, preview/review rendering, and exact apply-payload
collection. The import is removed from `renderer/app.ts` in the same commit.

### `import.ts`

Owns Wiki folder-import and KB ZIP job selectors, error parsing and Korean
messages, progress and completion summaries, panels, status pills, and syncing
the selected import job IDs from shared jobs.

### `view.ts`

Owns the Knowledge summary and complete workbench composition: navigator,
source/detail views, toolbar and action strips, document Markdown lifecycle,
relations, revisions, lint, maintenance, materialize/change-set mounts, import,
and KB ZIP presentation. It preserves every DOM ID, data attribute, HTML order,
unmount-before-render call, focus restore, and scroll restore operation.

### `controller.ts`

Owns list/tree/filter/detail/change-set loading, incremental refresh after
moves and deletes, Wiki state and stats refresh, CRUD and folder/bulk actions,
materialize and cancellation, change-set apply/reject, revision restoration,
lint, import/export, vector/job actions, exact error mapping, and materialize
stream handling.

### `events.ts`

Owns every listener whose host is `#view-knowledge` and no global Shell
listener. It receives an explicit action object, preserves current registration
order and event delegation semantics, and binds at most once.

### `index.ts`

Constructs tree, review, editor, import, view, and controller before any method
is invoked. Cycles such as tree lazy loading and view/controller refresh use
named closures that resolve at call time. Factory construction must not touch
DOM, timers, animation frames, storage, preload APIs, or supplied callbacks.

## Dependency Rules

- Knowledge files may import sibling Knowledge files and `renderer/shared/*`.
- Knowledge may import only `src/wikiChangeSetReviewState.ts` outside the
  renderer tree.
- Knowledge may not import Chat, Admin, Agentic, Shell, `renderer/app.ts`, or
  `renderer/state.ts`.
- The state object, shared job service, format/DOM primitives, app API accessor,
  and cross-feature operations are explicit constructor dependencies.
- Chat and Admin may not import Knowledge. `renderer/app.ts` wires their named
  callbacks to the Knowledge facade through lazy closures.
- No generic context, service locator, event bus, or compatibility copy of a
  moved implementation is allowed.

## Public Facade

`createKnowledgeFeature(dependencies)` returns one exact facade. The final list
is locked by architecture and runtime smokes and contains the minimum ports
needed by the composition root and existing features:

- lifecycle: `mount`, `render`, `bindEvents`;
- notices and navigation: `showNotice`, `confirmNavigation`, `isStackMode`,
  `setMobilePane`;
- Chat ports: `statCount`, `docSourceLinks`, `typeFromPath`, `getDocument`,
  `createDocument`, `onDraftSaved`, `openDocument`;
- Admin/jobs ports: `renderSummary`, `synchronizeJobs`;
- bootstrap and stream ports: `refresh`, `refreshStats`,
  `handleMaterializeStream`;
- transitional Shell composition ports retained until Phase 7:
  `clearEditorMode`, `loadDocument`, and `renderWorkbench`.

Internal tree/editor/review/import/view/controller methods are not spread onto
the public facade. The facade delegates only the named ports above.

## Construction and Runtime Order

1. `renderer/app.ts` creates shared state and services.
2. Chat, Admin, and Knowledge factories are constructed with lazy named
   cross-feature callbacks; no callback is invoked during construction.
3. Every feature factory completes before `mount`, `render`, `bindEvents`,
   preload subscription, bootstrap refresh, or jobs polling begins.
4. `bootstrap()` mounts and renders through the facade, binds Knowledge events,
   subscribes `handleMaterializeStream`, then performs the existing refresh
   order.
5. Phase 7 may later replace the transitional Shell composition ports without
   changing Knowledge internals.

## Behavior Preservation

The extraction must preserve:

- tree page sizes, filter limits, path normalization, selection behavior, and
  lazy loading thresholds;
- raw source size limits and dirty-draft confirmation boundaries;
- optimistic state writes and rollback/refresh ordering;
- base revision/hash validation, coverage warnings, omission acceptance, and
  change-set apply payloads;
- request method names, property names, job kinds, stream request IDs, error
  codes, and notice text;
- Markdown viewer options, citation maps, mount/unmount order, scroll position,
  focus, and compact/portrait behavior;
- event registration order, capture/passive options, keyboard composition
  guards, and click/change/input delegation; and
- existing Admin summary, Chat citation navigation/draft saving, bootstrap,
  resize, and background job behavior.

## Error Handling

Controller operations keep their current `try/catch/finally` boundaries and
the current mapping from backend error codes to Korean user-facing messages.
Failed incremental refreshes must not silently replace known-good tree/detail
state. Dirty navigation cancellation remains a normal false result, not an
exception. Stream events with a non-matching request ID remain ignored. Event
binding remains idempotent.

## Verification

Phase 5 adds `scripts/smoke-renderer-knowledge.ts` and registers
`smoke:renderer-knowledge`. It verifies exact exports and facade members,
construction silence including timers and animation frames, listener order,
one-bind behavior, and representative tree/editor/review/import operations.

`scripts/smoke-renderer-architecture.ts` gains exact Phase 5 declaration owner,
export, factory, dependency, source-import, and sole-entry contracts. Existing
source smokes are retargeted to exact Knowledge module owners rather than
concatenated renderer source.

Each extraction task runs its focused static and UI smokes. The phase gate runs:

- renderer Knowledge, architecture, module-runtime, services, Admin, Chat, and
  bootstrap smokes;
- Knowledge Wiki UI and KB lifecycle UI;
- Wiki replacement, lifecycle, management, materialize, import-folder, KB ZIP,
  revision, lint, Markdown security, jobs, vector integration, and attachment
  interactions affected by cross-feature wiring; and
- `npm.cmd run smoke:all` as the final gate.

No real-LLM test is required because Phase 5 changes no prompts, provider
transport, model selection, or persistence behavior.

## Completion Criteria

Phase 5 is complete when:

- `renderer/features/knowledge/` owns all Knowledge implementation and events;
- `renderer/app.ts` contains no Knowledge selectors, transforms, DOM templates,
  controller bodies, event delegates, or direct change-set helper import;
- Chat, Admin, bootstrap, and preload wiring use only the exact Knowledge
  facade;
- construction is side-effect free and event binding is idempotent;
- exact ownership and dependency smokes pass; and
- the complete targeted matrix and `smoke:all` pass with a clean worktree.
