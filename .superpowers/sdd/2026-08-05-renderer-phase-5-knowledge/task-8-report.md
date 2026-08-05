# Task 8 Report: Lock exact Phase 5 ownership and run the phase gate

## Outcome

- The Phase 5 architecture gate now enforces exact Knowledge declaration,
  export, factory-member, dependency, source-import, sole-entry, and app-boundary
  contracts.
- Every required targeted command and the complete `smoke:all` gate pass.
- The initial Task 8 commit uses the required subject
  `test(renderer): lock knowledge feature ownership`; the review correction is
  recorded in a separate focused test commit. Both remain on the Phase 5
  worktree branch without push or integration.

## RED evidence

- The pre-change architecture smoke was green in 49.8 seconds.
- The first real boundary fixture required an app-side direct
  `require('../src/wikiChangeSetReviewState')` to be rejected. It failed in
  49.5 seconds with
  `SMOKE FAIL: expected one external-renderer-require violation, got []`.
- Removing the stale architecture allowlist entry made the boundary fixture
  green and established that only `renderer/features/knowledge/review.ts` may
  import the review-state source.
- The exhaustive declaration gate exposed the pre-existing generic factory
  name collision `renderer_declaration_duplicate:state:2` in the source-index
  smoke. Renaming the tree factory local to `knowledgeState` made that exact
  owner check green without changing behavior.
- Retargeting the Wiki UI source checks exposed two stale app/tree ownership
  assumptions. The checks now inspect the exact owner functions and declarations
  rather than concatenated renderer source.

The subsequent root review produced three additional RED cycles:

- A double-quoted Knowledge submodule import was not rejected:
  `expected error containing app bypasses Knowledge facade`.
- A `view.ts` review-state import was incorrectly accepted by the directory-wide
  external dependency exception:
  `expected one external-renderer-require violation, got []`.
- After those two fixes advanced the gate, a direct factory-scope arrow mutation
  was not inventoried:
  `expected error containing renderer owned functions mismatch:renderer/features/knowledge/index.ts`.

## Exact ownership contracts

- The gate exhaustively enumerates all 327 directly owned executable Knowledge
  bindings: review 23, tree 108, editor 45, import 43, view 41, controller 61,
  events 1, and facade 5. The scope-correct AST inventory includes module-scope
  and direct factory-scope function declarations plus named arrow/function
  expression bindings, while excluding nested callbacks and lexical locals.
  Unexpected direct additions and missing bindings fail without relying on
  global nested-scope name uniqueness.
- Every module has exactly one CommonJS export. Leaf modules export only their
  factory; `events.ts` exports only `bindKnowledgeEvents`; `index.ts` exports
  only `createKnowledgeFeature`.
- Factory returns are exact, not inclusion-only: review 22 ports, tree 68,
  editor 35, import 9, view 10, controller 45, and facade 22.
- Dependency contracts are exact: the review module alone imports
  `../../../src/wikiChangeSetReviewState`, the facade imports its seven
  Knowledge siblings, and leaves import nothing else. The external dependency
  exception is restricted to the exact `review.ts` source path rather than the
  Knowledge directory.
- The app boundary parses dependency and syntax trees. It permits exactly the
  facade dependency and the three justified composition bindings
  `createKnowledgeFeature`, `knowledgeFeature`, and `wikiPathFromCitation`;
  rejects Wiki/Knowledge state member access and direct executable bindings;
  and permits only the single `syncUiBusyState` selector whose result is used
  solely for `knowledgeView.inert`.
- Mutation fixtures reject single- and double-quoted submodule bypasses,
  `getElementById`/`querySelector` Knowledge listeners, `#knowledgeSidebar`,
  `renderUnauthorizedWikiPanel`, `state.wikiDocs`, a direct factory arrow,
  facade-to-controller bypasses, and invalid Knowledge dependency edges. A
  nested callback remains intentionally excluded, and only the approved
  `review.ts` review-state import is accepted.
- Existing sole renderer-entry, construction-silence, exact 22-port facade,
  Markdown lifecycle, and event-order/idempotence guards remain green.

## Ownership completion beyond the original file list

The exact gate showed that a few Knowledge-only constants, selectors, and the
document-detail cache still lived in `renderer/app.ts`. With parent approval,
they moved privately into `renderer/features/knowledge/index.ts` so the stated
app boundary is truthful. The exact values and function bodies are preserved,
the same cache accessor is injected into tree and controller, and the facade
still exposes exactly the planned 22 ports.

Two collision-only identifier normalizations were also approved:

- `controller.ts`: `appApi` to `knowledgeAppApi`.
- `tree.ts`: lazy load aliases to `requestMoreWikiTreeDocs` and
  `requestMoreWikiFilterDocs`, plus factory-local `state` to `knowledgeState`.

Mechanical comparison against the Task 7 baseline confirmed the affected
production files are text-equivalent after applying only those identifier
normalizations.

## Verification

After the review correction, the required targeted matrix ran again from
scratch, sequentially, and completed 17/17 with zero failures in 280.9 seconds:

- `npm.cmd run build`
- `npm.cmd run smoke:renderer-knowledge`
- `npm.cmd run smoke:renderer-architecture`
- `npm.cmd run smoke:renderer-module-runtime`
- `npm.cmd run smoke:renderer-services`
- `npm.cmd run smoke:renderer-admin`
- `npm.cmd run smoke:renderer-chat`
- `npm.cmd run smoke:renderer-bootstrap-resilience`
- `npm.cmd run smoke:knowledge-wiki-ui`
- `npm.cmd run smoke:knowledge-kb-lifecycle-ui`
- `npm.cmd run smoke:wiki-replacement-plan`
- `npm.cmd run smoke:wiki-lifecycle`
- `npm.cmd run smoke:wiki-management`
- `npm.cmd run smoke:wiki-materialize`
- `npm.cmd run smoke:wiki-import-folder`
- `npm.cmd run smoke:wiki-kb-zip`
- `npm.cmd run smoke:markdown-security`

The post-correction full gate completed with `{"ok":true,"suites":126}` in
448.5 seconds. The four focused checks also passed: renderer architecture in
51.1 seconds, renderer Knowledge in 10.4 seconds, renderer source index in 7.7
seconds, and Knowledge Wiki UI in 22.1 seconds.

Both the working-tree and cumulative Phase 5 `git diff --check` audits pass.
Before adding this report, the cumulative Phase 5 range from `8ebe6c8`
contained 20 planned product/plan files with 9,753 insertions and 7,065
deletions. Including this report, the committed range contains 21 files. No
unrelated product area, dependency, or Electron security default changed.

## Review history

The first read-only independent review reported zero Critical, Important, or
Minor findings. A later root integration review found three Important gaps that
the first review missed: 13 direct factory arrow bindings absent from the owner
inventory, spelling-specific app-boundary checks, and a directory-wide
review-state exception.

Review correction round 1 addresses all three findings with the scope-correct
327-binding inventory, structural positive app boundary, exact review-state
source exception, and the mutations described above. The correction was
verified by the four focused checks, the fresh 17-command matrix, and the fresh
126-suite full gate; this report does not attribute those corrections to the
earlier zero-finding review.

## Final branch-wide review correction wave

The final root review found one remaining Important app-boundary bypass and one
Minor documentation mismatch. Production modules remained unchanged.

- A generically named delegated click handler using
  `event.target.closest('[data-wiki-delete-doc]')` passed the previous selector
  check. Its mutation produced RED in 64.7 seconds with
  `expected error containing renderer app still contains Knowledge action literals`.
  The AST gate now rejects every `data-wiki-*` and `data-knowledge-*` literal,
  including literals consumed through `closest`, `matches`, or equivalent
  event-body code.
- After that guard advanced the test, a generic `handleArchive()` calling
  `getAppApi()?.wikiDeleteDoc(...)` produced the second RED in 62.4 seconds with
  `expected error containing renderer app still accesses Wiki preload methods`.
  The gate now rejects Wiki-named property and element access. The only positive
  exception is the existing `appApi.onWikiMaterializeStream` subscription inside
  `bootstrap`; its `typeof` guard and subscription call are required exactly
  twice.
- The plan now states the enforced 35-member editor API instead of 36.

Fresh final-wave verification passed:

- `npm.cmd run smoke:renderer-architecture` — 69.9 seconds
- `npm.cmd run smoke:renderer-knowledge` — 12.0 seconds
- `npm.cmd run smoke:renderer-source-index` — 9.8 seconds
- `npm.cmd run smoke:knowledge-wiki-ui` — 26.0 seconds

The final-wave diff and cumulative Phase 5 range also pass `git diff --check`.
