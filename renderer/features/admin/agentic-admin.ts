const {
  esc,
  escAttr,
  formatNumber
} = require('../../shared/format');

function createAgenticAdminView({
  state,
  getCurrentConfig,
  renderAdminUi
}) {
  function currentConfig() {
    return getCurrentConfig();
  }

  function adminSkillKey(skill) {
    return `${skill?.origin || ''}:${skill?.name || ''}`;
  }

  function adminSkillByKey(key) {
    const wanted = String(key || '').trim();
    return (Array.isArray(state.adminSkills) ? state.adminSkills : []).find((skill) => adminSkillKey(skill) === wanted) || null;
  }

  function filteredAdminSkills() {
    const query = String(state.adminSkillQuery || '').trim().toLowerCase();
    const filter = String(state.adminSkillFilter || 'all');
    return (Array.isArray(state.adminSkills) ? state.adminSkills : []).filter((skill) => {
      if (filter === 'builtin' && skill.origin !== 'builtin') return false;
      if (filter === 'user' && skill.origin !== 'user') return false;
      if (filter === 'pack' && skill.origin !== 'pack') return false;
      if (filter === 'disabled' && skill.enabled !== false) return false;
      if (!query) return true;
      return `${skill.name} ${skill.title} ${skill.description}`.toLowerCase().includes(query);
    });
  }

  function adminSkillRowHtml(skill) {
    const key = adminSkillKey(skill);
    const selected = key === state.adminSelectedSkillKey ? 'active' : '';
    const originClass = skill.origin === 'builtin' ? 'builtin' : skill.origin === 'pack' ? 'pack' : 'user';
    const enabledLabel = skill.enabled === false ? 'Disabled' : 'Enabled';
    const usage = skill.usage || {};
    return `
      <article class="admin-skill-row ${selected}" data-admin-skill-key="${escAttr(key)}">
        <div class="admin-skill-main">
          <strong>${esc(skill.title || skill.name)}</strong>
          <span>${esc(skill.description || 'No description')}</span>
          <div class="admin-skill-meta">
            <span class="pill subtle ${escAttr(originClass)}">${esc(skill.origin || 'unknown')}</span>
            ${skill.packId ? `<span class="pill subtle">${esc(skill.packId)}</span>` : ''}
            <span class="pill subtle">${esc(enabledLabel)}</span>
            ${skill.pinned ? '<span class="pill subtle">pinned</span>' : ''}
            ${skill.hasReferences ? '<span class="pill subtle">files</span>' : ''}
            ${usage.patchCount ? `<span class="pill subtle">patches ${esc(usage.patchCount)}</span>` : ''}
          </div>
        </div>
        <div class="toolbar wrap admin-skill-actions">
          <button type="button" class="secondary slim-btn" data-admin-skill-action="view" data-admin-skill-key="${escAttr(key)}">View</button>
          ${skill.editable ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="edit" data-admin-skill-key="${escAttr(key)}">Edit</button>` : ''}
          ${skill.origin === 'user' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="pin" data-admin-skill-key="${escAttr(key)}">${skill.pinned ? 'Unpin' : 'Pin'}</button>` : ''}
          ${skill.deletable ? `<button type="button" class="secondary danger slim-btn" data-admin-skill-action="delete" data-admin-skill-key="${escAttr(key)}">Delete</button>` : ''}
          ${skill.origin === 'builtin' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="toggle" data-admin-skill-key="${escAttr(key)}">${skill.enabled === false ? 'Enable' : 'Disable'}</button>` : ''}
        </div>
      </article>
    `;
  }

  function defaultSkillTemplate() {
    return [
      '---',
      'description: Describe when this skill should be used.',
      '---',
      '',
      '# Skill Title',
      '',
      'Use this skill when the task requires a specific repeatable workflow.',
      '',
      '## Workflow',
      '',
      '1. Inspect the current context.',
      '2. Apply the workflow steps.',
      '3. Verify the result.'
    ].join('\n');
  }

  function adminSkillEditorHtml() {
    const editor = state.adminSkillEditor;
    if (!editor) {
      return `
        <div class="admin-skill-editor-empty">
          <p class="empty-note">Select a skill to view it, or create/import a user skill.</p>
        </div>
      `;
    }
    const editable = editor.mode === 'create' || editor.mode === 'edit';
    const title = editor.mode === 'create'
      ? 'New user skill'
      : `${editor.origin || 'skill'}:${editor.name || ''}`;
    return `
      <div class="admin-skill-editor-head">
        <div>
          <p class="eyebrow">SKILL DOCUMENT</p>
          <h3>${esc(title)}</h3>
        </div>
        <div class="toolbar wrap">
          ${editor.origin === 'user' && editor.mode !== 'edit' ? '<button type="button" class="secondary" data-admin-skill-action="edit-selected">Edit</button>' : ''}
          ${editable ? '<button type="button" class="secondary" data-admin-skill-action="cancel-edit">Cancel</button><button type="button" data-admin-skill-action="save">Save</button>' : ''}
        </div>
      </div>
      <label class="field">
        <span>Skill name</span>
        <input id="adminSkillNameInput" value="${escAttr(editor.name || '')}" ${editor.mode === 'create' ? '' : 'disabled'} placeholder="skill-name" />
      </label>
      ${editor.mode === 'create' ? `
        <label class="field checkbox-field">
          <span>Overwrite existing user skill</span>
          <input id="adminSkillOverwriteInput" type="checkbox" />
        </label>
      ` : ''}
      <label class="field admin-skill-content-field">
        <span>SKILL.md</span>
        <textarea id="adminSkillContentInput" ${editable ? '' : 'readonly'} spellcheck="false">${esc(editor.content || '')}</textarea>
      </label>
    `;
  }

  function adminSkillPackSummaryHtml() {
    const packs = Array.isArray(state.adminSkillPacks) ? state.adminSkillPacks : [];
    const superpowers = packs.find((pack) => pack.id === 'superpowers') || {
      id: 'superpowers',
      name: 'superpowers',
      installed: false,
      skillCount: 0,
      version: '',
      commit: ''
    };
    const installed = superpowers.installed === true;
    const busy = state.adminSkillPackBusy === true;
    return `
      <div class="admin-skill-pack-strip">
        <div>
          <p class="eyebrow">SKILL PACK</p>
          <strong>Superpowers</strong>
          <span>${installed
            ? `${formatNumber(superpowers.skillCount || 0)} skills${superpowers.version ? ` · v${esc(superpowers.version)}` : ''}${superpowers.commit ? ` · ${esc(superpowers.commit)}` : ''}`
            : 'Not installed'}</span>
        </div>
        <button type="button" class="secondary" data-admin-skill-action="install-superpowers" ${busy ? 'disabled' : ''}>${installed ? 'Update Superpowers' : 'Install Superpowers'}</button>
      </div>
    `;
  }

  function adminSkillsHtml() {
    return `
      <section class="panel admin-section-panel admin-skills-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">AGENTIC SKILLS</p>
            <h2>Skills</h2>
          </div>
          <div class="toolbar wrap">
            <button type="button" class="secondary" data-admin-skill-action="refresh">Refresh</button>
            <button type="button" class="secondary" data-admin-skill-action="import">Import folder</button>
            <button type="button" data-admin-skill-action="new">New skill</button>
          </div>
        </div>
        <div id="adminSkillPackMount">${adminSkillPackSummaryHtml()}</div>
        <div class="admin-skill-controls">
          <label class="field compact-field">
            <span>Search</span>
            <input id="adminSkillQuery" value="${escAttr(state.adminSkillQuery || '')}" placeholder="Search skills" />
          </label>
          <label class="field compact-field">
            <span>Filter</span>
            <select id="adminSkillFilter">
              ${['all', 'builtin', 'user', 'pack', 'disabled'].map((value) => `<option value="${value}" ${state.adminSkillFilter === value ? 'selected' : ''}>${value}</option>`).join('')}
            </select>
          </label>
        </div>
        <span id="adminSkillsNotice" class="notice ${state.adminSkillsError ? 'danger' : state.adminSkillsLoading ? 'warning' : 'neutral'}">${esc(state.adminSkillsError || (state.adminSkillsLoading ? 'Loading skills...' : `${formatNumber((state.adminSkills || []).length)} skills loaded`))}</span>
        <div class="admin-skills-layout">
          <div id="adminSkillList" class="admin-skill-list"></div>
          <div id="adminSkillEditor" class="admin-skill-editor"></div>
        </div>
      </section>
    `;
  }

  function renderAdminSkills() {
    const list = document.getElementById('adminSkillList');
    const editor = document.getElementById('adminSkillEditor');
    const notice = document.getElementById('adminSkillsNotice');
    const query = document.getElementById('adminSkillQuery');
    const filter = document.getElementById('adminSkillFilter');
    const packMount = document.getElementById('adminSkillPackMount');
    if (packMount) packMount.innerHTML = adminSkillPackSummaryHtml();
    if (query && query.value !== state.adminSkillQuery) query.value = state.adminSkillQuery || '';
    if (filter && filter.value !== state.adminSkillFilter) filter.value = state.adminSkillFilter || 'all';
    if (notice) {
      notice.className = `notice ${state.adminSkillsError ? 'danger' : state.adminSkillsLoading ? 'warning' : 'neutral'}`;
      notice.textContent = state.adminSkillsError || (state.adminSkillsLoading ? 'Loading skills...' : `${formatNumber((state.adminSkills || []).length)} skills loaded`);
    }
    if (list) {
      const rows = filteredAdminSkills();
      list.innerHTML = rows.length
        ? rows.map(adminSkillRowHtml).join('')
        : '<p class="empty-note">No skills match the current filter.</p>';
    }
    if (editor) editor.innerHTML = adminSkillEditorHtml();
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
    const text = state.adminAgenticMcpJsonDraft || adminAgenticMcpJson(currentConfig()?.agentic || {});
    try {
      const parsed = JSON.parse(String(text || '{}'));
      const servers = Array.isArray(parsed?.servers) ? parsed.servers : [];
      const secretKeys = [];
      for (const server of servers) {
        const id = String(server?.id || server?.name || 'server').trim() || 'server';
        const env = server?.env && typeof server.env === 'object' && !Array.isArray(server.env) ? server.env : {};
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
    const notice = errorText || busyText || (status.enabled ? `${servers.length} MCP server(s)` : 'MCP disabled or not configured');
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
    return currentConfig()?.agentic?.mcp || defaultAgenticMcpSettings();
  }

  function adminMcpServersFromConfig() {
    return Array.isArray(adminMcpConfig().servers) ? adminMcpConfig().servers : [];
  }

  function adminMcpStatusById() {
    const map = new Map();
    const servers = Array.isArray(state.adminAgenticMcpStatus?.servers) ? state.adminAgenticMcpStatus.servers : [];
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
    if (state.adminAgenticMcpBusy && (!state.adminAgenticMcpSelectedServerId || state.adminAgenticMcpSelectedServerId === row.id)) {
      return { text: 'testing', tone: 'warning' };
    }
    if (row.enabled !== true) return { text: 'disabled', tone: 'warning' };
    if (!adminMcpConfig().enabled && state.adminAgenticMcpInstallations?.enabled !== true) return { text: 'registered', tone: 'warning' };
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
          <button type="button" class="secondary" data-admin-mcp-action="details" data-admin-mcp-server-id="${escAttr(row.id)}">Details</button>
          <button type="button" class="danger" data-admin-mcp-action="remove" data-admin-mcp-server-id="${escAttr(row.id)}">Remove</button>
        </div>
      </article>
    `;
  }

  function adminMcpManualFormHtml() {
    if (!state.adminAgenticMcpManualOpen) return '';
    return `
      <section class="panel admin-section-panel admin-mcp-manual-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">MANUAL</p>
            <h2>Generic stdio MCP</h2>
          </div>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">Close</button>
        </div>
        <div class="field-grid two">
          <label class="field">
            <span>Server id</span>
            <input id="adminMcpManualId" placeholder="local_docs" />
          </label>
          <label class="field">
            <span>Title</span>
            <input id="adminMcpManualTitle" placeholder="Local Docs MCP" />
          </label>
          <label class="field">
            <span>Command</span>
            <input id="adminMcpManualCommand" placeholder="node" />
          </label>
          <label class="field">
            <span>CWD</span>
            <input id="adminMcpManualCwd" placeholder="optional working directory" />
          </label>
          <label class="field">
            <span>Args (one per line)</span>
            <textarea id="adminMcpManualArgs" rows="4" spellcheck="false" placeholder="tools/mcp-server.js"></textarea>
          </label>
          <label class="field">
            <span>envFromHost (one per line)</span>
            <textarea id="adminMcpManualEnvFromHost" rows="4" spellcheck="false" placeholder="PATH"></textarea>
          </label>
          <label class="field checkbox-field">
            <span>Auto approve read-only tools</span>
            <input id="adminMcpManualAutoApprove" type="checkbox" />
          </label>
        </div>
        <div class="toolbar wrap">
          <button type="button" data-admin-mcp-action="save-manual">Add MCP server</button>
        </div>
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
      <section class="panel admin-section-panel admin-mcp-manifest-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">MANIFEST</p>
            <h2>MCP Manifest</h2>
          </div>
          <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">Close</button>
        </div>
        <label class="field">
          <span>Manifest JSON</span>
          <textarea id="adminMcpManifestJson" rows="8" spellcheck="false">${esc(state.adminAgenticMcpManifestDraft || fallback)}</textarea>
        </label>
        <div class="toolbar wrap">
          <button type="button" data-admin-mcp-action="install-manifest">Install manifest</button>
        </div>
      </section>
    `;
  }

  function adminMcpSelectedRow() {
    const rows = adminMcpInstalledRows();
    if (!rows.length) return null;
    const selected = rows.find((row) => row.id === state.adminAgenticMcpSelectedServerId);
    return selected || rows[0];
  }

  function adminMcpRowById(serverId) {
    const id = String(serverId || '').trim();
    if (!id) return null;
    return adminMcpInstalledRows().find((row) => String(row.id || '').trim() === id) || null;
  }

  function adminMcpDetailsHtml() {
    const row = adminMcpSelectedRow();
    const status = row ? adminMcpStatusLabel(row) : { text: 'none', tone: 'neutral' };
    return `
      <section class="panel admin-section-panel admin-mcp-details-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">DETAILS</p>
            <h2>${esc(row ? (row.title || row.id) : 'No MCP selected')}</h2>
          </div>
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
          </div>
        ` : '<p class="empty-note">Install or add an MCP server to see details.</p>'}
        <details class="admin-mcp-advanced">
          <summary>Advanced JSON</summary>
          ${(() => {
            const warning = adminAgenticMcpSecretWarning();
            return `<span id="adminAgenticMcpSecretWarning" class="admin-field-hint ${warning ? '' : 'hidden'}" ${warning ? '' : 'hidden'}>${esc(warning)}</span>`;
          })()}
          <label class="field">
            <span>MCP JSON</span>
            <textarea id="adminAgenticMcpJson" rows="14" spellcheck="false">${esc(adminAgenticMcpJson(currentConfig()?.agentic || {}))}</textarea>
          </label>
          <div class="toolbar wrap">
            <button type="button" class="secondary" data-admin-mcp-action="save-json">Save JSON</button>
          </div>
        </details>
      </section>
    `;
  }

  function adminMcpManagementHtml() {
    const cfg = adminMcpConfig();
    const rows = adminMcpInstalledRows();
    const mcpEnabled = cfg.enabled === true || state.adminAgenticMcpInstallations?.enabled === true;
    const notice = state.adminAgenticMcpError
      || (state.adminAgenticMcpBusy ? 'MCP 작업 중...' : `${rows.length} installed MCP server(s)`);
    const tone = state.adminAgenticMcpError ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : 'neutral';
    return `
      <div class="admin-mcp-layout">
        <section class="panel admin-section-panel admin-mcp-control-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">MCP</p>
              <h2>MCP Management</h2>
            </div>
            <div class="toolbar wrap">
              <label class="field checkbox-field admin-mcp-enabled-field">
                <span>MCP enabled</span>
                <input id="adminAgenticMcpEnabled" type="checkbox" ${mcpEnabled ? 'checked' : ''} data-admin-mcp-enabled-toggle />
              </label>
              <button type="button" class="secondary" data-admin-mcp-action="reload">Reload all</button>
              <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">${state.adminAgenticMcpManifestOpen ? 'Hide manifest' : 'Install manifest'}</button>
              <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">${state.adminAgenticMcpManualOpen ? 'Hide stdio form' : 'Add stdio server'}</button>
              <button type="button" data-admin-mcp-action="import-zip">Import MCP ZIP</button>
            </div>
          </div>
          <span class="notice ${tone}">${esc(notice)}</span>
        </section>
        <section class="panel admin-section-panel admin-mcp-installed-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">INSTALLED</p>
              <h2>Installed MCP</h2>
            </div>
            <button type="button" class="secondary" data-admin-mcp-action="refresh">Refresh</button>
          </div>
          <div class="admin-mcp-list">
            ${rows.length ? rows.map(adminMcpInstalledRowHtml).join('') : '<p class="empty-note">No MCP servers installed yet.</p>'}
          </div>
        </section>
        ${adminMcpManifestFormHtml()}
        ${adminMcpManualFormHtml()}
        ${adminMcpDetailsHtml()}
      </div>
    `;
  }

  function renderAdminMcpPanel() {
    const panel = document.querySelector('[data-admin-section-panel="mcp"]');
    if (!panel) return;
    const advancedOpen = Boolean(panel.querySelector('.admin-mcp-advanced')?.open);
    panel.innerHTML = adminMcpManagementHtml();
    const advanced = panel.querySelector('.admin-mcp-advanced');
    if (advanced && advancedOpen) advanced.open = true;
  }

  function renderAdminMcpUi() {
    renderAdminMcpPanel();
    renderAdminUi();
  }

  function adminAgenticToolsHtml() {
    const cfg = currentConfig()?.agentic || {};
    const diag = state.adminAgenticToolDiagnostics || {};
    const python = diag.python || {};
    const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
    return `
        <section class="panel admin-section-panel admin-agentic-tools-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">AGENTIC TOOLS</p>
              <h2>Tool Policy</h2>
            </div>
            <div class="toolbar wrap">
              <button type="button" class="secondary" data-admin-agentic-tool-action="refresh">Refresh</button>
            </div>
          </div>
          <span id="adminAgenticToolsNotice" class="notice ${state.adminAgenticToolError ? 'danger' : state.adminAgenticToolLoading ? 'warning' : 'neutral'}">${esc(state.adminAgenticToolError || (state.adminAgenticToolLoading ? 'Loading agentic tools...' : 'Agentic tool settings ready'))}</span>
          <div class="field-grid two">
            <label class="field">
              <span>Tool output max bytes</span>
              <input id="adminAgenticToolOutputMaxBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.maxBytes || 100000)}" />
            </label>
            <label class="field">
              <span>Persist result over bytes</span>
              <input id="adminAgenticToolPersistOverBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.persistOverBytes || 60000)}" />
            </label>
            <label class="field">
              <span>Approval mode</span>
              <select id="adminAgenticApprovalMode">
                ${['manual', 'smart', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.approvals?.mode || 'manual') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Approval timeout(ms)</span>
              <input id="adminAgenticApprovalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.approvals?.timeoutMs || 300000)}" />
            </label>
            <label class="field checkbox-field">
              <span>Always allow approvals</span>
              <input id="adminAgenticAlwaysAllow" type="checkbox" ${cfg.approvals?.alwaysAllow === true ? 'checked' : ''} />
            </label>
            <label class="field">
              <span>Terminal backend</span>
              <select id="adminAgenticTerminalBackend">
                ${['local', 'docker', 'singularity'].map((mode) => `<option value="${mode}" ${String(cfg.terminal?.backend || 'local') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Terminal timeout(ms)</span>
              <input id="adminAgenticTerminalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.terminal?.defaultTimeoutMs || 300000)}" />
            </label>
            <label class="field">
              <span>Python executable</span>
              <input id="adminAgenticPythonPath" value="${escAttr(cfg.codeExecution?.pythonPath || '')}" placeholder="auto" />
              <span class="admin-field-hint">${esc(python.available ? `Detected: ${python.executable}` : 'Python 3 not detected')}</span>
            </label>
            <label class="field">
              <span>Code execution mode</span>
              <select id="adminAgenticCodeMode">
                ${['project', 'strict'].map((mode) => `<option value="${mode}" ${String(cfg.codeExecution?.mode || 'project') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
              </select>
            </label>
            <label class="field checkbox-field">
              <span>skill_manage enabled</span>
              <input id="adminAgenticSkillManageEnabled" type="checkbox" ${(cfg.skills?.skillManageEnabled !== false) ? 'checked' : ''} />
            </label>
            <label class="field">
              <span>Skill guard</span>
              <select id="adminAgenticSkillGuardMode">
                ${['strict', 'trusted', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.skills?.guardMode || 'strict') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
              </select>
            </label>
          </div>
        </section>
        <section class="panel admin-section-panel admin-agentic-process-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">BACKGROUND</p>
              <h2>Processes</h2>
            </div>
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

  return {
    adminSkillKey,
    adminSkillByKey,
    filteredAdminSkills,
    adminSkillsHtml,
    renderAdminSkills,
    defaultSkillTemplate,
    defaultAgenticMcpSettings,
    adminAgenticMcpJson,
    adminAgenticMcpSecretWarning,
    updateAdminMcpSecretWarning,
    adminMcpInstalledRows,
    adminMcpRowById,
    adminMcpManagementHtml,
    renderAdminMcpPanel,
    renderAdminMcpUi,
    adminAgenticToolsHtml
  };
}

module.exports = { createAgenticAdminView };
