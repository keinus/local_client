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
          <label class="admin-setting-row" data-admin-setting-id="adminDocTopKDefault">
            <span class="admin-setting-label"><strong>통합 근거 Top-K</strong><small>최종 context에 넣을 Wiki와 MCP 근거 수입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminDocTopKDefaultRange" type="range" min="1" max="50" step="1" value="20" />
                <input id="adminDocTopKDefault" type="number" min="1" max="50" value="20" aria-describedby="adminDocTopKDefaultHint" />
              </span>
              <span id="adminDocTopKDefaultHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminContextMaxCharsTotal">
            <span class="admin-setting-label"><strong>전체 컨텍스트</strong><small>대화와 검색 근거를 합친 입력 문자 예산입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminContextMaxCharsTotalRange" type="range" min="4000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="64000" />
                <input id="adminContextMaxCharsTotal" type="number" min="4000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="64000" aria-describedby="adminContextMaxCharsTotalHint" />
              </span>
              <span id="adminContextMaxCharsTotalHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminContextDocsMaxChars">
            <span class="admin-setting-label"><strong>근거 컨텍스트</strong><small>전체 예산 중 Wiki와 MCP 근거에 사용할 최대 문자 수입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminContextDocsMaxCharsRange" type="range" min="2000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="52000" />
                <input id="adminContextDocsMaxChars" type="number" min="2000" max="${RETRIEVAL_MAX_CONTEXT_CHARS}" step="1000" value="52000" aria-describedby="adminContextDocsMaxCharsHint" />
              </span>
              <span id="adminContextDocsMaxCharsHint" class="admin-field-hint"></span>
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminUpstreamMaxBytes">
            <span class="admin-setting-label"><strong>Upstream JSON budget</strong><small>상위 모델 서버로 전송할 JSON 요청의 최대 크기입니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminUpstreamMaxBytesRange" type="range" min="${RETRIEVAL_MIN_UPSTREAM_BYTES}" max="${RETRIEVAL_MAX_UPSTREAM_BYTES}" step="1000" value="${RETRIEVAL_DEFAULT_UPSTREAM_BYTES}" />
                <input id="adminUpstreamMaxBytes" type="number" min="${RETRIEVAL_MIN_UPSTREAM_BYTES}" max="${RETRIEVAL_MAX_UPSTREAM_BYTES}" step="1000" value="${RETRIEVAL_DEFAULT_UPSTREAM_BYTES}" aria-describedby="adminUpstreamMaxBytesHint" />
              </span>
              <span id="adminUpstreamMaxBytesHint" class="admin-field-hint"></span>
            </span>
          </label>
        </div>
      </section>
      <section class="admin-settings-section" aria-labelledby="admin-semantic-heading">
        <div class="admin-section-heading"><div><p class="eyebrow">SEMANTIC</p><h2 id="admin-semantic-heading">Semantic Vector</h2></div></div>
        <div class="admin-settings-list">
          <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminWikiSemanticSearchEnabled">
            <span class="admin-setting-label"><strong>Semantic search</strong><small id="adminWikiSemanticSearchEnabledHint">로컬 embedding 검색을 기본으로 사용합니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiSemanticSearchEnabled" class="toggle-switch" type="checkbox" aria-describedby="adminWikiSemanticSearchEnabledHint" disabled /></span>
          </label>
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
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRerankCandidateLimit">
            <span class="admin-setting-label"><strong>Rerank candidates</strong><small>Reranker에 전달할 검색 후보 수입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiRerankCandidateLimit" type="number" min="1" max="100" value="24" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRerankBatchSize">
            <span class="admin-setting-label"><strong>Rerank batch</strong><small>한 번에 처리할 rerank 후보 수입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiRerankBatchSize" type="number" min="1" max="32" value="8" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRerankMaxLength">
            <span class="admin-setting-label"><strong>Rerank max tokens</strong><small>후보 한 건의 최대 토큰 수입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiRerankMaxLength" type="number" min="64" max="2048" value="512" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRerankTimeoutMs">
            <span class="admin-setting-label"><strong>Rerank timeout</strong><small>Reranker 응답을 기다리는 최대 시간입니다.</small></span>
            <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankTimeoutMs" type="number" min="1000" value="20000" /><span class="admin-control-unit">ms</span></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminWikiRerankScoreWeight">
            <span class="admin-setting-label"><strong>Rerank weight</strong><small>최종 검색 점수에서 rerank가 차지하는 비율입니다.</small></span>
            <span class="admin-setting-control"><input id="adminWikiRerankScoreWeight" type="number" min="0" max="1" step="0.05" value="0.8" /></span>
          </label>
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
              <p>검색 범위, 문맥 예산, embedding 및 rerank 정책을 관리합니다.</p>
            </header>
            ${retrievalSettingsHtml()}
            ${retrievalAdvancedHtml()}
          </div>
          <aside class="admin-status-rail" data-admin-status-rail="retrieval" aria-label="검색 상태">
            <section class="admin-status-section">
              <p class="eyebrow">RETRIEVAL</p>
              <h2>검색 상태</h2>
              <p class="admin-section-copy">Vector 색인과 대기열의 상세 상태는 상태·작업에서 확인할 수 있습니다.</p>
            </section>
          </aside>
        </div>
      </section>
    `;
  }

  function renderRetrievalHints() {
    const docTopK = syncAdminRangePair('adminDocTopKDefault', 'adminDocTopKDefaultRange', {
      min: 1,
      max: 50,
      fallback: 20
    });
    const totalChars = syncAdminRangePair('adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange', {
      min: 4000,
      max: RETRIEVAL_MAX_CONTEXT_CHARS,
      step: 1000,
      fallback: 64000
    });
    let docChars = syncAdminRangePair('adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange', {
      min: 2000,
      max: RETRIEVAL_MAX_CONTEXT_CHARS,
      step: 1000,
      fallback: 52000
    });
    if (Number.isFinite(totalChars) && Number.isFinite(docChars) && docChars > totalChars) {
      docChars = totalChars;
      setValue('adminContextDocsMaxChars', docChars);
      setValue('adminContextDocsMaxCharsRange', docChars);
    }
    const upstreamMaxBytes = syncAdminRangePair('adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange', {
      min: RETRIEVAL_MIN_UPSTREAM_BYTES,
      max: RETRIEVAL_MAX_UPSTREAM_BYTES,
      step: 1000,
      fallback: RETRIEVAL_DEFAULT_UPSTREAM_BYTES
    });
    setInfo('adminDocTopKDefaultHint', `통합 근거 ${formatNumber(docTopK || 0)}개`);
    setInfo('adminContextMaxCharsTotalHint', `총 ${formatCharsCompact(totalChars)}`);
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
