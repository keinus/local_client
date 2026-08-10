# Reranker-Free Search Fusion Design

## Status

Approved on 2026-08-10.

## Problem

Wiki retrieval currently generates candidates from SQLite FTS5 BM25, trigram FTS, bundled multilingual E5 embeddings, and graph expansion, merges their ranks, and then sends the leading candidates through the bundled `onnx-community/gte-multilingual-reranker-base` cross-encoder. The reranker is a 306M-parameter q8 CPU model and dominates warm search latency because every query-document pair must be encoded again. Local measurements on the target Intel Core Ultra 7 155H machine reached roughly 558 ms for 12 candidates at 192 tokens, which cannot meet the desired warm 100-200 ms response time.

The product must retain Korean, English, Korean-to-English, and English-to-Korean retrieval. A smaller trustworthy drop-in cross-encoder with explicit Korean cross-lingual support was not found. The accepted direction is therefore to remove neural reranking completely and preserve quality through deterministic hybrid retrieval fusion.

## Goals

- Remove the GTE reranker runtime, worker, prewarm path, model assets, configuration, UI, diagnostics, tests, and result fields.
- Preserve the existing bundled `intfloat/multilingual-e5-small` vectors and avoid a full reindex.
- Preserve exact lexical retrieval, multilingual semantic retrieval, and graph expansion.
- Use one deterministic fusion algorithm for every query, without a rule-based query classifier.
- Prevent BM25 and trigram from double-counting the same lexical evidence.
- Keep warm p95 end-to-end Wiki search latency at or below 200 ms on the target machine.
- Keep Hit@5 within 2 percentage points and nDCG@5 within 5% relative of the current GTE baseline, both overall and by language slice.
- Explicitly test lexically similar but irrelevant documents so lexical bias cannot be hidden by aggregate recall.

## Non-goals

- Replacing E5 with a larger embedding model.
- Adding query translation, LLM query rewriting, HyDE, or another online model call.
- Adding a learned ranking model or a different post-retrieval reranker.
- Preserving obsolete `rerank_*` response or trace fields.
- Automatically deleting model caches under user-controlled data directories.

## Architecture

### Retrieval channels

The candidate generators remain unchanged:

1. BM25 retrieves exact and lexical matches from weighted FTS fields.
2. Trigram FTS recovers partial strings and punctuation-heavy identifiers.
3. Multilingual E5 embeds the query once and searches the existing LanceDB chunk index by cosine distance.
4. Graph expansion adds linked, backlink, shared-evidence, and shared-tag candidates.

The online data flow becomes:

```text
query
  |-- BM25 -----\
  |-- trigram ---+--> lexical channel --\
  |-- E5 ------------> semantic channel --+--> fixed fusion --> Top-K
  `-- graph ----------> graph channel -----/
```

There is no query router and no conditional weighting. Korean, English, cross-lingual, identifier-heavy, and mixed queries all use the same fusion function.

### Isolated fusion module

Introduce `src/wikiSearchFusion.ts` as a pure, dependency-free module instead of adding more ranking logic to `src/wikiStore.ts`. Its public surface should accept ranked candidate lists and return deterministically ordered fused candidates. It owns:

- lexical-channel collapse;
- reciprocal-rank contribution calculation;
- fixed channel weights;
- stable tie-breaking; and
- per-channel debug contributions.

It must not load models, read databases, inspect query text, or hydrate documents. This boundary makes the ranking behavior independently testable and prevents query-specific heuristics from leaking into fusion.

### Lexical-channel collapse

BM25 and trigram describe the same lexical evidence family. For a document present in both lists, the lexical channel uses the better of the two rank contributions instead of adding them:

```text
lexicalContribution = lexicalWeight * max(
  reciprocalRank(bm25Rank),
  reciprocalRank(trigramRank)
)
```

This prevents an exact term match from receiving two votes merely because two SQLite indexes found it. The original BM25 and trigram ranks and raw scores remain available in debug information but do not directly affect the fused numeric score.

### Fixed fusion

For a candidate with rank `r` in a channel:

```text
reciprocalRank(r) = 1 / (K + r)

semanticContribution = 1.00 * reciprocalRank(semanticRank)
lexicalContribution  = L    * best lexical reciprocal rank
graphContribution    = G    * reciprocalRank(graphRank)

fusionScore = semanticContribution
            + lexicalContribution
            + graphContribution
```

The semantic weight remains fixed at `1.00`. One global configuration is selected offline from this bounded validation grid:

- lexical weight `L`: `0.70`, `0.80`, `0.85`, or `0.90`;
- graph weight `G`: `0.10`, `0.20`, or `0.30`; and
- reciprocal-rank constant `K`: `20`, `30`, `40`, or `60`.

The selected values become internal constants, not administrator settings. Runtime data cannot trigger a different weighting path.

The existing manual title, tag, path, and summary substring boosts are removed. The existing `multiSourceBoost` is also removed because addition across the three independent channels already expresses source agreement. Weighted FTS fields continue to influence ordering inside the lexical channel.

### Candidate limits and finalization

- Semantic retrieval considers up to 60 grouped document candidates.
- Fusion may inspect every candidate returned by the bounded channel queries, then caps the fused union at 100 documents before hydration.
- Fusion operates on metadata-only candidates.
- Only the final requested Top-K is hydrated with full document bodies.
- Sorting uses descending `fusion_score`, then ascending normalized path with a binary string comparison as the only tie-break.

The returned primary score is `search_score`, equal to the fusion score. Debug output may additionally expose `fusion_score` and the three channel contributions. Downstream context selection and RAG workers stop reading `rerank_score`.

The existing context selector's absolute and relative score thresholds operate on this raw fusion scale. They are not silently rescaled. Quality evaluation must cover the post-threshold context selection result, not only the pre-filter ranking, so the selected global `K` and weights cannot pass by producing a good order whose relevant documents are later filtered out.

## Reranker Removal Scope

The implementation removes:

- `src/wikiReranker.ts`, including worker-thread execution and model caches;
- application-start reranker prewarming;
- every `rerank*` default, validator, normalized setting, and Admin control;
- reranker timing and candidate-count diagnostics;
- `rerank_score`, `rerank_model_score`, `rerank_model_relevance`, `rerank_model`, `rerank_provider`, and `rerank_applied` result fields;
- the bundled `onnx-community/gte-multilingual-reranker-base` tokenizer and q8 ONNX assets;
- after-pack checks that require the GTE model;
- reranker-specific npm commands and smoke scripts; and
- reranker-specific README, manual, PRD, and UI text.

Existing consumers are migrated to `search_score` and fusion diagnostics in the same change. No compatibility alias named `rerank_score` remains.

## Failure Handling and Configuration Migration

Retrieval degrades by channel rather than failing as one model pipeline:

```text
E5 available       semantic + lexical + graph
E5 unavailable     lexical + graph
graph unavailable  semantic + lexical
BM25 unavailable    trigram supplies the lexical channel
trigram unavailable BM25 supplies the lexical channel
no candidates      empty result
```

The fusion weights are not renormalized when a channel is absent. This keeps score meaning and ordering deterministic. Existing semantic-index identity and rebuild safeguards continue to decide whether E5 is available. An unavailable semantic channel records `semantic_unavailable` and returns the remaining retrieval results.

Legacy configuration files may still contain:

```text
rerankEnabled
rerankProvider
rerankModel
rerankCandidateLimit
rerankBatchSize
rerankMaxLength
rerankTimeoutMs
rerankScoreWeight
rerankAllowRemoteModels
rerankDtype
```

Loading these keys must not fail. The configuration migration ignores them and the next save omits them. The Admin UI no longer renders or writes them.

Packaged GTE assets are deleted. The application does not recursively delete any separately downloaded model directory in a user data path.

## Diagnostics

Replace the misleading merge timing, which currently spans reranking and hydration, with separately scoped timings:

```text
bm25_ms
trigram_ms
semantic_ms
graph_ms
fusion_ms
hydrate_ms
total_ms
```

`fusion_ms` covers only channel collapse, score calculation, and sorting and uses a high-resolution monotonic timer. `hydrate_ms` covers the final Top-K document load. Removed reranker fields must not remain in provider logs, citation audits, RAG traces, or renderer labels.

## Evaluation Dataset

### Query slices

Create 100 labeled retrieval cases:

| Slice | Cases |
| --- | ---: |
| Korean query to Korean document | 30 |
| English query to English document | 20 |
| Korean query to English document | 20 |
| English query to Korean document | 20 |
| Exact identifier, UUID, CVE, or path lookup | 10 |

Each document receives graded relevance:

- `2`: directly answers the query;
- `1`: useful supporting evidence; or
- `0`: irrelevant.

Split the cases into stratified `60/20/20` development, validation, and locked test partitions. The development set supports fixtures and evaluator work. Only the validation set selects one global fusion configuration. The locked test set is not used for tuning. Because a 20-case locked partition is too small for stable per-language percentage-point gates, the locked partition is the generalization gate for overall metrics, while the complete 100-case suite is the regression gate for each language slice after the global configuration has been frozen. Reports must label these two scopes explicitly rather than presenting the full-suite slice values as unseen-test estimates.

### Lexical hard negatives

Every query must include at least two explicitly tracked irrelevant documents:

1. a document sharing the central query terms but stating the opposite conclusion or condition; and
2. a document discussing the same entity or topic without answering the query.

Identifier cases include a near-miss identifier, such as a CVE differing by one digit. Cross-lingual cases include target-language hard negatives with the same translated terms and the wrong action or conclusion. These documents have relevance `0` and their stable Wiki paths are listed in `hardNegativePaths` so they can be evaluated separately.

The complete suite therefore contains at least 200 lexical hard-negative documents in addition to relevant and ordinary distractor documents.

### Compared systems

Run the same cases against:

1. the current hybrid retrieval plus GTE reranker;
2. the current pre-reranker RRF order; and
3. the proposed three-channel fixed fusion.

Capture the GTE baseline before deleting its runtime and assets. Generated reports belong under `output/rag_eval/`; curated non-sensitive fixtures and labels belong in the repository. Private archive contents must not be committed.

### Metrics and acceptance criteria

Report overall metrics and separate values for every language slice:

- Hit@5;
- nDCG@5;
- MRR@10;
- relevant-over-hard-negative pairwise accuracy;
- hard-negative outrank rate;
- hard-negative inclusion at Top 5;
- warm latency p50 and p95; and
- fusion latency p95.

The accepted fusion must satisfy the overall quality conditions on the locked test set and the same Hit@5 and nDCG@5 conditions on every full-suite language slice:

- Hit@5 is no more than 2 percentage points below the GTE baseline.
- nDCG@5 is no more than 5% relatively below the GTE baseline.
- Relevant-over-hard-negative pairwise accuracy is at least 95%.
- Hard-negative outrank rate is no more than 2 percentage points worse than the GTE baseline.
- Warm end-to-end search p95 is at most 200 ms on the target machine.
- Fusion p95 is at most 1 ms.
- Repeated runs produce the same ordering for tied inputs.

MRR@10 and hard-negative Top-5 inclusion are reported as secondary diagnostics. A large regression must be investigated even if the primary gates pass.

If no configuration in the bounded global grid passes, the implementation does not introduce query rules or silently weaken the gates. Work stops and a separate design must consider a different embedding model or revised product constraint.

## Automated Verification

Add or update executable smoke coverage for:

- lexical collapse choosing the better BM25/trigram rank without double-counting;
- candidates missing one or more channels;
- fixed contribution arithmetic and deterministic tie-breaking;
- legacy `rerank*` configuration removal;
- semantic-unavailable fallback;
- Korean, English, and both cross-lingual retrieval directions;
- hard-negative pairwise and Top-5 metrics;
- accurate `fusion_ms` and `hydrate_ms` boundaries;
- absence of GTE assets and reranker code from packaged output; and
- existing RAG context, citation, provider, and renderer behavior after field migration.

The existing repository-wide smoke suite remains the final regression gate. Reranker-only smoke scripts are removed rather than rewritten to test a deleted subsystem.

## Implementation Sequence

1. Build the labeled fixture and extend the evaluator with ranking and hard-negative metrics.
2. Capture and retain the current GTE baseline report.
3. Add the isolated fusion module and validate the bounded global grid without changing production behavior.
4. Switch production search and downstream score consumers to the selected fusion configuration.
5. Add channel fallbacks, configuration migration, and corrected timing boundaries.
6. Remove the GTE runtime, settings, UI, tests, package assets, and documentation.
7. Run the locked quality evaluation, latency benchmark, targeted smoke tests, full smoke suite, and package-asset verification.
