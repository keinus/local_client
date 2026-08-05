# SDD ledger — plan: docs/superpowers/plans/2026-08-05-renderer-phase-5-knowledge.md
Baseline: fc5530e; npm.cmd run smoke:all passed (125 suites, exit 0).
Preflight: corrected progressive module-contract sequencing so each extraction task can return to green.
Task 1: complete (commits 4f744dd..a02ccb7, review clean).
Task 2: clarification — internal review API adds setItemIncluded, includedItemIds, setOmissionAccepted, acceptedOmissionIds, coverageBlockReason, buildApplyPayload, clearDraft, and isSingleMaterializeChangeSet; final 22-port facade unchanged. Exact legacy-review source assertion moves to review.ts.
Task 2: fix round 1/5 (1 addressed, 0 open — retargeted rendering assertions to exact review owners; commits 331de77..fc36fd3).
Task 2: observation (deferred): one lifecycle dirty-state timing failure passed immediately and in the final unchanged matrix; reviewer found no changed review-path cause.
Task 2: complete (commits a02ccb7..fc36fd3, review clean).
Task 3: clarification — exact internal tree API expanded from 25 to 68 named ports required by the remaining local controller/view consumers; final 22-port facade unchanged; hidden support and generic operation dispatch rejected.
Task 3: fix round 1/5 (1 addressed, 0 open — exact API smoke now rejects non-enumerable and symbol own keys; commit bcf51b0).
Task 3: complete (commits fc36fd3..bcf51b0, review clean).
Task 4: clarification — internal editor API expands from 20 to 35 named ports required by remaining Task 5/6/7 consumers; import remains 9 ports and final 22-port facade unchanged; hidden support/generic dispatch forbidden.
Task 4: diagnostic — lifecycle source_dirty_state traced to test ordering: a baseline await detached the cached editor via background rerender; test now awaits first and reacquires the stable live element before dispatch (commit bb0d66e).
Task 4: fix round 1/5 (1 addressed, 0 open — 41 actions now target exact owner functions with three mutation checks; reviewed-range whitespace clean; commit fd61f27).
Task 4: fix round 2/5 (1 addressed, 0 open — two-sided action boundaries with valid/prefix/suffix/deletion self-checks; commit dffa432).
Task 4: complete (commits bcf51b0..dffa432, review clean).
Task 5: clarification — internal view API expands from 9 to 10 named ports by adding `sourceDisplayTitle`, required by Task 6 controller fallbacks and lazy editor composition; final 22-port facade unchanged.
Task 5: fix round 1/5 (2 addressed, 0 open — guarded callback/dependency invocation plus exact Markdown lifecycle/order/options with three mutation proofs; commit a322177).
Task 5: complete (commits dffa432..a322177, review clean).
Task 6: clarification — internal controller API expands from 23 to 45 named ports: three lazy view/import/facade coordination ports plus nineteen Task 7 folder/bulk/import/export/revision/save/delete/job operations; complete appApi orchestration remains controller-owned and final 22-port facade unchanged.
Task 6: fix round 1/5 (1 addressed, 0 open — app-owned cache/slug/lint dependencies injected, seven copies removed, truthful ownership/wiring guards and 2-space factory formatting; commit eea292a).
Task 6: complete (commits a322177..eea292a, review clean).
Task 7: clarification — exact 22-port facade remains sufficient: `confirmNavigation({ beforeUnload: true })` is a synchronous dirty probe with zero confirm/discard side effects, while normal calls preserve the existing async navigation flow.
Task 7: complete (commits eea292a..7b7e246, review clean).
Task 8: boundary cleanup — exhaustive app contract found remaining Knowledge tab/status metadata, detail cache, path leaf, and lint helpers in app; moved unchanged to facade-private defaults so app owns only facade wiring, with exact 22 ports unchanged.
Task 8: fix round 1/5 (3 addressed, 0 open — exact 327 scope-correct executable bindings, structural app boundary, exact review.ts dependency exception; commit 6f70469; targeted 17/17 and full 126/126 green).
Task 8: final branch-wide review correction wave (1 Important and 1 Minor addressed, 0 open — data-wiki/data-knowledge event literals and unapproved Wiki preload methods structurally rejected; exact bootstrap onWikiMaterializeStream subscription preserved; editor API documentation corrected to 35; four focused gates green).
Task 8: complete (commits 7b7e246..HEAD, final focused gates and range checks green).
