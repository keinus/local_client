# Semantic-First Reranker-Free Search Experiment

## Status and decision

This design amends the fixed additive-fusion section of `2026-08-10-reranker-free-search-fusion-design.md`. The 48-tuple weighted RRF grid produced no passing configuration. The approved next experiment is strict semantic-first ordering: lexical retrieval expands the candidate set but never changes the order of candidates found by semantic retrieval.

This is an evaluation-first change. Reranker runtime, configuration, UI, and model assets are not deleted unless the locked quality gates pass.

## Evidence motivating the change

On the 20-case validation partition:

| System | Hit@5 | nDCG@5 | Hard-negative pair accuracy | Hard-negative outrank rate |
| --- | ---: | ---: | ---: | ---: |
| GTE q8 baseline | 0.75 | 0.551 | 0.725 | 0.30 |
| E5 semantic only | 0.75 | 0.533 | 0.625 | 0.40 |
| lexical only | 0.35 | 0.172 | 0.175 | 0.55 |
| best additive fusion | 0.60 | 0.405 | 0.475 | 0.55 |

E5 placed the direct document in its Top-60 for 95% of validation cases. The lexical and semantic union contained the direct document for 100% of cases, but lexical weighting promoted same-term irrelevant or opposite-action documents. This establishes ordering contamination, not candidate recall, as the primary additive-fusion failure.

## Ranking contract

The pure ranking module accepts the existing metadata-only candidate union with `semantic`, `bm25`, `trigram`, and `graph` ranks. It returns a deterministic order with three strict tiers:

1. candidates with a semantic rank, ordered only by ascending semantic rank;
2. candidates absent from semantic results but present in BM25 or trigram, ordered by their better lexical rank; and
3. graph-only candidates, ordered by graph rank.

BM25, trigram, and graph ranks never alter the order of candidates in the semantic tier. A document found by both BM25 and trigram uses the better lexical rank, without double-counting. Equal ranks use ascending path with a binary string comparison, followed by ID only if paths are equal.

The candidate bounds remain semantic Top-60 and fused union Top-100. Only final Top-K documents are hydrated.

## Score contract

Returned order and `search_score` must agree. Use fixed internal tiered scores with `K = 60`:

```text
semantic candidate:    1.00 / (K + semanticRank)
lexical-only candidate: 0.50 / (K + bestLexicalRank)
graph-only candidate:   0.10 / (K + graphRank)
```

Because semantic rank is capped at 60, the lowest semantic contribution is greater than the highest lexical-only contribution. The lowest lexical-only contribution within the bounded union is greater than the highest graph-only contribution. Scores are not configurable and do not inspect query text, titles, paths, tags, raw BM25 scores, or cosine values.

Debug output reports the selected tier and source ranks. It does not describe lexical or graph evidence as an additive contribution for semantic-tier documents.

## Degraded operation

Channel failures retain deterministic behavior:

- If E5 is unavailable, lexical-only candidates become the first non-empty tier and graph-only candidates follow.
- If BM25 fails, trigram supplies the lexical rank; if trigram fails, BM25 supplies it.
- If both lexical indexes fail, semantic and graph tiers remain available.
- If graph search fails, semantic and lexical tiers remain available.
- If every channel is empty, search returns an empty result.

Warnings identify the unavailable channel. No weight renormalization or query-specific fallback rule is introduced.

## Evaluation and stop condition

First, a pure-unit smoke proves that lexical ranks cannot reorder semantic candidates and that lexical-only candidates are appended deterministically. Then the real E5 benchmark evaluates validation and locked scopes using the existing 100-case Korean, English, cross-language, exact-identifier, and hard-negative corpus.

The product-approved gates for this experiment are:

- Hit@5 no more than 2 percentage points below GTE;
- nDCG@5 no more than 5% relatively below GTE;
- hard-negative pair accuracy at least 50%;
- hard-negative outrank rate no more than 40%;
- warm search p95 at most 200 ms; and
- ranking-only p95 at most 1 ms.

The two hard-negative gates are fixed absolute thresholds rather than offsets from GTE. Reports must still show the GTE baseline beside each value so the product trade-off remains visible. The validation semantic-first result measured 62.5% pair accuracy and 40% outrank rate, so both hard-negative checks pass at the approved boundaries. Gate comparisons include a small numeric epsilon so the observed 40% value is not rejected by floating-point representation noise.

If validation fails, no locked selection is made and reranker removal remains stopped. If validation passes, the unchanged algorithm is run once on the locked partition and full-suite slice regression scopes. Only a passing locked report authorizes deletion of GTE runtime and assets.

## Scope boundaries

This experiment does not add query classification, exact-match exceptions, reserved lexical Top-5 slots, learned weights, administrator controls, or new models. Those require a separate design if strict semantic-first ordering fails.
