const { replaceAdminHtml } = require('../interaction');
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
    const enabledLabel = skill.enabled === false ? '사용 안 함' : '사용 중';
    const usage = skill.usage || {};
    return `
      <article class="admin-skill-row ${selected}" data-admin-skill-key="${escAttr(key)}">
        <div class="admin-skill-main">
          <strong>${esc(skill.title || skill.name)}</strong>
          <span>${esc(skill.description || '설명이 없습니다.')}</span>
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
          <button type="button" class="secondary slim-btn" data-admin-skill-action="view" data-admin-skill-key="${escAttr(key)}">보기</button>
          ${skill.editable ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="edit" data-admin-skill-key="${escAttr(key)}">편집</button>` : ''}
          ${skill.origin === 'user' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="pin" data-admin-skill-key="${escAttr(key)}">${skill.pinned ? '고정 해제' : '고정'}</button>` : ''}
          ${skill.deletable ? `<button type="button" class="secondary danger slim-btn" data-admin-skill-action="delete" data-admin-skill-key="${escAttr(key)}">삭제</button>` : ''}
          ${skill.origin === 'builtin' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="toggle" data-admin-skill-key="${escAttr(key)}">${skill.enabled === false ? '사용' : '사용 안 함'}</button>` : ''}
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
      return '<div class="admin-skill-editor-empty"><p class="empty-note">왼쪽에서 Skill을 선택하세요. 새 Skill을 만들거나 폴더를 가져올 수도 있습니다.</p></div>';
    }
    const editable = editor.mode === 'create' || editor.mode === 'edit';
    const title = editor.mode === 'create'
      ? '새 사용자 Skill'
      : `${editor.origin || 'skill'}:${editor.name || ''}`;
    return `
      <div class="admin-skill-editor-head">
        <div><p class="eyebrow">SKILL DOCUMENT</p><h3>${esc(title)}</h3></div>
        <div class="toolbar wrap">
          ${editor.origin === 'user' && editor.mode === 'view' ? '<button type="button" class="secondary" data-admin-skill-action="edit-selected">편집</button>' : ''}
          ${editable ? '<button type="button" class="secondary" data-admin-skill-action="cancel-edit">편집 취소</button><button type="button" data-admin-skill-action="save">Skill 저장</button>' : ''}
        </div>
      </div>
      <label class="field">
        <span>Skill 이름</span>
        <input id="adminSkillNameInput" value="${escAttr(editor.name || '')}" ${editor.mode === 'create' ? '' : 'disabled'} placeholder="skill-name" aria-describedby="adminSkillNameHelp" />
      </label>
      <p id="adminSkillNameHelp" class="admin-section-copy">영문 소문자, 숫자, 하이픈(-), 밑줄(_)로 이름을 입력하세요.</p>
      <p class="notice ${state.adminSkillEditorError ? 'danger' : 'neutral'}" role="status">${esc(state.adminSkillEditorError || (state.adminSkillSaving ? 'Skill을 저장하는 중입니다…' : editable ? '작성한 내용은 Skill 저장을 눌러야 반영됩니다.' : '저장된 Skill을 보고 있습니다.'))}</p>
      ${editor.mode === 'create' ? `
        <label class="field checkbox-field">
          <span>같은 이름의 사용자 Skill 덮어쓰기</span>
          <input id="adminSkillOverwriteInput" class="toggle-switch" type="checkbox" ${editor.overwrite ? 'checked' : ''} />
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
            : '설치되지 않음'}</span>
        </div>
        <button type="button" class="secondary" data-admin-skill-action="install-superpowers" ${busy ? 'disabled' : ''}>${busy ? '설치 중…' : installed ? 'Superpowers 업데이트' : 'Superpowers 설치'}</button>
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
              <p>기본 제공, 패키지, 사용자 Skill을 관리합니다. 편집기의 Skill 저장 버튼으로 즉시 저장합니다.</p>
            </header>
            <section class="admin-settings-section admin-skills-panel">
              <div class="admin-section-heading">
                <div><p class="eyebrow">AGENTIC SKILLS</p><h2>Skill 라이브러리</h2></div>
                <div class="toolbar wrap">
                  <button type="button" class="secondary" data-admin-skill-action="refresh">새로고침</button>
                  <button type="button" class="secondary" data-admin-skill-action="import">폴더 가져오기</button>
                  <button type="button" data-admin-skill-action="new">새 Skill</button>
                </div>
              </div>
              <div id="adminSkillPackMount">${adminSkillPackSummaryHtml()}</div>
              <div class="admin-skill-controls">
                <label class="field compact-field"><span>Skill 검색</span><input id="adminSkillQuery" value="${escAttr(state.adminSkillQuery || '')}" placeholder="이름이나 설명으로 검색" /></label>
                <label class="field compact-field">
                  <span>분류</span>
                  <select id="adminSkillFilter">
                    ${['all', 'builtin', 'user', 'pack', 'disabled'].map((value) => `<option value="${value}" ${state.adminSkillFilter === value ? 'selected' : ''}>${({all:'전체',builtin:'기본 제공',user:'사용자',pack:'패키지',disabled:'사용 안 함'})[value]}</option>`).join('')}
                  </select>
                </label>
              </div>
              <span id="adminSkillsNotice" role="status" aria-live="polite" class="notice ${state.adminSkillsError ? 'danger' : state.adminSkillsLoading ? 'warning' : 'neutral'}">${esc(state.adminSkillsError || (state.adminSkillsLoading ? 'Skill을 불러오는 중입니다…' : `${formatNumber((state.adminSkills || []).length)} 개 Skill`))}</span>
              <div class="admin-skills-layout">
                <div id="adminSkillList" class="admin-skill-list"></div>
                <div id="adminSkillEditor" class="admin-skill-editor"></div>
              </div>
            </section>
          </div>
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
      notice.textContent = state.adminSkillsError || (state.adminSkillsLoading ? 'Skill을 불러오는 중입니다…' : `${formatNumber((state.adminSkills || []).length)} 개 Skill`);
    }
    if (list) {
      const rows = filteredAdminSkills();
      list.innerHTML = rows.length
        ? rows.map(adminSkillRowHtml).join('')
        : '<p class="empty-note">조건에 맞는 Skill이 없습니다. 검색어나 분류를 바꿔보세요.</p>';
    }
    if (editor) {
      replaceAdminHtml(editor, adminSkillEditorHtml());
      editor.querySelectorAll('input, textarea, button').forEach(field => { if (state.adminSkillSaving) field.disabled = true; });
    }
    document.querySelectorAll('[data-admin-skill-action]').forEach(button => {
      if (!editor?.contains(button)) button.disabled = state.adminSkillSaving === true || state.adminSkillPackBusy === true;
    });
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
