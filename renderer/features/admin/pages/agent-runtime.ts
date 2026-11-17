const { esc, escAttr } = require('../../../shared/format');

function createAdminAgentRuntimePage({ state }) {
  function adminAgenticRuntimeHtml() {
    const cfg = state.configSnapshot?.saved?.agentic || state.configSnapshot?.applied?.agentic || {};
    const codex = state.adminAgenticToolDiagnostics?.codex || {};
    const manualApproval = cfg.approvals?.executionMode === 'manual';
    return `
      <section class="admin-page-panel" data-admin-page-panel="agent-runtime" aria-labelledby="admin-agent-runtime-page-title">
        <div class="admin-page-layout"><div class="admin-page-main">
          <header class="admin-page-heading">
            <p class="eyebrow">CONFIGURATION</p><h1 id="admin-agent-runtime-page-title">에이전트 실행</h1>
            <p>Codex 실행 상태, 모델 연결, 지식 검색과 실행 승인을 관리합니다.</p>
          </header>
          <section class="admin-settings-section admin-agentic-tools-panel">
            <div class="admin-section-heading"><div><p class="eyebrow">CODEX</p><h2>실행 엔진</h2></div><button type="button" class="secondary" data-admin-agentic-tool-action="refresh">상태 새로고침</button></div>
            <span id="adminAgenticToolsNotice" class="notice ${state.adminAgenticToolError || codex.error ? 'danger' : 'neutral'}" role="status">${esc(state.adminAgenticToolError || codex.error || (state.adminAgenticToolLoading ? 'Codex를 확인하고 있습니다.' : codex.available ? '앱에 포함된 Codex를 사용할 수 있습니다.' : 'Codex 상태를 새로고침하세요.'))}</span>
            <p class="admin-section-copy">프롬프트, 도구 실행과 대화 관리는 Codex가 담당합니다. 파일 접근과 실행 권한은 작업공간 정책을 따릅니다.</p>
            ${['notConfigured', 'updateRequired'].includes(codex.sandbox?.status) ? `<p class="notice warning">Windows 실행 환경의 초기 설정 또는 업데이트가 필요합니다.</p><button type="button" class="secondary" data-admin-agentic-tool-action="setup-codex" ${state.adminAgenticToolLoading ? 'disabled' : ''}>Windows 실행 환경 설정</button><p class="admin-section-copy">Windows 관리자 권한 확인 창이 표시될 수 있습니다.</p>` : ''}
          </section>
          <section class="admin-settings-section">
            <div class="admin-section-heading"><div><p class="eyebrow">MODEL API</p><h2>모델 연결</h2></div></div>
            <div class="admin-settings-list">
              <label class="admin-setting-row" data-admin-setting-id="adminAgenticApiMode">
                <span class="admin-setting-label"><strong>Agentic API</strong><small>AI 연결의 서버 주소와 인증을 사용합니다. 연결할 모델 서버는 Responses API와 도구 호출을 지원해야 합니다.</small></span>
                <span class="admin-setting-control"><select id="adminAgenticApiMode" disabled><option value="responses" selected>Responses · Codex</option></select></span>
              </label>
              <label class="admin-setting-row" data-admin-setting-id="adminUpstreamResponsesPath">
                <span class="admin-setting-label"><strong>Responses 경로</strong><small>기본값은 AI 연결의 Base URL 뒤에 /responses를 붙입니다. 서버에서 별도 경로를 지정한 경우에만 수정하세요.</small></span>
                <span class="admin-setting-control"><input id="adminUpstreamResponsesPath" value="${escAttr(state.configSnapshot?.saved?.apiPaths?.upstreamResponsesPath || state.configSnapshot?.applied?.apiPaths?.upstreamResponsesPath || '/v1/responses')}" placeholder="/v1/responses" /></span>
              </label>
            </div>
          </section>
          <section class="admin-settings-section">
            <div class="admin-section-heading"><div><p class="eyebrow">KNOWLEDGE</p><h2>지식 검색</h2></div></div>
            <div class="admin-settings-list">
              <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticRagEnabled">
                <span class="admin-setting-label"><strong>지식 검색(RAG) 사용</strong><small>매 요청마다 기존 지식을 검색해 출처와 본문 발췌를 Codex에 전달합니다. 변경은 다음 요청부터 적용됩니다.</small></span>
                <span class="admin-setting-control"><input id="adminAgenticRagEnabled" class="toggle-switch" type="checkbox" ${cfg.rag?.enabled !== false ? 'checked' : ''} /></span>
              </label>
            </div>
          </section>
          <section class="admin-settings-section">
            <div class="admin-section-heading"><div><p class="eyebrow">APPROVALS</p><h2>실행 승인</h2></div></div>
            <div class="admin-settings-list">
              <label class="admin-setting-row" data-admin-setting-id="adminAgenticExecutionApproval">
                <span class="admin-setting-label"><strong>승인 방식</strong><small>사용자 승인을 선택하면 로컬 파일 변경과 명령 실행 전에 확인합니다.</small></span>
                <span class="admin-setting-control"><select id="adminAgenticExecutionApproval">
                  <option value="always"${manualApproval ? '' : ' selected'}>항상 승인</option>
                  <option value="manual"${manualApproval ? ' selected' : ''}>사용자 승인</option>
                </select></span>
              </label>
              <label class="admin-setting-row" data-admin-setting-id="adminAgenticApprovalTimeoutMs">
                <span class="admin-setting-label"><strong>승인 대기시간</strong><small>사용자 승인 요청의 대기시간입니다. 시간이 지나면 해당 요청을 거절합니다.</small></span>
                <span class="admin-setting-control admin-unit-input"><input id="adminAgenticApprovalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.approvals?.timeoutMs || 300000)}" /><span class="admin-unit-pill">ms</span></span>
              </label>
            </div>
          </section>
        </div></div>
      </section>
    `;
  }

  function adminAgenticProcessesHtml() {
    const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
    return `
      <section class="admin-settings-section admin-agentic-process-panel">
        <div class="admin-section-heading">
          <div><p class="eyebrow">BACKGROUND</p><h2>백그라운드 프로세스</h2></div>
          <button type="button" class="secondary" data-admin-agentic-tool-action="processes">새로고침</button>
        </div>
        <p class="admin-section-copy">프로세스를 종료하면 해당 프로세스에서 진행 중인 작업도 중단됩니다.</p>
        <p class="notice ${state.adminAgenticToolError ? 'danger' : 'neutral'}" role="status">${esc(state.adminAgenticToolError || (state.adminAgenticToolLoading ? '프로세스 상태를 확인하고 있습니다…' : `프로세스 ${processes.length}개 · 종료 상태 포함`))}</p><div class="admin-skill-list">
          ${processes.length ? processes.map((proc) => `
            <article class="admin-skill-row">
              <div class="admin-skill-row-main">
                <strong>${esc(proc.id || '')}</strong>
                <span>${esc(proc.status || '')} · pid ${esc(proc.pid || '-')}</span>
                <small>${esc(proc.command || '')}</small>
              </div>
              <div class="admin-skill-actions">
                <button type="button" class="secondary danger" data-admin-process-kill="${escAttr(proc.id || '')}" ${proc.status === 'running' ? '' : 'disabled'}>종료</button>
              </div>
            </article>
          `).join('') : '<p class="empty-note">실행 중인 백그라운드 프로세스가 없습니다.</p>'}
        </div>
      </section>
    `;
  }

  function renderAdminAgenticRuntimeStatus() {
    const hint = document.getElementById('adminAgenticPythonHint');
    const diagnostics = state.adminAgenticToolDiagnostics || {};
    const python = diagnostics.python || {};
    if (hint) hint.textContent = state.adminAgenticToolLoading
      ? 'Python 실행 환경을 확인하고 있습니다.'
      : python.available ? `감지된 경로: ${python.executable || 'Python 3'}` : 'Python 3을 찾을 수 없습니다. 실행 파일 경로를 지정하세요.';
    const notice = document.getElementById('adminAgenticToolsNotice');
    if (notice) {
      notice.className = `notice ${state.adminAgenticToolError ? 'danger' : 'neutral'}`;
      notice.textContent = state.adminAgenticToolError || (state.adminAgenticToolLoading ? '실행 환경을 확인하고 있습니다.' : '도구 설정을 불러왔습니다.');
    }
  }

  function adminAgenticToolsHtml() {
    return `${adminAgenticRuntimeHtml()}${adminAgenticProcessesHtml()}`;
  }

  return {
    adminAgenticProcessesHtml,
    adminAgenticRuntimeHtml,
    renderAdminAgenticRuntimeStatus,
    adminAgenticToolsHtml
  };
}

module.exports = { createAdminAgentRuntimePage };
