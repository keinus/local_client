const {
  esc,
  formatBytesCompact,
  formatNumber,
  formatTime
} = require('../../../shared/format');

function createAdminAiConnectionPage({
  state,
  getCurrentConfig,
  modelService,
  adminMiniStatHtml,
  setNotice
}) {
  const {
    fallbackModelId,
    availableAdminModelRecords,
    findAdminModelRecord,
    findModelRecord
  } = modelService;

  function aiConnectionModelMetaValue(value, suffix = '') {
    if (value == null || value === '') return '-';
    if (typeof value === 'number') return `${formatNumber(value)}${suffix}`;
    if (Array.isArray(value)) return value.filter(Boolean).join(', ') || '-';
    return `${String(value)}${suffix}`;
  }

  function aiConnectionCurrentConfig() {
    return getCurrentConfig();
  }

  function aiConnectionSettingsHtml() {
    return `
      <section class="admin-settings-section" aria-labelledby="admin-ai-connection-heading">
        <div class="admin-section-heading">
          <div>
            <p class="eyebrow">UPSTREAM</p>
            <h2 id="admin-ai-connection-heading">연결 설정</h2>
          </div>
          <button type="button" id="refreshAdminModelCatalogBtn" class="secondary">모델 동기화</button>
        </div>
        <div class="admin-settings-list">
          <label class="admin-setting-row" data-admin-setting-id="adminBaseUrl">
            <span class="admin-setting-label">
              <strong>Base URL</strong>
              <small>OpenAI 호환 API 엔드포인트 주소를 입력하세요.</small>
            </span>
            <span class="admin-setting-control">
              <input id="adminBaseUrl" placeholder="http://192.168.50.23:8080" />
            </span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminModelSelect">
            <span class="admin-setting-label">
              <strong>기본 모델</strong>
              <small>새 대화 및 에이전트에 기본으로 사용할 모델입니다.</small>
            </span>
            <span class="admin-setting-control">
              <select id="adminModelSelect"></select>
            </span>
          </label>
        </div>
        <span id="adminModelCatalogNotice" class="notice neutral" role="status">모델 카탈로그를 준비 중입니다.</span>
        <div id="adminModelMetaGrid" class="model-meta-grid"></div>
      </section>
    `;
  }

  function aiConnectionEndpointsHtml() {
    return `
      <details class="admin-advanced-disclosure" data-admin-advanced="ai-connection">
        <summary>고급 연결 옵션</summary>
        <div class="admin-settings-list">
          <label class="admin-setting-row" data-admin-setting-id="adminProviderModelsPath">
            <span class="admin-setting-label"><strong>Local Provider models</strong><small>로컬 모델 목록 경로</small></span>
            <span class="admin-setting-control"><input id="adminProviderModelsPath" placeholder="/v1/models" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminProviderChatCompletionsPath">
            <span class="admin-setting-label"><strong>Local Provider chat</strong><small>로컬 채팅 완료 경로</small></span>
            <span class="admin-setting-control"><input id="adminProviderChatCompletionsPath" placeholder="/v1/chat/completions" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminProviderWikiDocsPath">
            <span class="admin-setting-label"><strong>Provider Wiki docs</strong><small>Wiki 문서 조회 경로</small></span>
            <span class="admin-setting-control"><input id="adminProviderWikiDocsPath" placeholder="/v1/wiki/docs" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminProviderWikiQueryPath">
            <span class="admin-setting-label"><strong>Provider Wiki query</strong><small>Wiki 검색 경로</small></span>
            <span class="admin-setting-control"><input id="adminProviderWikiQueryPath" placeholder="/v1/wiki/query" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminUpstreamModelCatalogPath">
            <span class="admin-setting-label"><strong>Upstream models</strong><small>Upstream 모델 목록 경로</small></span>
            <span class="admin-setting-control"><input id="adminUpstreamModelCatalogPath" placeholder="/v1/models" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminUpstreamChatCompletionsPath">
            <span class="admin-setting-label"><strong>Upstream chat</strong><small>Upstream 채팅 완료 경로</small></span>
            <span class="admin-setting-control"><input id="adminUpstreamChatCompletionsPath" placeholder="/v1/chat/completions" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminUpstreamTimeoutMs">
            <span class="admin-setting-label">
              <strong>API 응답 제한시간</strong>
              <small id="adminUpstreamTimeoutMsHint">응답 또는 다음 스트림 청크를 기다리는 최대 시간입니다.</small>
            </span>
            <span class="admin-setting-control admin-unit-input">
              <input id="adminUpstreamTimeoutMs" type="number" min="1" value="900000" aria-describedby="adminUpstreamTimeoutMsHint" />
              <span class="admin-unit-pill">ms</span>
            </span>
          </label>
        </div>
      </details>
    `;
  }

  function aiConnectionTokenHtml() {
    return `
      <section class="admin-settings-section admin-token-section" aria-labelledby="admin-token-heading">
        <div class="admin-section-heading">
          <div>
            <p class="eyebrow">SECRET</p>
            <h2 id="admin-token-heading">API 토큰</h2>
          </div>
        </div>
        <p class="admin-section-copy">토큰은 일반 설정과 분리된 보안 저장소에 즉시 저장됩니다.</p>
        <label class="admin-setting-row admin-token-row">
          <span class="admin-setting-label">
            <strong>Bearer token</strong>
            <small>변경사항 저장 버튼과 별도로 관리됩니다.</small>
          </span>
          <span class="admin-setting-control admin-secret-row">
            <input id="upstreamToken" type="password" autocomplete="off" placeholder="Bearer token 입력" />
            <button type="button" class="secondary slim-btn" id="toggleUpstreamTokenVisibility" aria-pressed="false">보기</button>
            <button type="button" id="checkUpstreamToken" class="secondary">테스트</button>
            <button type="button" id="saveUpstreamToken">토큰 저장</button>
          </span>
        </label>
      </section>
    `;
  }

  function aiConnectionHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="ai-connection" aria-labelledby="admin-ai-connection-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading">
              <p class="eyebrow">CONFIGURATION</p>
              <h1 id="admin-ai-connection-page-title">AI 연결</h1>
              <p>서버, 기본 모델, 인증 정보를 한곳에서 관리합니다.</p>
            </header>
            ${aiConnectionSettingsHtml()}
            ${aiConnectionTokenHtml()}
            ${aiConnectionEndpointsHtml()}
          </div>
          <aside id="adminConnectionStatusRail" class="admin-status-rail" data-admin-status-rail="ai-connection" aria-label="AI 연결 상태">
            <div id="adminConnectionStatusSummary"></div>
            <section class="admin-status-section" aria-labelledby="admin-token-status-heading">
              <h2 id="admin-token-status-heading">토큰 정보</h2>
              <div id="adminTokenMeta">
                <span id="tokenStoredNotice" class="notice neutral" role="status">토큰 저장 상태를 확인 중입니다.</span>
                <div id="tokenMetaGrid" class="token-meta-grid"></div>
              </div>
            </section>
          </aside>
        </div>
      </section>
    `;
  }

  function renderAiConnectionModelCatalog() {
    const select = document.getElementById('adminModelSelect');
    const notice = document.getElementById('adminModelCatalogNotice');
    const metaGrid = document.getElementById('adminModelMetaGrid');
    const refreshBtn = document.getElementById('refreshAdminModelCatalogBtn');
    if (!select || !notice || !metaGrid) return;

    const options = availableAdminModelRecords();
    const savedModel = String(
      state.configSnapshot?.saved?.upstream?.model ||
      state.configSnapshot?.applied?.upstream?.model ||
      ''
    ).trim();
    const savedModelMissing = Boolean(
      savedModel &&
      state.adminModelOptionsSourceUrl &&
      !state.adminModelOptionsLoading &&
      !options.some((row) => row.id === savedModel)
    );
    const selectOptions = savedModelMissing
      ? [{
          id: savedModel,
          label: `${savedModel} (저장됨, 현재 목록 없음)`,
          description: '저장된 기본 모델이지만 현재 upstream 모델 목록에는 없습니다.'
        }, ...options]
      : options;
    const currentValue = String(select.value || '').trim() || savedModel || options[0]?.id || fallbackModelId();

    select.innerHTML = selectOptions
      .map((row) => `<option value="${esc(row.id)}">${esc(row.label || row.id)}</option>`)
      .join('');
    const nextValue =
      selectOptions.find((row) => row.id === currentValue)?.id ||
      selectOptions.find((row) => row.id === savedModel)?.id ||
      options[0]?.id ||
      fallbackModelId();
    select.value = nextValue;
    select.disabled = state.adminModelOptionsLoading;
    if (refreshBtn) refreshBtn.disabled = state.adminModelOptionsLoading;

    const selected = selectOptions.find((row) => row.id === nextValue) || findAdminModelRecord(nextValue);
    const family = selected?.family || aiConnectionModelMetaValue(selected?.families);
    const chips = [
      selected?.ownedBy ? `provider ${selected.ownedBy}` : '',
      selected?.parameterSize ? `size ${selected.parameterSize}` : '',
      selected?.quantization ? `quant ${selected.quantization}` : '',
      selected?.toolCallStrategy ? `agentic ${selected.toolCallStrategy}` : '',
      selected?.supportsNativeToolCalls ? 'native tools' : '',
      selected?.supportsJsonMode ? 'json mode' : ''
    ].filter(Boolean);
    metaGrid.innerHTML = `
      <section class="admin-meta-hero">
        <div class="admin-meta-copy">
          <span class="admin-meta-label">선택 모델</span>
          <strong class="admin-meta-title">${esc(selected?.label || selected?.id || '-')}</strong>
          <span class="admin-meta-note">${esc(selected?.id || '-')}</span>
        </div>
        <div class="admin-meta-chip-row">
          ${chips.length
            ? chips.map((chip) => `<span class="admin-meta-chip">${esc(chip)}</span>`).join('')
            : '<span class="admin-meta-chip">metadata unavailable</span>'}
        </div>
      </section>
      ${adminMiniStatHtml('ID', selected?.id || '-', 'model id', '')}
      ${adminMiniStatHtml('Context', aiConnectionModelMetaValue(selected?.contextWindow, ' tokens'), 'input', '')}
      ${adminMiniStatHtml('Output', aiConnectionModelMetaValue(selected?.maxOutputTokens, ' tokens'), 'output', '')}
      ${adminMiniStatHtml('Family', family || '-', selected?.format || '-', '')}
      ${adminMiniStatHtml('Agentic', selected?.recommendedForAgentic === false ? 'Limited' : (selected?.toolCallStrategy || '-'), selected?.reasoningMode || '-', selected?.profileWarnings?.length ? 'warning' : '')}
    `;

    if (state.adminModelOptionsLoading) {
      setNotice('adminModelCatalogNotice', '백엔드에서 모델 카탈로그를 불러오는 중입니다.', 'neutral');
    } else if (state.adminModelOptionsError) {
      setNotice('adminModelCatalogNotice', `모델 카탈로그 조회 실패: ${state.adminModelOptionsError}`, 'warning');
    } else if (savedModelMissing) {
      setNotice('adminModelCatalogNotice', `저장된 기본 모델 ${savedModel}이 현재 모델 목록에 없습니다.`, 'warning');
    } else if (state.adminModelOptionsSourceUrl) {
      setNotice('adminModelCatalogNotice', `${options.length}개 모델 동기화 완료 · ${state.adminModelOptionsSourceUrl}`, 'good');
    } else {
      setNotice('adminModelCatalogNotice', '저장된 기본 모델 정보를 사용 중입니다.', 'neutral');
    }
    renderAiConnectionStatus();
  }

  function renderAiConnectionTokenMeta() {
    const grid = document.getElementById('tokenMetaGrid');
    const notice = document.getElementById('tokenStoredNotice');
    if (!grid || !notice) return;

    if (!state.tokenMeta) {
      setNotice('tokenStoredNotice', '토큰 저장 상태를 확인 중입니다.', 'neutral');
      grid.innerHTML = '';
      return;
    }

    const exists = Boolean(state.tokenMeta.exists);
    setNotice(
      'tokenStoredNotice',
      exists ? '현재 저장된 토큰이 있습니다.' : '현재 저장된 토큰이 없습니다.',
      exists ? 'good' : 'warning'
    );
    grid.innerHTML = `
      ${adminMiniStatHtml('상태', exists ? '저장됨' : '미설정', exists ? 'ready' : 'required', exists ? 'good' : 'warning')}
      ${adminMiniStatHtml('최근 저장', state.tokenMeta.modifiedAt ? formatTime(state.tokenMeta.modifiedAt) : '-', 'updated', '')}
      ${adminMiniStatHtml('프로필', state.tokenMeta.profileId || 'default', state.tokenMeta.sizeBytes ? formatBytesCompact(state.tokenMeta.sizeBytes) : 'size unknown', '')}
    `;
  }

  function renderAiConnectionStatus() {
    const host = document.getElementById('adminConnectionStatusSummary');
    if (!host) return;
    const config = aiConnectionCurrentConfig();
    const upstream = state.status?.upstream || {};
    const baseUrlField = document.getElementById('adminBaseUrl');
    const modelField = document.getElementById('adminModelSelect');
    const baseUrl = String(
      baseUrlField?.value || config.upstream?.baseUrl || upstream.appliedBaseUrl || ''
    ).trim();
    const modelId = String(modelField?.value || config.upstream?.model || state.model || '').trim();
    const model = findAdminModelRecord(modelId) || findModelRecord(modelId);
    let server = baseUrl || '-';
    let protocol = '-';
    try {
      const parsed = new URL(baseUrl);
      server = parsed.host || baseUrl;
      protocol = parsed.protocol === 'https:' ? 'HTTPS' : 'HTTP';
    } catch {}
    const latencyMs = Number(upstream.latencyMs || upstream.lastLatencyMs || 0);
    const ready = Boolean(baseUrl) && upstream.ok !== false;

    host.innerHTML = `
      <section class="admin-status-section">
        <p class="eyebrow">CONNECTION</p>
        <h2>연결 상태</h2>
        <div class="admin-status-callout ${ready ? 'good' : 'warning'}">
          <strong>${esc(ready ? 'Upstream 정상' : '연결 설정 필요')}</strong>
          <span>${esc(ready ? '요청을 처리할 준비가 됐습니다.' : 'Base URL과 토큰 상태를 확인하세요.')}</span>
        </div>
        <dl class="admin-status-list">
          <div><dt>지연 시간</dt><dd>${esc(latencyMs > 0 ? `${formatNumber(latencyMs)} ms` : '-')}</dd></div>
          <div><dt>서버</dt><dd>${esc(server)}</dd></div>
          <div><dt>프로토콜</dt><dd>${esc(protocol)}</dd></div>
        </dl>
      </section>
      <section class="admin-status-section">
        <p class="eyebrow">MODEL</p>
        <h2>모델 정보</h2>
        <dl class="admin-status-list">
          <div><dt>기본 모델</dt><dd>${esc(model?.label || modelId || '-')}</dd></div>
          <div><dt>컨텍스트 길이</dt><dd>${esc(aiConnectionModelMetaValue(model?.contextWindow))}</dd></div>
          <div><dt>스트리밍</dt><dd>${esc(model?.supportsStreaming === false ? '미지원' : '지원됨')}</dd></div>
          <div><dt>함수 호출</dt><dd>${esc(model?.supportsNativeToolCalls || model?.toolCallStrategy ? '지원됨' : '확인 필요')}</dd></div>
        </dl>
      </section>
    `;
    renderAiConnectionTokenMeta();
  }

  return {
    html: aiConnectionHtml,
    renderModelCatalog: renderAiConnectionModelCatalog,
    renderStatus: renderAiConnectionStatus,
    renderTokenMeta: renderAiConnectionTokenMeta
  };
}

module.exports = { createAdminAiConnectionPage };
