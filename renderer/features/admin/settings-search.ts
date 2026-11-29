const { adminPageTitle, adminViewKeys } = require('./navigation');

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
  field('adminBaseUrl', 'settings', '서버 주소', ['Base URL', 'server', 'upstream', '연결', 'base url upstream 연결 endpoint']),
  field('adminFileWriteChunkingEnabled', 'settings/model', '파일 쓰기 분할 사용', ['nginx', 'proxy', '프록시', '청크', '연결 끊김', '프록시 청크 nginx']),
  field('adminFileWriteChunkMaxChars', 'settings/model', '호출당 파일 내용 최대 길이', ['4000', '분할', '청크', '응답', '길이']),
  field('adminModelSelect', 'settings', '기본 모델', ['model', '사용할 모델 model 카탈로그']),
  field('adminTemperature', 'settings/model', '응답 다양성', ['Temperature (온도)', 'sampling', '샘플링', '무작위성', '창의성', 'temperature 온도 샘플링']),
  field('adminReasoningEffort', 'settings/model', '추론 강도', ['리즈닝 에포트', 'reasoning', 'effort', '추론', '강도', '리즈닝 에포트 reasoning effort']),
  field('adminReasoningBudgetTokens', 'settings/model', '추론 토큰 예산', ['리즈닝 버짓', 'reasoning', 'thinking', 'budget', '추론', '무제한', '예산', '리즈닝 버짓 reasoning budget']),
  field('adminMaxCompletionTokens', 'settings/model', '출력·추론 합산 한도', ['출력 및 추론 예산', 'max_tokens', 'max_completion_tokens', '합산', 'tokens', 'max_tokens max_completion_tokens']),
  field('adminUpstreamModelCatalogPath', 'settings/model', '모델 목록 경로', ['Upstream models', 'endpoint', 'path', 'upstream models endpoint']),
  field('adminUpstreamChatCompletionsPath', 'settings/model', '채팅 완료 경로', ['Upstream chat', 'endpoint', 'path', 'upstream chat completions']),
  field('adminUpstreamTimeoutMs', 'settings/model', 'API 응답 제한시간', ['timeout', 'idle', 'timeout 시간 초과']),
  field('adminPersonalSystemPrompt', 'settings', '개인 시스템 프롬프트', ['채팅 지침', '사용자 프롬프트', '맞춤 지침', 'system prompt', 'custom instructions']),
  field('adminRagEnabledDefault', 'settings', '새 채팅에서 내 자료 검색', ['RAG 기본 사용', '검색', '근거']),
  field('adminRagMcpSearchEnabled', 'settings/search', 'MCP 검색 결과도 포함', ['MCP 데이터 근거 사용', '검색', '근거']),
  field('adminDocTopKDefault', 'settings', '답변에 넣을 최대 근거 수', ['Top-K', '문서', '개수', '문서 개수 통합 Top-K']),
  field('adminContextWindowTokens', 'settings/model', '전체 문맥 한도', ['컨텍스트 윈도우', 'context window', 'token', '토큰', '전체', '입력', '출력', '자동', '모델', 'budget', '문맥', '컨텍스트 윈도우 context window']),
  field('adminContextDocsMaxChars', 'settings/search', '근거 본문 길이', ['근거 context', 'budget', '문맥', '근거 context 문맥 budget']),
  field('adminUpstreamMaxBytes', 'settings/search', '서버 요청 최대 크기', ['Upstream JSON budget', 'bytes', '응답', 'upstream json budget bytes']),
  field('adminReversePacking', 'settings/search', '관련도 높은 근거를 마지막에 배치', ['Reverse Packing', '순서', '배치', '근거 배치 reverse packing']),
  field('adminWikiSemanticSearchEnabled', 'settings/search', '의미 기반 벡터 검색', ['ANN vector search', 'semantic', 'vector', 'ANN semantic vector']),
  field('adminWikiAnnLimit', 'settings/search', '벡터 후보 수', ['ANN candidates', 'vector', 'limit']),
  field('adminWikiBm25Limit', 'settings/search', '단어 일치 후보 수', ['BM25 candidates', 'fts', 'limit', 'BM25 candidates FTS']),
  field('adminWikiSearchRankingMode', 'settings/search', '검색 결과 순서', ['검색 순서', 'vector_first', 'RRF', '벡터 우선']),
  field('adminWikiDenseTopK', 'settings/search', '먼저 담을 벡터 문서', ['벡터 우선 수', 'dense', 'topK']),
  field('adminWikiBm25AppendTopN', 'settings/search', 'BM25 추가 상한', ['중복', 'append']),
  field('adminWikiBm25MinAppend', 'settings/search', 'BM25 최소 추가', ['최소 2개', 'minimum']),
  field('adminWikiGraphAppendTopN', 'settings/search', '연결 문서 추가 상한', ['그래프 추가 상한', '1단계', '중복', 'graph', '그래프']),
  field('adminGraphContextMaxTokens', 'settings/search', '연결 문서 토큰 상한', ['그래프 토큰 상한', '문맥', 'graph', 'tokens', '그래프 문맥']),
  field('adminWikiNgramLimit', 'settings/search', '부분 일치 후보 수', ['n-gram candidates', 'partial', 'limit']),
  field('adminWikiGraphEnabled', 'settings/search', '연결 문서 확장', ['Graph expansion', 'link', 'graph expansion']),
  field('adminWikiGraphTotalLimit', 'settings/search', '연결 문서 후보 수', ['Graph candidates', 'link', 'limit', 'graph candidates']),
  field('adminWikiRrfK', 'settings/search', '순위 결합 계수', ['RRF k', 'fusion', 'ranking']),
  field('adminWikiAnnWeight', 'settings/search', '벡터 · ANN 가중치', ['ANN weight', 'rrf', 'Ann weight RRF']),
  field('adminWikiBm25Weight', 'settings/search', '단어 · BM25 가중치', ['BM25 weight', 'rrf', 'Bm25 weight RRF']),
  field('adminWikiNgramWeight', 'settings/search', '부분 일치 · n-gram 가중치', ['n-gram weight', 'rrf', 'Ngram weight RRF']),
  field('adminWikiExactWeight', 'settings/search', '완전 일치 · Exact 가중치', ['Exact weight', 'rrf', 'Exact weight RRF']),
  field('adminWikiGraphWeight', 'settings/search', '연결 · Graph 가중치', ['Graph weight', 'rrf', 'Graph weight RRF']),
  field('adminWikiIncludeNeedsRefreshInRag', 'settings/search', '갱신이 필요한 Wiki도 포함', ['갱신 필요 Wiki 포함', 'stale', '최신성 stale']),
  field('adminWikiSemanticScoreThreshold', 'settings/search', '최소 유사도 점수', ['Score cutoff', 'threshold', 'score cutoff threshold']),
  field('adminWikiEmbeddingTimeoutMs', 'settings/search', '임베딩 제한시간', ['Embedding timeout', '제한시간', 'embedding timeout']),
  field('adminWikiEmbeddingBatchSize', 'settings/search', '시작 배치 크기', ['Embedding batch', '임베딩', '배치', 'embedding batch']),
  field('adminWikiEmbeddingMaxBatchSize', 'settings/search', '최대 배치 크기', ['Embedding max batch', '임베딩', '최대 배치', 'embedding max batch']),
  field('adminWikiSearchProjectionPipelineDepth', 'settings/search', '인덱싱 파이프라인 깊이', ['Projection pipeline', '인덱싱', '파이프라인', 'projection pipeline']),
  field('adminWikiSearchLexicalFirst', 'settings/search', '단어 검색 결과 먼저 공개', ['Lexical 우선', 'BM25', '백그라운드 벡터', 'lexical 우선']),
  field('adminWikiEmbeddingCacheEnabled', 'settings/search', '임베딩 캐시 사용', ['Embedding cache', '임베딩 재사용', 'embedding cache']),
  field('adminAgenticApiMode', 'settings/agent', '모델 호출 방식', ['Agentic API', 'Codex', 'Responses', '모델', '호출', 'agentic api']),
  field('adminUpstreamResponsesPath', 'settings/agent', 'Responses 경로', ['API', '모델', '호출']),
  field('adminAgenticRagEnabled', 'settings/agent', '내 자료에서 근거 찾기', ['지식 검색(RAG) 사용', 'Agentic', 'Wiki', '검색', '근거', '도구', 'Agentic RAG']),
  field('adminAgenticExecutionApproval', 'settings', '명령 실행 승인', ['승인 방식', '항상 승인', '사용자 승인', '명령 실행']),
  field('adminAgenticApprovalTimeoutMs', 'settings/agent', '승인 대기시간', ['Approval timeout', '승인', '제한시간']),
  field('adminLogLevel', 'operations/logs', '로그 상세 수준', ['log']),
  field('adminLogRotateMaxBytes', 'operations/logs', '파일 하나의 최대 크기', ['로그 파일 최대 크기', 'log', 'rotation']),
  field('adminLogRotateMaxFiles', 'operations/logs', '보관할 로그 파일 수', ['로그 보관 개수', 'log', 'rotation'])
]);

const FINDER_TARGETS = Object.freeze([
  field('admin-ai-connection-heading', 'settings', 'AI 서버 연결', ['모델 서버', 'upstream']),
  field('admin-retrieval-defaults-heading', 'settings', '검색과 실행 기본값', ['근거', 'RAG', '승인']),
  field('openAdminTokenDialog', 'settings', 'API 토큰 등록·교체', ['API 키', '암호', 'token', '인증', 'Bearer', 'JWT', '프로필', '보관']),
  field('checkAdminConnectionBtn', 'settings', '서버 연결 확인', ['응답 시간', '상태', 'ping']),
  field('refreshAdminModelCatalogBtn', 'settings', '모델 목록 새로고침', ['동기화', '카탈로그']),
  field('adminEditModel', 'settings/model', '편집할 모델', ['모델별 응답 설정', '생성 옵션']),
  field('admin-routes-heading', 'settings/model', '서버 요청 경로', ['endpoint', '고급 연결']),
  field('admin-file-write-heading', 'settings/model', '긴 파일 쓰기', ['파일 분할', 'chunk']),
  field('admin-search-size', 'settings/search', '근거 구성과 전송 크기', ['검색 예산']),
  field('admin-search-channels', 'settings/search', '검색 채널', ['검색 후보 조정', '고급 검색']),
  field('admin-search-ranking', 'settings/search', '순서와 연결 문서', ['정렬', '랭킹']),
  field('admin-search-weights', 'settings/search', '순위 결합 가중치', ['RRF', '검색 가중치']),
  field('admin-search-embedding', 'settings/search', '임베딩과 인덱싱', ['embedding', '색인']),
  field('admin-agent-execution-heading', 'settings/agent', '승인 대기와 자료 검색', ['에이전트 실행']),
  field('admin-agent-engine-heading', 'settings/agent', '에이전트 모델 연결', ['Codex', '엔진']),
  field('admin-skills-page-title', 'tools', '설치된 스킬', ['skill', '스킬 라이브러리']),
  field('adminSkillNewBtn', 'tools', '새 스킬', ['skill', '생성']),
  field('adminSkillImportBtn', 'tools', '스킬 폴더 가져오기', ['skill', '가져오기']),
  field('adminSkillPackMount', 'tools', '스킬 팩', ['skill', 'superpowers']),
  field('admin-mcp-page-title', 'tools', 'MCP 서버', ['서버 관리', '도구', '연결 상태']),
  field('adminMcpAddBtn', 'tools', 'MCP 서버 추가', ['설치', '도구', 'manifest', 'zip']),
  field('adminAgenticMcpJson', 'tools/json', 'MCP 서버 JSON 편집', ['mcp', '서버 설정', '환경 변수']),
  field('admin-jobs-heading', 'operations', '백그라운드 작업', ['작업 목록', 'jobs', '상태', '취소']),
  field('admin-processes-heading', 'operations', '백그라운드 프로세스', ['실행 중', '터미널', '프로세스 종료']),
  field('admin-history-heading', 'operations', '저장된 대화', ['기록', '대화 내역', 'history']),
  field('adminPrewarmEmbeddingBtn', 'operations/maintenance', '임베딩 준비', ['prewarm', '진단']),
  field('adminFullRebuildVectorIndexBtn', 'operations/maintenance', '전체 재색인', ['인덱스 다시 만들기', 'rebuild']),
  field('adminDrainVectorSyncBtn', 'operations/maintenance', '대기열 처리', ['큐', '인덱스']),
  field('adminRebuildVectorIndexBtn', 'operations/maintenance', '부분 복구', ['검색 인덱스 복구'])
]);

function adminSettingById(id) {
  return ADMIN_SETTING_FIELDS.find(row => row.id === id) || FINDER_TARGETS.find(row => row.id === id) || null;
}

function filterResults(rows, query, options) {
  const words = String(query || '').normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const dirty = new Set(options.dirtyKeys || []);
  return rows.filter(row => {
    if (options.modifiedOnly && !dirty.has(row.id)) return false;
    const text = [row.id, row.label, adminPageTitle(row.page), row.page, ...row.keywords].join(' ').normalize('NFKC').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

function searchAdminSettings(query, options = {}) {
  return filterResults(ADMIN_SETTING_FIELDS, query, options);
}

function finderResults(query, options = {}) {
  const views = adminViewKeys().map(page => field('adminPageTitle', page, adminPageTitle(page)));
  if (!String(query || '').trim() && !options.modifiedOnly) return views.filter(row => !row.page.includes('/'));
  return filterResults([...ADMIN_SETTING_FIELDS, ...FINDER_TARGETS, ...views], query, options);
}

function groupAdminSearchResults(results) {
  const rows = Array.isArray(results) ? results.filter(Boolean) : [];
  return Object.fromEntries(adminViewKeys()
    .map(page => [page, rows.filter(row => row.page === page)])
    .filter(([, pageRows]) => pageRows.length));
}

module.exports = { ADMIN_SETTING_FIELDS, adminSettingById, finderResults, groupAdminSearchResults, searchAdminSettings };
