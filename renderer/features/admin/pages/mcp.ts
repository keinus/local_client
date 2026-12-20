const { replaceAdminHtml, syncAdminResourceDialog } = require('../interaction');
const { esc, escAttr } = require('../../../shared/format');
const { normalizeMcpSettings, validateAgenticSettings } = require('../../../../src/agentic/agenticConfig');

function createAdminMcpPage({ state, getCurrentConfig, renderAdminUi }) {
  function mcpCurrentConfig() {
    return getCurrentConfig();
  }

  function defaultAgenticMcpSettings() {
    return normalizeMcpSettings();
  }

  function adminAgenticMcpSavedJson(cfg = mcpCurrentConfig()?.agentic) {
    try {
      return JSON.stringify(cfg?.mcp || defaultAgenticMcpSettings(), null, 2);
    } catch {
      return JSON.stringify(defaultAgenticMcpSettings(), null, 2);
    }
  }

  function adminAgenticMcpJson(cfg = undefined) {
    if (state.adminMcpJsonDirty || state.adminAgenticMcpJsonDraft) return state.adminAgenticMcpJsonDraft;
    return adminAgenticMcpSavedJson(cfg);
  }

  function validateAdminMcpJson(text) {
    let config;
    try {
      config = JSON.parse(text);
    } catch {
      return 'JSON 형식을 확인하세요. 속성 이름과 문자열에는 큰따옴표가 필요합니다.';
    }
    if (typeof config?.enabled !== 'boolean' || !Array.isArray(config.servers)) {
      return 'enabled에는 true 또는 false를, servers에는 서버 배열을 입력하세요.';
    }

    for (const [index, server] of config.servers.entries()) {
      const where = `${index + 1}번째 서버`;
      if (!server || typeof server !== 'object' || Array.isArray(server)) return `${where}는 JSON 객체여야 합니다.`;
      const id = server.id || server.name;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id.trim())) {
        return `${where}의 ID는 영문, 숫자, 하이픈, 밑줄로 1~64자를 입력하세요.`;
      }
      const flag = ['enabled', 'sshEnabled', 'autoApproveReadOnly', 'auto_approve_read_only', 'ragSearchEnabled', 'rag_search_enabled', 'bundled']
        .find(key => server[key] != null && typeof server[key] !== 'boolean');
      if (flag) return `${where}의 ${flag}에는 true 또는 false를 입력하세요.`;
      const textField = ['title', 'label', 'type', 'transport', 'command', 'cwd', 'workingDirectory', 'working_directory']
        .find(key => server[key] != null && typeof server[key] !== 'string');
      if (textField) return `${where}의 ${textField}에는 문자열을 입력하세요.`;
      const list = ['args', 'envFromHost', 'env_from_host', 'allowTools', 'allow_tools', 'denyTools', 'deny_tools']
        .find(key => server[key] != null && (!Array.isArray(server[key]) || server[key].some(item => typeof item !== 'string')));
      if (list) return `${where}의 ${list}에는 문자열 배열을 입력하세요.`;
      if (server.env != null && (typeof server.env !== 'object' || Array.isArray(server.env) ||
        Object.values(server.env).some(value => !['string', 'number', 'boolean'].includes(typeof value)))) {
        return `${where}의 env에는 환경 변수 이름과 값으로 된 객체를 입력하세요.`;
      }
    }

    try {
      const normalized = normalizeMcpSettings(config);
      if (normalized.servers.length !== config.servers.length) {
        return '기본 제공 Playwright 서버를 제외하고 최대 50개 서버를 등록할 수 있습니다.';
      }
      validateAgenticSettings({ mcp: config });
    } catch (error) {
      const messages = {
        'invalid_config: agentic.mcp.servers.id must be unique': '서버마다 서로 다른 ID가 필요합니다.',
        'invalid_config: agentic.mcp.servers.type must be stdio': '서버 연결 방식(type 또는 transport)은 stdio여야 합니다.',
        'invalid_config: agentic.mcp.servers.command is required when enabled': '사용 중인 서버에는 실행 명령(command)이 필요합니다.'
      };
      return messages[error.message] || '서버 설정의 값과 형식을 확인하세요.';
    }
    return '';
  }

  function adminAgenticMcpSecretWarning() {
    const text = adminAgenticMcpJson();
    try {
      const parsed = JSON.parse(String(text || '{}'));
      const servers = Array.isArray(parsed?.servers) ? parsed.servers : [];
      const secretKeys = [];
      for (const server of servers) {
        const id = String(server?.id || server?.name || 'server').trim() || 'server';
        const env = server?.env && typeof server.env === 'object' && !Array.isArray(server.env)
          ? server.env
          : {};
        for (const key of Object.keys(env)) {
          if (/(token|secret|password|passwd|api[_-]?key|bearer|credential|auth)/i.test(key)) {
            secretKeys.push(`${id}.${key}`);
          }
        }
      }
      return secretKeys.length
        ? `Secret-like MCP env key: ${secretKeys.slice(0, 4).join(', ')}. Prefer envFromHost.`
        : '';
    } catch {
      return '';
    }
  }

  function updateAdminMcpSecretWarning() {
    const warning = adminAgenticMcpSecretWarning();
    const el = document.getElementById('adminAgenticMcpSecretWarning');
    if (!el) return;
    el.textContent = warning;
    el.hidden = !warning;
    el.classList.toggle('hidden', !warning);
  }

  function pendingMcpLabel(server) {
    if (server.available || server.lastError || server.error) return '';
    if (server.state === 'idle') return '대기 중';
    if (server.state === 'starting') return '연결 중';
    return '';
  }

  function adminAgenticMcpStatusHtml() {
    const status = state.adminAgenticMcpStatus || {};
    const servers = Array.isArray(status.servers) ? status.servers : [];
    const busyText = state.adminAgenticMcpBusy ? 'MCP 작업 중...' : '';
    const errorText = state.adminAgenticMcpError || '';
    const notice = errorText || busyText || (status.enabled
      ? `실행 상태를 확인한 서버 ${servers.length}개`
      : 'MCP가 꺼져 있거나 설정되지 않았습니다.');
    const tone = errorText ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : status.enabled ? 'neutral' : 'warning';
    return `
      <div class="admin-mcp-status">
        <span class="notice ${tone}" role="status" aria-live="polite">${esc(notice)}</span>
        <div>
          ${servers.length ? servers.map((server) => `
            <article class="admin-resource-row">
              <div class="admin-row-copy">
                <strong>${esc(server.title || server.id || '')}</strong>
                <small>
                  ${esc(adminMcpVersionLine({ status: server }))} · ${esc(pendingMcpLabel(server) || (server.available ? '사용 가능' : '사용 불가'))}<br>
                  검색 ${esc(Number(server.lastDiscoveryMs || 0))}ms · 호출 ${esc(Number(server.lastCallMs || 0))}ms · 재시작 ${esc(Number(server.restartCount || 0))}회<br>
                  도구 ${esc(server.tools || 0)} · 리소스 ${esc(server.resources || 0)} · 템플릿 ${esc(server.resourceTemplates || 0)} · 프롬프트 ${esc(server.prompts || 0)}
                  ${server.lastError || server.error ? `<br>${esc(server.lastError || server.error)}` : ''}
                  ${server.stderr ? `<br>${esc(server.stderr)}` : ''}
                </small>
              </div>
            </article>
          `).join('') : '<p class="empty-note">아직 불러온 MCP 서버 상태가 없습니다.</p>'}
        </div>
      </div>
    `;
  }

  function adminMcpConfig() {
    return mcpCurrentConfig()?.agentic?.mcp || defaultAgenticMcpSettings();
  }

  function adminMcpEnabled() {
    return (mcpCurrentConfig()?.agentic?.mcp?.enabled ?? state.adminAgenticMcpInstallations?.enabled) === true;
  }

  function adminMcpServersFromConfig() {
    const { servers } = adminMcpConfig();
    return Array.isArray(servers) ? servers : [];
  }

  function adminMcpStatusById() {
    const map = new Map();
    const servers = Array.isArray(state.adminAgenticMcpStatus?.servers)
      ? state.adminAgenticMcpStatus.servers
      : [];
    servers.forEach((server) => {
      const id = String(server?.id || '').trim();
      if (id) map.set(id, server);
    });
    return map;
  }

  function adminMcpInstalledRows() {
    const installations = state.adminAgenticMcpInstallations || {};
    const installed = Array.isArray(installations.installed) ? installations.installed : [];
    const byId = new Map(installed.map((row) => [String(row.id || ''), row]));
    const statusById = adminMcpStatusById();
    const rows = adminMcpServersFromConfig().map((server) => {
      const id = String(server?.id || server?.name || '').trim();
      return {
        ...(byId.get(id) || {}),
        ...server,
        id,
        title: String(server?.title || server?.label || id),
        status: statusById.get(id) || null
      };
    });
    const seen = new Set(rows.map((row) => row.id).filter(Boolean));
    installed.forEach((server) => {
      const id = String(server?.id || server?.name || '').trim();
      if (!id || seen.has(id)) return;
      rows.push({
        ...server,
        id,
        title: String(server?.title || server?.label || id),
        status: statusById.get(id) || null
      });
      seen.add(id);
    });
    return rows;
  }

  function adminMcpStatusLabel(row, enabled) {
    if (
      state.adminAgenticMcpBusy &&
      (!state.adminAgenticMcpSelectedServerId || state.adminAgenticMcpSelectedServerId === row.id)
    ) {
      return { text: '처리 중', tone: 'warning' };
    }
    if (!enabled || row.enabled !== true) return { text: '꺼짐', tone: 'neutral' };
    if (!row.status) return { text: '확인 필요', tone: 'warning' };
    if (row.status.available === true) return { text: '연결됨', tone: 'good' };
    const pending = pendingMcpLabel(row.status);
    if (pending) return { text: pending, tone: 'neutral' };
    return { text: '오류', tone: 'danger' };
  }

  function adminMcpMetricLine(row) {
    const status = row.status || {};
    if (status.available === true) {
      return `도구 ${status.tools || 0} · 리소스 ${status.resources || 0} · 템플릿 ${status.resourceTemplates || 0} · 프롬프트 ${status.prompts || 0}`;
    }
    return status.lastError || status.error || (row.enabled === true ? '등록됨 · 아직 테스트하지 않음' : '서버가 꺼져 있습니다.');
  }

  function adminMcpServerVersion(row) {
    return String(row.status?.serverVersion?.version || '').trim();
  }

  function adminMcpPackageVersion(row) {
    return String(row.packageVersion || '').trim();
  }

  function adminMcpVersionLine(row) {
    const serverVersion = adminMcpServerVersion(row);
    const packageVersion = adminMcpPackageVersion(row);
    const parts = [];
    if (serverVersion) parts.push(`서버 버전 ${serverVersion}`);
    if (packageVersion && packageVersion !== serverVersion) parts.push(`패키지 버전 ${packageVersion}`);
    return parts.join(' · ') || '버전 미확인';
  }

  function adminMcpInstalledRowHtml(row, enabled) {
    const status = adminMcpStatusLabel(row, enabled);
    return `
      <article class="admin-resource-row" data-admin-mcp-row="${escAttr(row.id)}">
        <div class="admin-row-copy">
          <strong>${esc(row.title || row.id)}</strong>
          <small class="admin-mcp-version">${esc(row.id)} · ${esc(row.type || 'stdio')} · ${esc(adminMcpVersionLine(row))}${row.managed ? ' · 관리 패키지' : ''}</small>
        </div>
        <span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>
        <div class="admin-row-actions">
          <button type="button" id="adminMcpSelect-${escAttr(encodeURIComponent(row.id))}" class="secondary" data-admin-mcp-action="details" data-admin-mcp-server-id="${escAttr(row.id)}" aria-haspopup="dialog" aria-controls="adminMcpDialog" aria-label="${escAttr(row.title || row.id)} 상세 보기">상세</button>
        </div>
      </article>
    `;
  }

  function adminMcpManualFormHtml() {
    if (!state.adminAgenticMcpManualOpen) return '';
    const draft = state.adminMcpManualDraft || {};
    return `
      <section class="admin-mcp-manual-panel">
        <header class="admin-section-heading"><h2 id="adminMcpDialogTitle">stdio MCP 직접 추가</h2><button type="button" class="secondary" data-admin-resource-dismiss data-admin-mcp-action="toggle-manual">닫기</button></header>
        <p class="notice danger" role="alert" ${state.adminAgenticMcpError ? '' : 'hidden'}>${esc(state.adminAgenticMcpError || '')}</p>
        <div class="field-grid two">
          <label class="field"><span>서버 ID · 필수</span><input id="adminMcpManualId" value="${escAttr(draft.adminMcpManualId || '')}" placeholder="local_docs" required /></label>
          <label class="field"><span>표시 이름</span><input id="adminMcpManualTitle" value="${escAttr(draft.adminMcpManualTitle || '')}" placeholder="Local Docs MCP" /></label>
          <label class="field"><span>실행 명령 · 필수</span><input id="adminMcpManualCommand" value="${escAttr(draft.adminMcpManualCommand || '')}" placeholder="node" required /></label>
          <label class="field"><span>작업 폴더 · 선택</span><input id="adminMcpManualCwd" value="${escAttr(draft.adminMcpManualCwd || '')}" /></label>
          <label class="field"><span>실행 인자 · 한 줄에 하나</span><textarea id="adminMcpManualArgs" rows="4" spellcheck="false" placeholder="tools/mcp-server.js">\n${esc(draft.adminMcpManualArgs || '')}</textarea></label>
          <label class="field"><span>호스트 환경 변수 · 한 줄에 하나</span><textarea id="adminMcpManualEnvFromHost" rows="4" spellcheck="false" placeholder="PATH">\n${esc(draft.adminMcpManualEnvFromHost || '')}</textarea></label>
          <label class="field checkbox-field"><span>읽기 전용 도구 자동 승인</span><input id="adminMcpManualAutoApprove" class="toggle-switch" type="checkbox" ${draft.adminMcpManualAutoApprove ? 'checked' : ''} /></label>
          <label class="field checkbox-field"><span>채팅 RAG에 포함</span><input id="adminMcpManualRagSearch" class="toggle-switch" type="checkbox" ${draft.adminMcpManualRagSearch !== false ? 'checked' : ''} /></label>
        </div>
        <footer class="toolbar wrap admin-row-actions"><button type="button" data-admin-mcp-action="save-manual">서버 추가</button></footer>
      </section>
    `;
  }

  function adminMcpManifestFormHtml() {
    if (!state.adminAgenticMcpManifestOpen) return '';
    const fallback = JSON.stringify({
      'chrome-devtools': {
        command: 'npx',
        args: ['-y', 'chrome-devtools-mcp@latest']
      }
    }, null, 2);
    return `
      <section class="admin-mcp-manifest-panel">
        <header class="admin-section-heading"><h2 id="adminMcpDialogTitle">MCP Manifest 설치</h2><button type="button" class="secondary" data-admin-resource-dismiss data-admin-mcp-action="toggle-manifest">닫기</button></header>
        <p class="admin-section-copy">입력한 설정으로 서버를 설치하고 연결을 확인합니다.</p>
        <p class="notice danger" role="alert" ${state.adminAgenticMcpError ? '' : 'hidden'}>${esc(state.adminAgenticMcpError || '')}</p>
        <label class="field"><span>Manifest JSON</span><textarea id="adminMcpManifestJson" rows="8" spellcheck="false" placeholder="${escAttr(fallback)}">\n${esc(state.adminAgenticMcpManifestDraft ?? '')}</textarea></label>
        <footer class="toolbar wrap admin-row-actions"><button type="button" data-admin-mcp-action="install-manifest">Manifest 설치</button></footer>
      </section>
    `;
  }

  function adminMcpRowById(serverId) {
    const id = String(serverId || '').trim();
    if (!id) return null;
    return adminMcpInstalledRows().find((row) => String(row.id || '').trim() === id) || null;
  }

  function adminMcpDetailsHtml() {
    if (!state.adminMcpDetailsOpen) return '';
    const row = adminMcpRowById(state.adminAgenticMcpSelectedServerId);
    if (!row) return '';
    const status = adminMcpStatusLabel(row, adminMcpEnabled());
    const id = escAttr(row.id);
    const ragSearchEnabled = row.ragSearchEnabled !== false && row.rag_search_enabled !== false;
    return `
      <section class="admin-mcp-details-panel">
        <header class="admin-section-heading">
          <h2 id="adminMcpDialogTitle" tabindex="-1">${esc(row.title || row.id)}</h2>
          <button type="button" class="secondary" data-admin-resource-dismiss data-admin-mcp-action="close-details">닫기</button>
        </header>
        <div class="admin-mcp-detail-grid">
          <span><strong>서버 ID</strong>${esc(row.id)}</span>
          <span class="admin-mcp-version"><strong>서버 버전</strong>${esc(adminMcpServerVersion(row) || '미확인 · 테스트 후 확인')}</span>
          ${adminMcpPackageVersion(row) ? `<span class="admin-mcp-version"><strong>패키지 버전</strong>${esc(adminMcpPackageVersion(row))}</span>` : ''}
          <span><strong>실행 명령</strong>${esc(row.command || '')}</span>
          <span><strong>인자</strong>${esc((row.args || []).join(' ') || '-')}</span>
          <span><strong>작업 폴더</strong>${esc(row.cwd || '-')}</span>
          <span><strong>호스트 환경 변수</strong>${esc((row.envFromHost || row.env_from_host || []).join(', ') || '-')}</span>
          <span><strong>검색 제한 시간</strong>${esc(row.discoveryTimeoutMs || row.discovery_timeout_ms || adminMcpConfig().discoveryTimeoutMs || 5000)}ms</span>
          <span><strong>읽기 전용 자동 승인</strong>${row.autoApproveReadOnly === true || row.auto_approve_read_only === true ? '사용' : '사용 안 함'}</span>
        </div>
        <div class="admin-resource-row">
          <div class="admin-row-copy"><strong>서버 사용</strong><small>변경하면 즉시 적용됩니다.</small></div>
          <button type="button" id="adminMcpToggleServerBtn" class="secondary" data-admin-mcp-action="toggle-server" data-admin-mcp-server-id="${id}" data-admin-mcp-enabled="${row.enabled !== true}">${row.enabled === true ? '끄기' : '켜기'}</button>
        </div>
        ${['crowbett', 'serena'].includes(row.id) ? `<div class="admin-resource-row">
          <div class="admin-row-copy"><strong>SSH 프로젝트에서 사용</strong><small>서버 사용이 켜져 있으면 첫 작업 승인 후 Linux x64 서버의 ~/.privatearchive/에 설치하고 실행합니다.</small></div>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-server" data-admin-mcp-ssh="true" data-admin-mcp-server-id="${id}" data-admin-mcp-enabled="${!row.sshEnabled}">${row.sshEnabled ? 'SSH 끄기' : 'SSH 켜기'}</button>
        </div>` : ''}
        <div class="admin-resource-row">
          <div class="admin-row-copy"><strong>채팅 검색에 포함</strong><small>${ragSearchEnabled ? '이 서버를 채팅 근거 검색에 사용합니다.' : '이 서버를 채팅 근거 검색에서 제외합니다.'}</small></div>
          <button type="button" id="adminMcpToggleRagSearchBtn" class="secondary" data-admin-mcp-action="toggle-rag-search" data-admin-mcp-server-id="${id}" data-admin-mcp-rag-search-enabled="${!ragSearchEnabled}">${ragSearchEnabled ? '포함 해제' : '포함하기'}</button>
        </div>
        <div class="admin-resource-row">
          <div class="admin-row-copy"><strong>연결 상태</strong><small>${esc(adminMcpMetricLine(row))}</small></div>
          <span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>
        </div>
        ${row.status?.stderr ? `<p class="notice warning">${esc(row.status.stderr)}</p>` : ''}
        <p class="notice danger" role="alert" ${state.adminAgenticMcpError ? '' : 'hidden'}>${esc(state.adminAgenticMcpError || '')}</p>
        <footer class="toolbar wrap admin-row-actions">
          <button type="button" class="secondary danger" data-admin-mcp-action="remove" data-admin-mcp-server-id="${id}">서버 삭제</button>
          <button type="button" id="adminMcpTestBtn" data-admin-mcp-action="test" data-admin-mcp-server-id="${id}">연결 테스트</button>
        </footer>
      </section>
    `;
  }

  function adminMcpPageBodyHtml() {
    const rows = adminMcpInstalledRows();
    const enabled = adminMcpEnabled();
    const notice = state.adminAgenticMcpError || (state.adminAgenticMcpBusy ? 'MCP 요청을 처리하고 있습니다…' : '');
    return `
      <div class="admin-setting-row">
        <label class="admin-setting-label" for="adminAgenticMcpEnabled">MCP 사용</label>
        <span class="admin-setting-control"><input id="adminAgenticMcpEnabled" class="toggle-switch" role="switch" type="checkbox" aria-describedby="adminMcpEnabledHint" data-admin-mcp-enabled-toggle ${enabled ? 'checked' : ''} /></span>
        <small id="adminMcpEnabledHint" class="admin-field-hint">등록된 서버 ${rows.length}개에 즉시 적용됩니다.</small>
      </div>
      <p class="notice ${state.adminAgenticMcpError ? 'danger' : 'neutral'}" role="status" aria-live="polite" ${notice ? '' : 'hidden'}>${esc(notice)}</p>
      <div role="region" aria-label="설치된 서버">${rows.length ? rows.map(row => adminMcpInstalledRowHtml(row, enabled)).join('') : '<p class="empty-note">등록된 MCP 서버가 없습니다.</p>'}</div>
      <details class="admin-mcp-runtime-status">
        <summary id="adminMcpRuntimeSummary">런타임 상태</summary>
        ${adminAgenticMcpStatusHtml()}
        <button type="button" id="adminMcpReloadBtn" class="secondary" data-admin-mcp-action="reload">전체 다시 불러오기</button>
      </details>
    `;
  }

  function adminMcpManagementHtml() {
    const warning = adminAgenticMcpSecretWarning();
    return `
      <section id="adminMcpManagement" class="admin-page-panel" data-admin-page-panel="tools" aria-labelledby="admin-mcp-page-title">
        <div class="admin-sheet admin-sheet-end">
          <header class="admin-section-heading">
            <h2 id="admin-mcp-page-title" tabindex="-1">MCP 서버</h2>
            <div class="admin-row-actions">
              <button type="button" class="admin-section-link" data-admin-view="tools/json">JSON 편집</button>
              <button type="button" class="secondary" data-admin-mcp-action="refresh">상태 새로고침</button>
              <details class="admin-mcp-action-menu admin-mcp-add-menu">
                <summary id="adminMcpAddBtn">서버 추가</summary>
                <div class="admin-mcp-menu-popover">
                  <button type="button" class="secondary" data-admin-mcp-action="toggle-manual" aria-haspopup="dialog" aria-controls="adminMcpDialog">stdio 직접 추가</button>
                  <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest" aria-haspopup="dialog" aria-controls="adminMcpDialog">Manifest 설치</button>
                  <button type="button" class="secondary" data-admin-mcp-action="import-zip">MCP ZIP 가져오기</button>
                </div>
              </details>
            </div>
          </header>
          <div id="adminMcpOverviewBody" class="admin-sheet-body">${adminMcpPageBodyHtml()}</div>
        </div>
        <dialog id="adminMcpDialog" class="admin-resource-dialog" aria-labelledby="adminMcpDialogTitle">${adminMcpManualFormHtml() || adminMcpManifestFormHtml() || adminMcpDetailsHtml()}</dialog>
      </section>
      <section class="admin-page-panel" data-admin-page-panel="tools/json" aria-labelledby="adminMcpJsonLabel">
        <div class="admin-sheet"><div class="admin-sheet-body">
          <div class="field admin-json-field" data-admin-setting-id="adminAgenticMcpJson">
            <label id="adminMcpJsonLabel" for="adminAgenticMcpJson">서버 구성 JSON</label>
            <textarea id="adminAgenticMcpJson" rows="14" spellcheck="false" aria-describedby="adminMcpJsonHint adminMcpJsonError adminAgenticMcpSecretWarning">\n${esc(adminAgenticMcpJson())}</textarea>
            <small id="adminMcpJsonHint" class="admin-field-hint">편집한 JSON은 다른 설정과 함께 변경 저장으로 적용합니다.</small>
            <small id="adminMcpJsonError" class="admin-field-error" role="status" aria-live="polite" hidden></small>
            <small id="adminAgenticMcpSecretWarning" class="admin-field-hint ${warning ? '' : 'hidden'}" ${warning ? '' : 'hidden'}>${esc(warning)}</small>
          </div>
        </div></div>
      </section>
    `;
  }

  function renderAdminMcpPanel() {
    const panel = document.getElementById('adminMcpManagement');
    const overview = document.getElementById('adminMcpOverviewBody');
    const dialog = document.getElementById('adminMcpDialog');
    if (!panel || !overview || !dialog) return;
    const busy = state.adminAgenticMcpBusy === true;
    const runtimeOpen = overview.querySelector('.admin-mcp-runtime-status')?.open === true;
    replaceAdminHtml(overview, adminMcpPageBodyHtml());
    if (runtimeOpen) overview.querySelector('.admin-mcp-runtime-status').open = true;
    const enabled = document.getElementById('adminAgenticMcpEnabled');
    if (enabled) enabled.checked = adminMcpEnabled();

    const content = adminMcpManualFormHtml() || adminMcpManifestFormHtml() || adminMcpDetailsHtml();
    replaceAdminHtml(dialog, content);
    const manual = state.adminAgenticMcpManualOpen;
    const manifest = state.adminAgenticMcpManifestOpen;
    syncAdminResourceDialog(dialog, {
      active: state.view === 'admin' && state.adminSection === 'tools',
      focusId: manual ? 'adminMcpManualId' : manifest ? 'adminMcpManifestJson' : 'adminMcpDialogTitle',
      returnFocusId: manual || manifest ? 'adminMcpAddBtn' : `adminMcpSelect-${encodeURIComponent(state.adminAgenticMcpSelectedServerId)}`,
      fallbackFocusId: 'adminMcpAddBtn'
    });
    panel.setAttribute('aria-busy', String(busy));
    panel.querySelectorAll('[data-admin-mcp-action], [data-admin-mcp-enabled-toggle], .admin-mcp-manual-panel input, .admin-mcp-manual-panel textarea, .admin-mcp-manifest-panel textarea').forEach(control => { control.disabled = busy; });
    const json = document.getElementById('adminAgenticMcpJson');
    if (json) {
      json.readOnly = busy;
      const value = adminAgenticMcpJson();
      if (json.value !== value) json.value = value;
      updateAdminMcpSecretWarning();
    }
  }

  function renderAdminMcpUi() {
    renderAdminUi();
    if (state.adminSection !== 'tools' && state.adminSection !== 'tools/json') renderAdminMcpPanel();
  }

  return {
    defaultAgenticMcpSettings,
    adminAgenticMcpSavedJson,
    adminAgenticMcpJson,
    validateAdminMcpJson,
    adminAgenticMcpSecretWarning,
    updateAdminMcpSecretWarning,
    adminMcpInstalledRows,
    adminMcpRowById,
    adminMcpManagementHtml,
    renderAdminMcpPanel,
    renderAdminMcpUi
  };
}

module.exports = { createAdminMcpPage };
