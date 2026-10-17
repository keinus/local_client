const { BYTES_PER_MB } = require('../../../shared/attachments');
const { setInfo, setValue } = require('../../../shared/dom');
const {
  formatBytesCompact,
  formatCharsCompact,
  formatNumber
} = require('../../../shared/format');

const RETRIEVAL_MAX_CONTEXT_CHARS = 1000000;
const RETRIEVAL_MIN_UPSTREAM_BYTES = 32768;
const RETRIEVAL_MAX_UPSTREAM_BYTES = 8 * BYTES_PER_MB;
const RETRIEVAL_DEFAULT_UPSTREAM_BYTES = 100 * 1024;

function createAdminRetrievalPage({ state, configHelpers, jobsView }) {
  const { syncAdminRangePair } = configHelpers;

  function retrievalSettingsHtml() {
    return `
      <section class="admin-settings-section" aria-labelledby="admin-retrieval-defaults-heading">
        <div class="admin-section-heading">
          <div>
            <p class="eyebrow">RAG</p>
            <h2 id="admin-retrieval-defaults-heading">검색 기본값</h2>
          </div>
        </div>
        <div class="admin-settings-list">
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminRagEnabledDefault">
            <span class="admin-setting-label"><strong>기본 RAG 활성화</strong><small id="adminRagEnabledDefaultHint">새 대화에서 근거 검색을 기본으로 사용합니다.</small></span>
            <span class="admin-setting-control"><input id="adminRagEnabledDefault" class="toggle-switch" type="checkbox" aria-describedby="adminRagEnabledDefaultHint" /></span>
          </label>
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminRagMcpSearchEnabled">
            <span class="admin-setting-label"><strong>MCP 데이터 근거 포함</strong><small id="adminRagMcpSearchEnabledHint">허용된 MCP 검색 결과를 Wiki와 함께 사용합니다.</small></span>
            <span class="admin-setting-control"><input id="adminRagMcpSearchEnabled" class="toggle-switch" type="checkbox" aria-describedby="adminRagMcpSearchEnabledHint" /></span>
          </label>
        </div>
      </section>
      <section class="admin-settings-section" aria-labelledby="admin-context-budget-heading">
        <div class="admin-section-heading"><div><p class="eyebrow">CONTEXT</p><h2 id="admin-context-budget-heading">근거 수와 문맥 예산</h2></div></div>
        <div class="admin-settings-list">
          <label class="admin-setting-row" data-admin-setting-id="adminDocTopKDefault">
            <span class="admin-setting-label"><strong>통합 근거 Top-K</strong><small>최종 context에 넣을 Wiki와 MCP 근거 수입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminDocTopKDefaultRange" type="range" min="1" max="50" step="1" value="25" />
                <input id="adminDocTopKDefault" aria-label="통합 근거 Top-K" type="number" min="1" max="50" value="25" aria-describedby="adminDocTopKDefaultHint" />
              </span>
              <span id="adminDocTopKDefaultHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminContextWindowTokens">
            <span class="admin-setting-label"><strong>컨텍스트 윈도우 (토큰)</strong><small>AI 연결에서 선택한 모델의 입력과 출력이 공유하는 전체 한도입니다. 0은 자동이며 채팅·검색·Agentic에 적용됩니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminContextWindowTokensRange" type="range" min="0" max="2097152" step="1024" value="0" aria-label="컨텍스트 윈도우 토큰 슬라이더" />
                <input id="adminContextWindowTokens" type="number" min="0" max="2097152" step="1" value="0" aria-label="컨텍스트 윈도우 토큰" aria-describedby="adminContextWindowTokensHint" />
              </span>
              <span id="adminContextWindowTokensHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminContextDocsMaxChars">
            <span class="admin-setting-label"><strong>근거 컨텍스트</strong><small>문자 기반 근거 압축에 사용하는 예산입니다. 모델에 전송하는 전체 요청은 토큰 한도로 검사합니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminContextDocsMaxCharsRange" type="range" min="2000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="52000" />
                <input id="adminContextDocsMaxChars" aria-label="근거 컨텍스트 문자 수" type="number" min="2000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="52000" aria-describedby="adminContextDocsMaxCharsHint" />
              </span>
              <span id="adminContextDocsMaxCharsHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminUpstreamMaxBytes">
            <span class="admin-setting-label"><strong>Upstream JSON budget</strong><small>상위 모델 서버로 전송할 JSON 요청의 최대 크기입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminUpstreamMaxBytesRange" type="range" min="${RETRIEVAL_MIN_UPSTREAM_BYTES}" max="${RETRIEVAL_MAX_UPSTREAM_BYTES}" step="1000" value="${RETRIEVAL_DEFAULT_UPSTREAM_BYTES}" />
                <input id="adminUpstreamMaxBytes" aria-label="서버 JSON 요청 최대 바이트" type="number" min="${RETRIEVAL_MIN_UPSTREAM_BYTES}" max="${RETRIEVAL_MAX_UPSTREAM_BYTES}" step="1" value="${RETRIEVAL_DEFAULT_UPSTREAM_BYTES}" aria-describedby="adminUpstreamMaxBytesHint" />
              </span>
              <span id="adminUpstreamMaxBytesHint" class="admin-field-hint"></span>
            </span>
          </label>
        </div>
      </section>
      <section class="admin-settings-section" aria-labelledby="admin-semantic-heading">
        <div class="admin-section-heading"><div><p class="eyebrow">LANCEDB HYBRID</p><h2 id="admin-semantic-heading">검색 채널</h2></div></div>
        <div class="admin-settings-list">
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminWikiSemanticSearchEnabled">
            <span class="admin-setting-label"><strong>ANN vector search</strong><small id="adminWikiSemanticSearchEnabledHint">로컬 embedding ANN 채널을 사용합니다. 꺼도 BM25와 n-gram 검색은 유지됩니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiSemanticSearchEnabled" class="toggle-switch" type="checkbox" aria-describedby="adminWikiSemanticSearchEnabledHint" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiAnnLimit"><span class="admin-setting-label"><strong>ANN candidates</strong><small>벡터 검색 후보 수입니다.</small></span><span class="admin-setting-control"><input id="adminWikiAnnLimit" type="number" min="1" max="1000" value="60" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiBm25Limit"><span class="admin-setting-label"><strong>BM25 candidates</strong><small>단어 기반 FTS 후보 수입니다.</small></span><span class="admin-setting-control"><input id="adminWikiBm25Limit" type="number" min="1" max="1000" value="40" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiNgramLimit"><span class="admin-setting-label"><strong>n-gram candidates</strong><small>부분어·식별자 검색 후보 수입니다.</small></span><span class="admin-setting-control"><input id="adminWikiNgramLimit" type="number" min="1" max="1000" value="40" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiSearchRankingMode"><span class="admin-setting-label"><strong>검색 순서</strong><small>벡터 20개 뒤에 중복 없는 BM25 최대 2개와 그래프 최대 3개를 추가합니다.</small></span><span class="admin-setting-control"><select id="adminWikiSearchRankingMode"><option value="vector_first">벡터 우선 + BM25 + 그래프</option><option value="weighted_rrf">기존 RRF (비교용)</option></select></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiDenseTopK"><span class="admin-setting-label"><strong>벡터 우선 수</strong><small>기본 벡터 문서 수입니다. 큰 Top K 요청은 벡터 몫을 늘립니다.</small></span><span class="admin-setting-control"><input id="adminWikiDenseTopK" type="number" min="1" max="1000" value="20" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiBm25AppendTopN"><span class="admin-setting-label"><strong>BM25 추가 상한</strong><small>벡터 결과 뒤에 추가할 중복 없는 문서 수입니다.</small></span><span class="admin-setting-control"><input id="adminWikiBm25AppendTopN" type="number" min="0" max="1000" value="2" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiBm25MinAppend"><span class="admin-setting-label"><strong>BM25 최소 추가</strong><small>자리가 부족하면 벡터 뒤쪽 자리를 양보합니다. 후보 부족·문맥 한도에서는 이보다 적을 수 있습니다.</small></span><span class="admin-setting-control"><input id="adminWikiBm25MinAppend" type="number" min="0" max="1000" value="0" /></span></label>
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminWikiGraphEnabled"><span class="admin-setting-label"><strong>Graph expansion</strong><small>벡터 상위 문서의 직접 링크를 1단계 따라갑니다. 문서당 관련 청크 1개를 사용하며 후보가 없으면 추가하지 않습니다.</small></span><span class="admin-setting-control"><input id="adminWikiGraphEnabled" class="toggle-switch" type="checkbox" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiGraphAppendTopN"><span class="admin-setting-label"><strong>그래프 추가 상한</strong><small>벡터·BM25 결과와 중복되지 않는 연결 문서 수입니다.</small></span><span class="admin-setting-control"><input id="adminWikiGraphAppendTopN" type="number" min="0" max="1000" value="3" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminGraphContextMaxTokens"><span class="admin-setting-label"><strong>그래프 토큰 상한</strong><small>출처 표시를 포함한 그래프 근거 전체의 추정 토큰 상한입니다. 모델 문맥이 부족하면 더 줄어듭니다.</small></span><span class="admin-setting-control"><input id="adminGraphContextMaxTokens" type="number" min="0" max="32000" value="1200" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiGraphTotalLimit"><span class="admin-setting-label"><strong>Graph candidates</strong><small>최종 선택 전에 확인할 그래프 후보의 상한입니다.</small></span><span class="admin-setting-control"><input id="adminWikiGraphTotalLimit" type="number" min="1" max="1000" value="10" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiSemanticScoreThreshold">
            <span class="admin-setting-label"><strong>Score cutoff</strong><small id="adminWikiSemanticScoreThresholdHint">낮을수록 더 많은 후보를 포함합니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiSemanticScoreThreshold" type="number" min="0" max="1" step="0.01" value="0.7" aria-describedby="adminWikiSemanticScoreThresholdHint" /></span>
          </label>
        </div>
      </section>
    `;
  }

  function retrievalAdvancedHtml() {
    return `
      <details class="admin-advanced-disclosure" data-admin-advanced="retrieval">
        <summary>고급 검색 옵션</summary>
        <div class="admin-settings-list">
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminReversePacking">
            <span class="admin-setting-label"><strong>Reverse Packing</strong><small id="adminReversePackingHint">관련도가 높은 근거가 입력 끝쪽에 오도록 순서를 조정합니다.</small></span>
            <span class="admin-setting-control"><input id="adminReversePacking" class="toggle-switch" type="checkbox" aria-describedby="adminReversePackingHint" /></span>
          </label>
          <label class="admin-setting-row admin-switch-setting-row admin-risk-setting" data-admin-setting-id="adminWikiIncludeNeedsRefreshInRag">
            <span class="admin-setting-label"><strong>갱신 필요 Wiki 포함</strong><small id="adminWikiIncludeNeedsRefreshInRagHint">내용이 오래됐을 수 있는 문서도 근거 후보에 포함합니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiIncludeNeedsRefreshInRag" class="toggle-switch" type="checkbox" aria-describedby="adminWikiIncludeNeedsRefreshInRagHint" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiEmbeddingTimeoutMs">
            <span class="admin-setting-label"><strong>Embedding timeout</strong><small>Embedding 응답을 기다리는 최대 시간입니다.</small></span>
            <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiEmbeddingTimeoutMs" type="number" min="1000" value="60000" /><span class="admin-control-unit">ms</span></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiEmbeddingBatchSize">
            <span class="admin-setting-label"><strong>Embedding batch</strong><small>자동 조정이 시작할 초기 chunk 배치 크기입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiEmbeddingBatchSize" type="number" min="1" max="128" value="16" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiEmbeddingMaxBatchSize">
            <span class="admin-setting-label"><strong>Embedding max batch</strong><small>장치가 안정적으로 처리할 수 있는 자동 배치 상한입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiEmbeddingMaxBatchSize" type="number" min="1" max="128" value="32" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiSearchProjectionPipelineDepth">
            <span class="admin-setting-label"><strong>Projection pipeline</strong><small>chunk 준비·임베딩·LanceDB 저장의 bounded pipeline 깊이입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiSearchProjectionPipelineDepth" type="number" min="1" max="4" value="2" /></span>
          </label>
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminWikiSearchLexicalFirst">
            <span class="admin-setting-label"><strong>Lexical 우선</strong><small>BM25·n-gram·graph를 먼저 공개하고 vector는 백그라운드에서 채웁니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiSearchLexicalFirst" class="toggle-switch" type="checkbox" /></span>
          </label>
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminWikiEmbeddingCacheEnabled">
            <span class="admin-setting-label"><strong>Embedding cache</strong><small>동일 chunk 벡터를 LanceDB에서 재사용합니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiEmbeddingCacheEnabled" class="toggle-switch" type="checkbox" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRrfK"><span class="admin-setting-label"><strong>RRF k (비교용)</strong><small>이 값과 아래 weight는 기존 RRF 검색 순서에서만 적용됩니다.</small></span><span class="admin-setting-control"><input id="adminWikiRrfK" type="number" min="1" max="1000" value="60" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiAnnWeight"><span class="admin-setting-label"><strong>ANN weight</strong></span><span class="admin-setting-control"><input id="adminWikiAnnWeight" type="number" min="0" max="10" step="0.05" value="1" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiBm25Weight"><span class="admin-setting-label"><strong>BM25 weight</strong></span><span class="admin-setting-control"><input id="adminWikiBm25Weight" type="number" min="0" max="10" step="0.05" value="0.85" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiNgramWeight"><span class="admin-setting-label"><strong>n-gram weight</strong></span><span class="admin-setting-control"><input id="adminWikiNgramWeight" type="number" min="0" max="10" step="0.05" value="0.7" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiExactWeight"><span class="admin-setting-label"><strong>Exact weight</strong></span><span class="admin-setting-control"><input id="adminWikiExactWeight" type="number" min="0" max="10" step="0.05" value="1.2" /></span></label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiGraphWeight"><span class="admin-setting-label"><strong>Graph weight</strong></span><span class="admin-setting-control"><input id="adminWikiGraphWeight" type="number" min="0" max="10" step="0.05" value="0.2" /></span></label>
        </div>
      </details>
    `;
  }

  function retrievalPageHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="retrieval" aria-labelledby="admin-retrieval-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading">
              <p class="eyebrow">CONFIGURATION</p>
              <h1 id="admin-retrieval-page-title">검색·근거</h1>
              <p>벡터 우선 검색과 BM25 추가, 검색 채널과 문맥 예산을 관리합니다.</p>
            </header>
            ${retrievalSettingsHtml()}
            ${retrievalAdvancedHtml()}
          </div>
        </div>
      </section>
    `;
  }

  function renderRetrievalHints() {
    const docTopK = syncAdminRangePair('adminDocTopKDefault', 'adminDocTopKDefaultRange', {
      min: 1,
      max: 50,
      fallback: 25
    });
    const contextInput = document.getElementById('adminContextWindowTokens');
    const contextTokens = Number(contextInput?.value || 0);
    if (Number.isSafeInteger(contextTokens) && contextTokens >= 0 && contextTokens <= 2097152) {
      setValue('adminContextWindowTokensRange', contextTokens);
    }
    const docChars = syncAdminRangePair('adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange', {
      min: 2000,
      max: RETRIEVAL_MAX_CONTEXT_CHARS,
      step: 1000,
      fallback: 52000
    });
    const upstreamMaxBytes = syncAdminRangePair('adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange', {
      min: RETRIEVAL_MIN_UPSTREAM_BYTES,
      max: RETRIEVAL_MAX_UPSTREAM_BYTES,
      step: 1,
      fallback: RETRIEVAL_DEFAULT_UPSTREAM_BYTES
    });
    setInfo('adminDocTopKDefaultHint', `통합 근거 ${formatNumber(docTopK || 0)}개`);
    const model = String(document.getElementById('adminModelSelect')?.value || '').trim();
    setInfo('adminContextWindowTokensHint', `${model || '모델을 먼저 선택하세요'} · ${contextTokens > 0 ? `${formatNumber(contextTokens)} tokens (입력 + 출력)` : '자동'}`);
    setInfo('adminContextDocsMaxCharsHint', `근거 ${formatCharsCompact(docChars)}`);
    setInfo('adminUpstreamMaxBytesHint', `${formatBytesCompact(upstreamMaxBytes)} upstream JSON budget`);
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
