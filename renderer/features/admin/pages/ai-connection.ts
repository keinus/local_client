const { settingRow, numberSetting, toggleSetting, sectionLink } = require('../settings-markup');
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
    availableAdminModelRecords
  } = modelService;

  function aiConnectionModelMetaValue(value, suffix = '') {
    if (value == null || value === '') return '-';
    if (typeof value === 'number') return `${formatNumber(value)}${suffix}`;
    if (Array.isArray(value)) return value.filter(Boolean).join(', ') || '-';
    return `${String(value)}${suffix}`;
  }

  function aiConnectionTokenHtml() {
    return `
      <dialog id="adminTokenDialog" class="admin-dialog admin-resource-dialog admin-token-dialog" aria-labelledby="adminTokenDialogTitle" aria-describedby="adminTokenDialogHelp">
        <header class="admin-dialog-heading"><h2 id="adminTokenDialogTitle">API 토큰</h2></header>
        <div class="admin-dialog-body">
          <p id="adminTokenDialogHelp" class="admin-section-copy">토큰은 선택된 프로필의 보안 저장소에 즉시 저장됩니다. API 키 또는 Open WebUI JWT 값을 입력하세요. 앱에서 Bearer 접두어를 붙입니다.</p>
          <label class="admin-setting-label" for="upstreamToken">API 토큰</label>
          <div class="admin-inline-controls admin-secret-row">
            <input id="upstreamToken" type="password" autocomplete="off" spellcheck="false" autofocus aria-describedby="adminTokenDialogHelp" />
            <button type="button" class="secondary slim-btn" id="toggleUpstreamTokenVisibility" aria-pressed="false">보기</button>
          </div>
          <div id="adminTokenMeta" class="admin-inline-meta">
            <span id="tokenStoredNotice" class="notice neutral" role="status">저장 상태 확인 전</span>
            <dl id="tokenMetaGrid" class="admin-inline-facts"></dl>
            <button type="button" id="checkUpstreamToken" class="secondary slim-btn">저장 상태 확인</button>
          </div>
          <p id="adminTokenDialogNotice" class="notice neutral" role="status" hidden></p>
        </div>
        <footer class="admin-dialog-actions">
          <button type="button" id="closeAdminTokenDialog" class="secondary">닫기</button>
          <button type="button" id="saveUpstreamToken">토큰 저장</button>
        </footer>
      </dialog>`;
  }

  function aiConnectionOverviewHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="settings" aria-label="AI 서버 연결">
        <section class="admin-connection-strip" aria-label="적용 중인 연결">
          <div class="admin-connection-heading"><h2>적용 중인 연결</h2><span id="adminConnectionNotice" class="notice neutral" role="status">확인 필요</span></div>
          <dl class="admin-connection-facts">
            <div><dt>서버</dt><dd id="adminAppliedServer">확인 전</dd></div>
            <div><dt>모델</dt><dd id="adminAppliedModel">확인 전</dd></div>
            <div><dt>응답</dt><dd id="adminConnectionLatency">측정 전</dd></div>
          </dl>
          <div class="admin-connection-actions">
            <small id="adminConnectionCheckedAt"></small>
            <button type="button" id="checkAdminConnectionBtn" class="secondary slim-btn">상태 확인</button>
          </div>
        </section>
        <section class="admin-sheet admin-sheet-start" aria-labelledby="admin-ai-connection-heading">
          <header class="admin-section-heading">
            <h2 id="admin-ai-connection-heading" tabindex="-1">AI 서버 연결</h2>
            ${sectionLink('settings/model', '모델과 연결 옵션')}
          </header>
          <div class="admin-settings-list">
            ${settingRow('adminBaseUrl', '서버 주소',
              '<input id="adminBaseUrl" type="url" placeholder="http://127.0.0.1:1234/v1" autocomplete="off" spellcheck="false" aria-describedby="adminBaseUrlHint" />',
              '주소를 입력하면 모델 목록을 불러옵니다. LM Studio /v1, Open WebUI /openai')}
            <div class="admin-setting-row admin-token-row" id="adminAppliedTokenRow">
              <span class="admin-setting-label">API 토큰</span>
              <div class="admin-setting-control">
                <span class="admin-inline-controls">
                  <span id="adminTokenState" role="status">확인 전</span>
                  <button type="button" id="openAdminTokenDialog" class="secondary slim-btn" aria-haspopup="dialog" aria-controls="adminTokenDialog">토큰 편집</button>
                </span>
              </div>
              <small class="admin-field-hint">토큰 교체는 보안 저장소에 즉시 적용됩니다.</small>
            </div>
            ${settingRow('adminModelSelect', '기본 모델', `
              <div class="admin-inline-controls">
                <select id="adminModelSelect" aria-describedby="adminModelSelectHint"></select>
                <button type="button" id="refreshAdminModelCatalogBtn" class="secondary slim-btn">새로고침</button>
              </div>
              <div id="adminDraftTokenRow" class="admin-inline-controls" hidden>
                <label for="adminDraftUpstreamToken" class="sr-only">이 서버의 API 토큰</label>
                <input id="adminDraftUpstreamToken" type="password" maxlength="32768" autocomplete="off" spellcheck="false" placeholder="이 서버의 API 토큰" aria-describedby="adminModelSelectHint" />
              </div>
              <small id="adminModelSelectHint" class="admin-field-hint" role="status">새 채팅과 에이전트에 적용</small>`, '')}
          </div>
        </section>
        ${aiConnectionTokenHtml()}
      </section>`;
  }

  function aiConnectionModelHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="settings/model" aria-labelledby="admin-generation-heading" hidden>
        <section class="admin-sheet admin-model-sheet">
          <header class="admin-section-heading">
            <h2 id="admin-generation-heading" tabindex="-1">모델별 응답 설정</h2>
            <div class="admin-inline-controls admin-model-tools">
              <label for="adminEditModel">편집 대상</label>
              <select id="adminEditModel" aria-describedby="adminEditModelHint"></select>
              <small class="sr-only" id="adminEditModelHint">선택한 모델에서 지원하는 옵션만 표시합니다.</small>
              <button type="button" id="resetModelGenerationBtn" class="secondary slim-btn">기본값 복원</button>
            </div>
          </header>
          <div class="admin-settings-list">
            ${numberSetting('adminContextWindowTokens', '전체 문맥 한도',
              '입력과 출력이 공유하는 한도입니다. 0이면 모델에서 자동으로 가져옵니다.',
              { min: 0, max: 2097152, value: 0, unit: '토큰', rangeStep: 1024 })}
            ${numberSetting('adminTemperature', '응답 다양성',
              '값이 낮을수록 응답이 일정해집니다. 비우면 서버 기본값을 사용합니다.',
              { min: 0, max: 2, step: 'any', value: '', placeholder: '서버 기본값' })}
            ${settingRow('adminReasoningEffort', '추론 강도',
              '<select id="adminReasoningEffort" aria-describedby="adminReasoningEffortHint"><option value="">서버 기본값</option></select>',
              '카탈로그가 안내하는 강도 중에서 선택합니다.')}
            ${settingRow('adminReasoningBudgetTokens', '추론 토큰 예산', `
              <span class="admin-unit-input">
                <input id="adminReasoningBudgetTokens" type="number" min="-1" max="2147483647" step="1" placeholder="서버 기본값" aria-describedby="adminReasoningBudgetMeaning adminGenerationHint" />
                <span class="admin-unit-pill">토큰</span>
              </span>
              <span class="admin-generation-presets">
                <button type="button" class="secondary slim-btn" data-generation-preset="">기본값</button>
                <button type="button" class="secondary slim-btn" data-generation-preset="0">중단 0</button>
                <button type="button" class="secondary slim-btn" data-generation-preset="-1">API 기본값 -1</button>
              </span>`, '모델 API가 지원하는 추론 토큰 수를 지정합니다.', 'adminReasoningBudgetMeaning')}
            ${numberSetting('adminMaxCompletionTokens', '출력·추론 합산 한도',
              '응답 본문과 추론에 사용할 토큰의 합입니다. 비우면 서버 기본값을 사용합니다.',
              { min: 1, max: 2147483647, value: '', unit: '토큰', placeholder: '서버 기본값', describedBy: 'adminGenerationWarning' })}
            <p id="adminGenerationWarning" class="admin-field-hint" role="status"></p>
          </div>
          <details class="admin-advanced-disclosure" name="admin-model-options" data-admin-advanced="ai-connection">
            <summary id="admin-routes-heading">요청 경로와 제한시간</summary>
            <div class="admin-settings-list">
              ${settingRow('adminUpstreamModelCatalogPath', '모델 목록 경로',
                '<input id="adminUpstreamModelCatalogPath" placeholder="/v1/models" spellcheck="false" aria-describedby="adminUpstreamModelCatalogPathHint" />',
                '서버가 모델 목록을 제공하는 경로입니다.')}
              ${settingRow('adminUpstreamChatCompletionsPath', '채팅 완료 경로',
                '<input id="adminUpstreamChatCompletionsPath" placeholder="/v1/chat/completions" spellcheck="false" aria-describedby="adminUpstreamChatCompletionsPathHint" />',
                '서버의 Chat Completions 경로입니다.')}
              ${numberSetting('adminUpstreamTimeoutMs', 'API 응답 제한시간',
                '응답 또는 다음 스트림 데이터를 기다리는 최대 시간입니다.',
                { min: 1, value: 900000, unit: 'ms' })}
            </div>
          </details>
          <details class="admin-advanced-disclosure" name="admin-model-options">
            <summary id="admin-file-write-heading">긴 파일 쓰기</summary>
            <div class="admin-settings-list">
              ${toggleSetting('adminFileWriteChunkingEnabled', '파일 쓰기 분할 사용',
                '큰 파일을 쓸 때 서버 연결이 끊기면 사용하세요. 현재 서버의 모든 에이전트 모델에 적용됩니다.')}
              ${numberSetting('adminFileWriteChunkMaxChars', '호출당 파일 내용 최대 길이',
                '한 번의 호출에서 모델이 쓰도록 안내할 글자 수입니다.',
                { min: 256, max: 64000, value: 4000, unit: '자' })}
            </div>
          </details>
          <details class="admin-advanced-disclosure admin-model-disclosure" name="admin-model-options">
            <summary>편집 대상 모델 상세 정보</summary>
            <p id="adminGenerationHint" class="admin-field-hint" role="status"></p>
            <span id="adminModelCatalogNotice" class="notice neutral" role="status">모델 목록 확인 전</span>
            <div id="adminModelMetaGrid" class="model-meta-grid"></div>
          </details>
        </section>
      </section>`;
  }

  function aiConnectionHtml() {
    return aiConnectionOverviewHtml() + aiConnectionModelHtml();
  }

  function renderAiConnectionModelCatalog() {
    const select = document.getElementById('adminModelSelect');
    const editor = document.getElementById('adminEditModel');
    const notice = document.getElementById('adminModelCatalogNotice');
    const metaGrid = document.getElementById('adminModelMetaGrid');
    const refreshBtn = document.getElementById('refreshAdminModelCatalogBtn');
    if (!select || !editor || !notice || !metaGrid) return;

    const options = availableAdminModelRecords();
    const config = state.configSnapshot?.saved?.upstream || state.configSnapshot?.applied?.upstream || {};
    const draft = state.adminConnectionDraft;
    const savedModel = String(config.model || '').trim();
    const defaultId = draft ? draft.selectedModel : select.value || savedModel;
    const editId = editor.value || defaultId || options[0]?.id || fallbackModelId();
    const fetched = Boolean(state.adminModelOptionsSourceUrl && !state.adminModelOptionsError && !state.adminModelOptionsLoading);
    const catalogIds = new Set(options.map((row) => row.id));
    const savedModelMissing = fetched && savedModel && !catalogIds.has(savedModel);
    const catalogOptionsHtml = options.map((row) =>
      `<option value="${esc(row.id)}">${esc(row.label || row.id)}</option>`).join('');

    function updateSelect(element, selectedId, configuredIds) {
      const missing = [...new Set(configuredIds)].filter((id) => id && !catalogIds.has(id));
      const extraOptions = missing.map((id) => {
        const label = fetched ? `${id} (현재 목록 없음)` : id;
        return `<option value="${esc(id)}">${esc(label)}</option>`;
      }).join('');
      const placeholder = element === select && !savedModel ? '<option value="">기본 모델 선택</option>' : '';
      element.innerHTML = placeholder + catalogOptionsHtml + extraOptions;
      element.value = selectedId;
      element.disabled = state.adminModelOptionsLoading;
    }

    if (draft) {
      const placeholder = draft.loading ? '모델 목록 불러오는 중…' : draft.models.length ? '기본 모델 선택' : '선택 가능한 모델 없음';
      select.innerHTML = `<option value="">${placeholder}</option>` + draft.models.map(row =>
        `<option value="${esc(row.id)}">${esc(row.label || row.id)}</option>`).join('');
      select.value = draft.models.some(row => row.id === defaultId) ? defaultId : '';
      select.disabled = draft.loading || !draft.models.length;
    } else {
      updateSelect(select, defaultId, [defaultId, savedModel]);
    }
    updateSelect(editor, editId, [editId, defaultId, savedModel, ...Object.keys(config.modelOverrides || {})]);
    if (refreshBtn) {
      refreshBtn.hidden = Boolean(draft && (!draft.error || draft.authFailed));
      refreshBtn.disabled = !draft && state.adminModelOptionsLoading;
      refreshBtn.textContent = draft ? '다시 시도' : '새로고침';
    }
    const tokenRow = document.getElementById('adminAppliedTokenRow');
    if (tokenRow) tokenRow.hidden = Boolean(draft);
    const draftTokenRow = document.getElementById('adminDraftTokenRow');
    if (draftTokenRow) draftTokenRow.hidden = !draft?.authRequired;

    function modelRecord(id) {
      return draft?.models.find(row => row.id === id) || options.find((row) => row.id === id)
        || (id === savedModel && (!config.modelMeta?.id || config.modelMeta.id === id) ? config.modelMeta : null)
        || { id };
    }

    const defaultContext = Number(modelRecord(defaultId).contextWindow || 0);
    let defaultHint = '새 채팅과 에이전트에 적용';
    if (defaultContext > 0) defaultHint += ` · 문맥 ${formatNumber(defaultContext)}토큰`;
    if (draft) {
      defaultHint = draft.loading ? '모델 목록을 불러오는 중입니다.' : draft.error || `연결됨 · 모델 ${draft.models.length}개`;
    } else if (state.adminModelOptionsLoading) defaultHint = '모델 목록을 불러오는 중입니다.';
    else if (state.adminModelOptionsError) defaultHint = `모델 목록 조회 실패 · ${state.adminModelOptionsError}`;
    else if (defaultId && fetched && !catalogIds.has(defaultId)) defaultHint += ' · 현재 모델 목록에 없음';
    setInfo('adminModelSelectHint', defaultHint);

    const selected = modelRecord(editId);
    const editContext = Number(selected.contextWindow || 0);
    setInfo('adminContextWindowTokensHint', editContext > 0
      ? `입력과 출력이 공유하는 한도입니다. 0이면 자동 · 모델 문맥 ${formatNumber(editContext)}토큰`
      : '입력과 출력이 공유하는 한도입니다. 0이면 모델에서 자동으로 가져옵니다.');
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
          <strong class="admin-meta-title">${esc(selected.label || editId || '-')}</strong>
          <span id="adminGenerationModel" class="admin-meta-note">${esc(editId || '-')}</span>
        </div>
        <div class="admin-meta-chip-row">
          ${chips.length
            ? chips.map((chip) => `<span class="admin-meta-chip">${esc(chip)}</span>`).join('')
            : '<span class="admin-meta-chip">상세 정보 없음</span>'}
        </div>
      </section>
      ${adminMiniStatHtml('전체 문맥 한도', aiConnectionModelMetaValue(selected?.contextWindow, ' 토큰'), '입력 + 출력', '')}
      ${adminMiniStatHtml('출력', aiConnectionModelMetaValue(selected?.maxOutputTokens, ' 토큰'), '최대 응답', '')}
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
    if (!grid) return;
    const upstream = state.status?.upstream || {};
    const appliedProfile = state.configSnapshot?.applied?.upstream?.profileId || upstream.appliedProfileId;
    const profile = state.configSnapshot?.saved?.upstream?.profileId || upstream.savedProfileId || appliedProfile || 'default';
    const meta = state.tokenMeta && (!state.tokenMeta.profileId || state.tokenMeta.profileId === profile) ? state.tokenMeta : null;
    const exists = typeof meta?.exists === 'boolean' ? meta.exists
      : upstream.savedProfileId === profile && typeof upstream.storedTokenExists === 'boolean' ? upstream.storedTokenExists : null;
    const action = exists == null ? '토큰 편집' : exists ? '토큰 교체' : '토큰 등록';
    setInfo('adminTokenState', exists == null ? '확인 전' : exists ? '등록됨' : '미등록');
    document.getElementById('adminTokenState')?.setAttribute('data-tone', exists == null ? 'neutral' : exists ? 'good' : 'warning');
    setInfo('openAdminTokenDialog', action);
    setInfo('adminTokenDialogTitle', `API ${action}`);
    setNotice('tokenStoredNotice', exists == null ? '저장 상태 확인 전' : exists ? '저장된 토큰이 있습니다.' : '저장된 토큰이 없습니다.',
      exists == null ? 'neutral' : exists ? 'good' : 'warning');
    grid.innerHTML = `
      <div><dt>저장 프로필</dt><dd>${esc(profile)}</dd></div>
      ${appliedProfile && appliedProfile !== profile ? `<div><dt>적용 중인 프로필</dt><dd>${esc(appliedProfile)}</dd></div>` : ''}
      ${meta?.modifiedAt ? `<div><dt>최근 저장</dt><dd>${esc(formatTime(meta.modifiedAt))}</dd></div>` : ''}
    `;
  }

  function renderAiConnectionStatus() {
    const contextTokens = Number(document.getElementById('adminContextWindowTokens')?.value || 0);
    if (Number.isSafeInteger(contextTokens) && contextTokens >= 0 && contextTokens <= 2097152) {
      setValue('adminContextWindowTokensRange', contextTokens);
    }
    const applied = state.configSnapshot?.applied?.upstream || {};
    const upstream = state.status?.upstream || {};
    const baseUrl = String(applied.baseUrl ?? upstream.appliedBaseUrl ?? '').trim().replace(/\/+$/, '');
    const profile = applied.profileId || upstream.appliedProfileId;
    const lastCheck = state.adminConnectionCheck;
    const statusUrl = String(upstream.appliedBaseUrl || '').trim().replace(/\/+$/, '');
    const currentCheck = baseUrl && String(lastCheck?.baseUrl || '').trim().replace(/\/+$/, '') === baseUrl
      && (!lastCheck.profileId || !profile || lastCheck.profileId === profile);
    const statusMatches = Boolean(baseUrl) && (!statusUrl || statusUrl === baseUrl)
      && (!upstream.appliedProfileId || upstream.appliedProfileId === profile);
    const observed = currentCheck ? lastCheck : statusMatches ? upstream : {};
    const ok = observed.ok;
    let host = '미설정';
    if (baseUrl) {
      try { host = new URL(baseUrl).host; } catch { host = '주소 확인 필요'; }
    }
    setInfo('adminAppliedServer', host);
    setInfo('adminAppliedModel', applied.model || upstream.appliedModel || '확인 전');
    const latencyMs = observed.latencyMs ?? observed.lastLatencyMs;
    const measured = ok === true && latencyMs != null && Number.isFinite(Number(latencyMs)) && Number(latencyMs) >= 0;
    setInfo('adminConnectionLatency', measured ? `${formatNumber(Math.round(Number(latencyMs)))} ms` : '측정 전');
    setInfo('adminConnectionCheckedAt', observed.checkedAt ? `${formatTime(observed.checkedAt)} 확인` : '');
    setNotice('adminConnectionNotice', ok === true ? '연결됨' : ok === false ? '확인 불가' : '확인 필요',
      ok === true ? 'good' : ok === false ? 'warning' : 'neutral');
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
