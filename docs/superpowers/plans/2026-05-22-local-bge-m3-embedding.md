# Local BGE-M3 Embedding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make semantic vector embeddings local-only, CPU-based, always on by default, and backed by bundled BGE-M3 model files.

**Architecture:** Add `local_transformers` as a wiki embedding provider in `src/wikiVectorStore.ts`, reusing the Transformers.js CPU runtime and bundled model resolution pattern already used by reranking. Update config defaults, validation, UI status, packaging checks, smoke tests, and docs so BGE-M3 is the default semantic vector engine.

**Tech Stack:** Electron, TypeScript/CommonJS, `@huggingface/transformers`, LanceDB, executable smoke scripts.

---

### Task 1: Config And Status Contract

**Files:**
- Modify: `src/config.ts`
- Modify: `src/wikiStore.ts`
- Modify: `src/wikiVectorStore.ts`
- Test: `scripts/smoke-config.ts`
- Test: `scripts/smoke-wiki-vector-file-access.ts`

- [ ] **Step 1: Write failing config smoke expectations**

Add assertions that default wiki config uses:

```ts
embeddingProvider: 'local_transformers',
embeddingModel: 'BAAI/bge-m3',
embeddingDimensions: 1024,
semanticSearchEnabled: true
```

Add validation coverage that `local_transformers` is accepted and an unknown provider is rejected.

- [ ] **Step 2: Run red config smoke**

Run: `npm run smoke:config`
Expected: FAIL because current defaults still use `disabled` and validation rejects `local_transformers`.

- [ ] **Step 3: Update defaults and validation**

Set default wiki embedding config in both config modules to local BGE-M3 and add `local_transformers` to supported providers.

- [ ] **Step 4: Run green config smoke**

Run: `npm run smoke:config`
Expected: PASS.

### Task 2: Local Transformers Embedding Runtime

**Files:**
- Modify: `src/wikiVectorStore.ts`
- Test: `scripts/smoke-wiki-vector-file-access.ts`

- [ ] **Step 1: Write failing vector support and local embedding tests**

Extend the smoke to stub `@huggingface/transformers` and assert:

```ts
getWikiVectorSupportStatus(localConfig).embeddingEnabled === true
await embedTexts(['hello'], localConfig) returns one normalized 1024-dimensional vector
```

Also assert a missing local model path reports `local_transformers_model_missing` rather than `embedding_disabled`.

- [ ] **Step 2: Run red vector smoke**

Run: `npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-file-access.js`
Expected: FAIL because `local_transformers` is unsupported and `embedTexts` is not exported.

- [ ] **Step 3: Implement local provider**

Add:

```ts
const DEFAULT_LOCAL_EMBEDDING_MODEL = 'BAAI/bge-m3';
const DEFAULT_LOCAL_EMBEDDING_RUNTIME_MODEL = 'Xenova/bge-m3';
const DEFAULT_LOCAL_EMBEDDING_DIMENSIONS = 1024;
```

Add a bundled model path resolver equivalent to reranker model resolution. Add a cached `loadLocalEmbeddingPipeline()` that imports `@huggingface/transformers`, sets `env.cacheDir`, `env.allowLocalModels`, `env.localModelPath`, `env.allowRemoteModels = false` when bundled files are required, and creates `pipeline('feature-extraction', runtimeModel, { device: 'cpu', dtype: 'q8' })`.

Add `embedLocalTransformers()` that calls the extractor with `{ pooling: 'mean', normalize: true }`, converts tensor rows to arrays, validates dimensions, and returns normalized vectors.

Export `embedTexts` for smoke coverage.

- [ ] **Step 4: Run green vector smoke**

Run: `npm run build && node build/scripts/run-electron-node.js build/scripts/smoke-wiki-vector-file-access.js`
Expected: PASS.

### Task 3: Search Fallback And Sync Semantics

**Files:**
- Modify: `src/wikiVectorStore.ts`
- Modify: `src/wikiStore.ts`
- Test: `scripts/smoke-wiki-vector-skip-unsynced-io.ts`
- Test: `scripts/smoke-wiki-export.ts`

- [ ] **Step 1: Write failing tests for missing local model behavior**

Assert semantic search still returns BM25/trigram results when local embedding support is unavailable, and vector rebuild reports model missing as a support error rather than skipped disabled state.

- [ ] **Step 2: Run red tests**

Run: `npm run smoke:wiki-vector-skip-unsynced-io`
Expected: FAIL where assumptions still expect disabled provider behavior.

- [ ] **Step 3: Update support checks and disabled-only branches**

Keep `embedding_disabled` handling only for explicit diagnostic disabled configs. For default local config with missing files, return `ok: false` support status and preserve retryable vector sync failure behavior.

- [ ] **Step 4: Run green tests**

Run: `npm run smoke:wiki-vector-skip-unsynced-io`
Expected: PASS.

### Task 4: Admin UI And Docs

**Files:**
- Modify: `renderer/app.ts`
- Modify: `README.md`
- Modify: `manual.md`
- Modify: `resources/THIRD_PARTY_MODELS.md`
- Test: `scripts/smoke-admin-diagnostics-ui.ts`
- Test: `scripts/smoke-admin-ui.ts`

- [ ] **Step 1: Write failing UI smoke expectations**

Assert Admin exposes BGE-M3 as built-in local embedding and no longer presents `disabled` as the primary semantic vector provider option.

- [ ] **Step 2: Run red UI smoke**

Run: `npm run smoke:admin-diagnostics-ui`
Expected: FAIL because UI still defaults to disabled/OpenAI-compatible fields.

- [ ] **Step 3: Update UI and docs**

Change labels and defaults to local BGE-M3. Keep OpenAI-compatible fields as advanced/diagnostic if retained, but make built-in BGE-M3 the main path.

- [ ] **Step 4: Run green UI smoke**

Run: `npm run smoke:admin-diagnostics-ui`
Expected: PASS.

### Task 5: Packaging Check And Model Assets

**Files:**
- Modify: `scripts/electron-after-pack.ts`
- Modify: `package.json`
- Create/Populate: `resources/models/transformers/Xenova/bge-m3/`
- Test: `scripts/smoke-wiki-replacement-plan.ts`

- [ ] **Step 1: Write failing packaging/resource smoke**

Assert required BGE-M3 resource paths and package metadata are present.

- [ ] **Step 2: Run red packaging smoke**

Run: `npm run smoke:wiki-replacement-plan`
Expected: FAIL because BGE-M3 resource checks do not exist and model files are not present.

- [ ] **Step 3: Add model resource check and populate files**

Add an after-pack check that verifies the BGE-M3 model directory contains the required tokenizer/config files and q8 ONNX artifact set. Populate `resources/models/transformers/Xenova/bge-m3/` with the required files from `Xenova/bge-m3`.

- [ ] **Step 4: Run green packaging smoke**

Run: `npm run smoke:wiki-replacement-plan`
Expected: PASS.

### Task 6: Full Verification

**Files:**
- No new files.

- [ ] **Step 1: Run focused smoke tests**

Run:

```powershell
npm run smoke:config
npm run smoke:wiki-vector-file-access
npm run smoke:wiki-vector-skip-unsynced-io
npm run smoke:admin-diagnostics-ui
npm run smoke:wiki-replacement-plan
```

Expected: all PASS.

- [ ] **Step 2: Run build**

Run: `npm run build`
Expected: exit code 0.

- [ ] **Step 3: Review git diff**

Run: `git diff --stat`
Expected: only planned files and model resources changed.
