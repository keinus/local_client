const { setInfo, setValue } = require('../../../shared/dom');
const {
  esc,
  formatNumber,
  formatTime
} = require('../../../shared/format');

function createAdminAiConnectionPage({
  state,
  modelService,
  adminMiniStatHtml,
  setNotice
}) {
  const {
    fallbackModelId,
    availableAdminModelRecords,
    findAdminModelRecord
  } = modelService;

  function aiConnectionModelMetaValue(value, suffix = '') {
    if (value == null || value === '') return '-';
    if (typeof value === 'number') return `${formatNumber(value)}${suffix}`;
    if (Array.isArray(value)) return value.filter(Boolean).join(', ') || '-';
    return `${String(value)}${suffix}`;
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
          <label class="admin-setting-row" data-admin-setting-id="adminContextWindowTokens">
            <span class="admin-setting-label"><strong>컨텍스트 윈도우 (토큰)</strong><small>선택 모델의 입력과 출력이 공유하는 전체 한도입니다. 0은 자동이며 채팅·검색·Agentic에 적용됩니다. 서버에 실제로 로드된 모델의 용량을 늘리는 설정은 아닙니다.</small></span>
            <span class="admin-setting-control">
              <span class="admin-aligned-range-control">
                <input id="adminContextWindowTokensRange" type="range" min="0" max="2097152" step="1024" value="0" aria-label="컨텍스트 윈도우 토큰 슬라이더" />
                <input id="adminContextWindowTokens" type="number" min="0" max="2097152" step="1" value="0" aria-label="컨텍스트 윈도우 토큰" aria-describedby="adminContextWindowTokensHint" />
              </span>
              <span id="adminContextWindowTokensHint" class="admin-field-hint"></span>
            </span>
          </label>
        </div>
        <div class="admin-settings-list">
          <div class="admin-generation-settings">
            <div class="admin-section-heading"><div><h3>선택 모델 생성 설정</h3><p id="adminGenerationModel" class="admin-section-copy"></p></div><button id="resetModelGenerationBtn" type="button" class="secondary slim-btn">기본값으로 되돌리기</button></div>
            <p class="admin-section-copy">채팅과 에이전트의 모델 호출 1회에 적용됩니다. 내부 요약과 문서 처리에는 작업별 제한이 적용됩니다.</p>
            <label class="admin-setting-row" data-admin-setting-id="adminTemperature">
              <span class="admin-setting-label"><strong>Temperature (온도)</strong><small>응답의 무작위성을 조절합니다. 0~2 사이의 값이며, 비우면 서버 기본값을 사용합니다.</small></span>
              <span class="admin-setting-control"><input id="adminTemperature" type="number" min="0" max="2" step="any" placeholder="서버 기본값" /></span>
            </label>
            <label class="admin-setting-row" data-admin-setting-id="adminReasoningEffort">
              <span class="admin-setting-label"><strong>리즈닝 에포트</strong><small>모델이 지원하는 추론 강도를 선택합니다.</small></span>
              <span class="admin-setting-control"><select id="adminReasoningEffort"><option value="">기본값</option></select></span>
            </label>
            <div class="admin-setting-row" data-admin-setting-id="adminReasoningBudgetTokens">
              <label class="admin-setting-label" for="adminReasoningBudgetTokens"><strong>리즈닝 버짓</strong><small id="adminReasoningBudgetMeaning">모델 API에서 지원하는 경우에만 설정할 수 있습니다.</small></label>
              <span class="admin-setting-control admin-generation-control">
                <span class="admin-unit-input"><input id="adminReasoningBudgetTokens" type="number" min="-1" max="2147483647" step="1" placeholder="기본값" aria-describedby="adminGenerationHint adminReasoningBudgetMeaning" /><span class="admin-unit-pill">tokens</span></span>
                <span class="admin-generation-presets"><button type="button" class="secondary slim-btn" data-generation-preset="">기본값</button><button type="button" class="secondary slim-btn" data-generation-preset="0">중단 0</button><button type="button" class="secondary slim-btn" data-generation-preset="-1">API 기본값 -1</button></span>
              </span>
            </div>
            <label class="admin-setting-row" data-admin-setting-id="adminMaxCompletionTokens">
              <span class="admin-setting-label"><strong>출력 및 추론 예산</strong><small>답변과 추론을 합친 최대 토큰 수입니다. 비우면 서버 기본값을 사용합니다.</small></span>
              <span class="admin-setting-control admin-unit-input"><input id="adminMaxCompletionTokens" type="number" min="1" max="2147483647" step="1" placeholder="기본값" aria-describedby="adminGenerationWarning" /><span class="admin-unit-pill">tokens</span></span>
            </label>
            <p id="adminGenerationHint" class="admin-field-hint" role="status"></p>
            <p id="adminGenerationWarning" class="admin-field-hint" role="status"></p>
          </div>
          <label class="admin-setting-row" data-admin-setting-id="adminFileWriteChunkingEnabled">
            <span class="admin-setting-label">
              <strong>파일 쓰기 분할 사용</strong>
              <small>큰 파일 응답에서 연결이 끊길 때 켜세요. 현재 서버의 모든 에이전트 모델에 적용됩니다.</small>
            </span>
            <span class="admin-setting-control"><input id="adminFileWriteChunkingEnabled" class="toggle-switch" type="checkbox" /></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminFileWriteChunkMaxChars">
            <span class="admin-setting-label">
              <strong>호출당 파일 내용 최대 길이</strong>
              <small id="adminFileWriteChunkMaxCharsHint">파일 내용을 이 길이 이하로 나누도록 모델에 지시합니다. 실제 전송 바이트 제한과는 다릅니다.</small>
            </span>
            <span class="admin-setting-control admin-unit-input">
              <input id="adminFileWriteChunkMaxChars" type="number" min="256" max="64000" value="4000" aria-describedby="adminFileWriteChunkMaxCharsHint" />
              <span class="admin-unit-pill">자</span>
            </span>
          </label>
        </div>
        <span id="adminModelCatalogNotice" class="notice neutral" role="status">모델 카탈로그를 준비 중입니다.</span>
        <span id="adminConnectionNotice" class="notice neutral" role="status" hidden></span>
        <details class="admin-advanced-disclosure admin-model-disclosure">
          <summary>선택 모델 상세 정보</summary>
          <div id="adminModelMetaGrid" class="model-meta-grid"></div>
        </details>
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
        <div class="admin-setting-row admin-token-row">
          <label class="admin-setting-label" for="upstreamToken">
            <strong>Bearer token</strong>
            <small>일반 설정과 별도로 저장합니다. 연결 검증은 모델 동기화를 사용하세요.</small>
          </label>
          <span class="admin-setting-control admin-secret-row">
            <input id="upstreamToken" type="password" autocomplete="off" placeholder="Bearer token 입력" />
            <button type="button" class="secondary slim-btn" id="toggleUpstreamTokenVisibility" aria-pressed="false">보기</button>
            <button type="button" id="checkUpstreamToken" class="secondary">저장 상태 확인</button>
            <button type="button" id="saveUpstreamToken">토큰 저장</button>
          </span>
        </div>
        <div id="adminTokenMeta" class="admin-inline-meta">
          <span id="tokenStoredNotice" class="notice neutral" role="status">토큰 저장 상태를 확인 중입니다.</span>
          <dl id="tokenMetaGrid" class="admin-inline-facts"></dl>
        </div>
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
      ${adminMiniStatHtml('컨텍스트', aiConnectionModelMetaValue(selected?.contextWindow, ' tokens'), '입력 + 출력', '')}
      ${adminMiniStatHtml('출력', aiConnectionModelMetaValue(selected?.maxOutputTokens, ' tokens'), '최대 응답', '')}
      ${adminMiniStatHtml('모델 계열', family || '-', selected?.format || '-', '')}
      ${adminMiniStatHtml('에이전트 지원', selected?.recommendedForAgentic === false ? '제한됨' : (selected?.toolCallStrategy || '확인 필요'), selected?.reasoningMode || '-', selected?.profileWarnings?.length ? 'warning' : '')}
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
      <div><dt>최근 저장</dt><dd>${esc(state.tokenMeta.modifiedAt ? formatTime(state.tokenMeta.modifiedAt) : '-')}</dd></div>
      <div><dt>프로필</dt><dd>${esc(state.tokenMeta.profileId || 'default')}</dd></div>
    `;
  }

  function renderAiConnectionStatus() {
    const contextTokens = Number(document.getElementById('adminContextWindowTokens')?.value || 0);
    if (Number.isSafeInteger(contextTokens) && contextTokens >= 0 && contextTokens <= 2097152) {
      setValue('adminContextWindowTokensRange', contextTokens);
    }
    const model = String(document.getElementById('adminModelSelect')?.value || '').trim();
    setInfo('adminContextWindowTokensHint', `${model || '모델을 먼저 선택하세요'} · ${contextTokens > 0 ? `${formatNumber(contextTokens)} tokens (입력 + 출력)` : '자동'}`);
    const notice = document.getElementById('adminConnectionNotice');
    const upstream = state.status?.upstream || {};
    if (notice) {
      // Report observed connectivity, never infer success from an unsaved URL.
      notice.hidden = typeof upstream.ok !== 'boolean';
      if (!notice.hidden) {
        const latencyMs = Number(upstream.latencyMs || upstream.lastLatencyMs || 0);
        setNotice('adminConnectionNotice', upstream.ok
          ? `현재 적용된 서버에 연결되었습니다.${latencyMs > 0 ? ` 응답 시간 ${formatNumber(latencyMs)} ms` : ''}`
          : '현재 적용된 서버에 연결할 수 없습니다. 서버 주소와 인증 정보를 확인하세요.', upstream.ok ? 'good' : 'warning');
      }
    }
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
