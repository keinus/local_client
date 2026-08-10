# Semantic-First Search Experiment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Determine whether strict E5-first ordering can remove GTE without allowing same-term lexical hard negatives to degrade ranking quality.

**Architecture:** Add a pure tiered ranker beside the existing additive fusion function, evaluate it on validation candidates without committing the production Wiki-search replacement, and integrate it only if the unchanged validation gates pass. Semantic candidates preserve their E5 rank; lexical-only and graph-only documents are deterministic fallback tiers.

**Tech Stack:** TypeScript/CommonJS, Electron Node runner, SQLite FTS5, LanceDB, `intfloat/multilingual-e5-small` q8, executable smoke scripts.

## Global Constraints

- Work directly on the user-approved `main` checkout; do not create a worktree.
- Preserve the existing uncommitted Task 4 integration files until the validation decision is recorded; do not use `git reset`, `git checkout`, or `git restore`.
- Semantic retrieval is capped at 60 grouped documents and the metadata-only union at 100 documents.
- BM25, trigram, and graph ranks must never change the relative order of semantic-tier documents.
- Do not add query classification, exact-match exceptions, reserved lexical Top-5 slots, runtime weights, environment overrides, or administrator controls.
- Use fixed absolute hard-negative gates: pair accuracy at least 50% and outrank rate no more than 40%. Keep Hit@5, nDCG@5, and latency gates unchanged.
- Do not delete GTE code, configuration, UI, smoke scripts, or model assets unless validation and locked evaluation both pass.
- Every production behavior change follows RED-GREEN-REFACTOR; generated reports under `output/rag_eval/` are not committed.

## File map

- `src/wikiSearchFusion.ts` — owns the new dependency-free `rankWikiSearchCandidatesSemanticFirst()` tiered ordering function.
- `scripts/smoke-wiki-search-fusion.ts` — proves semantic preservation, fallback-tier ordering, score ordering, lexical collapse, and binary ties.
- `src/ragEval.ts` — owns reusable quality-gate arithmetic so benchmark decisions are independently testable.
- `scripts/smoke-rag-quality-gates.ts` — proves exact boundary and failure behavior for the unchanged gates.
- `scripts/benchmark-wiki-search-fusion.ts` — retrieves validation candidates once, evaluates semantic-first order, writes the decision report, and exits nonzero on a failed gate.
- `src/wikiStore.ts` — conditionally adopts the semantic-first ranker only after validation passes.
- `scripts/smoke-wiki-search-fusion-integration.ts` — verifies result fields, failure isolation, candidate cap, and semantic-order preservation at the Wiki-search boundary.
- `package.json` and `scripts/smoke-all.ts` — register focused smoke commands.

---

### Task 1: Pure semantic-first tiered ranker

**Files:**
- Modify: `src/wikiSearchFusion.ts`
- Modify: `scripts/smoke-wiki-search-fusion.ts`

**Interfaces:**
- Consumes: candidates with `id`, `path`, and `search_rank_details: { semantic?, bm25?, trigram?, graph? }`.
- Produces: `rankWikiSearchCandidatesSemanticFirst(candidates)`; returned copies contain `search_score`, `fusion_score`, and `search_fusion_details: { tier, semantic, lexical, graph }`.
- Retains temporarily: existing `fuseWikiSearchCandidates()` so the uncommitted integration remains buildable until the validation decision.

- [ ] **Step 1: Replace the smoke's additive-consensus expectation with a failing semantic-first contract**

Use this core fixture in `scripts/smoke-wiki-search-fusion.ts`:

```typescript
const { rankWikiSearchCandidatesSemanticFirst } = require('../src/wikiSearchFusion');
const { assert } = require('./wiki-smoke-utils');

const rows = rankWikiSearchCandidatesSemanticFirst([
  { id: 'semantic-2-lexical-1', path: 'wiki/b.md', search_rank_details: { semantic: 2, bm25: 1, trigram: 1 } },
  { id: 'semantic-1', path: 'wiki/a.md', search_rank_details: { semantic: 1 } },
  { id: 'lexical-only', path: 'wiki/c.md', search_rank_details: { bm25: 1, trigram: 7 } },
  { id: 'graph-only', path: 'wiki/d.md', search_rank_details: { graph: 1 } }
]);

assert(
  rows.map((row) => row.id).join(',') === 'semantic-1,semantic-2-lexical-1,lexical-only,graph-only',
  `semantic-first tier order changed: ${rows.map((row) => row.id)}`
);
assert(rows[1].search_fusion_details.tier === 'semantic', 'lexical evidence changed a semantic candidate tier');
assert(rows[2].search_fusion_details.lexical === 0.5 / 61, 'better lexical rank was not used once');
assert(rows[0].search_score > rows[1].search_score, 'semantic ranks are not monotonic');
assert(rows[1].search_score > rows[2].search_score, 'lexical-only candidate entered the semantic tier');
assert(rows[2].search_score > rows[3].search_score, 'graph-only candidate entered the lexical tier');
```

Add a two-row equal-semantic-rank assertion that expects `wiki/a.md,wiki/b.md`, independent of input order.

- [ ] **Step 2: Run the focused smoke and verify RED**

Run: `npm.cmd run smoke:wiki-search-fusion`

Expected: FAIL because `rankWikiSearchCandidatesSemanticFirst` is not exported.

- [ ] **Step 3: Implement the minimal pure ranker**

In `src/wikiSearchFusion.ts`, add fixed constants and positive-rank parsing:

```typescript
const SEMANTIC_FIRST_CONFIG = Object.freeze({
  rrfK: 60,
  semanticWeight: 1,
  lexicalFallbackWeight: 0.5,
  graphFallbackWeight: 0.1
});

function rankWikiSearchCandidatesSemanticFirst(candidates) {
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const ranks = { ...(candidate?.search_rank_details || {}) };
      const semantic = reciprocalRankContribution(ranks.semantic, 1, 60);
      const lexical = Math.max(
        reciprocalRankContribution(ranks.bm25, 0.5, 60),
        reciprocalRankContribution(ranks.trigram, 0.5, 60)
      );
      const graph = reciprocalRankContribution(ranks.graph, 0.1, 60);
      const tier = semantic > 0 ? 'semantic' : lexical > 0 ? 'lexical' : graph > 0 ? 'graph' : 'none';
      const score = tier === 'semantic' ? semantic : tier === 'lexical' ? lexical : tier === 'graph' ? graph : 0;
      return {
        ...candidate,
        search_rank_details: ranks,
        fusion_score: score,
        search_score: score,
        search_fusion_details: { tier, semantic, lexical, graph }
      };
    })
    .sort((left, right) =>
      Number(right.search_score || 0) - Number(left.search_score || 0) ||
      binaryCompare(left.path, right.path) ||
      binaryCompare(left.id, right.id)
    );
}
```

For semantic-tier debug details, retain the observed lexical and graph values but never add them to `score`.

- [ ] **Step 4: Run focused and node-build verification**

Run sequentially:

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run build:node
```

Expected: both exit 0. Do not run build commands in parallel because both touch `build/`.

- [ ] **Step 5: Commit the independently testable ranker**

```powershell
git add src/wikiSearchFusion.ts scripts/smoke-wiki-search-fusion.ts
git commit -m "feat(rag): add semantic-first candidate ordering"
```

### Task 2: Exact quality-gate arithmetic

**Files:**
- Modify: `src/ragEval.ts`
- Create: `scripts/smoke-rag-quality-gates.ts`

**Interfaces:**
- Consumes: actual and GTE baseline summaries with `hitAtKRate`, `ndcgAt5`, `hardNegativePairAccuracy`, and `hardNegativeOutrankRate`.
- Produces: `evaluateRagQualityGates(actual, baseline)` returning `{ passed, checks, thresholds }`.

- [ ] **Step 1: Write a boundary smoke before the evaluator**

Create `scripts/smoke-rag-quality-gates.ts`:

```typescript
/* eslint-disable no-console */
const { evaluateRagQualityGates } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

const baseline = {
  hitAtKRate: 0.75,
  ndcgAt5: 0.55,
  hardNegativePairAccuracy: 0.725,
  hardNegativeOutrankRate: 0.30
};
const boundary = evaluateRagQualityGates({
  hitAtKRate: 0.73,
  ndcgAt5: 0.5225,
  hardNegativePairAccuracy: 0.50,
  hardNegativeOutrankRate: 0.40
}, baseline);
assert(boundary.passed, `exact gate boundary failed: ${JSON.stringify(boundary)}`);

const hardNegativeFailure = evaluateRagQualityGates({
  hitAtKRate: 0.75,
  ndcgAt5: 0.55,
  hardNegativePairAccuracy: 0.499,
  hardNegativeOutrankRate: 0.30
}, baseline);
assert(!hardNegativeFailure.passed, '50% hard-negative gate was silently relaxed');
assert(hardNegativeFailure.checks.hardNegativePairAccuracy === false, 'wrong gate reported failure');

const outrankFailure = evaluateRagQualityGates({
  hitAtKRate: 0.75,
  ndcgAt5: 0.55,
  hardNegativePairAccuracy: 0.50,
  hardNegativeOutrankRate: 0.401
}, baseline);
assert(!outrankFailure.passed, '40% hard-negative outrank gate was silently relaxed');
assert(outrankFailure.checks.hardNegativeOutrankRate === false, 'wrong outrank gate reported failure');
console.log(JSON.stringify({ ok: true, boundary }));
```

- [ ] **Step 2: Build and verify RED without touching the pending suite registration**

Run:

```powershell
npm.cmd run build
node build/scripts/smoke-rag-quality-gates.js
```

Expected: FAIL because `evaluateRagQualityGates` is not exported.

- [ ] **Step 3: Implement and export exact gates**

Add to `src/ragEval.ts`:

```typescript
function evaluateRagQualityGates(actual: any = {}, baseline: any = {}) {
  const thresholds = {
    hitAtKRate: Number(baseline.hitAtKRate || 0) - 0.02,
    ndcgAt5: Number(baseline.ndcgAt5 || 0) * 0.95,
    hardNegativePairAccuracy: 0.50,
    hardNegativeOutrankRate: 0.40
  };
  const epsilon = 1e-12;
  const checks = {
    hitAt5: Number(actual.hitAtKRate || 0) + epsilon >= thresholds.hitAtKRate,
    ndcgAt5: Number(actual.ndcgAt5 || 0) + epsilon >= thresholds.ndcgAt5,
    hardNegativePairAccuracy: Number(actual.hardNegativePairAccuracy || 0) + epsilon >= thresholds.hardNegativePairAccuracy,
    hardNegativeOutrankRate: Number(actual.hardNegativeOutrankRate || 0) <= thresholds.hardNegativeOutrankRate + epsilon
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds };
}
```

- [ ] **Step 4: Verify evaluator compatibility**

Run sequentially:

```powershell
npm.cmd run build
node build/scripts/smoke-rag-quality-gates.js
npm.cmd run smoke:rag-eval-metrics
npm.cmd run smoke:rag-eval-suite
```

Expected: all exit 0.

- [ ] **Step 5: Commit gate arithmetic**

```powershell
git add src/ragEval.ts scripts/smoke-rag-quality-gates.ts
git commit -m "test(rag): lock semantic-first quality gates"
```

### Task 3: Validation-only semantic-first benchmark and decision

**Files:**
- Modify: `scripts/benchmark-wiki-search-fusion.ts`
- Generated, not committed: `output/rag_eval/reranker-free-search/semantic-first-validation.json`

**Interfaces:**
- Consumes: `rankWikiSearchCandidatesSemanticFirst()`, `evaluateRankedHits()`, `evaluateRagQualityGates()`, saved `gte-baseline.json`, and the existing debug candidate ranks from the uncommitted Wiki-search integration.
- Produces: a validation report containing the GTE baseline, semantic-first metrics, gate thresholds, per-slice diagnostics, and per-case rows.

- [ ] **Step 1: Replace grid selection with one fixed validation evaluation**

Keep `retrieveCasesOnce()` but replace `gridTuples()`, tuple comparison, and `runTune()` with:

```typescript
async function runSemanticFirstValidation(dataRoot, config, outputDir, baseline) {
  const validationCases = cases.filter((testCase) => testCase.partition === 'validation');
  const baselineRows = baseline.rows.filter((row) => row.partition === 'validation');
  const baselineSummary = summarizeRows(baselineRows);
  const retrieved = await retrieveCasesOnce(dataRoot, validationCases, config);
  const rows = retrieved.map(({ testCase, candidates, timings }) => {
    const hits = rankWikiSearchCandidatesSemanticFirst(candidates).slice(0, 10);
    const hitPaths = hits.slice(0, 5).map((row) => String(row.path || ''));
    return {
      id: testCase.id,
      slice: testCase.slice,
      partition: testCase.partition,
      hitAtK: (testCase.expectedPaths || []).some((pathValue) => hitPaths.includes(String(pathValue))),
      elapsedMs: Number(timings.total_ms || 0),
      ...evaluateRankedHits(hits, testCase, 5)
    };
  });
  const summary = summarizeRows(rows);
  const gates = evaluateRagQualityGates(summary, baselineSummary);
  const report = {
    system: 'semantic-first-validation',
    generatedAt: new Date().toISOString(),
    partition: 'validation',
    baseline: baselineSummary,
    summary,
    gates,
    slices: summarizeSlices(rows),
    rows
  };
  const reportPath = writeReport(outputDir, 'semantic-first-validation.json', report);
  console.log(JSON.stringify({ type: 'semantic_first_validation', reportPath, summary, gates }, null, 2));
  if (!gates.passed) throw new Error(`semantic_first_validation_gate_failed:${reportPath}`);
  return { reportPath, report };
}
```

Accept `--mode semantic-first-validation`. Keep `baseline` capture blocked so the pre-removal GTE report cannot be overwritten.

- [ ] **Step 2: Build and run the real validation evaluation**

Run:

```powershell
npm.cmd run build
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-validation
```

Expected based on the measured validation result: the harness writes a 20-case report and exits 0 because Hit@5 is 0.75, nDCG@5 is about 0.533, hard-negative pair accuracy is 0.625, and hard-negative outrank rate is exactly 0.40. The numeric epsilon must allow the 0.40 boundary.

- [ ] **Step 3: Inspect the generated decision evidence**

Run:

```powershell
node -e "const r=require('./output/rag_eval/reranker-free-search/semantic-first-validation.json'); console.log(JSON.stringify({system:r.system,count:r.rows.length,baseline:r.baseline,summary:r.summary,gates:r.gates,slices:r.slices},null,2))"
```

Expected: `system` is `semantic-first-validation`, row count is 20, and every gate includes its threshold and Boolean result.

- [ ] **Step 4: Commit the reproducible benchmark harness**

The quality-gate exit is an expected product decision, not a harness defect. If the report structure and metrics are complete, commit only the harness source:

```powershell
git add scripts/benchmark-wiki-search-fusion.ts
git commit -m "test(rag): evaluate semantic-first search quality"
```

- [ ] **Step 5: Enforce the stop branch**

If `gates.passed` is false:

- leave GTE runtime and assets intact;
- do not perform Tasks 4 or 5;
- do not commit the uncommitted `src/wikiStore.ts`, integration smoke, `package.json`, or `scripts/smoke-all.ts` changes that switch production search away from GTE;
- report which gates failed and ask for a new product decision.

If `gates.passed` is true, continue to Task 4 without changing the ranker or thresholds.

### Task 4: Conditional production Wiki-search integration

**Condition:** Execute only when Task 3 validation reports `gates.passed: true`.

**Files:**
- Modify: `src/wikiStore.ts`
- Modify: `scripts/smoke-wiki-search-fusion-integration.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: `rankWikiSearchCandidatesSemanticFirst()` and source-specific BM25, trigram, E5, and graph candidate ranks.
- Produces: hits ordered by semantic-first `search_score`; debug `semanticFirstCandidates`; timings `ranking_ms` and `hydrate_ms`; source-specific warnings.

- [ ] **Step 1: Change the existing integration smoke to the semantic-first debug contract before production edits**

The pure smoke in Task 1 owns cross-channel ordering arithmetic. At the integration boundary, replace additive-fusion timing and candidate names and retain these behavioral assertions:

```typescript
assert(result.hits.every((row) => row.rerank_score == null), 'search still emitted rerank_score');
assert(result.debug.candidateCounts.rerank == null, 'rerank candidate count remains');
assert(Number.isFinite(Number(result.debug.timings.ranking_ms)), 'semantic-first ranking timing missing');
assert(Number.isFinite(Number(result.debug.timings.hydrate_ms)), 'hydrate timing missing');
assert(result.debug.timings.rerank_ms == null, 'rerank timing remains');
assert(result.debug.semanticFirstCandidates.length <= 100, 'candidate cap changed');
```

Register both deferred commands in `package.json`:

```json
"smoke:rag-quality-gates": "npm run build && node build/scripts/smoke-rag-quality-gates.js",
"smoke:wiki-search-fusion-integration": "npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-wiki-search-fusion-integration.js"
```

Add `nodeScript('smoke-rag-quality-gates')` and `electronScript('smoke-wiki-search-fusion-integration')` once each in `scripts/smoke-all.ts`.

- [ ] **Step 2: Run the integration smoke and verify RED**

Run: `npm.cmd run smoke:wiki-search-fusion-integration`

Expected: FAIL because production debug still uses additive `fusionCandidates`/`fusion_ms` or because the semantic-order fixture is reordered.

- [ ] **Step 3: Switch the Wiki-search finalizer**

In `src/wikiStore.ts`:

- import `rankWikiSearchCandidatesSemanticFirst` instead of `fuseWikiSearchCandidates`;
- call it once after graph candidates are collected;
- cap the ranked metadata union at 100;
- hydrate only `rankedCandidates.slice(0, limit)`;
- expose body-free `semanticFirstCandidates` only under `debug: true`;
- rename the pure ordering timing to `ranking_ms`; and
- retain independent channel warnings and the BM25/trigram/graph failure isolation already covered by the integration smoke.

- [ ] **Step 4: Run focused regressions sequentially**

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:wiki-query
npm.cmd run build:node
```

Expected: all exit 0.

- [ ] **Step 5: Commit the production integration**

```powershell
git add src/wikiStore.ts scripts/smoke-wiki-search-fusion-integration.ts scripts/smoke-all.ts package.json
git commit -m "feat(rag): use semantic-first Wiki search"
```

### Task 5: Conditional locked evaluation and handoff

**Condition:** Execute only after Tasks 3 and 4 pass.

**Files:**
- Modify: `scripts/benchmark-wiki-search-fusion.ts`
- Generated, not committed: `output/rag_eval/reranker-free-search/semantic-first-locked.json`

**Interfaces:**
- Consumes: the unchanged semantic-first ranker and saved GTE baseline.
- Produces: locked-test overall gates, full-suite slice regression gates, warm search p50/p95, and ranking p95.

- [ ] **Step 1: Add locked mode without a new tuning path**

Add `--mode semantic-first-locked`. Evaluate all 100 cases once, label the 20 test cases as the locked overall scope, and label full-suite slice results as regression scopes. Use `evaluateRagQualityGates()` unchanged for the locked overall scope; use the Hit@5 and nDCG checks from its returned thresholds for each full-suite slice.

Collect 20 warm searches after one discarded warm-up. Compute percentile by sorting numeric samples and selecting index `Math.ceil(p * count) - 1`. Record `timings.total_ms` and `timings.ranking_ms` separately.

Use these helpers rather than introducing a statistics dependency:

```typescript
function percentile(values, fraction) {
  const sorted = [...values].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))];
}

async function collectWarmLatency(dataRoot, config, warmRuns) {
  const warmCase = cases.find((row) => row.partition === 'test');
  await searchWikiDocs(dataRoot, { query: warmCase.query, limit: 10, semanticLimit: 60, debug: true }, config);
  const totalMs = [];
  const rankingMs = [];
  for (let index = 0; index < warmRuns; index += 1) {
    const result = await searchWikiDocs(
      dataRoot,
      { query: warmCase.query, limit: 10, semanticLimit: 60, debug: true },
      config
    );
    totalMs.push(Number(result.debug.timings.total_ms || 0));
    rankingMs.push(Number(result.debug.timings.ranking_ms || 0));
  }
  return {
    runs: warmRuns,
    totalP50Ms: percentile(totalMs, 0.50),
    totalP95Ms: percentile(totalMs, 0.95),
    rankingP95Ms: percentile(rankingMs, 0.95)
  };
}
```

Set latency checks exactly as:

```typescript
const latencyChecks = {
  warmSearchP95: latency.totalP95Ms <= 200,
  rankingP95: latency.rankingP95Ms <= 1
};
```

- [ ] **Step 2: Run the locked real-model gate**

Run:

```powershell
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
```

Expected: report exists, selected algorithm contains no tunable tuple, and the command exits 0 only if quality and latency gates all pass.

- [ ] **Step 3: Verify deterministic order and focused smokes**

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:rag-quality-gates
```

Expected: all exit 0.

- [ ] **Step 4: Commit locked harness changes**

```powershell
git add scripts/benchmark-wiki-search-fusion.ts
git commit -m "test(rag): lock semantic-first search quality"
```

- [ ] **Step 5: Return to the broader removal plan only on success**

If locked quality and latency pass, resume Task 5 onward in `docs/superpowers/plans/2026-08-10-reranker-free-search-fusion.md` to migrate downstream fields and remove GTE assets. If any locked gate fails, keep GTE and stop before those deletion tasks.
