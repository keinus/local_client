const {
  esc,
  escAttr,
  formatNumber
} = require('../../../shared/format');

function createAdminSkillsPage({ state }) {
  function adminSkillKey(skill) {
    return `${skill?.origin || ''}:${skill?.name || ''}`;
  }

  function adminSkillByKey(key) {
    const wanted = String(key || '').trim();
    return (Array.isArray(state.adminSkills) ? state.adminSkills : [])
      .find((skill) => adminSkillKey(skill) === wanted) || null;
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
      return '<div class="admin-skill-editor-empty"><p class="empty-note">Select a skill to view it, or create/import a user skill.</p></div>';
    }
    const editable = editor.mode === 'create' || editor.mode === 'edit';
    const title = editor.mode === 'create'
      ? 'New user skill'
      : `${editor.origin || 'skill'}:${editor.name || ''}`;
    return `
      <div class="admin-skill-editor-head">
        <div><p class="eyebrow">SKILL DOCUMENT</p><h3>${esc(title)}</h3></div>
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
      <section class="admin-page-panel" data-admin-page-panel="skills" aria-labelledby="admin-skills-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading">
              <p class="eyebrow">RESOURCES</p>
              <h1 id="admin-skills-page-title">Skills</h1>
              <p>Built-in, pack, user Skill을 찾고 편집합니다.</p>
            </header>
            <section class="admin-settings-section admin-skills-panel">
              <div class="admin-section-heading">
                <div><p class="eyebrow">AGENTIC SKILLS</p><h2>Skill library</h2></div>
                <div class="toolbar wrap">
                  <button type="button" class="secondary" data-admin-skill-action="refresh">Refresh</button>
                  <button type="button" class="secondary" data-admin-skill-action="import">Import folder</button>
                  <button type="button" data-admin-skill-action="new">New skill</button>
                </div>
              </div>
              <div id="adminSkillPackMount">${adminSkillPackSummaryHtml()}</div>
              <div class="admin-skill-controls">
                <label class="field compact-field"><span>Search</span><input id="adminSkillQuery" value="${escAttr(state.adminSkillQuery || '')}" placeholder="Search skills" /></label>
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
          </div>
          <aside class="admin-status-rail" data-admin-status-rail="skills" aria-label="Skill 상태">
            <section class="admin-status-section"><p class="eyebrow">LIBRARY</p><h2>리소스 상태</h2><p class="admin-section-copy">활성화, 출처, 선택 상태는 목록에서 즉시 확인할 수 있습니다.</p></section>
          </aside>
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

  return {
    adminSkillKey,
    adminSkillByKey,
    filteredAdminSkills,
    adminSkillsHtml,
    renderAdminSkills,
    defaultSkillTemplate
  };
}

module.exports = { createAdminSkillsPage };
