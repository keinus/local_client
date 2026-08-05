# Task 8 Report: Lock exact Phase 5 ownership and run the phase gate

## Outcome

- The Phase 5 architecture gate now enforces exact Knowledge declaration,
  export, factory-member, dependency, source-import, sole-entry, and app-boundary
  contracts.
- Every required targeted command and the complete `smoke:all` gate pass.
- This Task 8 commit uses the required subject
  `test(renderer): lock knowledge feature ownership` and remains on the Phase 5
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

## Exact ownership contracts

- The gate exhaustively enumerates all 314 named Knowledge functions:
  review 19, tree 106, editor 44, import 37, view 41, controller 61, events 1,
  and facade 5. Unexpected additions and duplicate owners fail.
- Every module has exactly one CommonJS export. Leaf modules export only their
  factory; `events.ts` exports only `bindKnowledgeEvents`; `index.ts` exports
  only `createKnowledgeFeature`.
- Factory returns are exact, not inclusion-only: review 22 ports, tree 68,
  editor 35, import 9, view 10, controller 45, and facade 22.
- Dependency contracts are exact: the review module alone imports
  `../../../src/wikiChangeSetReviewState`, the facade imports its seven
  Knowledge siblings, and leaves import nothing else.
- Mutation fixtures reject an app submodule bypass, app direct review-state
  import, app `#view-knowledge` listener ownership, a facade-to-controller
  bypass, a duplicate `renderKnowledgeWorkbench` owner, and invalid Knowledge
  dependency edges. The approved review-state import remains accepted.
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

The required targeted matrix ran sequentially and completed 17/17 with zero
failures in 307.1 seconds:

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

The final full gate completed with `{"ok":true,"suites":126}` in 470.8
seconds. Earlier full-gate attempts deliberately stopped on the newly exposed
generic `state` collision and the two stale UI ownership assertions; after
their root causes were fixed, the complete gate passed.

Both the working-tree and cumulative Phase 5 `git diff --check` audits pass.
Before adding this report, the cumulative Phase 5 range from `8ebe6c8`
contained 20 planned product/plan files with 9,753 insertions and 7,065
deletions. Including this report, the committed range contains 21 files. No
unrelated product area, dependency, or Electron security default changed.

## Independent review

The read-only independent review reported zero Critical, Important, or Minor
findings and assessed the branch as ready. It independently confirmed that
`renderer/app.ts` retains no Knowledge implementation, direct Knowledge state
access, submodule bypass, or review-state import; that the exact ownership,
facade, dependency, source-import, construction, Markdown, and event guards are
credible; and that the policy/helper moves and identifier normalizations are
behavior-preserving. The reviewer recommended proceeding with this gate commit.
