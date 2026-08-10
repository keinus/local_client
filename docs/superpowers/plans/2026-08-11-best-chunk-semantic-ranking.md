# Best-Chunk Semantic Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove semantic multi-hit score inflation so each Wiki document is ordered by its single best E5 chunk, then accept the change only if the unchanged validation and locked quality gates pass.

**Architecture:** Add one dependency-free chunk-grouping helper to `wikiSearchFusion.ts`, cover it in the existing pure smoke, and replace the duplicate query-time grouping function in `wikiStore.ts`. Both normal Wiki search and related-document search consume the same helper; stored vectors, candidate tiers, fallback channels, and benchmark thresholds remain unchanged.

**Tech Stack:** TypeScript/CommonJS, Electron Node runner, SQLite FTS5, LanceDB, `intfloat/multilingual-e5-small` q8, executable smoke scripts.

## Global Constraints

- Work directly on the user-approved `main` checkout; do not create a worktree.
- Preserve unrelated user changes and inspect `git status --short --branch` before staging.
- Rank each semantic document by its highest `semantic_relevance` chunk only; do not add a replacement bonus or weight.
- Preserve `semantic_best_chunk_relevance`, `semantic_chunk_count`, and `semantic_multi_hit_boost: 0` for diagnostics.
- Keep the E5 model, q8 dtype, 384 dimensions, vector schema, chunking, metadata prefix, score threshold, semantic cap of 60, and union cap of 100 unchanged.
- Keep BM25, trigram, graph fallback, and strict semantic-first tier ordering unchanged.
- Do not add query rules, exact-match exceptions, runtime weights, model selection, or configuration controls.
- Keep quality gates unchanged: Hit@5 within 2 percentage points of GTE, nDCG@5 at least 95% of GTE, hard-negative pair accuracy at least 50%, and hard-negative outrank rate at most 40%.
- Keep latency gates unchanged: warm search p95 at most 200 ms and semantic-first ranking p95 at most 1 ms.
- Do not delete GTE runtime, configuration, UI, smoke scripts, or assets unless both validation and locked evaluation pass.
- Generated reports under `output/rag_eval/` are evidence only and must not be committed.

## File Map

- `src/wikiSearchFusion.ts` — owns the pure `groupSemanticChunkRowsByDoc()` helper and the existing semantic-first candidate ranker.
- `scripts/smoke-wiki-search-fusion.ts` — proves best-chunk selection, zero bonus, deterministic ordering, invalid-row handling, and limiting.
- `src/wikiStore.ts` — imports the helper and uses it for `searchWikiDocs()` and `relatedWikiDocs()`.
- `scripts/benchmark-wiki-search-fusion.ts` — unchanged harness used for validation and locked evaluation.
- `output/rag_eval/reranker-free-search/semantic-first-validation.json` — generated validation evidence, not committed.
- `output/rag_eval/reranker-free-search/semantic-first-locked.json` — generated locked evidence, not committed.

---

### Task 1: Implement and validate best-chunk document grouping

**Files:**
- Modify: `scripts/smoke-wiki-search-fusion.ts`
- Modify: `src/wikiSearchFusion.ts`
- Modify: `src/wikiStore.ts:17,7332-7369`

**Interfaces:**
- Consumes: semantic chunk rows containing `doc_id`, `semantic_relevance`, and `semantic_rank`; optional chunk metadata is preserved from the selected best row.
- Produces: `groupSemanticChunkRowsByDoc(rows, limit)` returning one row per document with `semantic_best_chunk_relevance`, `semantic_chunk_count`, and `semantic_multi_hit_boost: 0`.
- Production consumers: `searchWikiDocs()` and `relatedWikiDocs()` in `src/wikiStore.ts`.

- [ ] **Step 1: Extend the pure smoke with the failing best-chunk contract**

Change the import in `scripts/smoke-wiki-search-fusion.ts` and add these assertions before the final success log:

```typescript
const {
  groupSemanticChunkRowsByDoc,
  rankWikiSearchCandidatesSemanticFirst
} = require('../src/wikiSearchFusion');

const grouped = groupSemanticChunkRowsByDoc([
  { doc_id: 'repeated', semantic_relevance: 0.81, semantic_rank: 2, chunk_index: 0 },
  { doc_id: 'repeated', semantic_relevance: 0.80, semantic_rank: 3, chunk_index: 1 },
  { doc_id: 'single', semantic_relevance: 0.82, semantic_rank: 1, chunk_index: 0 },
  { doc_id: 'tie-b', semantic_relevance: 0.70, semantic_rank: 4, chunk_index: 0 },
  { doc_id: 'tie-a', semantic_relevance: 0.70, semantic_rank: 4, chunk_index: 0 },
  { semantic_relevance: 1, semantic_rank: 0 }
], 4);

assert(
  grouped.map((row) => row.doc_id).join(',') === 'single,repeated,tie-a,tie-b',
  `best-chunk document order changed: ${grouped.map((row) => row.doc_id)}`
);
assert(grouped[1].semantic_relevance === 0.81, 'weaker repeated chunks inflated document relevance');
assert(grouped[1].semantic_best_chunk_relevance === 0.81, 'best chunk relevance was not preserved');
assert(grouped[1].semantic_chunk_count === 2, 'semantic chunk diagnostics changed');
assert(grouped[1].semantic_multi_hit_boost === 0, 'multi-hit boost was not disabled');
assert(groupSemanticChunkRowsByDoc(grouped, 2).length === 2, 'semantic document limit changed');
assert(groupSemanticChunkRowsByDoc(null, 10).length === 0, 'invalid semantic rows should be empty');
```

- [ ] **Step 2: Run the pure smoke and verify RED**

Run:

```powershell
npm.cmd run smoke:wiki-search-fusion
```

Expected: FAIL because `groupSemanticChunkRowsByDoc` is not exported.

- [ ] **Step 3: Add the dependency-free helper**

Add this function to `src/wikiSearchFusion.ts` above `rankWikiSearchCandidatesSemanticFirst()`:

```typescript
function groupSemanticChunkRowsByDoc(rows, limit) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docId = String(row?.doc_id || '').trim();
    if (!docId) continue;
    const existing = groups.get(docId) || { doc_id: docId, chunks: [], best: null };
    existing.chunks.push(row);
    if (!existing.best || Number(row.semantic_relevance || 0) > Number(existing.best.semantic_relevance || 0)) {
      existing.best = row;
    }
    groups.set(docId, existing);
  }
  return Array.from(groups.values())
    .map((group) => {
      const best = group.best || {};
      const bestRelevance = Number(best.semantic_relevance || 0);
      return {
        ...best,
        semantic_relevance: bestRelevance,
        semantic_best_chunk_relevance: bestRelevance,
        semantic_chunk_count: group.chunks.length,
        semantic_multi_hit_boost: 0
      };
    })
    .sort((a, b) =>
      Number(b.semantic_relevance || 0) - Number(a.semantic_relevance || 0) ||
      Number(a.semantic_rank || 0) - Number(b.semantic_rank || 0) ||
      binaryCompare(a.doc_id, b.doc_id)
    )
    .slice(0, Math.max(1, Math.min(100, Number(limit || 20))))
    .map((row, index) => ({ ...row, semantic_rank: index + 1 }));
}
```

Export it from the same module:

```typescript
module.exports = {
  DEFAULT_WIKI_FUSION_CONFIG,
  SEMANTIC_FIRST_CONFIG,
  reciprocalRankContribution,
  fuseWikiSearchCandidates,
  groupSemanticChunkRowsByDoc,
  rankWikiSearchCandidatesSemanticFirst
};
```

- [ ] **Step 4: Wire both production consumers to the helper**

Change the `src/wikiStore.ts` import to:

```typescript
const {
  groupSemanticChunkRowsByDoc,
  rankWikiSearchCandidatesSemanticFirst
} = require('./wikiSearchFusion');
```

Delete the local `groupSemanticChunkRowsByDoc()` implementation from `src/wikiStore.ts`. Do not change its two existing call sites: `searchWikiDocs()` and `relatedWikiDocs()` must resolve to the imported helper.

- [ ] **Step 5: Run focused GREEN verification sequentially**

Run each command separately:

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:wiki-query
npm.cmd run build:node
```

Expected: all commands exit 0. The pure smoke must confirm `repeated` stays below `single` and reports a zero multi-hit boost.

- [ ] **Step 6: Run the real-model validation gate**

Run:

```powershell
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-validation
```

Expected: `semantic-first-validation.json` reports `gates.passed: true`. Confirm all four checks are true without changing thresholds or ranker logic.

If validation fails, stop immediately. Do not commit the experiment, run the locked partition, tune another score, or remove any GTE file. Report the failed metric and retain the generated report for inspection.

- [ ] **Step 7: Inspect and commit the passing implementation**

Run:

```powershell
git diff --check
git status --short
git diff -- src/wikiSearchFusion.ts src/wikiStore.ts scripts/smoke-wiki-search-fusion.ts
```

Stage only the three experiment files and commit:

```powershell
git add -- src/wikiSearchFusion.ts src/wikiStore.ts scripts/smoke-wiki-search-fusion.ts
git commit -m "refactor(rag): rank documents by best semantic chunk"
```

Expected: the commit contains no model, configuration, vector schema, benchmark threshold, or generated report changes.

---

### Task 2: Run the unchanged locked quality and latency decision

**Files:**
- Read: `output/rag_eval/reranker-free-search/gte-baseline.json`
- Generated, not committed: `output/rag_eval/reranker-free-search/semantic-first-locked.json`

**Interfaces:**
- Consumes: the committed best-chunk helper through production `searchWikiDocs()` and the saved 100-case GTE baseline.
- Produces: a pass/fail decision for reranker removal; no tunable tuple and no source-code mutation.

- [ ] **Step 1: Run the locked real-model gate once**

Run:

```powershell
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
```

Expected: the command exits 0 only when locked overall quality, every full-suite slice regression, warm search p95, and ranking p95 all pass.

- [ ] **Step 2: Inspect the exact decision fields**

Run:

```powershell
node -e "const r=require('./output/rag_eval/reranker-free-search/semantic-first-locked.json'); console.log(JSON.stringify({passed:r.passed,selectedAlgorithm:r.selectedAlgorithm,locked:r.locked,latency:r.latency,latencyChecks:r.latencyChecks,slices:Object.fromEntries(Object.entries(r.fullSuite.sliceGates).map(([name,gate])=>[name,{passed:gate.passed,checks:gate.checks}]))},null,2))"
```

Expected for acceptance:

- `passed` is `true`.
- Locked Hit@5, nDCG@5, hard-negative pair accuracy, and hard-negative outrank checks are all `true`.
- Every full-suite slice has `passed: true` for Hit@5 and nDCG@5.
- `latencyChecks.warmSearchP95` and `latencyChecks.rankingP95` are both `true`.
- `selectedAlgorithm.tuning` remains `none` in the report.

If any locked check fails, stop. Keep the best-chunk experiment commit as measured evidence, leave GTE runtime and assets intact, and report the failed overall and slice metrics. Do not lower another gate without a new product decision.

- [ ] **Step 3: Re-run deterministic focused smokes after a passing locked gate**

Run each command separately:

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:rag-quality-gates
```

Expected: all exit 0.

- [ ] **Step 4: Verify repository state and hand off**

Run:

```powershell
git diff --check
git status --short --branch
git log -3 --oneline
```

Expected: no generated report is staged or tracked. If the locked gate passed, return to Task 5 onward in `docs/superpowers/plans/2026-08-10-reranker-free-search-fusion.md`; if it failed, stop before GTE deletion.
