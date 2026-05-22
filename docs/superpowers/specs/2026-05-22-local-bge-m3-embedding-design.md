# Local BGE-M3 Embedding Design

## Goal

Semantic vector search should be enabled by default and should not depend on an external embedding API. The application will ship with a bundled CPU embedding model and use it for wiki vector indexing and semantic retrieval.

## Product Decision

- Default embedding provider: `local_transformers`
- Default model: `BAAI/bge-m3`
- Runtime model id for Transformers.js: `Xenova/bge-m3`
- Dense vector dimensions: `1024`
- Execution device: CPU
- Remote embedding fallback: none
- User-visible semantic vector state: always on unless model files or native vector storage are unavailable

`text-embedding-3-small` remains outside this default path because it is an external API model, not a bundled CPU model. Smaller local multilingual models can be considered later for a light build, but this default build prioritizes BGE-M3 quality.

## Architecture

The existing semantic vector store remains centered in `src/wikiVectorStore.ts`. It will gain a local embedding provider alongside the current OpenAI-compatible provider. The local provider will use `@huggingface/transformers` with the `feature-extraction` pipeline, mean pooling, and normalized dense vectors.

Model resolution should reuse the existing local model discovery pattern from `src/wikiReranker.ts`: environment override first, then packaged resources, then development `resources/models/transformers`, then the data-root cache. This keeps reranking and embedding consistent and makes offline packaging explicit.

The app config defaults should move from `embeddingProvider: 'disabled'` to `embeddingProvider: 'local_transformers'`, with user-visible `embeddingModel: 'BAAI/bge-m3'` and `embeddingDimensions: 1024`. The local Transformers runtime maps that product model to the packaged ONNX artifact id `Xenova/bge-m3`. Validation should accept `local_transformers` as a supported embedding provider.

## Data Flow

1. App startup loads the saved config and merges defaults.
2. Wiki writes enqueue vector sync as they do today.
3. Vector sync calls `upsertWikiVectorDocs`.
4. `rowsForDocs` calls the local Transformers embedder.
5. The embedder loads the bundled BGE-M3 feature-extraction pipeline on CPU.
6. Embeddings are normalized and written to the LanceDB table.
7. Queries call the same embedder for query vectors and merge semantic hits with BM25, trigram, graph, and optional reranking.

The vector table fingerprint already includes provider, model, dimensions, schema, and text policy. Switching to BGE-M3 will naturally create a separate table and require a vector rebuild.

## Packaging

Bundled model files should live under `resources/models/transformers/Xenova/bge-m3/` in the layout expected by Transformers.js. `package.json` already copies `resources/**/*` via `extraResources`, so the packaging task is primarily to ensure the model files are present and to add a smoke check that fails when the required BGE-M3 files are missing from a release artifact.

The third-party model notice should be updated with BGE-M3 attribution, license, upstream model URL, ONNX export URL, and the quantized CPU artifact set. The packaged build should include only the files required for Transformers.js CPU inference with `dtype: 'q8'`, not the full repository history or alternate precision variants.

## UI And Configuration

The Admin semantic vector area should present BGE-M3 as the built-in embedding engine. The normal UI should not offer `disabled` as a primary choice for semantic vector search. If a diagnostic override remains, it should be clearly outside the default workflow and should not be used by default config.

Status wording should distinguish:

- ready: local BGE-M3 model and LanceDB are available
- model missing: bundled model files are not found
- LanceDB missing: native vector database module failed to load
- indexing failed: vector sync failed for one or more documents

## Error Handling

If BGE-M3 model files are missing, semantic vector support should report a packaging/install error, not `embedding_disabled`. Search should still fall back to BM25 and trigram results, but the Admin status should make the local embedding problem obvious.

If LanceDB is missing, the existing behavior remains: semantic vector storage is unavailable, search falls back to BM25/trigram, and sync/rebuild reports failures rather than pretending semantic search is disabled.

If local embedding inference fails for a document batch, the vector sync queue should retain the current failure semantics: split batches, mark failed rows, and keep the queue retryable.

## Testing

Add or update smoke coverage for:

- default config enables `local_transformers` with BGE-M3 and 1024 dimensions
- config validation accepts `local_transformers`
- vector support status reports local embedding enabled when the model resolver finds BGE-M3 files
- missing model files report a model-missing reason instead of `embedding_disabled`
- local embedding returns normalized 1024-dimensional vectors
- search without semantic availability still returns BM25/trigram results
- release packaging checks include the required BGE-M3 model files

Existing vector sync and query smoke tests should be adapted to support the local provider without requiring a remote embedding server.

## Implementation Constraint

The implementation must verify the exact BGE-M3 files required by Transformers.js for CPU `feature-extraction` with `dtype: 'q8'` and include only that artifact set in release builds. If Transformers.js requires a differently named int8/quantized ONNX file for BGE-M3, the smoke test should encode that concrete requirement so packaging fails loudly when the artifact is incomplete.
