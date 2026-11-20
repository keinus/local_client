// Display data for the review prototype. Field IDs follow the existing admin registry.
const previewCatalog = (() => {
  const pages = {
    settings: { title: '환경 설정', icon: 'sliders', description: 'AI 서버와 기본 모델, 검색 근거, 에이전트 실행 방식을 정합니다.' },
    tools: { title: '도구 관리', icon: 'network', description: '에이전트가 사용할 스킬과 MCP 서버를 관리합니다.' },
    operations: { title: '작업과 기록', icon: 'activity', description: '작업 상태와 대화 기록을 확인하고 검색 인덱스와 로그 보관 설정을 관리합니다.' }
  };
  const detailViews = {
    'settings/model': { title: '모델과 연결 옵션' },
    'settings/search': { title: '검색 옵션' },
    'settings/agent': { title: '에이전트 옵션' },
    'tools/json': { title: 'MCP 서버 JSON 편집' },
    'operations/maintenance': { title: '인덱스 유지보수' },
    'operations/logs': { title: '로그 설정' }
  };
  const models = {
    'Qwen3.8-27B': { context: 131072, output: 16384, effort: true, budget: false },
    'Qwen3.5-27B': { context: 65536, output: 8192, effort: false, budget: false },
    'archive-reasoner': { context: 32768, output: 4096, effort: false, budget: true }
  };
  const firstServer = 'http://127.0.0.1:1234/v1';
  const fields = [];
  const groups = {};
  const text = (id, label, initial, hint, extra = {}) => ({ id, label, initial, hint, type: 'text', ...extra });
  const number = (id, label, initial, min, max, unit, hint, extra = {}) => ({ id, label, initial: String(initial), min, max, unit, hint, step: 1, type: 'number', ...extra });
  const toggle = (id, label, initial, hint, aliases = '') => ({ id, label, initial, hint, aliases, type: 'checkbox' });
  const select = (id, label, initial, choices, hint, extra = {}) => ({ id, label, initial, choices, hint, type: 'select', ...extra });
  function group(view, key, name, icon, rows, note = '') {
    const page = view.split('/')[0];
    groups[key] = { view, name, icon, note };
    fields.push(...rows.map(row => ({ ...row, page, view, section: key, group: name })));
  }
  group('settings', 'connection', 'AI 서버 연결', 'server', [
    text('adminBaseUrl', '서버 주소', firstServer, 'API 경로 포함 · LM Studio /v1, Open WebUI /openai', { type: 'url', aliases: 'base url upstream 연결 endpoint' }),
    select('adminModelSelect', '기본 모델', 'Qwen3.8-27B', Object.keys(models), '새 채팅과 에이전트에 적용', { aliases: '사용할 모델 model 카탈로그' })
  ]);
  group('settings/model', 'model', '모델별 응답 설정', 'sliders', [
    number('adminContextWindowTokens', '전체 문맥 한도', 0, 0, 2097152, '토큰', '입력과 출력이 공유하는 한도입니다. 0이면 모델에서 자동으로 가져옵니다.', { perModel: true, aliases: '컨텍스트 윈도우 context window' }),
    number('adminTemperature', '응답 다양성', '', 0, 2, '', '값이 낮을수록 응답이 일정해집니다. 비우면 서버 기본값을 사용합니다.', { perModel: true, step: 'any', optional: true, aliases: 'temperature 온도 샘플링' }),
    select('adminReasoningEffort', '추론 강도', '', [['', '서버 기본값'], ['low', '낮음 · low'], ['medium', '보통 · medium'], ['xhigh', '매우 높음 · xhigh']], '카탈로그가 안내하는 강도 중에서 선택합니다.', { perModel: true, capability: 'effort', aliases: '리즈닝 에포트 reasoning effort' }),
    number('adminReasoningBudgetTokens', '추론 토큰 예산', '', -1, 2147483647, '토큰', '이 예시 모델은 0이면 추론 중단, -1이면 API 기본값을 사용합니다.', { perModel: true, capability: 'budget', optional: true, aliases: '리즈닝 버짓 reasoning budget' }),
    number('adminMaxCompletionTokens', '출력·추론 합산 한도', '', 1, 2147483647, '토큰', '응답 본문과 추론에 사용할 토큰의 합입니다. 비우면 서버 기본값을 사용합니다.', { perModel: true, optional: true, aliases: 'max_tokens max_completion_tokens' })
  ]);
  group('settings/model', 'routes', '요청 경로와 제한시간', 'network', [
    text('adminUpstreamModelCatalogPath', '모델 목록 경로', '/v1/models', '서버가 모델 목록을 제공하는 경로입니다.', { aliases: 'upstream models endpoint' }),
    text('adminUpstreamChatCompletionsPath', '채팅 완료 경로', '/v1/chat/completions', '서버의 Chat Completions 경로입니다.', { aliases: 'upstream chat completions' }),
    number('adminUpstreamTimeoutMs', 'API 응답 제한시간', 900000, 1, null, 'ms', '응답 또는 다음 스트림 데이터를 기다리는 최대 시간입니다.', { aliases: 'timeout 시간 초과' })
  ]);
  group('settings/model', 'file-write', '긴 파일 쓰기', 'file', [
    toggle('adminFileWriteChunkingEnabled', '파일 쓰기 분할 사용', true, '큰 파일을 쓸 때 서버 연결이 끊기면 사용하세요.', '프록시 청크 nginx'),
    number('adminFileWriteChunkMaxChars', '호출당 파일 내용 최대 길이', 4000, 256, 64000, '자', '한 번의 호출에서 모델이 쓰도록 안내할 글자 수입니다.')
  ]);
  group('settings', 'defaults', '검색과 실행 기본값', 'sliders', [
    toggle('adminRagEnabledDefault', '새 채팅에서 내 자료 검색', true, '새 대화를 시작할 때 Wiki에서 답변 근거를 찾습니다.', 'RAG 기본 사용'),
    number('adminDocTopKDefault', '답변에 넣을 최대 근거 수', 25, 1, 50, '개', 'Wiki와 MCP에서 고른 근거를 합한 개수입니다.', { aliases: '문서 개수 통합 Top-K' }),
    select('adminAgenticExecutionApproval', '명령 실행 승인', 'manual', [['manual', '사용자에게 확인'], ['always', '항상 승인']], '에이전트가 로컬 파일을 변경하거나 명령을 실행할 때 적용합니다.')
  ]);
  group('settings/search', 'size', '근거 구성과 전송 크기', 'sliders', [
    toggle('adminRagMcpSearchEnabled', 'MCP 검색 결과도 포함', true, '검색이 허용된 MCP 서버의 결과를 Wiki 근거와 함께 사용합니다.'),
    number('adminContextDocsMaxChars', '근거 본문 길이', 52000, 2000, 1000000, '자', '근거 원문을 압축해 담을 때 사용할 문자 예산입니다.', { aliases: '근거 context 문맥 budget' }),
    number('adminUpstreamMaxBytes', '서버 요청 최대 크기', 100000, 32768, 8388608, 'B', '모델 서버에 보낼 JSON 요청의 최대 크기입니다.', { aliases: 'upstream json budget bytes' }),
    toggle('adminReversePacking', '관련도 높은 근거를 마지막에 배치', true, '중요한 근거를 모델 입력의 끝에 가깝게 둡니다.', '근거 배치 reverse packing'),
    toggle('adminWikiIncludeNeedsRefreshInRag', '갱신이 필요한 Wiki도 포함', false, '아직 갱신하지 않은 문서도 후보로 사용합니다.', '최신성 stale')
  ]);
  group('settings/search', 'channels', '검색 채널', 'search', [
    toggle('adminWikiSemanticSearchEnabled', '의미 기반 벡터 검색', true, '문서의 의미를 비교해 후보를 찾습니다.', 'ANN semantic vector'),
    number('adminWikiAnnLimit', '벡터 후보 수', 60, 1, 1000, '개', '의미 기반 검색에서 검토할 문서 수입니다.', { aliases: 'ANN candidates' }),
    number('adminWikiBm25Limit', '단어 일치 후보 수', 40, 1, 1000, '개', '입력한 단어와 일치하는 BM25 후보 수입니다.', { aliases: 'BM25 candidates FTS' }),
    number('adminWikiNgramLimit', '부분 일치 후보 수', 40, 1, 1000, '개', '식별자나 단어 일부가 일치하는 후보 수입니다.', { aliases: 'n-gram candidates' }),
    number('adminWikiSemanticScoreThreshold', '최소 유사도 점수', 0.7, 0, 1, '', '점수가 낮은 문서를 제외합니다.', { aliases: 'score cutoff threshold', step: 0.01 })
  ]);
  group('settings/search', 'ranking', '순서와 연결 문서', 'network', [
    select('adminWikiSearchRankingMode', '검색 결과 순서', 'vector_first', [['vector_first', '벡터 우선'], ['weighted_rrf', '가중 순위 결합 · RRF']], '벡터 우선으로 모으거나 채널별 순위를 합칩니다.'),
    number('adminWikiDenseTopK', '먼저 담을 벡터 문서', 20, 1, 1000, '개', '벡터 우선 방식의 기본 문서 수입니다.'),
    number('adminWikiBm25AppendTopN', 'BM25 추가 상한', 2, 0, 1000, '개', '중복을 빼고 추가할 최대 문서 수입니다.'),
    number('adminWikiBm25MinAppend', 'BM25 최소 추가', 0, 0, 1000, '개', '후보가 충분할 때 단어 일치 결과를 위해 확보할 자리입니다.'),
    toggle('adminWikiGraphEnabled', '연결 문서 확장', true, '상위 문서에서 직접 링크한 문서까지 찾습니다.', 'graph expansion'),
    number('adminWikiGraphAppendTopN', '연결 문서 추가 상한', 3, 0, 1000, '개', '중복을 제외하고 추가할 연결 문서 수입니다.', { aliases: '그래프' }),
    number('adminGraphContextMaxTokens', '연결 문서 토큰 상한', 1200, 0, 32000, '토큰', '연결 문서의 본문과 출처에 쓸 토큰 수입니다.', { aliases: '그래프 문맥' }),
    number('adminWikiGraphTotalLimit', '연결 문서 후보 수', 10, 1, 1000, '개', '선택 전에 검토할 그래프 후보의 상한입니다.', { aliases: 'graph candidates' })
  ]);
  group('settings/search', 'embedding', '임베딩과 인덱싱', 'cpu', [
    number('adminWikiEmbeddingTimeoutMs', '임베딩 제한시간', 60000, 1000, null, 'ms', '임베딩 응답을 기다리는 최대 시간입니다.', { aliases: 'embedding timeout' }),
    number('adminWikiEmbeddingBatchSize', '시작 배치 크기', 16, 1, 128, '개', '처음 함께 처리할 문서 조각 수입니다.', { aliases: 'embedding batch' }),
    number('adminWikiEmbeddingMaxBatchSize', '최대 배치 크기', 32, 1, 128, '개', '한 번에 처리할 문서 조각 수의 상한입니다.', { aliases: 'embedding max batch' }),
    number('adminWikiSearchProjectionPipelineDepth', '인덱싱 파이프라인 깊이', 2, 1, 4, '', '문서 조각 준비부터 색인 저장까지 동시에 처리할 단계 수입니다.', { aliases: 'projection pipeline' }),
    toggle('adminWikiSearchLexicalFirst', '단어 검색 결과 먼저 공개', true, '벡터가 준비되는 동안 단어와 링크 검색을 먼저 사용합니다.', 'lexical 우선'),
    toggle('adminWikiEmbeddingCacheEnabled', '임베딩 캐시 사용', true, '같은 문서 조각을 다시 처리할 때 이전 임베딩을 활용합니다.', 'embedding cache')
  ]);
  group('settings/search', 'weights', '순위 결합 가중치', 'sliders', [
    number('adminWikiRrfK', '순위 결합 계수', 60, 1, 1000, '', '검색 방식이 가중 순위 결합일 때 적용됩니다.', { aliases: 'RRF k' }),
    ...[['Ann', '벡터 · ANN', 1], ['Bm25', '단어 · BM25', 0.85], ['Ngram', '부분 일치 · n-gram', 0.7], ['Exact', '완전 일치 · Exact', 1.2], ['Graph', '연결 · Graph', 0.2]].map(([key, label, value]) =>
      number('adminWiki' + key + 'Weight', label + ' 가중치', value, 0, 10, '', '', { aliases: key + ' weight RRF', step: 0.05 }))
  ], '검색 방식에서 가중 순위 결합(RRF)을 선택할 때 쓰는 값입니다.');
  group('settings/agent', 'execution', '승인 대기와 자료 검색', 'bot', [
    number('adminAgenticApprovalTimeoutMs', '승인 대기시간', 300000, 1000, null, 'ms', '정해진 시간 안에 승인하지 않으면 요청을 거절합니다.'),
    toggle('adminAgenticRagEnabled', '내 자료에서 근거 찾기', true, '다음 요청부터 관련 Wiki 발췌와 출처를 에이전트에 전달합니다.', 'Agentic RAG')
  ]);
  group('settings/agent', 'engine', '에이전트 모델 연결', 'server', [
    text('adminAgenticApiMode', '모델 호출 방식', 'Responses · Codex', '에이전트에는 Responses API와 도구 호출을 지원하는 서버가 필요합니다.', { readonly: true, aliases: 'agentic api' }),
    text('adminUpstreamResponsesPath', 'Responses 경로', '/v1/responses', '서버에서 지정한 에이전트용 모델 호출 경로입니다.')
  ]);
  group('operations/logs', 'policy', '기록 수준과 보관 용량', 'file', [
    select('adminLogLevel', '로그 상세 수준', 'INFO', [['OFF', '기록 안 함 · OFF'], ['ERROR', '오류만 · ERROR'], ['INFO', '일반 운영 · INFO'], ['DEBUG', '상세 진단 · DEBUG']], '상세 진단을 선택하면 로그 파일이 빠르게 커질 수 있습니다.'),
    number('adminLogRotateMaxBytes', '파일 하나의 최대 크기', 20, 1, null, 'MB', '이 크기를 넘으면 새 로그 파일에 기록합니다.'),
    number('adminLogRotateMaxFiles', '보관할 로그 파일 수', 5, 1, null, '개', '로그를 교체한 뒤 보관할 파일 개수입니다.')
  ]);
  return { pages, detailViews, fields, groups, models, firstServer };
})();
