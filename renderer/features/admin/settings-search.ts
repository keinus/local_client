const { adminPageKeys } = require('./navigation');

function field(id, page, label, keywords = []) {
  return Object.freeze({
    id,
    key: id,
    page,
    label,
    keywords: Object.freeze([...keywords])
  });
}

const ADMIN_SETTING_FIELDS = Object.freeze([
  field('adminBaseUrl', 'ai-connection', 'Base URL', ['server', 'upstream', '연결']),
  field('adminFileWriteChunkingEnabled', 'ai-connection', '파일 쓰기 분할 사용', ['nginx', 'proxy', '프록시', '청크', '연결 끊김']),
  field('adminFileWriteChunkMaxChars', 'ai-connection', '호출당 파일 내용 최대 길이', ['4000', '분할', '청크', '응답', '길이']),
  field('adminModelSelect', 'ai-connection', '기본 모델', ['model']),
  field('adminTemperature', 'ai-connection', 'Temperature (온도)', ['sampling', '샘플링', '무작위성', '창의성']),
  field('adminReasoningEffort', 'ai-connection', '리즈닝 에포트', ['reasoning', 'effort', '추론', '강도']),
  field('adminReasoningBudgetTokens', 'ai-connection', '리즈닝 버짓', ['reasoning', 'thinking', 'budget', '추론', '무제한', '예산']),
  field('adminMaxCompletionTokens', 'ai-connection', '출력 및 추론 예산', ['max_tokens', 'max_completion_tokens', '합산', 'tokens']),
  field('adminProviderModelsPath', 'ai-connection', 'Local Provider models', ['endpoint', 'path']),
  field('adminProviderChatCompletionsPath', 'ai-connection', 'Local Provider chat', ['endpoint', 'path']),
  field('adminProviderWikiDocsPath', 'ai-connection', 'Provider Wiki docs', ['endpoint', 'path']),
  field('adminProviderWikiQueryPath', 'ai-connection', 'Provider Wiki query', ['endpoint', 'path']),
  field('adminUpstreamModelCatalogPath', 'ai-connection', 'Upstream models', ['endpoint', 'path']),
  field('adminUpstreamChatCompletionsPath', 'ai-connection', 'Upstream chat', ['endpoint', 'path']),
  field('adminUpstreamTimeoutMs', 'ai-connection', 'API 응답 제한시간', ['timeout', 'idle']),
  field('adminRagEnabledDefault', 'retrieval', 'RAG 기본 사용', ['검색', '근거']),
  field('adminRagMcpSearchEnabled', 'retrieval', 'MCP 데이터 근거 사용', ['검색', '근거']),
  field('adminDocTopKDefault', 'retrieval', 'Top-K', ['문서', '개수']),
  field('adminContextWindowTokens', 'ai-connection', '컨텍스트 윈도우', ['context window', 'token', '토큰', '전체', '입력', '출력', '자동', '모델', 'budget', '문맥']),
  field('adminContextDocsMaxChars', 'retrieval', '근거 context', ['budget', '문맥']),
  field('adminUpstreamMaxBytes', 'retrieval', 'Upstream JSON budget', ['bytes', '응답']),
  field('adminReversePacking', 'retrieval', 'Reverse Packing', ['순서', '배치']),
  field('adminWikiSemanticSearchEnabled', 'retrieval', 'ANN vector search', ['semantic', 'vector']),
  field('adminWikiAnnLimit', 'retrieval', 'ANN candidates', ['vector', 'limit']),
  field('adminWikiBm25Limit', 'retrieval', 'BM25 candidates', ['fts', 'limit']),
  field('adminWikiSearchRankingMode', 'retrieval', '검색 순서', ['vector_first', 'RRF', '벡터 우선']),
  field('adminWikiDenseTopK', 'retrieval', '벡터 우선 수', ['dense', 'topK']),
  field('adminWikiBm25AppendTopN', 'retrieval', 'BM25 추가 상한', ['중복', 'append']),
  field('adminWikiBm25MinAppend', 'retrieval', 'BM25 최소 추가', ['최소 2개', 'minimum']),
  field('adminWikiGraphAppendTopN', 'retrieval', '그래프 추가 상한', ['1단계', '중복', 'graph']),
  field('adminGraphContextMaxTokens', 'retrieval', '그래프 토큰 상한', ['문맥', 'graph', 'tokens']),
  field('adminWikiNgramLimit', 'retrieval', 'n-gram candidates', ['partial', 'limit']),
  field('adminWikiGraphEnabled', 'retrieval', 'Graph expansion', ['link']),
  field('adminWikiGraphTotalLimit', 'retrieval', 'Graph candidates', ['link', 'limit']),
  field('adminWikiRrfK', 'retrieval', 'RRF k', ['fusion', 'ranking']),
  field('adminWikiAnnWeight', 'retrieval', 'ANN weight', ['rrf']),
  field('adminWikiBm25Weight', 'retrieval', 'BM25 weight', ['rrf']),
  field('adminWikiNgramWeight', 'retrieval', 'n-gram weight', ['rrf']),
  field('adminWikiExactWeight', 'retrieval', 'Exact weight', ['rrf']),
  field('adminWikiGraphWeight', 'retrieval', 'Graph weight', ['rrf']),
  field('adminWikiIncludeNeedsRefreshInRag', 'retrieval', '갱신 필요 Wiki 포함', ['stale']),
  field('adminWikiSemanticScoreThreshold', 'retrieval', 'Score cutoff', ['threshold']),
  field('adminWikiEmbeddingTimeoutMs', 'retrieval', 'Embedding timeout', ['제한시간']),
  field('adminWikiEmbeddingBatchSize', 'retrieval', 'Embedding batch', ['임베딩', '배치']),
  field('adminWikiEmbeddingMaxBatchSize', 'retrieval', 'Embedding max batch', ['임베딩', '최대 배치']),
  field('adminWikiSearchProjectionPipelineDepth', 'retrieval', 'Projection pipeline', ['인덱싱', '파이프라인']),
  field('adminWikiSearchLexicalFirst', 'retrieval', 'Lexical 우선', ['BM25', '백그라운드 벡터']),
  field('adminWikiEmbeddingCacheEnabled', 'retrieval', 'Embedding cache', ['임베딩 재사용']),
  field('adminAgenticRagEnabled', 'agent-runtime', '지식 검색(RAG) 사용', ['Agentic', 'Wiki', '검색', '근거', '도구']),
  field('adminAgenticToolOutputMaxBytes', 'agent-runtime', 'Tool output max bytes', ['도구', '출력']),
  field('adminAgenticToolPersistOverBytes', 'agent-runtime', 'Persist result over bytes', ['도구', '보관']),
  field('adminAgenticApprovalMode', 'agent-runtime', 'Approval mode', ['승인']),
  field('adminAgenticApprovalTimeoutMs', 'agent-runtime', 'Approval timeout', ['승인', '제한시간']),
  field('adminAgenticAlwaysAllow', 'agent-runtime', 'Always allow', ['승인']),
  field('adminAgenticTerminalBackend', 'agent-runtime', 'Terminal backend', ['터미널']),
  field('adminAgenticTerminalTimeoutMs', 'agent-runtime', 'Terminal timeout', ['터미널', '제한시간']),
  field('adminAgenticPythonPath', 'agent-runtime', 'Python path', ['실행환경']),
  field('adminAgenticCodeMode', 'agent-runtime', 'Code mode', ['실행환경']),
  field('adminAgenticSkillManageEnabled', 'agent-runtime', 'Skill 관리 허용', ['skill']),
  field('adminAgenticSkillGuardMode', 'agent-runtime', 'Skill guard mode', ['skill']),
  field('adminLogLevel', 'records', '로그 상세 수준', ['log']),
  field('adminLogRotateMaxBytes', 'records', '로그 파일 최대 크기', ['log', 'rotation']),
  field('adminLogRotateMaxFiles', 'records', '로그 보관 개수', ['log', 'rotation'])
]);

function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase();
}

function adminSettingById(id) {
  const key = String(id || '');
  return ADMIN_SETTING_FIELDS.find((row) => row.id === key) || null;
}

function searchAdminSettings(query, options = {}) {
  const normalizedQuery = normalizeSearchText(query).trim();
  const modifiedOnly = options.modifiedOnly === true;
  const dirtyKeys = new Set(options.dirtyKeys || []);
  return ADMIN_SETTING_FIELDS.filter((row) => {
    if (modifiedOnly && !dirtyKeys.has(row.id)) return false;
    if (!normalizedQuery) return true;
    const haystack = normalizeSearchText([
      row.id,
      row.page,
      row.label,
      ...row.keywords
    ].join(' '));
    return haystack.includes(normalizedQuery);
  });
}

function groupAdminSearchResults(results) {
  const rows = Array.isArray(results) ? results.filter(Boolean) : [];
  return Object.fromEntries(
    adminPageKeys()
      .map((page) => [page, rows.filter((row) => row.page === page)])
      .filter(([, pageRows]) => pageRows.length > 0)
  );
}

module.exports = {
  ADMIN_SETTING_FIELDS,
  adminSettingById,
  groupAdminSearchResults,
  searchAdminSettings
};
