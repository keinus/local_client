# Accepted-Quality Reranker Removal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the current E5 semantic-first pipeline the permanent Wiki search path, lock its explicitly accepted quality floor, and remove all bundled GTE reranker runtime, configuration, UI, tests, and model assets.

**Architecture:** Replace the ignored local GTE report dependency with a version-controlled semantic-first acceptance fixture, then migrate every downstream consumer to final score and semantic-ranking timing fields. Strip historical reranker configuration during normalization, remove its UI and runtime, delete only the tracked GTE model directory, and finish with real-model, full-smoke, and Windows package verification.

**Tech Stack:** TypeScript/CommonJS, Electron, Transformers.js, ONNX Runtime, SQLite FTS5, LanceDB, `intfloat/multilingual-e5-small` q8, executable smoke scripts, electron-builder.

## Global Constraints

- Work directly on the user-approved `main` checkout; do not create a worktree.
- Preserve unrelated user changes and inspect `git status --short --branch` before every commit.
- Keep the current semantic-first algorithm, E5 model, q8 dtype, 384 dimensions, vector schema, chunking, semantic threshold, semantic cap of 60, and union cap of 100 unchanged.
- Keep BM25/trigram-only and graph-only fallback tiers unchanged; do not introduce fixed additive fusion, query rules, weights, or controls.
- Lock accepted test floors exactly: Hit@5 `0.70`, nDCG@5 `0.4876322040467079`, hard-negative pair accuracy `0.50`, and hard-negative outrank maximum `0.40`.
- Lock validation floors exactly: Hit@5 `0.75`, nDCG@5 `0.5331530121845518`, hard-negative pair accuracy `0.50`, and hard-negative outrank maximum `0.40`.
- Lock full-suite slice Hit@5/nDCG floors exactly as specified in `docs/superpowers/specs/2026-08-11-accepted-quality-reranker-removal-design.md`.
- Compare quality boundaries with epsilon `1e-12` and no additional percentage tolerance.
- Keep warm search p95 at most `200 ms` and semantic-first ranking p95 at most `1 ms`.
- Preserve historical GTE numbers for report context only; they must not decide pass/fail or require a generated GTE report.
- Historical reranker key names may remain only in configuration migration code and its tests.
- Do not delete anything from application data directories, Hugging Face caches, or any path outside the exact tracked repository GTE directory.
- Generated `build/`, `dist/`, and `output/` artifacts must not be committed.
- Every behavior change follows RED-GREEN-REFACTOR.

## File Map

**Create**

- `scripts/fixtures/rag-semantic-first-accepted-baseline.ts` — version-controlled validation, locked, slice, latency, and informational GTE values.
- `scripts/smoke-search-semantic-first-bundled-assets.ts` — asserts E5 presence and GTE runtime/model absence.

**Modify**

- `src/ragEval.ts`, `scripts/smoke-rag-quality-gates.ts`, `scripts/benchmark-wiki-search-fusion.ts` — accepted-floor evaluation without a local GTE baseline file.
- `src/contextAssembler.ts`, `src/workers/ragWorker.ts`, `src/providerServer.ts`, `src/citationAudit.ts`, `renderer/features/chat/rag.ts` — final score and `ranking`/`hydrate` timing fields.
- `scripts/smoke-context.ts`, `scripts/smoke-wiki-rag-worker.ts`, `scripts/smoke-citation-audit.ts`, `scripts/smoke-knowledge-wiki-ui.ts` — downstream contracts.
- `src/config.ts`, Admin renderer modules, and Admin/config smokes — legacy-key stripping and control removal.
- `main.ts`, `scripts/electron-after-pack.ts`, `package.json`, `scripts/smoke-all.ts` — startup, packaging, and smoke registration cleanup.
- `README.md`, `manual.md`, `prd.md` — semantic-first behavior and accepted quality documentation.

**Delete**

- `src/wikiReranker.ts`.
- `scripts/smoke-wiki-reranker-real.ts`.
- `scripts/smoke-wiki-reranker-window.ts`.
- `scripts/smoke-reranker-bundled-model.ts`.
- `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/` and its five tracked files.

---

### Task 1: Replace the GTE-relative gate with the accepted semantic-first baseline

**Files:**
- Create: `scripts/fixtures/rag-semantic-first-accepted-baseline.ts`
- Modify: `src/ragEval.ts:135-155,228-233`
- Modify: `scripts/smoke-rag-quality-gates.ts`
- Modify: `scripts/benchmark-wiki-search-fusion.ts`

**Interfaces:**
- Produces: `ACCEPTED_SEMANTIC_FIRST_BASELINE` with `version`, `validation`, `locked`, `slices`, `latency`, and `historicalGte`.
- Produces: `evaluateRagQualityFloor(actual, floor)` and `evaluateRagSliceFloor(actual, floor)` returning `{ passed, checks, thresholds }`.
- Consumes: the existing 100-case fixture and current production `searchWikiDocs()`.

- [ ] **Step 1: Change the quality smoke to the accepted-floor API**

Replace `scripts/smoke-rag-quality-gates.ts` with boundary-derived tests that import the wished-for functions:

```typescript
/* eslint-disable no-console */
const { evaluateRagQualityFloor, evaluateRagSliceFloor } = require('../src/ragEval');
const { assert } = require('./wiki-smoke-utils');

const floor = {
  hitAtKRate: 0.70,
  ndcgAt5: 0.4876322040467079,
  hardNegativePairAccuracy: 0.50,
  hardNegativeOutrankRate: 0.40
};
const boundary = evaluateRagQualityFloor({ ...floor }, floor);
assert(boundary.passed, `accepted boundary failed: ${JSON.stringify(boundary)}`);

const ndcgFailure = evaluateRagQualityFloor({ ...floor, ndcgAt5: floor.ndcgAt5 - 0.000001 }, floor);
assert(ndcgFailure.checks.ndcgAt5 === false, 'accepted nDCG floor was relaxed');
const pairFailure = evaluateRagQualityFloor({ ...floor, hardNegativePairAccuracy: 0.499 }, floor);
assert(pairFailure.checks.hardNegativePairAccuracy === false, '50% hard-negative floor was relaxed');
const outrankFailure = evaluateRagQualityFloor({ ...floor, hardNegativeOutrankRate: 0.401 }, floor);
assert(outrankFailure.checks.hardNegativeOutrankRate === false, '40% outrank maximum was relaxed');

const sliceFloor = { hitAtKRate: 0.35, ndcgAt5: 0.24913457201178443 };
assert(evaluateRagSliceFloor({ ...sliceFloor }, sliceFloor).passed, 'exact slice boundary failed');
assert(
  evaluateRagSliceFloor({ ...sliceFloor, hitAtKRate: 0.349 }, sliceFloor).checks.hitAt5 === false,
  'slice Hit@5 floor was relaxed'
);
console.log(JSON.stringify({ ok: true, boundary }));
```

- [ ] **Step 2: Run the quality smoke and verify RED**

Run: `npm.cmd run smoke:rag-quality-gates`

Expected: FAIL because `evaluateRagQualityFloor` and `evaluateRagSliceFloor` are not exported.

- [ ] **Step 3: Implement exact accepted-floor evaluation**

Replace `evaluateRagQualityGates()` in `src/ragEval.ts` with:

```typescript
function evaluateRagQualityFloor(actual: any = {}, floor: any = {}) {
  const epsilon = 1e-12;
  const thresholds = {
    hitAtKRate: Number(floor.hitAtKRate || 0),
    ndcgAt5: Number(floor.ndcgAt5 || 0),
    hardNegativePairAccuracy: Number(floor.hardNegativePairAccuracy || 0),
    hardNegativeOutrankRate: Number(floor.hardNegativeOutrankRate ?? 1)
  };
  const checks = {
    hitAt5: Number(actual.hitAtKRate || 0) + epsilon >= thresholds.hitAtKRate,
    ndcgAt5: Number(actual.ndcgAt5 || 0) + epsilon >= thresholds.ndcgAt5,
    hardNegativePairAccuracy: Number(actual.hardNegativePairAccuracy || 0) + epsilon >= thresholds.hardNegativePairAccuracy,
    hardNegativeOutrankRate: Number(actual.hardNegativeOutrankRate || 0) <= thresholds.hardNegativeOutrankRate + epsilon
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds };
}

function evaluateRagSliceFloor(actual: any = {}, floor: any = {}) {
  const epsilon = 1e-12;
  const thresholds = {
    hitAtKRate: Number(floor.hitAtKRate || 0),
    ndcgAt5: Number(floor.ndcgAt5 || 0)
  };
  const checks = {
    hitAt5: Number(actual.hitAtKRate || 0) + epsilon >= thresholds.hitAtKRate,
    ndcgAt5: Number(actual.ndcgAt5 || 0) + epsilon >= thresholds.ndcgAt5
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds };
}
```

Export both functions and remove the obsolete `evaluateRagQualityGates` export.

- [ ] **Step 4: Add the version-controlled accepted baseline fixture**

Create `scripts/fixtures/rag-semantic-first-accepted-baseline.ts`:

```typescript
const ACCEPTED_SEMANTIC_FIRST_BASELINE = Object.freeze({
  version: 'semantic-first-accepted-v1',
  validation: Object.freeze({
    hitAtKRate: 0.75,
    ndcgAt5: 0.5331530121845518,
    hardNegativePairAccuracy: 0.50,
    hardNegativeOutrankRate: 0.40
  }),
  locked: Object.freeze({
    hitAtKRate: 0.70,
    ndcgAt5: 0.4876322040467079,
    hardNegativePairAccuracy: 0.50,
    hardNegativeOutrankRate: 0.40
  }),
  slices: Object.freeze({
    'ko-ko': Object.freeze({ hitAtKRate: 0.7666666666666667, ndcgAt5: 0.5392236128228967 }),
    'en-en': Object.freeze({ hitAtKRate: 0.90, ndcgAt5: 0.7112411471351603 }),
    'ko-en': Object.freeze({ hitAtKRate: 0.30, ndcgAt5: 0.13984282650573865 }),
    'en-ko': Object.freeze({ hitAtKRate: 0.35, ndcgAt5: 0.24913457201178443 }),
    exact: Object.freeze({ hitAtKRate: 1, ndcgAt5: 0.8436111914157038 })
  }),
  latency: Object.freeze({ warmSearchP95Ms: 200, rankingP95Ms: 1 }),
  historicalGte: Object.freeze({
    validation: Object.freeze({ hitAtKRate: 0.75, ndcgAt5: 0.5514198458603782 }),
    locked: Object.freeze({ hitAtKRate: 0.60, ndcgAt5: 0.535828865963148 })
  })
});

module.exports = { ACCEPTED_SEMANTIC_FIRST_BASELINE };
```

- [ ] **Step 5: Make the benchmark independent of `gte-baseline.json`**

In `scripts/benchmark-wiki-search-fusion.ts`:

- import `ACCEPTED_SEMANTIC_FIRST_BASELINE` and the two new evaluator functions;
- delete `readBaseline()` and every `baseline.rows` dependency;
- evaluate validation against `.validation`;
- evaluate locked overall against `.locked`;
- evaluate each full-suite slice against `.slices[slice]`;
- evaluate latency against `.latency`;
- write `acceptedBaselineVersion`, `acceptedFloor`, and informational `historicalGte` into reports; and
- replace `baselinePath` in console events with `acceptedBaselineVersion`.

Use this locked decision expression:

```typescript
const qualityGates = evaluateRagQualityFloor(summary, ACCEPTED_SEMANTIC_FIRST_BASELINE.locked);
const sliceGates = Object.fromEntries(Object.entries(summarizeSlices(rows)).map(([slice, actual]) => {
  const acceptedFloor = ACCEPTED_SEMANTIC_FIRST_BASELINE.slices[slice];
  if (!acceptedFloor) throw new Error(`accepted_slice_floor_missing:${slice}`);
  return [slice, {
    actual,
    acceptedFloor,
    ...evaluateRagSliceFloor(actual, acceptedFloor)
  }];
}));
const latencyChecks = {
  warmSearchP95: latency.totalP95Ms <= ACCEPTED_SEMANTIC_FIRST_BASELINE.latency.warmSearchP95Ms,
  rankingP95: latency.rankingP95Ms <= ACCEPTED_SEMANTIC_FIRST_BASELINE.latency.rankingP95Ms
};
```

- [ ] **Step 6: Run accepted-baseline verification**

Run each command separately:

```powershell
npm.cmd run smoke:rag-quality-gates
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-validation
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
```

Expected: all exit 0; reports identify `semantic-first-accepted-v1`; no `gte_baseline_missing` path exists.

- [ ] **Step 7: Commit the accepted quality guard**

```powershell
git diff --check
git add -- src/ragEval.ts scripts/smoke-rag-quality-gates.ts scripts/benchmark-wiki-search-fusion.ts scripts/fixtures/rag-semantic-first-accepted-baseline.ts
git commit -m "test(rag): lock accepted semantic-first quality"
```

---

### Task 2: Remove reranker fields from downstream score and timing contracts

**Files:**
- Modify: `scripts/smoke-context.ts`
- Modify: `scripts/smoke-wiki-rag-worker.ts`
- Modify: `scripts/smoke-citation-audit.ts`
- Modify: `scripts/smoke-knowledge-wiki-ui.ts`
- Modify: `src/contextAssembler.ts:144-170`
- Modify: `src/workers/ragWorker.ts:20-95,416-426`
- Modify: `src/providerServer.ts:195-236`
- Modify: `src/citationAudit.ts:102-119`
- Modify: `renderer/features/chat/rag.ts:95-135,370-440`

**Interfaces:**
- Produces: context hits with `score` only.
- Produces: RAG trace timings `search_ranking_ms` and `search_hydrate_ms`.
- Produces: citation audit timings `rankingMs` and `hydrateMs`.

- [ ] **Step 1: Change downstream smokes to the final contract**

Add this case beside the existing low-score `out3` case in `scripts/smoke-context.ts`, proving the legacy field cannot affect ranking:

```typescript
const legacyRerankIgnored = buildContextMessage({
  docHits: [{
    source_uri: 'legacy-rerank.txt',
    title: 'Legacy rerank field',
    text: 'A low final score must remain below the context threshold.',
    score: 0.001,
    rerank_score: 1
  }],
  budgets
});
assert(legacyRerankIgnored === null, 'legacy rerank_score must not override the final score');
```

In `scripts/smoke-wiki-rag-worker.ts`, replace rerank assertions with:

```typescript
assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_ranking_ms'), 'ranking timing missing');
assert(Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_hydrate_ms'), 'hydrate timing missing');
assert(!Object.prototype.hasOwnProperty.call(result.ragTrace.timings, 'search_rerank_ms'), 'rerank timing remains');
assert(Number(result.ragTrace.timings.search_ranking_ms) >= 0, 'ranking timing should be numeric');
assert(Number(result.ragTrace.timings.search_hydrate_ms) >= 0, 'hydrate timing should be numeric');
```

Replace the candidate-count assertion on the existing `adaptiveResult` fixture with:

```typescript
assert(
  !Object.prototype.hasOwnProperty.call(adaptiveResult.ragTrace?.search_candidate_counts || {}, 'rerank'),
  'rerank candidate count remains'
);
assert(
  Number(adaptiveResult.ragTrace?.search_candidate_counts?.semanticFirst || 0) > 0,
  `semantic-first candidates missing: ${JSON.stringify(adaptiveResult.ragTrace?.search_candidate_counts || {})}`
);
```

Change `scripts/smoke-citation-audit.ts` fixtures to `search_ranking_ms`/`search_hydrate_ms` and fallback `ranking_ms`/`hydrate_ms`, asserting `rankingMs` and `hydrateMs` and no `rerankMs`.

Change `scripts/smoke-knowledge-wiki-ui.ts` to require `Ranking` and `Hydrate` in the citation timing renderer and reject `Rerank`.

- [ ] **Step 2: Run downstream smokes and verify RED**

Run each separately:

```powershell
npm.cmd run smoke:context
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:citation-audit
npm.cmd run smoke:knowledge-wiki-ui
```

Expected: failures identify legacy score, rerank timing, candidate count, and UI labels.

- [ ] **Step 3: Migrate score consumers**

In `src/contextAssembler.ts`, change `finalScore()` to `Number(hit.score ?? 0)` and remove `rerank_score` from normalized hits.

In `src/workers/ragWorker.ts`:

- `wikiDocToDocHit()` copies only `score` from `row.search_score`;
- `docHitScore()` reads only `hit.score`;
- external hit merging writes only `score`; and
- no returned or traced hit contains `rerank_score`.

In `src/providerServer.ts`, calculate top score from `top?.score` only.

- [ ] **Step 4: Migrate timing consumers**

In `src/workers/ragWorker.ts`, replace legacy assignments with:

```typescript
timings.search_ranking_ms = Number(searchTimings.ranking_ms || 0);
timings.search_hydrate_ms = Number(searchTimings.hydrate_ms || 0);
```

Remove `search_rerank_ms` and `search_merge_ms`.

In `src/providerServer.ts`, log `ranking_ms` and `hydrate_ms` from the new worker timing keys.

In `src/citationAudit.ts`, normalize:

```typescript
const rankingMs = timingValue(timings, ['search_ranking_ms', 'ranking_ms']);
const hydrateMs = timingValue(timings, ['search_hydrate_ms', 'hydrate_ms']);
if (rankingMs !== null) out.rankingMs = rankingMs;
if (hydrateMs !== null) out.hydrateMs = hydrateMs;
```

In `renderer/features/chat/rag.ts`, display `Ranking` and `Hydrate`; remove rerank and merge probes.

- [ ] **Step 5: Run focused and renderer GREEN verification**

```powershell
npm.cmd run smoke:context
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:citation-audit
npm.cmd run smoke:knowledge-wiki-ui
npm.cmd run smoke:renderer-chat
```

Expected: all exit 0 and serialized RAG traces contain no rerank score/timing field.

- [ ] **Step 6: Commit downstream contract cleanup**

```powershell
git diff --check
git add -- src/contextAssembler.ts src/workers/ragWorker.ts src/providerServer.ts src/citationAudit.ts renderer/features/chat/rag.ts scripts/smoke-context.ts scripts/smoke-wiki-rag-worker.ts scripts/smoke-citation-audit.ts scripts/smoke-knowledge-wiki-ui.ts
git commit -m "refactor(rag): expose semantic ranking fields"
```

---

### Task 3: Strip legacy reranker configuration and remove Admin controls

**Files:**
- Modify: `src/config.ts:13-32,62-103,112-190,460-483`
- Modify: `renderer/features/admin/config-form.ts`
- Modify: `renderer/features/admin/events.ts`
- Modify: `renderer/features/admin/settings-search.ts`
- Modify: `renderer/features/admin/pages/retrieval.ts`
- Modify: `scripts/smoke-config.ts`
- Modify: `scripts/smoke-renderer-admin.ts`
- Modify: `scripts/smoke-admin-diagnostics-ui.ts`

**Interfaces:**
- Consumes: saved Wiki configs containing any of ten historical reranker keys.
- Produces: normalized and persisted Wiki configs without those keys and with `semanticLimit >= 60` after legacy migration.
- Produces: Admin retrieval UI without reranker controls.

- [ ] **Step 1: Make config tests require migration and deletion**

Remove the `wikiReranker` import and normalization assertions from `scripts/smoke-config.ts`. Define:

```typescript
const LEGACY_RERANK_KEYS = [
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
];
```

Extend the existing `persisted` migration fixture with all ten keys and a pre-semantic-first limit:

```typescript
persisted.wiki.semanticLimit = 20;
Object.assign(persisted.wiki, {
  rerankEnabled: false,
  rerankProvider: 'disabled',
  rerankModel: 'legacy/model',
  rerankCandidateLimit: 12,
  rerankBatchSize: 2,
  rerankMaxLength: 128,
  rerankTimeoutMs: 1000,
  rerankScoreWeight: 0.5,
  rerankAllowRemoteModels: true,
  rerankDtype: 'fp32'
});
```

After `loadRuntimeConfig(migratedRoot)`, assert `semanticLimit === 60` and every `LEGACY_RERANK_KEYS` entry is absent from the returned config. Save that returned config with `saveRuntimeConfig()`, parse `app-config.json`, and assert the same limit and key absence in both the save result and persisted JSON. Assert separately that `defaultConfig().wiki.semanticLimit === 60` and the default Wiki object has none of the legacy keys.

Change Admin smokes to reject every `adminWikiRerank*` ID, event binding, settings-search entry, and config-form read/write; require retrieval copy to mention semantic ranking rather than reranking.

- [ ] **Step 2: Run config and Admin smokes and verify RED**

```powershell
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
```

Expected: failures identify defaults, validation, persistence, controls, and bindings that remain.

- [ ] **Step 3: Implement legacy-key migration**

In `src/config.ts`, remove `DEFAULT_RERANK_MODEL`, set the default `semanticLimit` to 60, and delete reranker defaults and validation.

Add:

```typescript
const LEGACY_WIKI_RERANK_KEYS = Object.freeze([
  'rerankEnabled', 'rerankProvider', 'rerankModel', 'rerankCandidateLimit',
  'rerankBatchSize', 'rerankMaxLength', 'rerankTimeoutMs', 'rerankScoreWeight',
  'rerankAllowRemoteModels', 'rerankDtype'
]);

function migrateRemovedWikiReranker(config, rawConfig: any = {}) {
  const wiki = config?.wiki;
  if (!wiki || typeof wiki !== 'object') return config;
  const rawWiki = rawConfig?.wiki && typeof rawConfig.wiki === 'object' ? rawConfig.wiki : {};
  const hadLegacyKeys = LEGACY_WIKI_RERANK_KEYS.some((key) => Object.prototype.hasOwnProperty.call(rawWiki, key));
  if (hadLegacyKeys) wiki.semanticLimit = Math.max(60, Number(wiki.semanticLimit || 0));
  for (const key of LEGACY_WIKI_RERANK_KEYS) delete wiki[key];
  return config;
}
```

Call it from `mergeConfig(defaults, raw)` in place of `migrateAlwaysOnRerank(merged)`, passing both `merged` and `raw`. Remove the `rerankEnabled` deletion branch from `stripPersistedSecrets()` so load-time migration can detect that key along with the other nine. Normalization removes all ten keys before validation and persistence.

- [ ] **Step 4: Remove Admin reranker controls**

Delete all `adminWikiRerank*` load/save logic, event IDs, settings-search entries, and five HTML rows. Keep embedding timeout and unrelated advanced settings. Change retrieval page copy to describe local E5 semantic-first ranking and lexical/graph fallback.

- [ ] **Step 5: Run config and Admin GREEN verification**

```powershell
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:admin-diagnostics-ui
npm.cmd run smoke:renderer-architecture
```

Expected: all exit 0; a legacy file loads without `invalid_config`; the saved file contains no historical key.

- [ ] **Step 6: Commit configuration and UI migration**

```powershell
git diff --check
git add -- src/config.ts renderer/features/admin/config-form.ts renderer/features/admin/events.ts renderer/features/admin/settings-search.ts renderer/features/admin/pages/retrieval.ts scripts/smoke-config.ts scripts/smoke-renderer-admin.ts scripts/smoke-admin-diagnostics-ui.ts
git commit -m "refactor(config): remove reranker settings"
```

---

### Task 4: Delete the GTE runtime and tracked model assets

**Files:**
- Create: `scripts/smoke-search-semantic-first-bundled-assets.ts`
- Modify: `main.ts:22,708-716`
- Modify: `src/providerServer.ts:43-54`
- Modify: `scripts/electron-after-pack.ts:133-166,237-243`
- Modify: `package.json:167-169`
- Modify: `scripts/smoke-all.ts`
- Delete: `src/wikiReranker.ts`
- Delete: `scripts/smoke-wiki-reranker-real.ts`
- Delete: `scripts/smoke-wiki-reranker-window.ts`
- Delete: `scripts/smoke-reranker-bundled-model.ts`
- Delete: `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/`

**Interfaces:**
- Produces: startup and packaged resources with E5 only.
- Produces: `smoke:search-semantic-first-bundled-assets` as the structural absence guard.

- [ ] **Step 1: Write and register the failing absence smoke**

Create `scripts/smoke-search-semantic-first-bundled-assets.ts`:

```typescript
/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { assert } = require('./wiki-smoke-utils');

const repoRoot = path.resolve(__dirname, '..', '..');
const e5Dir = path.join(repoRoot, 'resources', 'models', 'transformers', 'intfloat', 'multilingual-e5-small');
const gteDir = path.join(repoRoot, 'resources', 'models', 'transformers', 'onnx-community', 'gte-multilingual-reranker-base');
const mainText = fs.readFileSync(path.join(repoRoot, 'main.ts'), 'utf8');
const providerText = fs.readFileSync(path.join(repoRoot, 'src', 'providerServer.ts'), 'utf8');
const afterPackText = fs.readFileSync(path.join(repoRoot, 'scripts', 'electron-after-pack.ts'), 'utf8');

assert(fs.existsSync(path.join(e5Dir, 'onnx', 'model_quantized.onnx')), 'bundled E5 q8 model missing');
assert(!fs.existsSync(path.join(repoRoot, 'src', 'wikiReranker.ts')), 'reranker runtime remains');
assert(!fs.existsSync(gteDir), 'bundled GTE model remains');
assert(!mainText.includes('scheduleWikiRerankerPrewarm'), 'GTE prewarm remains');
assert(!providerText.includes("'./wikiReranker'"), 'provider preloads reranker');
assert(afterPackText.includes('verifyE5EmbeddingModel'), 'E5 after-pack verification missing');
assert(!afterPackText.includes('verifyGteRerankerModel'), 'GTE after-pack verification remains');
console.log(JSON.stringify({ ok: true }));
```

Register it in `package.json` and `scripts/smoke-all.ts`, replacing reranker-only smoke entries.

Use this npm command:

```json
"smoke:search-semantic-first-bundled-assets": "npm run build:node && node build/scripts/smoke-search-semantic-first-bundled-assets.js"
```

Replace the two reranker-only `smoke-all` entries with:

```typescript
nodeScript('smoke-search-semantic-first-bundled-assets'),
```

- [ ] **Step 2: Run the absence smoke and verify RED**

Run: `npm.cmd run smoke:search-semantic-first-bundled-assets`

Expected: FAIL because `src/wikiReranker.ts` and the tracked GTE directory still exist.

- [ ] **Step 3: Remove startup, preload, package, and command references**

- Remove the `wikiReranker` import and `scheduleWikiRerankerPrewarm()` call from `main.ts`.
- Remove `./wikiReranker` from `src/providerServer.ts` preload modules.
- Delete `verifyGteRerankerModel()` and its invocation; retain `verifyE5EmbeddingModel()` and ONNX Runtime pruning.
- Remove the three reranker npm commands and reranker-only `smoke-all` entries.
- Ensure Task 1 already removed every live benchmark dependency on GTE.

- [ ] **Step 4: Resolve and delete only the tracked GTE targets**

Verify exact paths before deletion:

```powershell
$repoRoot = (Resolve-Path .).Path
$expectedGteRoot = [IO.Path]::GetFullPath((Join-Path $repoRoot 'resources/models/transformers/onnx-community/gte-multilingual-reranker-base'))
$gteRoot = (Resolve-Path -LiteralPath $expectedGteRoot).Path
if (-not [string]::Equals($gteRoot, $expectedGteRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'unsafe GTE target' }
git ls-files -- src/wikiReranker.ts scripts/smoke-wiki-reranker-real.ts scripts/smoke-wiki-reranker-window.ts scripts/smoke-reranker-bundled-model.ts resources/models/transformers/onnx-community/gte-multilingual-reranker-base
```

Then remove only those tracked paths:

```powershell
git rm -- src/wikiReranker.ts scripts/smoke-wiki-reranker-real.ts scripts/smoke-wiki-reranker-window.ts scripts/smoke-reranker-bundled-model.ts
git rm -r -- resources/models/transformers/onnx-community/gte-multilingual-reranker-base
```

- [ ] **Step 5: Run structural and startup GREEN verification**

```powershell
npm.cmd run smoke:search-semantic-first-bundled-assets
npm.cmd run build
npm.cmd run smoke:sqlite-lifecycle
```

Expected: all exit 0; E5 q8 remains; GTE runtime and tracked model directory are absent.

- [ ] **Step 6: Run the focused forbidden-reference scan**

```powershell
rg -n -S "wikiReranker|gte-multilingual-reranker-base|rerank_score|rerank_ms|adminWikiRerank|scheduleWikiReranker|verifyGteReranker" main.ts src renderer scripts package.json
```

Expected: no matches. CamelCase legacy key names inside `LEGACY_WIKI_RERANK_KEYS` are intentionally outside this scan.

- [ ] **Step 7: Commit runtime and asset deletion**

```powershell
git diff --check
git add -- main.ts src/providerServer.ts scripts/electron-after-pack.ts scripts/smoke-search-semantic-first-bundled-assets.ts scripts/smoke-all.ts package.json
git commit -m "refactor(rag): remove GTE reranker runtime"
```

---

### Task 5: Update documentation and run final quality, regression, and package gates

**Files:**
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `prd.md`
- Verify: all files and generated artifacts from Tasks 1-4.

**Interfaces:**
- Consumes: final semantic-first search, accepted baseline fixture, and E5-only packaged resources.
- Produces: user documentation and final delivery evidence.

- [ ] **Step 1: Rewrite user documentation to the final pipeline**

Document this exact search order:

```text
multilingual E5 semantic candidates
-> semantic-tier order
-> BM25/trigram-only fallback
-> graph-only fallback
-> Top-K hydration
-> citation context
```

Remove GTE model paths, reranker settings, prewarm, tuning, smoke commands, troubleshooting, and tree entries. Document `ranking_ms`, `hydrate_ms`, legacy `rerank*` key removal on save, accepted test floors, and Korean/English CPU/WebGPU E5 operation.

- [ ] **Step 2: Scan runtime and user docs for forbidden references**

```powershell
rg -n -S "wikiReranker|gte-multilingual-reranker-base|rerank_score|rerank_ms|adminWikiRerank|scheduleWikiReranker|verifyGteReranker" main.ts src renderer scripts package.json README.md manual.md prd.md
```

Expected: no matches.

- [ ] **Step 3: Run accepted real-model quality and latency gates**

```powershell
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-validation
npm.cmd run benchmark:wiki-search-fusion -- --mode semantic-first-locked --warm-runs 20
```

Expected: both exit 0 against `semantic-first-accepted-v1`; locked Hit@5 and nDCG meet `0.70` and `0.4876322040467079`; all slice and latency checks pass.

- [ ] **Step 4: Run targeted regression sequentially**

```powershell
npm.cmd run smoke:rag-eval-metrics
npm.cmd run smoke:rag-eval-suite
npm.cmd run smoke:rag-quality-gates
npm.cmd run smoke:wiki-search-fusion
npm.cmd run smoke:wiki-search-fusion-integration
npm.cmd run smoke:wiki-query
npm.cmd run smoke:wiki-rag-worker
npm.cmd run smoke:context
npm.cmd run smoke:citation-audit
npm.cmd run smoke:config
npm.cmd run smoke:renderer-admin
npm.cmd run smoke:renderer-chat
npm.cmd run smoke:search-semantic-first-bundled-assets
```

Expected: every command exits 0.

- [ ] **Step 5: Run the full repository gate**

Run: `npm.cmd run smoke:all`

Expected: exit 0 with no `SMOKE FAIL:` output.

- [ ] **Step 6: Build and inspect the Windows unpacked package**

Run:

```powershell
npm.cmd run build
node build/scripts/electron-builder-with-native-restore.js --win --dir
$e5Packaged = 'dist/win-unpacked/resources/models/transformers/intfloat/multilingual-e5-small/onnx/model_quantized.onnx'
$gtePackaged = 'dist/win-unpacked/resources/models/transformers/onnx-community/gte-multilingual-reranker-base'
if (-not (Test-Path -LiteralPath $e5Packaged)) { throw 'packaged E5 model missing' }
if (Test-Path -LiteralPath $gtePackaged) { throw 'packaged GTE model remains' }
```

Expected: package build succeeds, E5 q8 exists, and no packaged GTE directory exists.

- [ ] **Step 7: Inspect and commit documentation**

```powershell
git diff --check
git status --short --branch
git add -- README.md manual.md prd.md
git commit -m "docs: describe semantic-first search"
```

Expected: only the planned commits remain ahead of `origin/main`; generated reports and packages are untracked or ignored and unstaged.
