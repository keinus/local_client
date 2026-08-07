const { esc, escAttr } = require('../../../shared/format');

function createAdminAgentRuntimePage({ state }) {
  function adminAgenticRuntimeHtml() {
    const cfg = state.configSnapshot?.saved?.agentic || state.configSnapshot?.applied?.agentic || {};
    const diag = state.adminAgenticToolDiagnostics || {};
    const python = diag.python || {};
    return `
      <section class="admin-page-panel" data-admin-page-panel="agent-runtime" aria-labelledby="admin-agent-runtime-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading">
              <p class="eyebrow">CONFIGURATION</p>
              <h1 id="admin-agent-runtime-page-title">에이전트 실행</h1>
              <p>도구 출력, 승인, 터미널, Python과 Skill 실행 정책을 관리합니다.</p>
            </header>
            <section class="admin-settings-section admin-agentic-tools-panel">
              <div class="admin-section-heading">
                <div><p class="eyebrow">AGENTIC TOOLS</p><h2>Tool policy</h2></div>
                <button type="button" class="secondary" data-admin-agentic-tool-action="refresh">Refresh</button>
              </div>
              <span id="adminAgenticToolsNotice" class="notice ${state.adminAgenticToolError ? 'danger' : state.adminAgenticToolLoading ? 'warning' : 'neutral'}">${esc(state.adminAgenticToolError || (state.adminAgenticToolLoading ? 'Loading agentic tools...' : 'Agentic tool settings ready'))}</span>
              <div class="admin-settings-list">
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticToolOutputMaxBytes">
                  <span class="admin-setting-label"><strong>Tool output max bytes</strong><small>한 번의 도구 호출에서 보관할 최대 출력 크기입니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticToolOutputMaxBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.maxBytes || 100000)}" /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticToolPersistOverBytes">
                  <span class="admin-setting-label"><strong>Persist result over bytes</strong><small>큰 도구 결과를 파일로 보관하기 시작하는 기준입니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticToolPersistOverBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.persistOverBytes || 60000)}" /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticApprovalMode">
                  <span class="admin-setting-label"><strong>Approval mode</strong><small>도구 실행 전 사용자 승인 정책입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticApprovalMode">${['manual', 'smart', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.approvals?.mode || 'manual') === mode ? 'selected' : ''}>${mode}</option>`).join('')}</select></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticApprovalTimeoutMs">
                  <span class="admin-setting-label"><strong>Approval timeout</strong><small>승인 응답을 기다리는 최대 시간입니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticApprovalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.approvals?.timeoutMs || 300000)}" /><span class="admin-unit-pill">ms</span></span>
                </label>
                <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticAlwaysAllow">
                  <span class="admin-setting-label"><strong>Always allow approvals</strong><small>허용한 승인을 이후 실행에서도 유지합니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticAlwaysAllow" class="toggle-switch" type="checkbox" ${cfg.approvals?.alwaysAllow === true ? 'checked' : ''} /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticTerminalBackend">
                  <span class="admin-setting-label"><strong>Terminal backend</strong><small>명령 실행에 사용할 격리 환경입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticTerminalBackend">${['local', 'docker', 'singularity'].map((mode) => `<option value="${mode}" ${String(cfg.terminal?.backend || 'local') === mode ? 'selected' : ''}>${mode}</option>`).join('')}</select></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticTerminalTimeoutMs">
                  <span class="admin-setting-label"><strong>Terminal timeout</strong><small>터미널 명령의 기본 제한시간입니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticTerminalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.terminal?.defaultTimeoutMs || 300000)}" /><span class="admin-unit-pill">ms</span></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticPythonPath">
                  <span class="admin-setting-label"><strong>Python executable</strong><small>${esc(python.available ? `Detected: ${python.executable}` : 'Python 3 not detected')}</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticPythonPath" value="${escAttr(cfg.codeExecution?.pythonPath || '')}" placeholder="auto" /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticCodeMode">
                  <span class="admin-setting-label"><strong>Code execution mode</strong><small>프로젝트 접근 범위를 결정합니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticCodeMode">${['project', 'strict'].map((mode) => `<option value="${mode}" ${String(cfg.codeExecution?.mode || 'project') === mode ? 'selected' : ''}>${mode}</option>`).join('')}</select></span>
                </label>
                <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticSkillManageEnabled">
                  <span class="admin-setting-label"><strong>skill_manage enabled</strong><small>에이전트가 사용자 Skill을 관리할 수 있습니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticSkillManageEnabled" class="toggle-switch" type="checkbox" ${cfg.skills?.skillManageEnabled !== false ? 'checked' : ''} /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticSkillGuardMode">
                  <span class="admin-setting-label"><strong>Skill guard</strong><small>Skill 실행 시 적용할 신뢰 수준입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticSkillGuardMode">${['strict', 'trusted', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.skills?.guardMode || 'strict') === mode ? 'selected' : ''}>${mode}</option>`).join('')}</select></span>
                </label>
              </div>
            </section>
          </div>
          <aside class="admin-status-rail" data-admin-status-rail="agent-runtime" aria-label="에이전트 실행 상태">
            <div id="adminAgenticRuntimeStatus"></div>
          </aside>
        </div>
      </section>
    `;
  }

  function adminAgenticProcessesHtml() {
    const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
    return `
      <section class="admin-settings-section admin-agentic-process-panel">
        <div class="admin-section-heading">
          <div><p class="eyebrow">BACKGROUND</p><h2>Processes</h2></div>
          <button type="button" class="secondary" data-admin-agentic-tool-action="processes">Reload</button>
        </div>
        <div class="admin-skill-list">
          ${processes.length ? processes.map((proc) => `
            <article class="admin-skill-row">
              <div class="admin-skill-row-main">
                <strong>${esc(proc.id || '')}</strong>
                <span>${esc(proc.status || '')} · pid ${esc(proc.pid || '-')}</span>
                <small>${esc(proc.command || '')}</small>
              </div>
              <div class="admin-skill-actions">
                <button type="button" class="secondary danger" data-admin-process-kill="${escAttr(proc.id || '')}" ${proc.status === 'running' ? '' : 'disabled'}>Kill</button>
              </div>
            </article>
          `).join('') : '<p class="empty-note">No background processes.</p>'}
        </div>
      </section>
    `;
  }

  function renderAdminAgenticRuntimeStatus() {
    const host = document.getElementById('adminAgenticRuntimeStatus');
    if (!host) return;
    const diagnostics = state.adminAgenticToolDiagnostics || {};
    const python = diagnostics.python || {};
    const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
    const running = processes.filter((process) => process.status === 'running').length;
    host.innerHTML = `
      <section class="admin-status-section">
        <p class="eyebrow">RUNTIME</p>
        <h2>실행 상태</h2>
        <dl class="admin-status-list">
          <div><dt>도구 설정</dt><dd>${esc(state.adminAgenticToolError ? '오류' : state.adminAgenticToolLoading ? '불러오는 중' : '준비됨')}</dd></div>
          <div><dt>Python</dt><dd>${esc(python.available ? python.executable || '사용 가능' : '감지되지 않음')}</dd></div>
          <div><dt>실행 프로세스</dt><dd>${esc(running)}</dd></div>
        </dl>
      </section>
    `;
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
