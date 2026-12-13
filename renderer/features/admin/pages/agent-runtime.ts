const { esc, escAttr } = require('../../../shared/format');
const { setInfo, setNotice } = require('../../../shared/dom');
const { settingRow, numberSetting, toggleSetting } = require('../settings-markup');

function createAdminAgentRuntimePage({ state }) {
  function runtimeStatus() {
    const diagnostics = state.adminAgenticToolDiagnostics || {};
    const codex = diagnostics.codex || {};
    const error = state.adminAgenticToolError || codex.error || '';
    const sandbox = codex.sandbox?.status;
    const needsSetup = sandbox === 'notConfigured' || sandbox === 'updateRequired';
    let label = 'Codex 확인 전';
    let tone = 'neutral';
    if (state.adminAgenticToolLoading) label = 'Codex 확인 중…';
    else if (error || codex.available === false) { label = 'Codex 확인 실패'; tone = 'danger'; }
    else if (needsSetup) { label = 'Windows 설정 필요'; tone = 'warning'; }
    else if (codex.available === true) { label = 'Codex 사용 가능'; tone = 'good'; }
    const sandboxStates = { ready: '준비됨', notRequired: '설정 불필요', notConfigured: '초기 설정 필요', updateRequired: '업데이트 필요' };
    return { label, tone, error, needsSetup, executable: codex.executable || '확인 전',
      sandbox: sandboxStates[sandbox] || sandbox || '확인 전', terminal: diagnostics.terminal?.backend || '확인 전' };
  }

  function adminAgenticRuntimeHtml() {
    const config = state.configSnapshot?.saved || state.configSnapshot?.applied || {};
    const runtime = runtimeStatus();
    const path = config.apiPaths?.upstreamResponsesPath || '/v1/responses';
    return `
      <section class="admin-page-panel" data-admin-page-panel="settings/agent" aria-label="에이전트 옵션" hidden>
        <section class="admin-sheet admin-sheet-start" aria-labelledby="admin-agent-execution-heading">
          <header class="admin-section-heading"><h2 id="admin-agent-execution-heading" tabindex="-1">승인 대기와 자료 검색</h2></header>
          <div class="admin-settings-list">
            ${numberSetting('adminAgenticApprovalTimeoutMs', '승인 대기시간', '정해진 시간 안에 승인하지 않으면 요청을 거절합니다.',
              { min: 1000, value: config.agentic?.approvals?.timeoutMs || 300000, unit: 'ms' })}
            ${toggleSetting('adminAgenticRagEnabled', '내 자료에서 근거 찾기',
              '다음 요청부터 관련 Wiki 발췌와 출처를 에이전트에 전달합니다.', config.agentic?.rag?.enabled !== false)}
          </div>
        </section>
        <section class="admin-sheet admin-sheet-end" aria-labelledby="admin-agent-engine-heading">
          <header class="admin-section-heading">
            <h2 id="admin-agent-engine-heading" tabindex="-1">에이전트 모델 연결</h2>
            <div class="admin-inline-controls">
              <span id="adminAgenticToolsNotice" class="notice ${runtime.tone}" role="status">${esc(runtime.label)}</span>
              <button type="button" id="adminRefreshCodexStatus" class="secondary slim-btn" data-admin-agentic-tool-action="refresh"${state.adminAgenticToolLoading ? ' disabled' : ''}>상태 확인</button>
            </div>
          </header>
          <div class="admin-settings-list">
            ${settingRow('adminAgenticApiMode', '모델 호출 방식',
              '<select id="adminAgenticApiMode" aria-describedby="adminAgenticApiModeHint" disabled><option value="responses" selected>Responses · Codex</option></select>',
              '에이전트에는 Responses API와 도구 호출을 지원하는 서버가 필요합니다.')}
            ${settingRow('adminUpstreamResponsesPath', 'Responses 경로',
              `<input id="adminUpstreamResponsesPath" spellcheck="false" value="${escAttr(path)}" placeholder="/v1/responses" aria-describedby="adminUpstreamResponsesPathHint" />`,
              '서버에서 지정한 에이전트용 모델 호출 경로입니다.')}
            <p id="adminCodexError" class="notice danger" role="status"${runtime.error ? '' : ' hidden'}>${esc(runtime.error)}</p>
            <div id="adminCodexSetup" class="admin-resource-row"${runtime.needsSetup ? '' : ' hidden'}>
              <div class="admin-row-copy"><strong>Windows 실행 환경 설정</strong><small>초기 설정 또는 업데이트 시 Windows 관리자 권한 확인 창이 표시될 수 있습니다.</small></div>
              <div class="admin-row-actions"><button type="button" id="adminSetupCodexSandbox" class="secondary" data-admin-agentic-tool-action="setup-codex"${state.adminAgenticToolLoading ? ' disabled' : ''}>실행 환경 설정</button></div>
            </div>
          </div>
          <details class="admin-advanced-disclosure">
            <summary>실행 환경 정보</summary>
            <dl class="admin-inline-facts">
              <div><dt>Codex 경로</dt><dd id="adminCodexExecutable">${esc(runtime.executable)}</dd></div>
              <div><dt>Windows 실행 환경</dt><dd id="adminCodexSandboxStatus">${esc(runtime.sandbox)}</dd></div>
              <div><dt>터미널</dt><dd id="adminCodexTerminal">${esc(runtime.terminal)}</dd></div>
            </dl>
          </details>
        </section>
      </section>`;
  }

  function adminAgenticProcessesHtml() {
    const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
    const statusLabels = { running: '실행 중', completed: '완료', exited: '종료됨', failed: '실패', canceled: '취소됨', killed: '종료됨' };
    const error = state.adminAgenticProcessError || state.adminAgenticToolError;
    return `
      <section class="admin-sheet admin-agentic-process-panel" aria-labelledby="admin-processes-heading">
        <header class="admin-section-heading">
          <h2 id="admin-processes-heading" tabindex="-1">백그라운드 프로세스</h2>
          <div class="admin-list-tools">
            <span class="admin-field-hint" role="status">${state.adminAgenticToolLoading ? '확인 중…' : `프로세스 ${processes.length}개`}</span>
            <button type="button" class="secondary" aria-label="백그라운드 프로세스 새로고침" data-admin-agentic-tool-action="processes"${state.adminAgenticToolLoading ? ' disabled' : ''}>새로고침</button>
          </div>
        </header>
        <div class="admin-sheet-body">
          ${error ? `<p class="notice danger" role="status">${esc(error)}</p>` : ''}
          ${processes.length ? processes.map((proc) => `
            <article class="admin-resource-row">
              <div class="admin-row-copy">
                <strong>${esc(proc.id || '')}</strong>
                <small>${esc([proc.pid ? `PID ${proc.pid}` : '', proc.command].filter(Boolean).join(' · '))}</small>
              </div>
              <span class="admin-overview-badge neutral">${esc(statusLabels[proc.status] || proc.status || '상태 확인 전')}</span>
              <div class="admin-row-actions">
                <button type="button" class="secondary danger" data-admin-process-kill="${escAttr(proc.id || '')}" aria-label="${escAttr(proc.id || '')} 프로세스 종료"${proc.status === 'running' ? '' : ' disabled'}>종료</button>
              </div>
            </article>`).join('') : '<p class="empty-note">표시할 백그라운드 프로세스가 없습니다.</p>'}
        </div>
      </section>`;
  }

  function renderAdminAgenticRuntimeStatus() {
    const runtime = runtimeStatus();
    setNotice('adminAgenticToolsNotice', runtime.label, runtime.tone);
    setInfo('adminCodexExecutable', runtime.executable);
    setInfo('adminCodexSandboxStatus', runtime.sandbox);
    setInfo('adminCodexTerminal', runtime.terminal);
    const error = document.getElementById('adminCodexError');
    if (error) {
      error.textContent = runtime.error;
      error.hidden = !runtime.error;
    }
    const setup = document.getElementById('adminCodexSetup');
    if (setup) setup.hidden = !runtime.needsSetup;
    for (const id of ['adminRefreshCodexStatus', 'adminSetupCodexSandbox']) {
      const button = document.getElementById(id);
      if (button) button.disabled = state.adminAgenticToolLoading;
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
