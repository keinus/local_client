# Best-Chunk Semantic Ranking Design

## Purpose

Improve reranker-free Wiki search ordering without changing the embedding model, index format, candidate limits, or quality thresholds. The locked semantic-first evaluation found more relevant documents than the GTE baseline at Hit@5, but placed them less effectively: test nDCG@5 was `0.4876` against a required `0.5090`.

The first controlled experiment removes the existing per-document multi-hit bonus. Each document will be ranked by its single best semantic chunk only.

## Problem

Every indexed Wiki chunk includes repeated document metadata such as title, summary, and tags. `groupSemanticChunkRowsByDoc()` currently adds `0.015` for every additional matching chunk, capped at `0.08`. This can reward long documents and documents that repeat query terms across chunks, even when their best chunk is less relevant than another document's best chunk.

The experiment must isolate this variable. It must not add lexical rules, change semantic thresholds, select a new model, tune weights, or alter the saved GTE baseline.

## Design

Move semantic chunk grouping into a dependency-free helper beside the existing pure semantic-first candidate ranker. The helper will:

1. Group rows by `doc_id`.
2. Select the row with the highest `semantic_relevance` for each document.
3. Set the document's `semantic_relevance` to that best-row value with no chunk-count bonus.
4. Preserve `semantic_best_chunk_relevance` and `semantic_chunk_count` for diagnostics.
5. Preserve `semantic_multi_hit_boost` as the numeric value `0` for response compatibility.
6. Sort by best relevance descending, then original semantic rank ascending, then document ID, and apply the existing limit.

`searchWikiDocs()` and `relatedWikiDocs()` will both use the same helper. Downstream semantic-first tier ordering remains unchanged and continues to use the resulting semantic document rank.

## Scope boundaries

- Keep `intfloat/multilingual-e5-small`, q8, 384 dimensions, and CPU/WebGPU runtime behavior unchanged.
- Keep the vector schema, chunking, metadata prefix, score threshold, semantic candidate cap of 60, and union cap of 100 unchanged.
- Keep BM25, trigram, graph fallback, and strict semantic-first tiers unchanged.
- Do not add query classification, exact-match exceptions, runtime weights, or configuration controls.
- Do not remove GTE runtime, configuration, UI, or packaged assets unless the unchanged locked gates pass.
- Do not rebuild existing vector data solely for this experiment because stored vectors do not change.

## Compatibility and failure behavior

The helper consumes the existing semantic row shape and returns the same best-row fields plus the three diagnostic fields. Empty or invalid input returns an empty result. Rows without `doc_id` remain ignored. Existing source-specific search fallback and warning behavior is unaffected.

Keeping `semantic_multi_hit_boost: 0` avoids removing a debug field during the experiment while making it explicit that no bonus was applied.

## Testing and evaluation

Add a pure smoke case proving that a document with multiple weaker chunks cannot outrank a document with one stronger chunk. The test also verifies the selected best relevance, chunk count, zero boost, deterministic tie-breaking, and candidate limit.

Run focused Wiki search and integration smokes after the implementation. Then evaluate in two stages without changing the ranker between stages:

1. Validation partition: 20 cases. Continue only if every existing quality gate passes.
2. Locked partition and full-suite slices: 100 cases plus 20 warm latency runs.

The gates remain unchanged:

- Hit@5 no more than 2 percentage points below the corresponding GTE baseline.
- nDCG@5 at least 95% of the corresponding GTE baseline.
- Hard-negative pair accuracy at least 50%.
- Hard-negative outrank rate no more than 40%.
- Warm search p95 no more than 200 ms.
- Pure semantic-first ranking p95 no more than 1 ms.

Full-suite language slices retain their Hit@5 and nDCG@5 regression checks. If validation or locked evaluation fails, stop without trying another score adjustment and leave GTE runtime and assets intact.
