# Reranker-Free Search Fusion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the bundled GTE cross-encoder reranker and preserve Korean, English, and cross-lingual RAG retrieval quality with a deterministic three-channel rank fusion.

**Architecture:** BM25 and trigram collapse into one lexical channel, multilingual E5 remains the semantic channel, and link/tag expansion remains the graph channel. A pure `wikiSearchFusion` module computes one fixed reciprocal-rank score without query classification, while `wikiStore` owns candidate collection, final hydration, channel fallback, and high-resolution timings.

**Tech Stack:** Electron, TypeScript with CommonJS modules, SQLite FTS5, LanceDB, `intfloat/multilingual-e5-small`, Node `perf_hooks`, executable smoke scripts, Electron Builder.

## Global Constraints

- Do not add a cross-encoder, learned ranking model, query router, query translation, LLM rewrite, or HyDE call.
- Keep the bundled `intfloat/multilingual-e5-small` model, its 384-dimensional LanceDB index, and its existing query/document prefixes; do not require a vector reindex.
- Support Korean-to-Korean, English-to-English, Korean-to-English, and English-to-Korean retrieval.
- Collapse BM25 and trigram with `max`, not addition, so lexical evidence receives one channel vote.
- Keep semantic weight fixed at `1.00`; choose one global lexical weight from `0.70/0.80/0.85/0.90`, graph weight from `0.10/0.20/0.30`, and RRF K from `20/30/40/60` using only the validation partition.
- Remove manual substring boosts, `multiSourceBoost`, all `rerank*` runtime settings, all `rerank_*` response fields, and all GTE package assets.
- Do not automatically delete any user-controlled model cache.
- Cap semantic candidates at 60 and the fused union at 100 before hydrating only final Top-K documents.
- Accept only a locked result with Hit@5 no more than 2 percentage points below GTE, nDCG@5 no more than 5% relatively below GTE, relevant-over-hard-negative accuracy at least 95%, hard-negative outrank rate no more than 2 percentage points worse than GTE, warm p95 at most 200 ms, and fusion p95 at most 1 ms.
- Follow CommonJS, two-space indentation, single quotes, semicolons, existing smoke-script conventions, non-zero failure exit codes, and `SMOKE FAIL:` messages.

## File Map

**Create**

- `src/wikiSearchFusion.ts` — pure rank fusion, fixed production constants, contribution diagnostics, and deterministic sorting.
- `scripts/fixtures/rag-ranking-eval-cases.ts` — 100 labeled multilingual cases plus at least two lexical hard negatives per case.
- `scripts/smoke-rag-eval-metrics.ts` — exact metric arithmetic and slice aggregation coverage.
- `scripts/smoke-wiki-search-fusion.ts` — pure fusion and lexical-collapse coverage.
- `scripts/smoke-wiki-search-fusion-integration.ts` — Wiki search integration, fallback, score, and timing coverage.
- `scripts/benchmark-wiki-search-fusion.ts` — real-model baseline capture, grid selection, locked quality gates, and warm latency report.
- `scripts/smoke-search-fusion-bundled-assets.ts` — verifies E5 remains bundled and GTE/reranker assets are absent.

**Modify**

- `src/ragEval.ts` — graded relevance, nDCG, MRR, hard-negative, slice, and latency summaries.
- `src/wikiStore.ts` — collect channel ranks, call pure fusion, remove rerank execution/boosts, cap candidates, hydrate Top-K, and report accurate timings.
- `src/contextAssembler.ts` — use `score` only and remove `rerank_score` normalization.
- `src/workers/ragWorker.ts` — map `search_score` to `score` and expose fusion/hydration timings.
- `src/providerServer.ts` — remove reranker preload/log fields and consume final score.
- `src/citationAudit.ts` — replace rerank timing with fusion and hydration timing.
- `src/config.ts` — remove rerank defaults/validation and strip legacy keys on load/save.
- `main.ts` — remove GTE prewarm.
- `renderer/features/admin/config-form.ts`, `renderer/features/admin/events.ts`, `renderer/features/admin/settings-search.ts`, `renderer/features/admin/pages/retrieval.ts` — remove rerank controls and copy.
- `renderer/features/chat/rag.ts` — display fusion/hydration timing instead of rerank/merge timing.
- `scripts/electron-after-pack.ts` — retain E5 verification and remove GTE verification.
- `scripts/smoke-config.ts`, `scripts/smoke-citation-audit.ts`, `scripts/smoke-wiki-rag-worker.ts`, `scripts/smoke-renderer-admin.ts`, `scripts/smoke-admin-diagnostics-ui.ts`, `scripts/smoke-all.ts` — migrate assertions and register new smoke coverage.
- `package.json` — register evaluation/fusion commands and remove reranker commands.
- `README.md`, `manual.md`, `prd.md` — describe fixed fusion and remove reranker instructions.

**Delete**

- `src/wikiReranker.ts`
- `scripts/smoke-wiki-reranker-real.ts`
- `scripts/smoke-wiki-reranker-window.ts`
- `scripts/smoke-reranker-bundled-model.ts`
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/config.json`
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/tokenizer.json`
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/tokenizer_config.json`
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/special_tokens_map.json`
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/onnx/model_quantized.onnx`

---

### Task 1: Ranking metrics and hard-negative accounting

**Files:**
- Modify: `src/ragEval.ts:15-86`
- Create: `scripts/smoke-rag-eval-metrics.ts`
- Modify: `package.json:120-125`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: existing `evaluateRagSearchCase(dataRoot, testCase, config, options)` and hit rows with `path` and score fields.
- Produces: exported `evaluateRankedHits(hits, testCase, topK)` and report fields `mrrAt10`, `ndcgAt5`, `hardNegativePairAccuracy`, `hardNegativeOutrankRate`, `hardNegativeAt5Rate`, and `slices`.
- Test-case additions: `slice`, `relevanceByPath`, and `hardNegativePaths`; retain `expectedPaths` and `requiredIdentifiers` for existing callers.

- [ ] **Step 1: Write the exact metric smoke first**

Create `scripts/smoke-rag-eval-metrics.ts` with a ranked list whose expected arithmetic is independently calculable:

```typescript
/* eslint-disable no-console */
const { evaluateRankedHits } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

const metrics = evaluateRankedHits([
  { path: 'wiki/noise.md' },
  { path: 'wiki/direct.md' },
  { path: 'wiki/support.md' },
  { path: 'wiki/hard-negative.md' }
], {
  slice: 'ko-en',
  relevanceByPath: {
    'wiki/direct.md': 2,
    'wiki/support.md': 1,
    'wiki/noise.md': 0,
    'wiki/hard-negative.md': 0
  },
  hardNegativePaths: ['wiki/hard-negative.md']
}, 5);

const expectedDcg = 3 / Math.log2(3) + 1 / Math.log2(4);
const idealDcg = 3 / Math.log2(2) + 1 / Math.log2(3);
assert(Math.abs(metrics.mrrAt10 - 0.5) < 1e-9, `unexpected MRR ${metrics.mrrAt10}`);
assert(Math.abs(metrics.ndcgAt5 - expectedDcg / idealDcg) < 1e-9, `unexpected nDCG ${metrics.ndcgAt5}`);
assert(metrics.hardNegativePairAccuracy === 1, 'direct evidence should outrank the hard negative');
assert(metrics.hardNegativeOutrank === false, 'hard negative unexpectedly outranked direct evidence');
assert(metrics.hardNegativeAt5 === true, 'hard-negative Top-5 tracking changed');
console.log(JSON.stringify({ ok: true, metrics }));
```

- [ ] **Step 2: Register and run the metric smoke to verify RED**

Add `smoke:rag-eval-metrics` to `package.json` and `nodeScript('smoke-rag-eval-metrics')` to `scripts/smoke-all.ts`.

Run: `npm.cmd run smoke:rag-eval-metrics`

Expected: FAIL because `evaluateRankedHits` is not exported.

- [ ] **Step 3: Implement exact ranking metrics**

In `src/ragEval.ts`, implement these definitions:

```typescript
function dcgAtK(relevances, k) {
  return relevances.slice(0, k).reduce(
    (sum, relevance, index) => sum + ((2 ** Number(relevance || 0)) - 1) / Math.log2(index + 2),
    0
  );
}

function evaluateRankedHits(hits, testCase: any = {}, topK = 5) {
  const relevanceByPath = testCase.relevanceByPath || {};
  const paths = (Array.isArray(hits) ? hits : []).map((hit) => String(hit?.path || ''));
  const relevances = paths.map((path) => Number(relevanceByPath[path] || 0));
  const ideal = Object.values(relevanceByPath).map(Number).sort((a, b) => b - a);
  const firstRelevant = relevances.findIndex((value) => value > 0);
  const directRank = relevances.findIndex((value) => value >= 2);
  const hardNegativeRanks = (testCase.hardNegativePaths || [])
    .map((path) => paths.indexOf(String(path)));
  const pairWins = hardNegativeRanks.filter((rank) => directRank >= 0 && (rank < 0 || directRank < rank)).length;
  return {
    mrrAt10: firstRelevant >= 0 && firstRelevant < 10 ? 1 / (firstRelevant + 1) : 0,
    ndcgAt5: dcgAtK(ideal, topK) > 0 ? dcgAtK(relevances, topK) / dcgAtK(ideal, topK) : 1,
    hardNegativePairAccuracy: hardNegativeRanks.length ? pairWins / hardNegativeRanks.length : 1,
    hardNegativeOutrank: hardNegativeRanks.some((rank) => rank >= 0 && (directRank < 0 || rank < directRank)),
    hardNegativeAt5: hardNegativeRanks.some((rank) => rank >= 0 && rank < topK)
  };
}
```

Define hard-negative outrank rate as the fraction of cases where any tracked hard negative ranks before the first relevance-2 document. Define pairwise accuracy over every tracked direct-document/hard-negative pair; a hard negative absent from the evaluation depth counts as a direct-document win when the direct document is present. Retrieve at least 10 results per case even when reporting Hit@5 so MRR@10 and hard-negative comparisons see the same depth. Add per-slice sums and averages without changing legacy recall fields.

- [ ] **Step 4: Run metric and legacy evaluation smokes**

Run:

```powershell
npm.cmd run smoke:rag-eval-metrics
npm.cmd run smoke:rag-eval-suite
```

Expected: both exit 0; the existing two-case report remains compatible and the exact metric assertions pass.

- [ ] **Step 5: Commit the evaluator increment**

```powershell
git add src/ragEval.ts scripts/smoke-rag-eval-metrics.ts scripts/smoke-all.ts package.json
git commit -m "test(rag): add ranking and hard-negative metrics"
```

### Task 2: Multilingual evaluation corpus and pre-removal baselines

**Files:**
- Create: `scripts/fixtures/rag-ranking-eval-cases.ts`
- Create: `scripts/benchmark-wiki-search-fusion.ts`
- Modify: `package.json:180-187`
- Generated, not committed: `output/rag_eval/reranker-free-search/gte-baseline.json`
- Generated, not committed: `output/rag_eval/reranker-free-search/legacy-rrf-baseline.json`

**Interfaces:**
- Consumes: `defaultConfig()`, `initWiki()`, `createWikiDoc()`, `retryVectorSyncQueue()`, `installEmbeddingHost()`, `closeEmbeddingHost()`, and `evaluateRagSearchCases()`.
- Produces: `seedDocs`, `cases`, and `assertRankingFixture()` from the fixture; baseline reports with `system`, `config`, `summary`, `slices`, and per-case rows.

- [ ] **Step 1: Create the fixture schema and validation guard**

Start `scripts/fixtures/rag-ranking-eval-cases.ts` with explicit slice counts and a guard that prevents an incomplete corpus from running:

```typescript
const REQUIRED_SLICE_COUNTS = Object.freeze({
  'ko-ko': 30,
  'en-en': 20,
  'ko-en': 20,
  'en-ko': 20,
  exact: 10
});
const REQUIRED_PARTITION_SLICE_COUNTS = Object.freeze({
  development: { 'ko-ko': 18, 'en-en': 12, 'ko-en': 12, 'en-ko': 12, exact: 6 },
  validation: { 'ko-ko': 6, 'en-en': 4, 'ko-en': 4, 'en-ko': 4, exact: 2 },
  test: { 'ko-ko': 6, 'en-en': 4, 'ko-en': 4, 'en-ko': 4, exact: 2 }
});

function assertRankingFixture(seedDocs, cases) {
  const counts = cases.reduce((out, row) => {
    out[row.slice] = Number(out[row.slice] || 0) + 1;
    return out;
  }, {});
  for (const [slice, expected] of Object.entries(REQUIRED_SLICE_COUNTS)) {
    if (Number(counts[slice] || 0) !== expected) throw new Error(`ranking_fixture_slice_count:${slice}:${counts[slice] || 0}:${expected}`);
  }
  for (const row of cases) {
    if (!new Set(['development', 'validation', 'test']).has(row.partition)) throw new Error(`ranking_fixture_partition_invalid:${row.id}:${row.partition}`);
    if (!row.relevanceByPath || Math.max(...Object.values(row.relevanceByPath).map(Number)) < 2) throw new Error(`ranking_fixture_direct_missing:${row.id}`);
    if (!Array.isArray(row.hardNegativePaths) || row.hardNegativePaths.length < 2) throw new Error(`ranking_fixture_hard_negatives_missing:${row.id}`);
    for (const path of row.hardNegativePaths) {
      if (Number(row.relevanceByPath[path] || 0) !== 0) throw new Error(`ranking_fixture_hard_negative_relevant:${row.id}:${path}`);
    }
  }
  if (cases.length !== 100) throw new Error(`ranking_fixture_case_count:${cases.length}:100`);
  const partitionCounts = cases.reduce((out, row) => {
    out[row.partition] = Number(out[row.partition] || 0) + 1;
    return out;
  }, {});
  if (partitionCounts.development !== 60 || partitionCounts.validation !== 20 || partitionCounts.test !== 20) {
    throw new Error(`ranking_fixture_partition_counts:${JSON.stringify(partitionCounts)}`);
  }
  for (const [partition, requiredSlices] of Object.entries(REQUIRED_PARTITION_SLICE_COUNTS)) {
    for (const [slice, expected] of Object.entries(requiredSlices)) {
      const actual = cases.filter((row) => row.partition === partition && row.slice === slice).length;
      if (actual !== expected) throw new Error(`ranking_fixture_partition_slice:${partition}:${slice}:${actual}:${expected}`);
    }
  }
  const docPaths = new Set(seedDocs.map((row) => String(row.path || '')));
  const hardNegativePaths = new Set(cases.flatMap((row) => row.hardNegativePaths));
  if (hardNegativePaths.size < 200) throw new Error(`ranking_fixture_unique_hard_negatives:${hardNegativePaths.size}:200`);
  for (const row of cases) {
    for (const path of Object.keys(row.relevanceByPath)) {
      if (!docPaths.has(path)) throw new Error(`ranking_fixture_document_missing:${row.id}:${path}`);
    }
  }
}
```

- [ ] **Step 2: Curate the five slices with lexical hard negatives**

Add static, non-sensitive technical documents and cases. Every case must name one relevance-2 path, zero or more relevance-1 paths, and at least two relevance-0 hard negatives. Assign the exact partition/slice counts enforced above. Use at least 200 unique hard-negative paths, distinct facts rather than unique marker-only retrieval, and negation/near-identifier pairs such as:

```typescript
{
  id: 'ko-en-disable-tls-renewal',
  slice: 'ko-en',
  partition: 'validation',
  query: 'TLS 인증서 자동 갱신을 중단하는 방법',
  relevanceByPath: {
    'wiki/en/tls-disable-renewal.md': 2,
    'wiki/en/tls-renewal-monitoring.md': 1,
    'wiki/en/tls-enable-renewal.md': 0,
    'wiki/en/tls-session-timeout.md': 0
  },
  hardNegativePaths: [
    'wiki/en/tls-enable-renewal.md',
    'wiki/en/tls-session-timeout.md'
  ]
}
```

Exact cases must pair identifiers such as `CVE-2024-1234` and `CVE-2024-1235`. Negation cases must reuse the central nouns and verbs while reversing the action. Call `assertRankingFixture(seedDocs, cases)` at module load.

- [ ] **Step 3: Write the baseline harness**

Create `scripts/benchmark-wiki-search-fusion.ts` so its baseline mode:

1. creates an isolated temporary data root;
2. installs the real embedding host;
3. initializes Wiki and inserts all fixture documents;
4. drains every queued vector with `retryVectorSyncQueue`;
5. evaluates current default GTE behavior;
6. evaluates legacy pre-reranker ordering with `rerankScoreWeight: 0`; and
7. writes both reports under `output/rag_eval/reranker-free-search/`.

Use a `finally` block to close the embedding host and vector DB handles. Do not delete a caller-supplied data root. Add `benchmark:wiki-search-fusion` to `package.json`:

```json
"benchmark:wiki-search-fusion": "npm run build && node build/scripts/run-electron-node.js build/scripts/benchmark-wiki-search-fusion.js"
```

- [ ] **Step 4: Validate the fixture and capture both baselines before behavior changes**

Run:

```powershell
npm.cmd run build
npm.cmd run benchmark:wiki-search-fusion -- --mode baseline
```

Expected: both JSON reports exist, contain 100 cases, contain all five slices, report hard-negative metrics, and identify the GTE report as `gte-q8` and the weight-zero report as `legacy-rrf`.

- [ ] **Step 5: Commit fixtures and harness, not generated reports**

```powershell
git add scripts/fixtures/rag-ranking-eval-cases.ts scripts/benchmark-wiki-search-fusion.ts package.json
git commit -m "test(rag): add multilingual fusion benchmark"
```

### Task 3: Pure three-channel fusion

**Files:**
- Create: `src/wikiSearchFusion.ts`
- Create: `scripts/smoke-wiki-search-fusion.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`

**Interfaces:**
- Consumes: candidate objects with `id`, `path`, `search_rank_details`, and `search_sources`.
- Produces: `DEFAULT_WIKI_FUSION_CONFIG`, `reciprocalRankContribution(rank, weight, rrfK)`, and `fuseWikiSearchCandidates(candidates, config)`.
- Fused rows add `fusion_score`, `search_score`, and `search_fusion_details: { semantic, lexical, graph }`.

- [ ] **Step 1: Write fusion arithmetic and tie-break tests**

Create `scripts/smoke-wiki-search-fusion.ts` with candidates that prove lexical collapse and cross-channel addition:

```typescript
/* eslint-disable no-console */
const { fuseWikiSearchCandidates } = require('../src/wikiSearchFusion');
const { assert } = require('./wiki-smoke-utils');

const config = { rrfK: 60, semanticWeight: 1, lexicalWeight: 0.85, graphWeight: 0.2 };
const rows = fuseWikiSearchCandidates([
  { id: 'semantic', path: 'wiki/z.md', search_rank_details: { semantic: 1 } },
  { id: 'lexical', path: 'wiki/y.md', search_rank_details: { bm25: 1, trigram: 1 } },
  { id: 'consensus', path: 'wiki/x.md', search_rank_details: { semantic: 2, bm25: 2, trigram: 8 } }
], config);

const lexical = rows.find((row) => row.id === 'lexical');
assert(rows[0].id === 'consensus', `consensus candidate did not win: ${rows.map((row) => row.id)}`);
assert(Math.abs(lexical.search_fusion_details.lexical - 0.85 / 61) < 1e-12, 'BM25 and trigram were double-counted');
assert(lexical.search_fusion_details.semantic === 0, 'missing semantic channel contributed a score');

const tied = fuseWikiSearchCandidates([
  { id: 'b', path: 'wiki/b.md', search_rank_details: { semantic: 1 } },
  { id: 'a', path: 'wiki/a.md', search_rank_details: { semantic: 1 } }
], config);
assert(tied.map((row) => row.path).join(',') === 'wiki/a.md,wiki/b.md', 'path tie-break is not deterministic');
console.log(JSON.stringify({ ok: true }));
```

- [ ] **Step 2: Register and run the fusion smoke to verify RED**

Run: `npm.cmd run smoke:wiki-search-fusion`

Expected: FAIL because `src/wikiSearchFusion.ts` does not exist.

- [ ] **Step 3: Implement the pure module**

Implement positive-rank parsing, `1 / (K + rank)`, lexical `max`, fixed channel addition, immutable row copies, and binary path tie-breaking. Start production constants at the design's center point until validation selects the final tuple:

```typescript
const DEFAULT_WIKI_FUSION_CONFIG = Object.freeze({
  rrfK: 60,
  semanticWeight: 1,
  lexicalWeight: 0.85,
  graphWeight: 0.2
});
```

Do not inspect query text, raw BM25 scores, cosine scores, titles, tags, or paths except for final tie-breaking.

- [ ] **Step 4: Run fusion and build checks**

Run:

```powershell
npm.cmd run smoke:wiki-search-fusion
npm.cmd run build:node
```

Expected: both commands exit 0.

- [ ] **Step 5: Commit the isolated fusion unit**

```powershell
git add src/wikiSearchFusion.ts scripts/smoke-wiki-search-fusion.ts scripts/smoke-all.ts package.json
git commit -m "feat(rag): add deterministic search fusion"
```

### Task 4: Production Wiki search integration and global weight selection

**Files:**
- Modify: `src/wikiStore.ts:1-23,7590-7855`
- Create: `scripts/smoke-wiki-search-fusion-integration.ts`
- Modify: `scripts/benchmark-wiki-search-fusion.ts`
- Modify: `package.json`
- Modify: `scripts/smoke-all.ts`
- Modify after validation: `src/wikiSearchFusion.ts`

**Interfaces:**
- Consumes: `fuseWikiSearchCandidates()` from Task 3 and existing BM25, trigram, E5, and graph candidate lists.
- Produces: `searchWikiDocs()` hits ordered by `search_score`, debug `fusionCandidates`, candidate count `fusion`, and timings `fusion_ms` and `hydrate_ms`.
- The benchmark consumes `debug.fusionCandidates` and calls the pure module with every grid tuple without rerunning retrieval.

- [ ] **Step 1: Write an integration smoke that forbids reranking and manual boosts**

Create a small Wiki fixture with a BM25+trigram duplicate, a lexical-only document, and a graph-linked document. Assert:

```typescript
assert(result.hits.every((row) => row.rerank_score == null), 'search still emitted rerank_score');
assert(result.hits.every((row) => Number.isFinite(Number(row.search_score))), 'fusion search score missing');
assert(result.debug.candidateCounts.rerank == null, 'rerank candidate count remains');
assert(Number.isFinite(Number(result.debug.timings.fusion_ms)), 'fusion timing missing');
assert(Number.isFinite(Number(result.debug.timings.hydrate_ms)), 'hydrate timing missing');
assert(result.debug.timings.rerank_ms == null, 'rerank timing remains');
assert(result.debug.timings.merge_ms == null, 'misleading merge timing remains');
assert(result.debug.fusionCandidates.length <= 100, 'fused union cap changed');
```

Run a second search with semantic support unavailable and assert that lexical results still return with a `semantic_unavailable` diagnostic. In isolated temporary databases, remove one lexical FTS table at a time and assert that BM25-only and trigram-only fallback still return results. Inject a graph-search failure and assert that semantic+lexical results remain available.

- [ ] **Step 2: Run the integration smoke to verify RED**

Run: `npm.cmd run smoke:wiki-search-fusion-integration`

Expected: FAIL because `searchWikiDocs()` still invokes GTE and reports rerank/merge fields.

- [ ] **Step 3: Replace in-function RRF and GTE execution**

In `src/wikiStore.ts`:

- replace the `wikiReranker` import with `fuseWikiSearchCandidates`;
- make `addCandidate()` collect ranks, sources, raw debug scores, and semantic metadata without adding `search_rrf_score`;
- isolate BM25 and trigram query failures inside `searchWikiDocsInDbDetailed()` so either list can supply the lexical channel when the other FTS table fails;
- catch graph expansion failure separately and record a graph warning without discarding semantic or lexical candidates;
- remove `wikiDocSearchBoost()`, `multiSourceBoost`, `rerankWikiDocs()`, and `isWikiRerankEnabled()` calls;
- call fusion after graph collection;
- cap fused candidates at 100;
- hydrate only `hits.slice(0, limit)`;
- use `performance.now()` from `node:perf_hooks` around fusion and hydration separately; and
- expose body-free `fusionCandidates` only when `input.debug === true`.

Do not catch fusion errors as semantic errors. A fusion invariant failure is a search error; source-specific E5 and graph failures retain their existing channel fallback.

- [ ] **Step 4: Add deterministic grid selection to the benchmark**

For each validation case, retrieve debug candidates once, evaluate all 48 tuples with `fuseWikiSearchCandidates`, and select by this exact order:

1. discard tuples that fail validation Hit@5, nDCG@5, or hard-negative gates against the saved GTE baseline;
2. highest validation nDCG@5;
3. highest validation Hit@5;
4. highest hard-negative pair accuracy;
5. lowest hard-negative outrank rate; and
6. lexicographic tuple order `(lexicalWeight, graphWeight, rrfK)` for a deterministic tie.

Print the selected tuple and write it into the generated evaluation report. Update `DEFAULT_WIKI_FUSION_CONFIG` to that exact tuple, then rerun without exposing any runtime setting or environment override.

- [ ] **Step 5: Run focused integration, validation selection, and locked evaluation**

Run:

```powershell
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:wiki-search-fusion
npm.cmd run benchmark:wiki-search-fusion -- --mode tune
npm.cmd run benchmark:wiki-search-fusion -- --mode locked
```

Expected: integration smokes pass; tune mode reports one tuple selected only from validation cases; locked mode reports overall and full-suite slice metrics without changing the tuple. If no tuple passes, stop implementation and return to design rather than continuing deletion.

- [ ] **Step 6: Commit production fusion with the selected constants**

```powershell
git add src/wikiStore.ts src/wikiSearchFusion.ts scripts/smoke-wiki-search-fusion-integration.ts scripts/benchmark-wiki-search-fusion.ts scripts/smoke-all.ts package.json
git commit -m "feat(rag): replace reranking with hybrid fusion"
```

### Task 5: Downstream score and timing field migration

**Files:**
- Modify: `src/contextAssembler.ts:139-180`
- Modify: `src/workers/ragWorker.ts:19-94,416-425`
- Modify: `src/providerServer.ts:182-235`
- Modify: `src/citationAudit.ts:102-117`
- Modify: `renderer/features/chat/rag.ts:95-135,370-440`
- Modify: `scripts/smoke-context.ts`
- Modify: `scripts/smoke-wiki-rag-worker.ts:120-140`
- Modify: `scripts/smoke-citation-audit.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`

**Interfaces:**
- Consumes: Wiki rows with `search_score` and search timings `fusion_ms`/`hydrate_ms`.
- Produces: context hits with `score` only and RAG trace fields `search_fusion_ms`/`search_hydrate_ms`.

- [ ] **Step 1: Change downstream smoke expectations first**

Update focused tests to require:

```typescript
assert(!Object.prototype.hasOwnProperty.call(docHit, 'rerank_score'), 'obsolete rerank score remains');
assert(Number.isFinite(Number(docHit.score)), 'final score missing');
assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_fusion_ms'), 'fusion timing missing');
assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_hydrate_ms'), 'hydrate timing missing');
assert(!Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_rerank_ms'), 'rerank timing remains');
```

Change citation audit expectations from `rerankMs` to `fusionMs` and `hydrateMs`, and change renderer text assertions from `Rerank` to `Fusion` and `Hydrate`.

- [ ] **Step 2: Run focused smokes to verify RED**

Run:

```powershell
npm.cmd run smoke:context
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:citation-audit
npm.cmd run smoke:knowledge-wiki-ui
```

Expected: failures identify remaining `rerank_score` and timing fields.

- [ ] **Step 3: Migrate every downstream consumer in one pass**

- `contextAssembler.finalScore()` reads `hit.score` only and normalized hits do not copy `rerank_score`.
- `wikiDocToDocHit()` assigns `score` from `row.search_score`; external hit merging assigns `score` only.
- provider logs use `top.score` and log `fusion_ms`/`hydrate_ms`.
- citation audit returns `bm25Ms`, `semanticMs`, `fusionMs`, and `hydrateMs` when present.
- renderer timing summaries display `Fusion` and `Hydrate` and stop probing rerank/merge keys.

- [ ] **Step 4: Run focused and renderer regression smokes**

Run:

```powershell
npm.cmd run smoke:context
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:citation-audit
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:renderer-chat
```

Expected: all commands exit 0 and no serialized RAG trace contains a rerank field.

- [ ] **Step 5: Commit the field migration**

```powershell
git add src/contextAssembler.ts src/workers/ragWorker.ts src/providerServer.ts src/citationAudit.ts renderer/features/chat/rag.ts scripts/smoke-context.ts scripts/smoke-wiki-rag-worker.ts scripts/smoke-citation-audit.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "refactor(rag): expose fusion scores and timings"
```

### Task 6: Legacy configuration migration and Admin cleanup

**Files:**
- Modify: `src/config.ts:13-39,62-103,112-190,460-483`
- Modify: `renderer/features/admin/config-form.ts:220-240,320-340`
- Modify: `renderer/features/admin/events.ts:360-385`
- Modify: `renderer/features/admin/settings-search.ts:28-42`
- Modify: `renderer/features/admin/pages/retrieval.ts:93-145`
- Modify: `scripts/smoke-config.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- Consumes: persisted configurations that may contain any of the ten historical rerank keys.
- Produces: normalized/saved Wiki configuration without those keys and Admin UI without fusion tuning controls.

- [ ] **Step 1: Make config and Admin tests require deletion semantics**

In `scripts/smoke-config.ts`, seed all historical keys and assert none survive normalization or secret-stripped persistence:

```typescript
const legacyKeys = [
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
];
for (const key of legacyKeys) assert(!Object.prototype.hasOwnProperty.call(migrated.wiki, key), `legacy key survived: ${key}`);
```

Change renderer tests to assert that no `adminWikiRerank*` ID or settings-search entry exists and that retrieval copy mentions embedding and fusion, not reranking.

- [ ] **Step 2: Run config and Admin smokes to verify RED**

Run:

```powershell
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: failures identify rerank defaults, validators, controls, bindings, and search metadata.

- [ ] **Step 3: Strip legacy keys and remove validation/defaults**

Replace `migrateAlwaysOnRerank()` with one helper used both after merge and before persistence:

```typescript
const LEGACY_WIKI_RERANK_KEYS = Object.freeze([
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
]);

function stripLegacyWikiRerankKeys(config) {
  const wiki = config?.wiki;
  if (!wiki || typeof wiki !== 'object') return config;
  for (const key of LEGACY_WIKI_RERANK_KEYS) delete wiki[key];
  return config;
}
```

Remove `DEFAULT_RERANK_MODEL`, default fields, and all rerank validation. Do not add fusion weights to persisted config. Change the new default semantic candidate limit from 20 to 60; when legacy rerank keys prove this is a pre-fusion configuration, migrate `semanticLimit` to at least 60 before stripping those keys so upgraded installations use the evaluated candidate depth.

- [ ] **Step 4: Remove Admin controls and bindings**

Delete load/save/event/search bindings for every `adminWikiRerank*` control. Remove the five advanced rows and change the retrieval description to refer to embedding and fixed hybrid fusion. Keep embedding timeout and existing unrelated advanced options.

- [ ] **Step 5: Run config, Admin, and architecture smokes**

Run:

```powershell
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
```

Expected: all commands exit 0 and legacy configs load without an invalid-config error.

- [ ] **Step 6: Commit configuration and UI cleanup**

```powershell
git add src/config.ts renderer/features/admin/config-form.ts renderer/features/admin/events.ts renderer/features/admin/settings-search.ts renderer/features/admin/pages/retrieval.ts scripts/smoke-config.ts scripts/smoke-renderer-admin.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "refactor(config): remove reranker settings"
```

### Task 7: Delete GTE runtime, tests, and package assets

**Files:**
- Create: `scripts/smoke-search-fusion-bundled-assets.ts`
- Modify: `main.ts:14-23,700-716`
- Modify: `src/providerServer.ts:46-54`
- Modify: `scripts/benchmark-wiki-search-fusion.ts`
- Modify: `scripts/electron-after-pack.ts:133-178,235-245`
- Modify: `package.json:153-166`
- Modify: `scripts/smoke-all.ts:111-123`
- Delete: `src/wikiReranker.ts`
- Delete: `scripts/smoke-wiki-reranker-real.ts`
- Delete: `scripts/smoke-wiki-reranker-window.ts`
- Delete: `scripts/smoke-reranker-bundled-model.ts`
- Delete: the five tracked files under `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/`

**Interfaces:**
- Consumes: production fusion and migrated consumers from Tasks 3-6.
- Produces: startup and packaged output with E5 only and no GTE runtime/model dependency.

- [ ] **Step 1: Write the absence smoke before deleting assets**

Create `scripts/smoke-search-fusion-bundled-assets.ts` to read source/package files and inspect the resource tree:

```typescript
assert(fs.existsSync(path.join(repoRoot, 'src', 'wikiSearchFusion.ts')), 'fusion module missing');
assert(!fs.existsSync(path.join(repoRoot, 'src', 'wikiReranker.ts')), 'reranker runtime remains');
assert(!fs.existsSync(path.join(repoRoot, 'resources', 'models', 'transformers', 'onnx-community', 'gte-multilingual-reranker-base')), 'GTE assets remain');
assert(afterPackText.includes('verifyE5EmbeddingModel'), 'E5 package verification missing');
assert(!afterPackText.includes('verifyGteRerankerModel'), 'GTE package verification remains');
assert(!mainText.includes('scheduleWikiRerankerPrewarm'), 'startup prewarm remains');
```

- [ ] **Step 2: Register the absence smoke and verify RED**

Replace the three reranker npm scripts and two `smoke-all` entries with `smoke:search-fusion-bundled-assets`.

Run: `npm.cmd run smoke:search-fusion-bundled-assets`

Expected: FAIL because the runtime and model assets still exist.

- [ ] **Step 3: Remove runtime references and package verification**

- remove the `wikiReranker` import and scheduled prewarm from `main.ts`;
- remove `./wikiReranker` from provider preload modules;
- remove the benchmark's live `--mode baseline` branch and every `rerankScoreWeight` reference, while retaining comparison against the already captured baseline report paths;
- delete `verifyGteRerankerModel()` and its after-pack invocation;
- keep `verifyE5EmbeddingModel()` and ONNX Runtime pruning because E5 still uses them; and
- delete reranker-only scripts and their package commands.

- [ ] **Step 4: Delete the exact tracked runtime and model files**

First verify that every target resolves under the repository, then remove only these paths:

```powershell
git rm -- src/wikiReranker.ts scripts/smoke-wiki-reranker-real.ts scripts/smoke-wiki-reranker-window.ts scripts/smoke-reranker-bundled-model.ts
git rm -r -- resources/models/transformers/onnx-community/gte-multilingual-reranker-base
```

Do not enumerate or remove any path under the application data root or Hugging Face cache.

- [ ] **Step 5: Run absence, build, startup, and packaging checks**

Run:

```powershell
npm.cmd run smoke:search-fusion-bundled-assets
npm.cmd run build
npm.cmd run smoke:sqlite-lifecycle
node build/scripts/electron-builder-with-native-restore.js --win --dir
```

Expected: all commands exit 0; `dist/win-unpacked/resources/models/transformers/intfloat/multilingual-e5-small` exists; no `gte-multilingual-reranker-base` directory exists anywhere under `dist/win-unpacked/resources`.

- [ ] **Step 6: Commit runtime and asset deletion**

```powershell
git add main.ts src/providerServer.ts scripts/benchmark-wiki-search-fusion.ts scripts/electron-after-pack.ts scripts/smoke-search-fusion-bundled-assets.ts scripts/smoke-all.ts package.json
git commit -m "refactor(rag): remove GTE reranker runtime"
```

### Task 8: Documentation, locked quality gate, and full regression

**Files:**
- Modify: `README.md:204-227,440-445,619-623`
- Modify: `manual.md:410-465,550-565,1015-1052`
- Modify: `prd.md:40-45,185-195,280-290,340-370`
- Verify: all implementation, fixture, smoke, and package files from Tasks 1-7.

**Interfaces:**
- Consumes: the selected production fusion constants and saved GTE baseline.
- Produces: user-facing fixed-fusion documentation and final evidence that quality, latency, packaging, and regression gates pass.

- [ ] **Step 1: Change documentation to the final pipeline**

Document this exact order:

```text
BM25 + trigram -> one lexical channel
multilingual E5 -> semantic channel
links/tags -> graph channel
fixed reciprocal-rank fusion -> Top-K hydration -> citation context
```

Remove instructions for rerank candidates, batch size, max tokens, timeout, score weight, GTE model files, reranker prewarm, and reranker troubleshooting. State that old `rerank*` config keys are ignored and removed on the next save. Describe `fusion_ms` and `hydrate_ms` diagnostics and the 100-case multilingual quality gate.

- [ ] **Step 2: Run a focused forbidden-reference scan**

Run:

```powershell
rg -n -S "wikiReranker|gte-multilingual-reranker-base|rerank_score|rerank_ms|adminWikiRerank|scheduleWikiReranker|verifyGteReranker" main.ts src renderer scripts package.json README.md manual.md prd.md
```

Expected: no matches. The legacy configuration migration may retain camelCase key names such as `rerankScoreWeight`, and the generic upstream model-name classifier may retain the standalone token `rerank`; neither is matched by this runtime-removal scan.

- [ ] **Step 3: Run the locked real-model quality and latency gate**

Run:

```powershell
npm.cmd run benchmark:wiki-search-fusion -- --mode locked --warm-runs 20
```

Expected: the report confirms all global constraints, every full-suite language slice passes Hit@5/nDCG@5 regression gates, hard-negative pair accuracy is at least 95%, hard-negative outrank regression is within 2 percentage points, warm p95 is at most 200 ms, and fusion p95 is at most 1 ms.

- [ ] **Step 4: Run targeted retrieval and renderer regression**

Run:

```powershell
npm.cmd run smoke:rag-eval-metrics
npm.cmd run smoke:rag-eval-suite
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:wiki-query
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:context
npm.cmd run smoke:citation-audit
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:search-fusion-bundled-assets
```

Expected: every command exits 0.

- [ ] **Step 5: Run the full repository gate and inspect the patch**

Run:

```powershell
npm.cmd run smoke:all
git diff --check
git status --short
```

Expected: the full smoke suite exits 0, there are no whitespace errors, and only planned implementation/test/documentation changes remain.

- [ ] **Step 6: Commit documentation and final verification changes**

```powershell
git add README.md manual.md prd.md
git commit -m "docs: describe reranker-free search fusion"
```

Record the locked report path, selected tuple, Hit@5, nDCG@5, hard-negative metrics, warm p50/p95, fusion p95, full smoke result, package result, and removed asset size in the implementation handoff.
