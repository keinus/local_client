const { BYTES_PER_MB } = require('../../../shared/attachments');
const { PERSONAL_SYSTEM_PROMPT_MAX_CHARS } = require('../../../../src/chatRequestPolicy');
const { settingRow, numberSetting, toggleSetting, sectionLink } = require('../settings-markup');

function createAdminRetrievalPage({ state, configHelpers, jobsView }) {
  function retrievalDefaultsHtml() {
    const config = state.configSnapshot?.saved?.agentic || state.configSnapshot?.applied?.agentic || {};
    const manualApproval = config.approvals?.executionMode === 'manual';
    return `
      <div class="admin-page-panel" data-admin-page-panel="settings">
        <section class="admin-sheet admin-sheet-end" aria-labelledby="admin-chat-instructions-heading">
          <header class="admin-section-heading">
            <h2 id="admin-chat-instructions-heading" tabindex="-1">채팅 지침</h2>
          </header>
          <div class="admin-settings-list">
            ${settingRow('adminPersonalSystemPrompt', '개인 시스템 프롬프트',
              `<textarea id="adminPersonalSystemPrompt" rows="4" maxlength="${PERSONAL_SYSTEM_PROMPT_MAX_CHARS}" aria-describedby="adminPersonalSystemPromptHint" placeholder="핵심을 먼저 답하고 근거를 목록으로 정리해 주세요."></textarea>`,
              '채팅의 기본 지침에 추가됩니다. 비워 두면 기본 지침만 사용합니다.')}
          </div>
        </section>
        <section class="admin-sheet admin-sheet-end" aria-labelledby="admin-retrieval-defaults-heading">
          <header class="admin-section-heading">
            <h2 id="admin-retrieval-defaults-heading" tabindex="-1">검색과 실행 기본값</h2>
            <div class="admin-inline-controls">
              ${sectionLink('settings/search', '검색 옵션')}
              ${sectionLink('settings/agent', '에이전트 옵션')}
            </div>
          </header>
          <div class="admin-settings-list">
            ${toggleSetting('adminRagEnabledDefault', '새 채팅에서 내 자료 검색',
              '새 대화를 시작할 때 Wiki에서 답변 근거를 찾습니다.')}
            ${numberSetting('adminDocTopKDefault', '답변에 넣을 최대 근거 수',
              'Wiki와 MCP에서 고른 근거를 합한 개수입니다.',
              { min: 1, max: 50, value: 25, unit: '개', rangeStep: 1 })}
            ${settingRow('adminAgenticExecutionApproval', '명령 실행 승인', `
              <select id="adminAgenticExecutionApproval" aria-describedby="adminAgenticExecutionApprovalHint">
                <option value="manual"${manualApproval ? ' selected' : ''}>사용자에게 확인</option>
                <option value="always"${manualApproval ? '' : ' selected'}>항상 승인</option>
              </select>`, '에이전트가 로컬 파일을 변경하거나 명령을 실행할 때 적용합니다.')}
          </div>
        </section>
      </div>`;
  }

  function retrievalPageHtml() {
    return `
      ${retrievalDefaultsHtml()}
      <section class="admin-page-panel" data-admin-page-panel="settings/search" aria-label="검색 옵션" hidden>
        <section class="admin-sheet">
          <details class="admin-advanced-disclosure" name="admin-search-options" open>
            <summary id="admin-search-size">근거 구성과 전송 크기</summary>
            <div class="admin-settings-list">
              ${toggleSetting('adminRagMcpSearchEnabled', 'MCP 검색 결과도 포함',
                '검색이 허용된 MCP 서버의 결과를 Wiki 근거와 함께 사용합니다.')}
              ${numberSetting('adminContextDocsMaxChars', '근거 본문 길이',
                '근거 원문을 압축해 담을 때 사용할 문자 예산입니다.',
                { min: 2000, max: 1000000, step: 1000, value: 52000, unit: '자', rangeStep: 1000 })}
              ${numberSetting('adminUpstreamMaxBytes', '서버 요청 최대 크기',
                '모델 서버에 보낼 JSON 요청의 최대 크기입니다.',
                { min: 32768, max: 8 * BYTES_PER_MB, value: 100 * 1024, unit: 'B', rangeStep: 1000 })}
              ${toggleSetting('adminReversePacking', '관련도 높은 근거를 마지막에 배치',
                '중요한 근거를 모델 입력의 끝에 가깝게 둡니다.')}
              ${toggleSetting('adminWikiIncludeNeedsRefreshInRag', '갱신이 필요한 Wiki도 포함',
                '아직 갱신하지 않은 문서도 근거 후보로 사용합니다.')}
            </div>
          </details>
          <details class="admin-advanced-disclosure" name="admin-search-options">
            <summary id="admin-search-channels">검색 채널</summary>
            <div class="admin-settings-list">
              ${toggleSetting('adminWikiSemanticSearchEnabled', '의미 기반 벡터 검색',
                '문서의 의미를 비교해 후보를 찾습니다.')}
              ${numberSetting('adminWikiAnnLimit', '벡터 후보 수', '의미 기반 검색에서 검토할 문서 수입니다.',
                { min: 1, max: 1000, value: 60, unit: '개' })}
              ${numberSetting('adminWikiBm25Limit', '단어 일치 후보 수', '입력한 단어와 일치하는 BM25 후보 수입니다.',
                { min: 1, max: 1000, value: 40, unit: '개' })}
              ${numberSetting('adminWikiNgramLimit', '부분 일치 후보 수', '식별자나 단어 일부가 일치하는 후보 수입니다.',
                { min: 1, max: 1000, value: 40, unit: '개' })}
              ${numberSetting('adminWikiSemanticScoreThreshold', '최소 유사도 점수', '점수가 낮은 문서를 제외합니다.',
                { min: 0, max: 1, step: 0.01, value: 0.7 })}
            </div>
          </details>
          <details class="admin-advanced-disclosure" name="admin-search-options">
            <summary id="admin-search-ranking">순서와 연결 문서</summary>
            <div class="admin-settings-list">
              ${settingRow('adminWikiSearchRankingMode', '검색 결과 순서', `
                <select id="adminWikiSearchRankingMode" aria-describedby="adminWikiSearchRankingModeHint">
                  <option value="vector_first">벡터 우선</option>
                  <option value="weighted_rrf">가중 순위 결합 · RRF</option>
                </select>`, '벡터 우선으로 모으거나 채널별 순위를 합칩니다.')}
              ${numberSetting('adminWikiDenseTopK', '먼저 담을 벡터 문서', '벡터 우선 방식의 기본 문서 수입니다.',
                { min: 1, max: 1000, value: 20, unit: '개' })}
              ${numberSetting('adminWikiBm25AppendTopN', 'BM25 추가 상한', '중복을 빼고 추가할 최대 문서 수입니다.',
                { min: 0, max: 1000, value: 2, unit: '개' })}
              ${numberSetting('adminWikiBm25MinAppend', 'BM25 최소 추가', '후보가 충분할 때 단어 일치 결과를 위해 확보할 자리입니다.',
                { min: 0, max: 1000, value: 0, unit: '개' })}
              ${toggleSetting('adminWikiGraphEnabled', '연결 문서 확장', '상위 문서에서 직접 링크한 문서까지 찾습니다.')}
              ${numberSetting('adminWikiGraphAppendTopN', '연결 문서 추가 상한', '중복을 제외하고 추가할 연결 문서 수입니다.',
                { min: 0, max: 1000, value: 3, unit: '개' })}
              ${numberSetting('adminGraphContextMaxTokens', '연결 문서 토큰 상한', '연결 문서의 본문과 출처에 쓸 토큰 수입니다.',
                { min: 0, max: 32000, value: 1200, unit: '토큰' })}
              ${numberSetting('adminWikiGraphTotalLimit', '연결 문서 후보 수', '선택 전에 검토할 그래프 후보의 상한입니다.',
                { min: 1, max: 1000, value: 10, unit: '개' })}
            </div>
          </details>
          <details class="admin-advanced-disclosure" name="admin-search-options">
            <summary id="admin-search-weights">순위 결합 가중치</summary>
            <div class="admin-settings-list">
              <p class="admin-section-copy">검색 방식에서 가중 순위 결합(RRF)을 선택할 때 쓰는 값입니다.</p>
              ${numberSetting('adminWikiRrfK', '순위 결합 계수', '채널별 순위를 합칠 때 사용하는 계수입니다.',
                { min: 1, max: 1000, value: 60 })}
              ${numberSetting('adminWikiAnnWeight', '벡터 · ANN 가중치', '', { min: 0, max: 10, step: 0.05, value: 1 })}
              ${numberSetting('adminWikiBm25Weight', '단어 · BM25 가중치', '', { min: 0, max: 10, step: 0.05, value: 0.85 })}
              ${numberSetting('adminWikiNgramWeight', '부분 일치 · n-gram 가중치', '', { min: 0, max: 10, step: 0.05, value: 0.7 })}
              ${numberSetting('adminWikiExactWeight', '완전 일치 · Exact 가중치', '', { min: 0, max: 10, step: 0.05, value: 1.2 })}
              ${numberSetting('adminWikiGraphWeight', '연결 · Graph 가중치', '', { min: 0, max: 10, step: 0.05, value: 0.2 })}
            </div>
          </details>
          <details class="admin-advanced-disclosure" name="admin-search-options">
            <summary id="admin-search-embedding">임베딩과 인덱싱</summary>
            <div class="admin-settings-list">
              ${numberSetting('adminWikiEmbeddingTimeoutMs', '임베딩 제한시간', '임베딩 응답을 기다리는 최대 시간입니다.',
                { min: 1000, value: 60000, unit: 'ms' })}
              ${numberSetting('adminWikiEmbeddingBatchSize', '시작 배치 크기', '처음 함께 처리할 문서 조각 수입니다.',
                { min: 1, max: 128, value: 16, unit: '개' })}
              ${numberSetting('adminWikiEmbeddingMaxBatchSize', '최대 배치 크기', '한 번에 처리할 문서 조각 수의 상한입니다.',
                { min: 1, max: 128, value: 32, unit: '개' })}
              ${numberSetting('adminWikiSearchProjectionPipelineDepth', '인덱싱 파이프라인 깊이', '문서 조각 준비부터 색인 저장까지 동시에 처리할 단계 수입니다.',
                { min: 1, max: 4, value: 2 })}
              ${toggleSetting('adminWikiSearchLexicalFirst', '단어 검색 결과 먼저 공개', '벡터가 준비되는 동안 단어와 링크 검색을 먼저 사용합니다.')}
              ${toggleSetting('adminWikiEmbeddingCacheEnabled', '임베딩 캐시 사용', '같은 문서 조각을 다시 처리할 때 이전 임베딩을 활용합니다.')}
            </div>
          </details>
        </section>
      </section>`;
  }

  function renderRetrievalHints() {
    for (const id of ['adminDocTopKDefault', 'adminContextDocsMaxChars', 'adminUpstreamMaxBytes']) {
      configHelpers.syncAdminRangePair(id, id + 'Range', { step: 1 });
    }
  }

  function renderRetrievalStatus() {
    jobsView.renderAdminVectorStatus();
    jobsView.renderAdminVectorProgress();
  }

  return {
    html: retrievalPageHtml,
    renderHints: renderRetrievalHints,
    renderStatus: renderRetrievalStatus
  };
}

module.exports = { createAdminRetrievalPage };
