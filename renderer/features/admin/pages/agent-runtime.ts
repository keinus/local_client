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
              <p>지식 검색, 도구 출력, 승인, 터미널, Python과 Skill 실행 정책을 관리합니다.</p>
            </header>
            <section class="admin-settings-section">
              <div class="admin-section-heading"><div><p class="eyebrow">MODEL API</p><h2>모델 호출 방식</h2></div></div>
              <div class="admin-settings-list">
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticApiMode">
                  <span class="admin-setting-label"><strong>Agentic API</strong><small>에이전트 실행과 내부 검토에 사용할 API입니다. AI 연결의 서버 주소와 인증을 사용하며 저장 후 다음 실행부터 적용됩니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticApiMode"><option value="chat_completions" ${cfg.apiMode !== 'responses' ? 'selected' : ''}>Chat Completions</option><option value="responses" ${cfg.apiMode === 'responses' ? 'selected' : ''}>Responses</option></select></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminUpstreamResponsesPath">
                  <span class="admin-setting-label"><strong>Responses 경로</strong><small>서버 주소에 연결할 Responses API 경로입니다.</small></span>
                  <span class="admin-setting-control"><input id="adminUpstreamResponsesPath" value="${escAttr(state.configSnapshot?.saved?.apiPaths?.upstreamResponsesPath || state.configSnapshot?.applied?.apiPaths?.upstreamResponsesPath || '/v1/responses')}" placeholder="/v1/responses" /></span>
                </label>
              </div>
            </section>
            <section class="admin-settings-section">
              <div class="admin-section-heading"><div><p class="eyebrow">KNOWLEDGE</p><h2>지식 검색</h2></div></div>
              <div class="admin-settings-list">
                <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticRagEnabled">
                  <span class="admin-setting-label"><strong>지식 검색(RAG) 사용</strong><small>끄면 Agentic의 초기 지식 검색과 Wiki/RAG 도구 사용을 차단합니다. 저장 후 다음 실행과 승인 재개부터 적용됩니다. 일반 채팅의 RAG 설정은 유지됩니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticRagEnabled" class="toggle-switch" type="checkbox" ${cfg.rag?.enabled !== false ? 'checked' : ''} /></span>
                </label>
              </div>
            </section>
            <section class="admin-settings-section admin-agentic-tools-panel">
              <div class="admin-section-heading">
                <div><p class="eyebrow">TOOL OUTPUT</p><h2>도구 출력</h2></div>
                <button type="button" class="secondary" data-admin-agentic-tool-action="refresh">상태 새로고침</button>
              </div>
              <span id="adminAgenticToolsNotice" class="notice ${state.adminAgenticToolError ? 'danger' : 'neutral'}" role="status">${esc(state.adminAgenticToolError || (state.adminAgenticToolLoading ? '실행 환경을 확인하고 있습니다.' : '도구 설정을 불러왔습니다.'))}</span>
              <div class="admin-settings-list">
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticToolOutputMaxBytes">
                  <span class="admin-setting-label"><strong>최대 출력 크기</strong><small>한 번의 도구 호출에서 보관할 최대 출력 크기입니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticToolOutputMaxBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.maxBytes || 100000)}" /><span class="admin-unit-pill">bytes</span></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticToolPersistOverBytes">
                  <span class="admin-setting-label"><strong>파일로 보관할 기준 크기</strong><small>이 크기를 넘는 도구 결과는 파일로 보관합니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticToolPersistOverBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.persistOverBytes || 60000)}" /><span class="admin-unit-pill">bytes</span></span>
                </label>
              </div>
            </section>
            <section class="admin-settings-section">
              <div class="admin-section-heading"><div><p class="eyebrow">APPROVALS</p><h2>실행 승인</h2></div></div>
              <div class="admin-settings-list">
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticApprovalMode">
                  <span class="admin-setting-label"><strong>승인 방식</strong><small>도구 실행 전 사용자 승인 정책입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticApprovalMode">${['manual', 'smart', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.approvals?.mode || 'manual') === mode ? 'selected' : ''}>${({manual:'매번 승인',smart:'위험 작업 승인',off:'사용 안 함',local:'로컬 컴퓨터',docker:'Docker',singularity:'Singularity',project:'프로젝트 범위',strict:'엄격',trusted:'신뢰한 Skill'})[mode] || mode}</option>`).join('')}</select></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticApprovalTimeoutMs">
                  <span class="admin-setting-label"><strong>승인 대기시간</strong><small>승인 응답을 기다리는 최대 시간입니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticApprovalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.approvals?.timeoutMs || 300000)}" /><span class="admin-unit-pill">ms</span></span>
                </label>
                <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticAlwaysAllow">
                  <span class="admin-setting-label"><strong>승인 유지</strong><small>허용한 승인을 이후 실행에서도 유지합니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticAlwaysAllow" class="toggle-switch" type="checkbox" ${cfg.approvals?.alwaysAllow === true ? 'checked' : ''} /></span>
                </label>
              </div>
            </section>
            <section class="admin-settings-section">
              <div class="admin-section-heading"><div><p class="eyebrow">RUNTIME</p><h2>터미널과 Python</h2></div></div>
              <div class="admin-settings-list">
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticTerminalBackend">
                  <span class="admin-setting-label"><strong>터미널 실행 환경</strong><small>명령 실행에 사용할 격리 환경입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticTerminalBackend">${['local', 'docker', 'singularity'].map((mode) => `<option value="${mode}" ${String(cfg.terminal?.backend || 'local') === mode ? 'selected' : ''}>${({manual:'매번 승인',smart:'위험 작업 승인',off:'사용 안 함',local:'로컬 컴퓨터',docker:'Docker',singularity:'Singularity',project:'프로젝트 범위',strict:'엄격',trusted:'신뢰한 Skill'})[mode] || mode}</option>`).join('')}</select></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticTerminalTimeoutMs">
                  <span class="admin-setting-label"><strong>명령 제한시간</strong><small>터미널 명령의 기본 제한시간입니다.</small></span>
                  <span class="admin-setting-control admin-unit-input"><input id="adminAgenticTerminalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.terminal?.defaultTimeoutMs || 300000)}" /><span class="admin-unit-pill">ms</span></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticPythonPath">
                  <span class="admin-setting-label"><strong>Python 실행 파일</strong><small id="adminAgenticPythonHint">${esc(python.available ? `감지된 경로: ${python.executable}` : '비워 두면 Python 3을 자동으로 찾습니다.')}</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticPythonPath" value="${escAttr(cfg.codeExecution?.pythonPath || '')}" placeholder="자동 감지" aria-describedby="adminAgenticPythonHint" /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticCodeMode">
                  <span class="admin-setting-label"><strong>코드 실행 범위</strong><small>프로젝트 접근 범위를 결정합니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticCodeMode">${['project', 'strict'].map((mode) => `<option value="${mode}" ${String(cfg.codeExecution?.mode || 'project') === mode ? 'selected' : ''}>${({manual:'매번 승인',smart:'위험 작업 승인',off:'사용 안 함',local:'로컬 컴퓨터',docker:'Docker',singularity:'Singularity',project:'프로젝트 범위',strict:'엄격',trusted:'신뢰한 Skill'})[mode] || mode}</option>`).join('')}</select></span>
                </label>
              </div>
            </section>
            <section class="admin-settings-section">
              <div class="admin-section-heading"><div><p class="eyebrow">SKILLS</p><h2>Skill 실행 정책</h2></div></div>
              <div class="admin-settings-list">
                <label class="admin-setting-row admin-switch-setting-row" data-admin-setting-id="adminAgenticSkillManageEnabled">
                  <span class="admin-setting-label"><strong>Skill 관리 허용</strong><small>에이전트가 사용자 Skill을 관리할 수 있습니다.</small></span>
                  <span class="admin-setting-control"><input id="adminAgenticSkillManageEnabled" class="toggle-switch" type="checkbox" ${cfg.skills?.skillManageEnabled !== false ? 'checked' : ''} /></span>
                </label>
                <label class="admin-setting-row" data-admin-setting-id="adminAgenticSkillGuardMode">
                  <span class="admin-setting-label"><strong>Skill 신뢰 정책</strong><small>Skill 실행 시 적용할 신뢰 수준입니다.</small></span>
                  <span class="admin-setting-control"><select id="adminAgenticSkillGuardMode">${['strict', 'trusted', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.skills?.guardMode || 'strict') === mode ? 'selected' : ''}>${({manual:'매번 승인',smart:'위험 작업 승인',off:'사용 안 함',local:'로컬 컴퓨터',docker:'Docker',singularity:'Singularity',project:'프로젝트 범위',strict:'엄격',trusted:'신뢰한 Skill'})[mode] || mode}</option>`).join('')}</select></span>
                </label>
              </div>
            </section>
          </div>
        </div>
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
