# Renderer App Modularization Master Design

## Status

Approved on 2026-08-03. This document replaces the earlier leaf-first design and its monolithic implementation plan. It defines the end state and phase gates. It deliberately does not freeze detailed file edits for later phases; each phase receives its own current-state spec and implementation plan after the preceding phase is complete.

## Objective

Refactor the current 19,135-line `renderer/app.ts` into explicit feature and shared modules without changing observable behavior. The final `app.ts` is a composition root responsible only for imports, creation of the single renderer state and shared services, explicit cross-feature callback wiring, feature mounting and event binding, preload stream subscriptions, bootstrap, and starting the jobs poller.

Completion is based on responsibility, not a fixed line limit. No feature rendering, transformation, controller, or event-handler implementation may remain in `app.ts`.

## Current Baseline

At the approved baseline, `renderer/app.ts` contains:

- 19,135 source lines and approximately 872 KB of source text;
- 858 top-level function declarations, including 86 async functions;
- a single mutable state object with 198 top-level properties;
- 70 top-level functions that access the preload bridge;
- a 1,976-line `bindEvents()` function;
- Chat, Admin, Knowledge, Agentic, and Shell behavior with direct calls across those responsibilities.

The renderer is bundled by esbuild from the single `renderer/app.ts` entry into a browser IIFE. Renderer TypeScript is excluded from the repository `tsconfig.json`, so the normal TypeScript build does not provide a reliable undefined-identifier gate for renderer modules. Existing renderer smokes also include source-text assertions that currently assume a monolithic file.

## Fixed Constraints

- Preserve all user-visible behavior and UI.
- Preserve DOM IDs, selectors, generated markup order, user-facing strings, CSS hooks, focus behavior, and accessibility attributes.
- Preserve preload API names, payload shapes, call order, error propagation, and optional API checks.
- Preserve state defaults, the single mutable state object, and mutation order.
- Preserve event registration and handler execution order where observable.
- Preserve stream ownership, scroll restoration, animation-frame scheduling, timers, and the 2,500 ms jobs polling interval.
- Preserve smoke-only global hook names, inputs, outputs, counters, and enable keys.
- Keep `renderer/app.ts` as the sole renderer esbuild entry, CommonJS modules, and browser IIFE output.
- Add no frontend framework, state-management library, dependency, or renderer privilege.
- Do not change CSS, `renderer/index.html`, `renderer/chat-markdown-viewer.tsx`, preload, IPC, or main-process behavior as part of this refactor.
- Use the repository TypeScript style: CommonJS, two-space indentation, semicolons, and single quotes.

## Architecture

The allowed dependency direction is:

```text
renderer/app.ts -> renderer/features/* -> renderer/shared/*
                -> renderer/state.ts  -> renderer/shared/*
```

The target layout is:

```text
renderer/
├─ app.ts
├─ state.ts
├─ shared/
│  ├─ format.ts
│  ├─ dom.ts
│  ├─ storage.ts
│  ├─ attachments.ts
│  ├─ conversation-text.ts
│  ├─ agentic-events.ts
│  ├─ citations.ts
│  ├─ models.ts
│  └─ jobs.ts
└─ features/
   ├─ shell/
   ├─ chat/
   ├─ admin/
   ├─ knowledge/
   └─ agentic/
```

Boundary rules:

- A feature may import its own files and `renderer/shared/*`.
- A feature may not import another feature, `renderer/app.ts`, or `renderer/state.ts`.
- Shared modules may not import a feature, `renderer/app.ts`, or `renderer/state.ts`; stateful shared services receive the state object as an argument.
- `renderer/state.ts` may import shared storage or value helpers but no feature.
- Cross-feature behavior is connected only by named callbacks in `app.ts`.
- There is no generic feature registry, service locator, event bus, or global Context object.
- A feature factory stores cross-feature callbacks but must not invoke them during construction.
- All feature factories must finish before any mount, render, event binding, preload subscription, or background refresh begins.

The only browser-safe external source dependency is
`src/wikiChangeSetReviewState.ts`. During the monolith and pre-Knowledge phases,
`renderer/app.ts` may import it. Phase 5 transfers that import to
`renderer/features/knowledge/*` and removes the composition-root allowance.
The boundary smoke encodes both the exact target and the allowed source path;
all other renderer-to-`src` imports fail.

## State and Shared Ownership

`renderer/state.ts` exports a factory for the existing single mutable state object. Defaults that require stored values or generated identifiers are supplied explicitly or obtained from shared helpers; the state module must not call a feature-owned function.

Code qualifies for `renderer/shared` only when at least two features currently use it or when it is a renderer-wide primitive with no feature policy. Similar-looking code used by one feature remains in that feature.

Shared responsibilities are:

- `format.ts`: escaping, numbers, bytes, dates, structured-value formatting, and other policy-free formatting.
- `dom.ts`: policy-free element lookup, focus, generic notice primitives, and scroll calculations.
- `storage.ts`: current and legacy local-storage compatibility and stored renderer preferences.
- `attachments.ts`: file, clipboard, image, and text attachment decoding used by both Chat and Agentic. All private helper dependencies move with the public operations.
- `conversation-text.ts`: text compaction and clipping used by Chat, Admin history review, and Agentic transcript display.
- `agentic-events.ts`: Agentic event inspection and error extraction used by both Chat RAG presentation and Agentic transcript processing.
- `citations.ts`: citation identifiers and Markdown citation-map construction used by Chat and Knowledge rendering.
- `models.ts`: the state-backed model catalog and refresh service used by Chat, Admin, and Agentic.
- `jobs.ts`: job refresh, cancellation, polling data application, and change notification used by Admin and Knowledge.

`models.ts` and `jobs.ts` are explicit state-backed services, not generic registries. Each exposes a named API and notifies consumers through callbacks wired by `app.ts`.

## Feature Responsibilities

### Shell

Shell owns navigation, current-view coordination, mobile navigation, global resize, before-unload protection, conversation find, shared busy presentation, and shutdown progress.

```text
features/shell/
├─ index.ts
├─ navigation.ts
├─ conversation-find.ts
├─ shutdown.ts
└─ events.ts
```

Shell asks Knowledge whether navigation is safe and delegates conversation-find rendering to Chat or Agentic through named ports. On resize it preserves the current operation order: Chat workspace UI, Agentic prompt, then the active Knowledge workbench.

### Chat

Chat owns threads, messages, pending requests, composer state, Chat attachments, RAG traces, citation audit, citation interactions, model selection UI, send/cancel, Chat stream handling, history refresh, prompt resources, and Chat view events.

```text
features/chat/
├─ index.ts
├─ history.ts
├─ rag.ts
├─ messages-view.ts
├─ view.ts
├─ controller.ts
└─ events.ts
```

Chat uses Knowledge ports to open a cited document and create a Wiki draft from an assistant message. It does not import Knowledge.

### Admin

Admin owns configuration forms, runtime/status presentation, history review presentation, provider/model catalog administration, tokens, Skills, Agentic Tools, MCP management, vector controls, job presentation, and Admin events.

```text
features/admin/
├─ index.ts
├─ view.ts
├─ config-form.ts
├─ agentic-admin.ts
├─ jobs-view.ts
├─ controller.ts
└─ events.ts
```

Admin obtains jobs and models from the shared services. Chat history refresh and history display data are requested through a narrow Chat port rather than imported helpers.

### Knowledge

Knowledge owns Wiki and Raw Source navigation, paths, filters, pagination, folders, editor drafts, document details, materialize/change-set review, revisions, lint, relations, folder import, KB ZIP, Knowledge API actions, materialize stream handling, and Knowledge events.

```text
features/knowledge/
├─ index.ts
├─ tree.ts
├─ editor.ts
├─ review.ts
├─ import.ts
├─ view.ts
├─ controller.ts
└─ events.ts
```

Knowledge consumes shared jobs and citation-map primitives. It exposes navigation safety, open-document, draft-creation, stream, and background-job synchronization methods through its feature API.

### Agentic

Agentic owns workspaces, Agentic threads and runs, command handling, transcript transformation and DOM rendering, approvals, attachments, Git, model locking, run/cancel/continuation, Agentic stream handling, Agentic events, and the existing renderer smoke hook.

```text
features/agentic/
├─ index.ts
├─ transcript.ts
├─ transcript-view.ts
├─ git.ts
├─ workspace.ts
├─ run-controller.ts
├─ view.ts
├─ events.ts
└─ smoke-hook.ts
```

Agentic consumes shared attachments, model service, conversation text, and Agentic event helpers. It does not consume Chat modules.

## Feature API and Data Flow

Each feature exposes one factory from `index.ts`. The public API contains only operations used by the composition root, preload subscriptions, shared-service notifications, or another feature port. Private helpers remain private to their owner module.

Every feature provides the applicable subset of:

- `mount()`: create its initial DOM inside the existing host without changing markup.
- `render()`: render current state.
- `bindEvents()`: register feature listeners exactly once during bootstrap.
- bootstrap refresh methods.
- preload stream handlers.
- named port methods required by another feature.

The normal data flow remains:

```text
DOM event
  -> feature controller
  -> preload API
  -> shared state mutation
  -> owning feature render
  -> optional named cross-feature callback
```

The composition root uses explicit closures for cycles such as Chat-to-Knowledge and Knowledge-to-Chat. The closures refer to variables assigned after factory construction, and no factory calls those closures while being constructed.

Global runtime data uses explicit services:

```text
model service refresh -> state model records -> Chat/Admin/Agentic notifications
job service refresh   -> state jobs          -> Admin/Knowledge notifications
```

Preload streams are subscribed in `app.ts` and dispatched directly to the owning feature handler.

## Mounting, Events, and Bootstrap

The current monolithic `renderViews()` becomes ordered feature `mount()` calls controlled by `app.ts`. Preserve the current host construction order: Chat workspace, Agentic, Knowledge, then Admin, followed by the active-view update. Each feature owns only the contents of its existing host. Shell coordinates view visibility but does not construct another feature's markup.

Feature events move only after the feature's public view and controller API is complete. Event blocks are assigned by semantic ownership, not by source line ranges. Preserve the current logical binding sequence: Shell navigation/find, Agentic lazy toggle, Shell quick-view controls, Agentic controls, Chat controls, Knowledge controls, then Admin controls. Global events belong to Shell even if they currently appear inside another feature's block; a combined resize handler preserves the current operation order of Chat workspace rendering, Chat prompt sizing, Agentic prompt sizing, and conditional Knowledge rendering.

The bootstrap contract remains:

1. mount feature DOM and update the active view;
2. bind events and install the Agentic smoke hook;
3. synchronize Chat controls and the Admin config form;
4. obtain and validate the preload bridge;
5. subscribe Chat, Wiki materialize, and shutdown streams;
6. load prompt resources;
7. load runtime configuration, apply initial Chat defaults, and resynchronize controls/forms;
8. run the existing initial refresh operations through `Promise.allSettled` in their current order;
9. report the first rejected initialization operation without aborting the others;
10. clear an existing jobs timer and start the 2,500 ms polling interval.

## Error and Timing Preservation

- Move existing function bodies and local error boundaries verbatim where possible.
- Keep every `try/catch/finally`, notice tone and text, optional API branch, and fire-and-forget catch.
- Do not add a common error wrapper or broaden catches.
- Do not change the timing of state mutation relative to rendering or preload calls.
- Preserve request IDs, stream ownership checks, replay deduplication, cancellation cleanup, animation frames, scroll pinning, and focus restoration.
- Preserve event handler operation order even when multiple global listeners are combined under Shell.

## Verification Architecture

Phase 1 adds verification before moving production declarations.

### Source Index

Renderer source inspection uses a file map rather than concatenating all modules:

```text
readRendererSources(repoRoot) -> Map<relativePath, sourceText>
findRendererDeclaration(repoRoot, declarationName)
  -> { relativePath, startLine, declarationCount }
```

Existing source smokes migrate to either an expected module or the declaration locator. Assertions must not pass merely because dead or duplicate code exists in another file.

### Static Structure Gates

The renderer boundary smoke enforces:

- no unresolved lexical identifiers according to the TypeScript AST and browser/Node library symbols;
- every moved declaration exists exactly once;
- every literal relative `require()` resolves;
- no feature imports another feature, `state.ts`, or `app.ts`;
- no shared module imports a feature, `state.ts`, or `app.ts`;
- every required feature factory and public API member exists;
- `renderer/app.ts` remains the sole esbuild entry.

The unresolved-identifier gate is required because esbuild can emit bundles containing unknown browser-time identifiers and the repository TypeScript configuration excludes renderer sources.

### Behavioral Gates

Every phase runs:

- `npm.cmd run build`;
- the renderer boundary and API contract smokes;
- all existing smokes for the feature being moved;
- existing CDP/Electron UI smokes when event binding, DOM mounting, focus, scroll, or navigation changes location;
- `npm.cmd run smoke:all` at the phase gate.

The final phase repeats every renderer-specific smoke, including commands not currently included by `smoke:all`, before running `smoke:all`.

## Migration Phases

Each phase is a separate spec, implementation plan, implementation cycle, and review gate. Later detailed plans are written from the post-phase code rather than from this baseline.

### Phase 1: Verification Foundation

Add the source index, AST declaration locator, unresolved-identifier check, dependency checker, module API checks, and module-aware migration of existing source smokes. Do not move production renderer declarations in this phase.

Gate: all existing behavior tests pass and the new checks pass against the current monolith.

### Phase 2: Shared and State

Extract only dependency-audited shared primitives and services. Before moving a declaration set, enumerate all lexical dependencies and classify each as same module, shared import, explicit port, or platform global. Extract the state factory only after storage, identifier, model, and job initialization dependencies have explicit ownership.

Gate: state defaults and stored preference behavior are unchanged; all feature smokes pass.

### Phase 3: Admin

Extract Admin transformations, presentation, config form, Skills/Tools/MCP, jobs/vector UI, controller, events, and facade. Use temporary named ports to still-local Chat behavior where needed.

Gate: Admin has no implementation remaining in `app.ts`; Admin, config, model, MCP, token, jobs, and vector smokes pass.

### Phase 4: Chat

Extract history, RAG/citation transformations, message rendering, view, controller, events, and facade. Connect Knowledge and Agentic interactions through explicit ports or shared event helpers.

Gate: Chat has no implementation remaining in `app.ts`; Chat, history, RAG, citation, attachment, continuation, stream, focus, and workspace UI smokes pass.

### Phase 5: Knowledge

Extract tree, editor, change-set review, import/KB ZIP, view, controller, events, and facade. Replace temporary legacy ports with the feature API.

Gate: Knowledge has no implementation remaining in `app.ts`; Knowledge UI, lifecycle, materialize, import, KB ZIP, revision, lint, and vector/job integration smokes pass.

### Phase 6: Agentic

Extract transcript transformation, transcript DOM, Git, workspace, run controller, approvals, stream, events, smoke hook, and facade.

Gate: Agentic has no implementation remaining in `app.ts`; Agentic rendering, stream, approval, cancellation, Git, attachment, model-lock, error, and smoke-hook tests pass.

### Phase 7: Shell and Composition Root

Extract navigation, conversation find, shutdown, global events, and final view coordination. Replace the monolithic `renderViews()` and `bindEvents()` with ordered feature API calls. Remove all transitional aliases and callbacks.

Gate: `app.ts` contains composition and bootstrap only; every renderer-specific smoke and `smoke:all` passes; the final dependency graph satisfies the target architecture.

## Phase Task Rule

Within a feature phase, use this order:

1. extract dependency-audited transformations and selectors;
2. extract presentation and controller operations behind explicit dependencies;
3. construct the feature facade and switch legacy callers;
4. move feature event registration after the public API is stable;
5. remove transitional aliases and verify the phase gate.

No source line range is authoritative. Every implementation plan names exact declarations, private helper dependencies, consumed interfaces, and produced interfaces. A task must be small enough to be independently reviewed and must end with a build, targeted tests, and a commit.

## Completion Criteria

- `app.ts` is a composition root with no feature implementation functions.
- The single mutable state and all default values are preserved.
- Chat, Admin, Knowledge, Agentic, and Shell have explicit feature APIs.
- Features do not import one another or the composition root.
- Shared modules have verified multi-feature or renderer-wide ownership.
- UI text, DOM structure, payloads, preload calls, ordering, timing, and error behavior are unchanged.
- Source-based assertions locate declarations in their owning files and cannot pass on duplicates.
- Every phase gate and the final full verification pass.

## Non-Goals

- UI, CSS, HTML, or workflow redesign.
- State-management replacement or immutable-state conversion.
- Preload, IPC, main-process, or provider API redesign.
- TypeScript strict-mode migration.
- Framework, dependency, or privilege changes.
- Performance optimization or new product behavior.
- Release, version bump, push, or deployment.
