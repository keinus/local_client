const {
  defaultRagSettings,
  BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
  HEURISTIC_CONTEXTUALIZER_MODEL_ID,
  HEURISTIC_RERANKER_MODEL_ID
} = require('../src/ragOptions');

function offlineRagConfig(overrides = {}) {
  return {
    ...defaultRagSettings(),
    embeddingProvider: 'builtin_lexical',
    embeddingModel: BUILTIN_LEXICAL_EMBEDDING_MODEL_ID,
    embeddingVersion: '2',
    embeddingFallbackPolicy: 'strict',
    contextualizationProvider: 'heuristic',
    contextualizationModel: HEURISTIC_CONTEXTUALIZER_MODEL_ID,
    contextualizationVersion: '1',
    rerankerProvider: 'heuristic',
    rerankerModel: HEURISTIC_RERANKER_MODEL_ID,
    rerankerFallbackPolicy: 'fallback_to_heuristic',
    queryExpansionProvider: 'heuristic',
    queryExpansionModel: 'heuristic-query-expansion-v1',
    queryExpansionFallbackPolicy: 'fallback_to_heuristic',
    ...overrides
  };
}

module.exports = {
  offlineRagConfig
};
