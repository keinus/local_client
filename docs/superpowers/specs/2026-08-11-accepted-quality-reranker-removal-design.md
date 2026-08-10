# Accepted-Quality Reranker Removal Design

## Decision

Remove the local GTE cross-encoder reranker and accept the measured ranking-quality trade-off of the current `multilingual-e5-small` semantic-first search pipeline. This is an explicit product decision made after the unchanged locked evaluation failed the former GTE-relative nDCG gates.

The decision does not remove quality protection. The measured semantic-first result becomes the new version-controlled minimum so future changes cannot silently degrade it further.

## Accepted evidence

The accepted locked test partition contains 20 cases:

| Metric | Accepted minimum or maximum |
| --- | ---: |
| Hit@5 | at least `0.70` |
| nDCG@5 | at least `0.4876322040467079` |
| Hard-negative pair accuracy | at least `0.50` |
| Hard-negative outrank rate | at most `0.40` |
| Warm search p95 | at most `200 ms` |
| Semantic-first ranking p95 | at most `1 ms` |

The full-suite language-slice floors are:

| Slice | Hit@5 minimum | nDCG@5 minimum |
| --- | ---: | ---: |
| `ko-ko` | `0.7666666666666667` | `0.5392236128228967` |
| `en-en` | `0.90` | `0.7112411471351603` |
| `ko-en` | `0.30` | `0.13984282650573865` |
| `en-ko` | `0.35` | `0.24913457201178443` |
| `exact` | `1.00` | `0.8436111914157038` |

Comparisons use a numeric epsilon of `1e-12`; they do not add a percentage tolerance below these values. The accepted validation-partition values are also stored so validation mode no longer depends on an ignored, locally generated GTE report.

| Validation metric | Accepted boundary |
| --- | ---: |
| Hit@5 | at least `0.75` |
| nDCG@5 | at least `0.5331530121845518` |
| Hard-negative pair accuracy | at least `0.50` |
| Hard-negative outrank rate | at most `0.40` |

## Version-controlled acceptance baseline

Create a CommonJS TypeScript fixture under `scripts/fixtures/` containing:

- accepted validation overall metrics;
- accepted locked overall metrics;
- accepted full-suite slice Hit@5 and nDCG@5 floors;
- the absolute hard-negative and latency limits; and
- informational historical GTE summaries for reports only.

The benchmark reads this fixture directly. It must not require `output/rag_eval/reranker-free-search/gte-baseline.json`, because a clean post-removal checkout cannot regenerate a GTE baseline. Generated reports remain ignored and are never treated as source-of-truth configuration.

## Production search pipeline

The final search path remains:

```text
multilingual E5 semantic candidates
  -> semantic-tier order
  -> BM25/trigram-only fallback tier
  -> graph-only fallback tier
  -> Top-K hydration
  -> citation context
```

The semantic candidate cap remains 60 and the metadata union cap remains 100. Search results expose `search_score`; downstream context hits expose `score`. Timing diagnostics use `ranking_ms` and `hydrate_ms`, with downstream names derived from those fields. No `rerank_score`, `rerank_ms`, reranker candidate count, or GTE model metadata remains in runtime responses.

## Configuration and UI migration

Remove all reranker defaults, validation, Admin controls, settings-search entries, and event bindings. Existing saved configurations may contain historical reranker keys. Loading or saving such a configuration must:

1. recognize the historical keys as migration input;
2. raise `semanticLimit` to at least 60 for pre-semantic-first installations;
3. remove the historical keys; and
4. continue without an invalid-config error.

No semantic-first weights or new tuning controls are added. The ranking policy remains fixed in code.

## Runtime and asset removal

Remove:

- `src/wikiReranker.ts`;
- GTE prewarm and startup shutdown hooks;
- provider preload references;
- reranker-only smoke scripts and npm commands;
- GTE after-pack verification; and
- the tracked `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/` directory.

Retain E5 runtime loading, E5 package verification, ONNX Runtime pruning needed by E5, and all user-controlled caches. Do not delete anything from application data directories or Hugging Face caches.

## Downstream and documentation cleanup

Migrate context assembly, RAG worker traces, provider logs, citation audit output, and renderer diagnostics to final score and semantic-ranking timing fields. User documentation must describe semantic-first retrieval and the accepted quality baseline, not fixed additive RRF or reranking.

Historical reranker key names may remain only inside the narrowly scoped configuration migration list and migration tests. Runtime imports, response fields, UI labels, documentation instructions, model paths, prewarm calls, and package verification must contain no GTE reranker references.

## Testing and delivery

Every behavior change follows RED-GREEN-REFACTOR using executable smoke scripts. Required coverage includes:

- accepted-baseline arithmetic and boundary cases;
- downstream absence of rerank score/timing fields;
- legacy configuration stripping;
- Admin UI control removal;
- GTE runtime/model absence and E5 presence;
- startup and SQLite lifecycle;
- semantic-first locked quality and latency against the new baseline;
- the full smoke suite; and
- a Windows unpacked package inspection proving E5 is present and GTE is absent.

The GTE directory deletion must resolve to the exact tracked repository path before removal. Packaging output is generated evidence and is not committed.
