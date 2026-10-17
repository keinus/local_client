const { replaceAdminHtml } = require('../interaction');
const { esc, escAttr } = require('../../../shared/format');

function createAdminMcpPage({ state, getCurrentConfig, renderAdminUi }) {
  function mcpCurrentConfig() {
    return getCurrentConfig();
  }

  function defaultAgenticMcpSettings() {
    return {
      enabled: false,
      discoveryTimeoutMs: 5000,
      callTimeoutMs: 300000,
      cacheTtlMs: 30000,
      servers: []
    };
  }

  function adminAgenticMcpJson(cfg) {
    if (state.adminMcpJsonDirty || state.adminAgenticMcpJsonDraft) return state.adminAgenticMcpJsonDraft;
    try {
      return JSON.stringify(cfg?.mcp || defaultAgenticMcpSettings(), null, 2);
    } catch {
      return JSON.stringify(defaultAgenticMcpSettings(), null, 2);
    }
  }

  function adminAgenticMcpSecretWarning() {
    const text = state.adminAgenticMcpJsonDraft || adminAgenticMcpJson(mcpCurrentConfig()?.agentic || {});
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
        <div class="admin-skill-list">
          ${servers.length ? servers.map((server) => `
            <article class="admin-skill-row">
              <div class="admin-skill-row-main">
                <strong>${esc(server.title || server.id || '')}</strong>
                <small class="admin-mcp-version">${esc(adminMcpVersionLine({ status: server }))}</small>
                <small>${esc(server.warm ? '준비됨' : '대기 중')} · 검색 ${esc(Number(server.lastDiscoveryMs || 0))}ms · 호출 ${esc(Number(server.lastCallMs || 0))}ms · 재시작 ${esc(Number(server.restartCount || 0))}회</small>
                <span>${esc(server.available ? '사용 가능' : '사용 불가')} · 도구 ${esc(server.tools || 0)} · 리소스 ${esc(server.resources || 0)} · 템플릿 ${esc(server.resourceTemplates || 0)} · 프롬프트 ${esc(server.prompts || 0)}</span>
                ${server.lastError || server.error ? `<small>${esc(server.lastError || server.error)}</small>` : ''}
                ${server.stderr ? `<small>${esc(server.stderr)}</small>` : ''}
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

  function adminMcpServersFromConfig() {
    return Array.isArray(adminMcpConfig().servers) ? adminMcpConfig().servers : [];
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

  function adminMcpStatusLabel(row) {
    if (
      state.adminAgenticMcpBusy &&
      (!state.adminAgenticMcpSelectedServerId || state.adminAgenticMcpSelectedServerId === row.id)
    ) {
      return { text: '처리 중', tone: 'warning' };
    }
    if (row.enabled !== true) return { text: '꺼짐', tone: 'warning' };
    if (!adminMcpConfig().enabled && state.adminAgenticMcpInstallations?.enabled !== true) {
      return { text: '등록됨', tone: 'warning' };
    }
    if (!row.status) return { text: '등록됨', tone: 'neutral' };
    if (row.status.available === true) return { text: '사용 가능', tone: 'good' };
    return { text: '오류', tone: 'danger' };
  }

  function adminMcpMetricLine(row) {
    const status = row.status || {};
    if (status.available === true) {
      return `도구 ${status.tools || 0} · 리소스 ${status.resources || 0} · 템플릿 ${status.resourceTemplates || 0} · 프롬프트 ${status.prompts || 0}`;
    }
    return status.error || (row.enabled === true ? '등록됨 · 아직 테스트하지 않음' : '서버가 꺼져 있습니다.');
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

  function adminMcpInstalledRowHtml(row) {
    const status = adminMcpStatusLabel(row);
    const selected = state.adminAgenticMcpSelectedServerId === row.id;
    const ragSearchEnabled = row.ragSearchEnabled !== false && row.rag_search_enabled !== false;
    return `
      <article class="admin-mcp-row ${selected ? 'active' : ''}" data-admin-mcp-row="${escAttr(row.id)}">
        <button type="button" class="admin-mcp-row-select" data-admin-mcp-action="details" data-admin-mcp-server-id="${escAttr(row.id)}" aria-label="${escAttr(row.title || row.id)} 상세 보기">
          <span class="admin-mcp-row-main">
          <span class="admin-mcp-row-title">
            <strong>${esc(row.title || row.id)}</strong>
            <span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>
            ${row.managed ? '<span class="admin-mcp-managed">managed</span>' : ''}
          </span>
          <small class="admin-mcp-version">${esc(adminMcpVersionLine(row))}</small>
          <span>${esc(adminMcpMetricLine(row))}</span>
          ${row.status?.stderr ? `<small>${esc(row.status.stderr)}</small>` : ''}
          </span>
        </button>
        <div class="toolbar wrap admin-mcp-row-actions">
          <button type="button" class="secondary" data-admin-mcp-action="test" data-admin-mcp-server-id="${escAttr(row.id)}">테스트</button>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-server" data-admin-mcp-server-id="${escAttr(row.id)}" data-admin-mcp-enabled="${row.enabled === true ? 'false' : 'true'}">${row.enabled === true ? '끄기' : '켜기'}</button>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-rag-search" data-admin-mcp-server-id="${escAttr(row.id)}" data-admin-mcp-rag-search-enabled="${ragSearchEnabled ? 'false' : 'true'}">${ragSearchEnabled ? '채팅 RAG 켬' : '채팅 RAG 끔'}</button>
          <details class="admin-mcp-action-menu">
            <summary>더보기</summary>
            <div class="admin-mcp-menu-popover admin-mcp-row-menu-popover">
              <button type="button" class="danger" data-admin-mcp-action="remove" data-admin-mcp-server-id="${escAttr(row.id)}">서버 삭제</button>
            </div>
          </details>
        </div>
      </article>
    `;
  }

  function adminMcpManualFormHtml() {
    if (!state.adminAgenticMcpManualOpen) return '';
    const draft = state.adminMcpManualDraft || {};
    return `
      <section class="admin-settings-section admin-mcp-manual-panel">
        <div class="admin-section-heading"><div><p class="eyebrow">MANUAL</p><h2>stdio MCP 직접 추가</h2></div><button type="button" class="secondary" data-admin-mcp-action="toggle-manual">닫기</button></div>
        <p class="admin-section-copy">서버 ID와 실행 명령은 필수입니다. 추가 후 연결 테스트를 실행하세요.</p><p class="notice danger" role="alert" ${state.adminAgenticMcpError ? '' : 'hidden'}>${esc(state.adminAgenticMcpError || '')}</p><div class="field-grid two">
          <label class="field"><span>서버 ID · 필수</span><input id="adminMcpManualId" value="${escAttr(draft.adminMcpManualId || '')}" placeholder="local_docs" /></label>
          <label class="field"><span>표시 이름</span><input id="adminMcpManualTitle" value="${escAttr(draft.adminMcpManualTitle || '')}" placeholder="Local Docs MCP" /></label>
          <label class="field"><span>실행 명령 · 필수</span><input id="adminMcpManualCommand" value="${escAttr(draft.adminMcpManualCommand || '')}" placeholder="node" /></label>
          <label class="field"><span>작업 폴더 · 선택</span><input id="adminMcpManualCwd" value="${escAttr(draft.adminMcpManualCwd || '')}" placeholder="optional working directory" /></label>
          <label class="field"><span>실행 인자 · 한 줄에 하나</span><textarea id="adminMcpManualArgs" rows="4" spellcheck="false" placeholder="tools/mcp-server.js">${esc(draft.adminMcpManualArgs || '')}</textarea></label>
          <label class="field"><span>호스트 환경 변수 · 한 줄에 하나</span><textarea id="adminMcpManualEnvFromHost" rows="4" spellcheck="false" placeholder="PATH">${esc(draft.adminMcpManualEnvFromHost || '')}</textarea></label>
          <label class="field checkbox-field"><span>읽기 전용 도구 자동 승인</span><input id="adminMcpManualAutoApprove" class="toggle-switch" type="checkbox" ${draft.adminMcpManualAutoApprove ? 'checked' : ''} /></label>
          <label class="field checkbox-field"><span>채팅 RAG에 포함</span><input id="adminMcpManualRagSearch" class="toggle-switch" type="checkbox" ${draft.adminMcpManualRagSearch !== false ? 'checked' : ''} /></label>
        </div>
        <div class="toolbar wrap"><button type="button" data-admin-mcp-action="save-manual">MCP 서버 추가</button></div>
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
      <section class="admin-settings-section admin-mcp-manifest-panel">
        <div class="admin-section-heading"><div><p class="eyebrow">MANIFEST</p><h2>MCP Manifest 설치</h2></div><button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">닫기</button></div>
        <p class="admin-section-copy">입력한 서버 설정으로 설치하고 연결을 확인합니다. 실행 명령과 경로를 확인하세요.</p><p class="notice danger" role="alert" ${state.adminAgenticMcpError ? '' : 'hidden'}>${esc(state.adminAgenticMcpError || '')}</p><label class="field"><span>Manifest JSON</span><textarea id="adminMcpManifestJson" rows="8" spellcheck="false">${esc(state.adminAgenticMcpManifestDraft ?? fallback)}</textarea></label>
        <div class="toolbar wrap"><button type="button" data-admin-mcp-action="install-manifest">Manifest 설치</button></div>
      </section>
    `;
  }

  function adminMcpSelectedRow() {
    const rows = adminMcpInstalledRows();
    if (!rows.length) return null;
    return rows.find((row) => row.id === state.adminAgenticMcpSelectedServerId) || rows[0];
  }

  function adminMcpRowById(serverId) {
    const id = String(serverId || '').trim();
    if (!id) return null;
    return adminMcpInstalledRows().find((row) => String(row.id || '').trim() === id) || null;
  }

  function adminMcpDetailsHtml() {
    const row = adminMcpSelectedRow();
    const status = row ? adminMcpStatusLabel(row) : { text: '없음', tone: 'neutral' };
    const warning = adminAgenticMcpSecretWarning();
    return `
      <section class="admin-settings-section admin-mcp-details-panel">
        <div class="admin-section-heading">
          <div><p class="eyebrow">DETAILS</p><h2>${esc(row ? row.title || row.id : '선택한 MCP 서버가 없습니다.')}</h2></div>
          ${row ? `<span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>` : ''}
        </div>
        ${row ? `
          <div class="admin-mcp-detail-grid">
            <span><strong>서버 ID</strong>${esc(row.id || '')}</span>
            <span class="admin-mcp-version"><strong>서버 버전</strong>${esc(adminMcpServerVersion(row) || '미확인 · 테스트 후 확인')}</span>
            ${adminMcpPackageVersion(row) ? `<span class="admin-mcp-version"><strong>패키지 버전</strong>${esc(adminMcpPackageVersion(row))}</span>` : ''}
            <span><strong>실행 명령</strong>${esc(row.command || '')}</span>
            <span><strong>인자</strong>${esc((row.args || []).join(' '))}</span>
            <span><strong>작업 폴더</strong>${esc(row.cwd || '-')}</span>
            <span><strong>호스트 환경 변수</strong>${esc((row.envFromHost || row.env_from_host || []).join(', ') || '-')}</span>
            <span><strong>검색 제한 시간</strong>${esc(row.discoveryTimeoutMs || row.discovery_timeout_ms || adminMcpConfig().discoveryTimeoutMs || 5000)}ms</span>
            <span><strong>읽기 전용 자동 승인</strong>${esc(row.autoApproveReadOnly === true || row.auto_approve_read_only === true ? '사용' : '사용 안 함')}</span>
            <span><strong>채팅 RAG</strong>${esc(row.ragSearchEnabled !== false && row.rag_search_enabled !== false ? '사용' : '사용 안 함')}</span>
          </div>
        ` : '<p class="empty-note">서버를 설치하거나 추가하면 상세 설정을 확인할 수 있습니다.</p>'}
        <details class="admin-mcp-advanced">
          <summary>고급 JSON 설정</summary>
          <span id="adminAgenticMcpSecretWarning" class="admin-field-hint ${warning ? '' : 'hidden'}" ${warning ? '' : 'hidden'}>${esc(warning)}</span>
          <label class="field"><span>MCP JSON</span><textarea id="adminAgenticMcpJson" rows="14" spellcheck="false">${esc(adminAgenticMcpJson(mcpCurrentConfig()?.agentic || {}))}</textarea></label>
          <div class="toolbar wrap"><button type="button" class="secondary" data-admin-mcp-action="save-json">JSON 포함 변경사항 저장</button></div>
        </details>
      </section>
    `;
  }

  function adminMcpPageBodyHtml() {
    const cfg = adminMcpConfig();
    const rows = adminMcpInstalledRows();
    const mcpEnabled = cfg.enabled === true || state.adminAgenticMcpInstallations?.enabled === true;
    const notice = state.adminAgenticMcpError || (state.adminAgenticMcpBusy
      ? 'MCP 요청을 처리하고 있습니다. 완료될 때까지 기다려주세요.'
      : `설치된 MCP 서버 ${rows.length}개`);
    const tone = state.adminAgenticMcpError ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : 'neutral';
    return `
      <div class="admin-page-layout admin-mcp-page-layout">
        <div class="admin-page-main">
          <header class="admin-page-heading"><p class="eyebrow">RESOURCES</p><h1 id="admin-mcp-page-title">MCP 서버</h1><p>서버 설치, 활성화, 테스트와 세부 설정을 관리합니다.</p></header>
          <section class="admin-settings-section admin-mcp-control-panel">
            <div class="admin-section-heading">
              <div><p class="eyebrow">MCP</p><h2>MCP 관리</h2></div>
              <div class="toolbar wrap admin-mcp-primary-actions">
                <label class="field checkbox-field admin-mcp-enabled-field"><span>MCP 활성화</span><input id="adminAgenticMcpEnabled" type="checkbox" ${mcpEnabled ? 'checked' : ''} data-admin-mcp-enabled-toggle /></label>
                <button type="button" class="secondary" data-admin-mcp-action="reload">전체 다시 불러오기</button>
                <details class="admin-mcp-action-menu admin-mcp-add-menu">
                  <summary>서버 추가</summary>
                  <div class="admin-mcp-menu-popover">
                    <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">${state.adminAgenticMcpManifestOpen ? 'Manifest 입력 닫기' : 'Manifest 설치'}</button>
                    <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">${state.adminAgenticMcpManualOpen ? 'stdio 입력 닫기' : 'stdio 직접 추가'}</button>
                    <button type="button" data-admin-mcp-action="import-zip">MCP ZIP 가져오기</button>
                  </div>
                </details>
              </div>
            </div>
            <span class="notice ${tone}" role="status" aria-live="polite">${esc(notice)}</span>
          </section>
          ${adminMcpManifestFormHtml()}
          ${adminMcpManualFormHtml()}
          <section class="admin-settings-section admin-mcp-installed-panel">
            <div class="admin-section-heading"><div><p class="eyebrow">INSTALLED</p><h2>설치된 서버</h2></div><button type="button" class="secondary" data-admin-mcp-action="refresh">상태 새로고침</button></div>
            <div class="admin-mcp-list">${rows.length ? rows.map(adminMcpInstalledRowHtml).join('') : '<p class="empty-note">설치된 MCP 서버가 없습니다. 서버 추가에서 Manifest, stdio 또는 ZIP을 선택하세요.</p>'}</div>
          </section>
          ${adminMcpDetailsHtml()}
        </div>
        <aside class="admin-status-rail admin-mcp-runtime-rail" data-admin-status-rail="mcp" aria-label="MCP 런타임 상태">
          <details class="admin-mcp-runtime-status">
            <summary><span><strong>런타임 상태</strong><small>서버 ${rows.length}개의 연결과 도구 상태</small></span></summary>
            <section class="admin-status-section"><p class="eyebrow">STATUS</p><h2>서버 상태</h2>${adminAgenticMcpStatusHtml()}</section>
          </details>
        </aside>
      </div>
    `;
  }

  function adminMcpManagementHtml() {
    return `<section class="admin-page-panel" data-admin-page-panel="mcp" aria-labelledby="admin-mcp-page-title">${adminMcpPageBodyHtml()}</section>`;
  }

  function renderAdminMcpPanel() {
    const panel = document.querySelector('[data-admin-page-panel="mcp"]');
    if (!panel) return;
    const advancedOpen = Boolean(panel.querySelector('.admin-mcp-advanced')?.open);
    const runtimeStatusOpen = Boolean(panel.querySelector('.admin-mcp-runtime-status')?.open);
    replaceAdminHtml(panel, adminMcpPageBodyHtml());
    panel.setAttribute('aria-busy', String(state.adminAgenticMcpBusy === true));
    panel.querySelectorAll('[data-admin-mcp-action], [data-admin-mcp-enabled-toggle], .admin-mcp-manual-panel input, .admin-mcp-manual-panel textarea, .admin-mcp-manifest-panel textarea, #adminAgenticMcpJson').forEach(button => { button.disabled = state.adminAgenticMcpBusy === true; });
    const advanced = panel.querySelector('.admin-mcp-advanced');
    if (advanced && advancedOpen) advanced.open = true;
    const runtimeStatus = panel.querySelector('.admin-mcp-runtime-status');
    if (runtimeStatus && runtimeStatusOpen) runtimeStatus.open = true;
  }

  function renderAdminMcpUi() {
    renderAdminUi();
    if (state.adminSection !== 'mcp') renderAdminMcpPanel();
  }

  return {
    defaultAgenticMcpSettings,
    adminAgenticMcpJson,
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
