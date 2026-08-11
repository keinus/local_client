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
    if (state.adminAgenticMcpJsonDraft) return state.adminAgenticMcpJsonDraft;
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
      ? `${servers.length} MCP server(s)`
      : 'MCP disabled or not configured');
    const tone = errorText ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : status.enabled ? 'neutral' : 'warning';
    return `
      <div class="admin-mcp-status">
        <span class="notice ${tone}">${esc(notice)}</span>
        <div class="admin-skill-list">
          ${servers.length ? servers.map((server) => `
            <article class="admin-skill-row">
              <div class="admin-skill-row-main">
                <strong>${esc(server.title || server.id || '')}</strong>
                <small>${esc(server.warm ? 'warm' : 'cold')} · discovery ${esc(Number(server.lastDiscoveryMs || 0))}ms · call ${esc(Number(server.lastCallMs || 0))}ms · restarts ${esc(Number(server.restartCount || 0))}</small>
                <span>${esc(server.available ? 'available' : 'unavailable')} · tools ${esc(server.tools || 0)} · resources ${esc(server.resources || 0)} · templates ${esc(server.resourceTemplates || 0)} · prompts ${esc(server.prompts || 0)}</span>
                ${server.lastError || server.error ? `<small>${esc(server.lastError || server.error)}</small>` : ''}
                ${server.stderr ? `<small>${esc(server.stderr)}</small>` : ''}
              </div>
            </article>
          `).join('') : '<p class="empty-note">No MCP server status loaded.</p>'}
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
      return { text: 'testing', tone: 'warning' };
    }
    if (row.enabled !== true) return { text: 'disabled', tone: 'warning' };
    if (!adminMcpConfig().enabled && state.adminAgenticMcpInstallations?.enabled !== true) {
      return { text: 'registered', tone: 'warning' };
    }
    if (!row.status) return { text: 'registered', tone: 'neutral' };
    if (row.status.available === true) return { text: 'available', tone: 'good' };
    return { text: 'error', tone: 'danger' };
  }

  function adminMcpMetricLine(row) {
    const status = row.status || {};
    if (status.available === true) {
      return `tools ${status.tools || 0} · resources ${status.resources || 0} · templates ${status.resourceTemplates || 0} · prompts ${status.prompts || 0}`;
    }
    return status.error || (row.enabled === true ? 'Registered, not tested yet' : 'Disabled');
  }

  function adminMcpInstalledRowHtml(row) {
    const status = adminMcpStatusLabel(row);
    const selected = state.adminAgenticMcpSelectedServerId === row.id;
    const ragSearchEnabled = row.ragSearchEnabled !== false && row.rag_search_enabled !== false;
    return `
      <article class="admin-mcp-row ${selected ? 'active' : ''}" data-admin-mcp-row="${escAttr(row.id)}">
        <div class="admin-mcp-row-main">
          <div class="admin-mcp-row-title">
            <strong>${esc(row.title || row.id)}</strong>
            <span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>
            ${row.managed ? '<span class="admin-mcp-managed">managed</span>' : ''}
          </div>
          <span>${esc(adminMcpMetricLine(row))}</span>
          ${row.status?.stderr ? `<small>${esc(row.status.stderr)}</small>` : ''}
        </div>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-admin-mcp-action="test" data-admin-mcp-server-id="${escAttr(row.id)}">Test</button>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-server" data-admin-mcp-server-id="${escAttr(row.id)}" data-admin-mcp-enabled="${row.enabled === true ? 'false' : 'true'}">${row.enabled === true ? 'Disable' : 'Enable'}</button>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-rag-search" data-admin-mcp-server-id="${escAttr(row.id)}" data-admin-mcp-rag-search-enabled="${ragSearchEnabled ? 'false' : 'true'}">${ragSearchEnabled ? 'Chat RAG: On' : 'Chat RAG: Off'}</button>
          <button type="button" class="secondary" data-admin-mcp-action="details" data-admin-mcp-server-id="${escAttr(row.id)}">Details</button>
          <button type="button" class="danger" data-admin-mcp-action="remove" data-admin-mcp-server-id="${escAttr(row.id)}">Remove</button>
        </div>
      </article>
    `;
  }

  function adminMcpManualFormHtml() {
    if (!state.adminAgenticMcpManualOpen) return '';
    return `
      <section class="admin-settings-section admin-mcp-manual-panel">
        <div class="admin-section-heading"><div><p class="eyebrow">MANUAL</p><h2>Generic stdio MCP</h2></div><button type="button" class="secondary" data-admin-mcp-action="toggle-manual">Close</button></div>
        <div class="field-grid two">
          <label class="field"><span>Server id</span><input id="adminMcpManualId" placeholder="local_docs" /></label>
          <label class="field"><span>Title</span><input id="adminMcpManualTitle" placeholder="Local Docs MCP" /></label>
          <label class="field"><span>Command</span><input id="adminMcpManualCommand" placeholder="node" /></label>
          <label class="field"><span>CWD</span><input id="adminMcpManualCwd" placeholder="optional working directory" /></label>
          <label class="field"><span>Args (one per line)</span><textarea id="adminMcpManualArgs" rows="4" spellcheck="false" placeholder="tools/mcp-server.js"></textarea></label>
          <label class="field"><span>envFromHost (one per line)</span><textarea id="adminMcpManualEnvFromHost" rows="4" spellcheck="false" placeholder="PATH"></textarea></label>
          <label class="field checkbox-field"><span>Auto approve read-only tools</span><input id="adminMcpManualAutoApprove" type="checkbox" /></label>
          <label class="field checkbox-field"><span>Include in Chat RAG</span><input id="adminMcpManualRagSearch" type="checkbox" checked /></label>
        </div>
        <div class="toolbar wrap"><button type="button" data-admin-mcp-action="save-manual">Add MCP server</button></div>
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
        <div class="admin-section-heading"><div><p class="eyebrow">MANIFEST</p><h2>MCP Manifest</h2></div><button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">Close</button></div>
        <label class="field"><span>Manifest JSON</span><textarea id="adminMcpManifestJson" rows="8" spellcheck="false">${esc(state.adminAgenticMcpManifestDraft || fallback)}</textarea></label>
        <div class="toolbar wrap"><button type="button" data-admin-mcp-action="install-manifest">Install manifest</button></div>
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
    const status = row ? adminMcpStatusLabel(row) : { text: 'none', tone: 'neutral' };
    const warning = adminAgenticMcpSecretWarning();
    return `
      <section class="admin-settings-section admin-mcp-details-panel">
        <div class="admin-section-heading">
          <div><p class="eyebrow">DETAILS</p><h2>${esc(row ? row.title || row.id : 'No MCP selected')}</h2></div>
          ${row ? `<span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>` : ''}
        </div>
        ${row ? `
          <div class="admin-mcp-detail-grid">
            <span><strong>id</strong>${esc(row.id || '')}</span>
            <span><strong>command</strong>${esc(row.command || '')}</span>
            <span><strong>args</strong>${esc((row.args || []).join(' '))}</span>
            <span><strong>cwd</strong>${esc(row.cwd || '')}</span>
            <span><strong>envFromHost</strong>${esc((row.envFromHost || row.env_from_host || []).join(', ') || '-')}</span>
            <span><strong>discoveryTimeoutMs</strong>${esc(row.discoveryTimeoutMs || row.discovery_timeout_ms || adminMcpConfig().discoveryTimeoutMs || 5000)}</span>
            <span><strong>autoApproveReadOnly</strong>${esc(row.autoApproveReadOnly === true || row.auto_approve_read_only === true ? 'true' : 'false')}</span>
            <span><strong>ragSearchEnabled</strong>${esc(row.ragSearchEnabled !== false && row.rag_search_enabled !== false ? 'true' : 'false')}</span>
          </div>
        ` : '<p class="empty-note">Install or add an MCP server to see details.</p>'}
        <details class="admin-mcp-advanced">
          <summary>Advanced JSON</summary>
          <span id="adminAgenticMcpSecretWarning" class="admin-field-hint ${warning ? '' : 'hidden'}" ${warning ? '' : 'hidden'}>${esc(warning)}</span>
          <label class="field"><span>MCP JSON</span><textarea id="adminAgenticMcpJson" rows="14" spellcheck="false">${esc(adminAgenticMcpJson(mcpCurrentConfig()?.agentic || {}))}</textarea></label>
          <div class="toolbar wrap"><button type="button" class="secondary" data-admin-mcp-action="save-json">Save JSON</button></div>
        </details>
      </section>
    `;
  }

  function adminMcpPageBodyHtml() {
    const cfg = adminMcpConfig();
    const rows = adminMcpInstalledRows();
    const mcpEnabled = cfg.enabled === true || state.adminAgenticMcpInstallations?.enabled === true;
    const notice = state.adminAgenticMcpError || (state.adminAgenticMcpBusy
      ? 'MCP 작업 중...'
      : `${rows.length} installed MCP server(s)`);
    const tone = state.adminAgenticMcpError ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : 'neutral';
    return `
      <div class="admin-page-layout">
        <div class="admin-page-main">
          <header class="admin-page-heading"><p class="eyebrow">RESOURCES</p><h1 id="admin-mcp-page-title">MCP 서버</h1><p>서버 설치, 활성화, 테스트와 세부 설정을 관리합니다.</p></header>
          <section class="admin-settings-section admin-mcp-control-panel">
            <div class="admin-section-heading">
              <div><p class="eyebrow">MCP</p><h2>MCP Management</h2></div>
              <div class="toolbar wrap">
                <label class="field checkbox-field admin-mcp-enabled-field"><span>MCP enabled</span><input id="adminAgenticMcpEnabled" type="checkbox" ${mcpEnabled ? 'checked' : ''} data-admin-mcp-enabled-toggle /></label>
                <button type="button" class="secondary" data-admin-mcp-action="reload">Reload all</button>
                <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">${state.adminAgenticMcpManifestOpen ? 'Hide manifest' : 'Install manifest'}</button>
                <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">${state.adminAgenticMcpManualOpen ? 'Hide stdio form' : 'Add stdio server'}</button>
                <button type="button" data-admin-mcp-action="import-zip">Import MCP ZIP</button>
              </div>
            </div>
            <span class="notice ${tone}">${esc(notice)}</span>
          </section>
          <section class="admin-settings-section admin-mcp-installed-panel">
            <div class="admin-section-heading"><div><p class="eyebrow">INSTALLED</p><h2>Installed MCP</h2></div><button type="button" class="secondary" data-admin-mcp-action="refresh">Refresh</button></div>
            <div class="admin-mcp-list">${rows.length ? rows.map(adminMcpInstalledRowHtml).join('') : '<p class="empty-note">No MCP servers installed yet.</p>'}</div>
          </section>
          ${adminMcpManifestFormHtml()}
          ${adminMcpManualFormHtml()}
          ${adminMcpDetailsHtml()}
        </div>
        <aside class="admin-status-rail" data-admin-status-rail="mcp" aria-label="MCP 상태">
          <section class="admin-status-section"><p class="eyebrow">STATUS</p><h2>서버 상태</h2>${adminAgenticMcpStatusHtml()}</section>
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
    panel.innerHTML = adminMcpPageBodyHtml();
    const advanced = panel.querySelector('.admin-mcp-advanced');
    if (advanced && advancedOpen) advanced.open = true;
  }

  function renderAdminMcpUi() {
    renderAdminMcpPanel();
    renderAdminUi();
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
