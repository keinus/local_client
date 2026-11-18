const { replaceAdminHtml, updateAdminSkillDraftUi } = require('../interaction');
const { esc, escAttr, formatNumber } = require('../../../shared/format');

function createAdminSkillsPage({ state }) {
  function adminSkillKey(skill) {
    return `${skill?.origin || ''}:${skill?.name || ''}`;
  }

  function adminSkillByKey(key) {
    return (Array.isArray(state.adminSkills) ? state.adminSkills : [])
      .find(skill => adminSkillKey(skill) === String(key || '').trim()) || null;
  }

  function filteredAdminSkills() {
    const query = String(state.adminSkillQuery || '').trim().toLowerCase();
    const filter = String(state.adminSkillFilter || 'all');
    return (Array.isArray(state.adminSkills) ? state.adminSkills : []).filter(skill => {
      if (['builtin', 'user', 'pack'].includes(filter) && skill.origin !== filter) return false;
      if (filter === 'disabled' && skill.enabled !== false) return false;
      return !query || [skill.name, skill.title, skill.description].join(' ').toLowerCase().includes(query);
    });
  }

  function originLabel(origin) {
    return ({ builtin: '기본 제공', user: '사용자', pack: '패키지' })[origin] || '기타';
  }

  function adminSkillRowHtml(skill) {
    const key = adminSkillKey(skill);
    const selected = key === state.adminSelectedSkillKey;
    return `
      <article class="admin-skill-row ${selected ? 'active' : ''}">
        <button type="button" id="adminSkillSelect-${escAttr(encodeURIComponent(key))}" class="secondary admin-skill-select" data-admin-skill-action="view" data-admin-skill-key="${escAttr(key)}" aria-pressed="${selected}" aria-controls="adminSkillEditor">
          <span class="admin-skill-main"><strong>${esc(skill.title || skill.name)}</strong><span>${esc(skill.description || '설명이 없습니다.')}</span></span>
          <span class="admin-skill-meta"><span>${esc(originLabel(skill.origin))}</span><span class="pill subtle">${skill.enabled === false ? '사용 안 함' : '사용 중'}</span>${skill.pinned ? '<span class="pill subtle">고정됨</span>' : ''}</span>
        </button>
      </article>
    `;
  }

  function defaultSkillTemplate() {
    return [
      '---', 'description: 이 Skill을 사용할 상황을 설명하세요.', '---', '',
      '# Skill 제목', '', '반복해서 수행할 작업의 목적을 작성하세요.', '',
      '## 작업 절차', '', '1. 현재 상황과 자료를 확인합니다.', '2. 작업을 수행합니다.', '3. 결과를 검증합니다.'
    ].join('\n');
  }

  function adminSkillActionsHtml(skill) {
    if (!skill || !(['user', 'builtin'].includes(skill.origin) || skill.deletable)) return '';
    const key = escAttr(adminSkillKey(skill));
    return `
      <details class="admin-skill-action-menu">
        <summary aria-label="${escAttr(skill.title || skill.name)} 추가 작업">더보기</summary>
        <div class="admin-skill-menu-popover">
          ${skill.origin === 'user' ? `<button type="button" class="secondary" data-admin-skill-action="pin" data-admin-skill-key="${key}">${skill.pinned ? '고정 해제' : '고정'}</button>` : ''}
          ${skill.origin === 'builtin' ? `<button type="button" class="secondary" data-admin-skill-action="toggle" data-admin-skill-key="${key}">${skill.enabled === false ? '사용' : '사용 안 함'}</button>` : ''}
          ${skill.deletable ? `<button type="button" class="secondary danger" data-admin-skill-action="delete" data-admin-skill-key="${key}">삭제</button>` : ''}
        </div>
      </details>
    `;
  }

  function adminSkillEditorHtml() {
    const editor = state.adminSkillEditor;
    if (!editor) {
      return '<div class="admin-skill-editor-empty"><h2>Skill을 선택하세요</h2><p>목록에서 작업 지침을 확인하고 편집할 수 있습니다.</p><button type="button" class="secondary" data-admin-skill-action="new">새 Skill 만들기</button></div>';
    }
    const editable = editor.mode === 'create' || editor.mode === 'edit';
    const skill = adminSkillByKey(editor.key);
    const title = editor.mode === 'create' ? '새 Skill' : editor.title || skill?.title || editor.name;
    const description = editor.description || skill?.description || '';
    const source = editor.documentView === 'source';
    return `
      <div class="admin-skill-editor-head">
        <div class="admin-skill-heading-copy"><p class="eyebrow">${esc(originLabel(editor.origin))}</p><h2 id="adminSkillDetailTitle">${esc(title)}</h2><span id="adminSkillDraftStatus" class="admin-skill-draft-status" role="status" aria-live="polite"></span></div>
        <div class="toolbar wrap">
          ${editable ? '<button type="button" class="secondary" data-admin-skill-action="cancel-edit">취소</button><button type="button" id="adminSkillSaveBtn" data-admin-skill-action="save">Skill 저장</button>' : `${editor.editable ? '<button type="button" class="secondary" data-admin-skill-action="edit-selected">편집</button>' : ''}${adminSkillActionsHtml(skill)}`}
        </div>
      </div>
      ${!editable && description ? `<p class="admin-skill-description">${esc(description)}</p>` : ''}
      ${editor.mode === 'create' ? `
        <label class="field"><span>Skill 이름</span><input id="adminSkillNameInput" value="${escAttr(editor.name || '')}" placeholder="skill-name" autocomplete="off" aria-describedby="adminSkillNameHelp" /></label>
        <p id="adminSkillNameHelp" class="admin-section-copy">영문 소문자, 숫자, 하이픈(-), 밑줄(_)을 사용하세요.</p>
      ` : `<p class="admin-skill-identifier">${esc(editor.name)}${skill?.packId ? ` · ${esc(skill.packId)}` : ''}${skill?.hasReferences ? ' · 참고 파일 포함' : ''}${skill?.usage?.patchCount ? ` · 패치 ${formatNumber(skill.usage.patchCount)}개` : ''}</p>`}
      <p id="adminSkillEditorFeedback" class="notice danger" role="status" ${state.adminSkillEditorError ? '' : 'hidden'}>${esc(state.adminSkillEditorError || '')}</p>
      ${editable ? `
        <label class="field admin-skill-content-field"><span>SKILL.md</span><textarea id="adminSkillContentInput" spellcheck="false">${esc(editor.content || '')}</textarea></label>
        ${editor.mode === 'create' ? `<label class="field checkbox-field"><span>같은 이름의 사용자 Skill 덮어쓰기</span><input id="adminSkillOverwriteInput" class="toggle-switch" type="checkbox" ${editor.overwrite ? 'checked' : ''} /></label>` : ''}
        <p class="admin-section-copy">이 Skill의 변경사항만 저장합니다.</p>
      ` : `
        <div class="admin-skill-document-controls" role="group" aria-label="문서 표시 방식">
          <button type="button" id="adminSkillPreviewBtn" class="secondary" data-admin-skill-action="preview" aria-pressed="${!source}" aria-controls="adminSkillDocument">미리보기</button>
          <button type="button" id="adminSkillSourceBtn" class="secondary" data-admin-skill-action="source" aria-pressed="${source}" aria-controls="adminSkillDocument">원문</button>
        </div>
        <div id="adminSkillDocument" class="admin-skill-document" aria-label="Skill 문서">
          ${source ? `<pre class="admin-skill-source" tabindex="0" aria-label="SKILL.md 원문">${esc(editor.content || '')}</pre>` : '<div id="adminSkillMarkdown" class="admin-skill-markdown"></div>'}
        </div>
      `}
    `;
  }

  function adminSkillPackSummaryHtml() {
    const pack = (Array.isArray(state.adminSkillPacks) ? state.adminSkillPacks : []).find(row => row.id === 'superpowers');
    const installed = pack?.installed === true;
    const bundled = (Array.isArray(state.adminSkills) ? state.adminSkills : [])
      .filter(skill => skill.origin === 'builtin' && skill.relativeDir?.startsWith('superpowers/')).length;
    const bundledStatus = bundled ? `기본 제공 · Skill ${formatNumber(bundled)}개` : '설치되지 않음';
    const status = installed
      ? `Git 설치 · Skill ${formatNumber(pack.skillCount || 0)}개${pack.version ? ` · v${esc(pack.version)}` : ''}${pack.commit ? ` · ${esc(pack.commit)}` : ''}`
      : bundledStatus;
    return `
      <div class="admin-skill-pack-strip">
        <div><strong>Superpowers</strong><span>${status}</span></div>
        <button type="button" class="secondary" data-admin-skill-action="install-superpowers" ${state.adminSkillPackBusy ? 'disabled' : ''}>${state.adminSkillPackBusy ? '설치 중…' : installed ? 'Git 버전 업데이트' : 'Git 버전 설치'}</button>
      </div>
    `;
  }

  function adminSkillsHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="skills" aria-labelledby="admin-skills-page-title">
        <div class="admin-page-layout"><div class="admin-page-main">
          <h2 id="admin-skills-page-title" class="sr-only">Skill 라이브러리</h2>
          <p class="admin-skills-intro">에이전트가 사용할 작업 지침을 확인하고 관리하세요.</p>
          <p id="adminSkillsActionNotice" class="notice neutral" role="status" aria-live="polite" hidden></p>
          <section class="admin-skills-panel">
            <div class="admin-skill-controls">
              <label class="field compact-field admin-skill-search"><span class="sr-only">Skill 검색</span><input id="adminSkillQuery" type="search" value="${escAttr(state.adminSkillQuery || '')}" placeholder="이름이나 설명으로 검색" /></label>
              <label class="field compact-field"><span class="sr-only">분류</span><select id="adminSkillFilter" aria-label="분류">${['all', 'builtin', 'user', 'pack', 'disabled'].map(value => `<option value="${value}" ${state.adminSkillFilter === value ? 'selected' : ''}>${({ all: '전체', builtin: '기본 제공', user: '사용자', pack: '패키지', disabled: '사용 안 함' })[value]}</option>`).join('')}</select></label>
              <button type="button" id="adminSkillClearSearch" class="secondary" data-admin-skill-action="clear-search" hidden>검색 초기화</button>
              <span id="adminSkillsNotice" class="admin-skill-count" role="status" aria-live="polite"></span>
            </div>
            <div class="admin-skills-layout">
              <div id="adminSkillList" class="admin-skill-list" role="region" aria-label="Skill 목록"></div>
              <section id="adminSkillEditor" class="admin-skill-editor" aria-label="Skill 상세"></section>
            </div>
          </section>
          <details class="admin-skill-pack-section"><summary>패키지 관리</summary><div id="adminSkillPackMount">${adminSkillPackSummaryHtml()}</div></details>
        </div></div>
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
    const rows = filteredAdminSkills();
    const filtered = Boolean(String(state.adminSkillQuery || '').trim()) || (state.adminSkillFilter || 'all') !== 'all';
    if (packMount) replaceAdminHtml(packMount, adminSkillPackSummaryHtml());
    if (query && query.value !== state.adminSkillQuery) query.value = state.adminSkillQuery || '';
    if (filter && filter.value !== state.adminSkillFilter) filter.value = state.adminSkillFilter || 'all';
    const clear = document.getElementById('adminSkillClearSearch');
    if (clear) clear.hidden = !filtered;
    if (notice) {
      notice.className = `admin-skill-count${state.adminSkillsError ? ' notice danger' : ''}`;
      notice.textContent = state.adminSkillsError || (state.adminSkillsLoading ? '불러오는 중…' : filtered
        ? `검색 결과 ${formatNumber(rows.length)}개 / 전체 ${formatNumber((state.adminSkills || []).length)}개`
        : `전체 ${formatNumber((state.adminSkills || []).length)}개`);
    }
    if (list) {
      replaceAdminHtml(list, rows.length ? rows.map(adminSkillRowHtml).join('') : `<p class="empty-note">${state.adminSkillsLoading ? 'Skill을 불러오는 중입니다…' : filtered ? '일치하는 Skill이 없습니다. 검색어나 분류를 바꿔보세요.' : '아직 Skill이 없습니다. 새 Skill을 만들거나 폴더를 가져오세요.'}</p>`);
      list.setAttribute('aria-busy', String(state.adminSkillsLoading === true));
    }
    if (editor) {
      const html = adminSkillEditorHtml();
      const viewer = typeof window !== 'undefined' ? window.ChatMarkdownViewer : null;
      if (editor.__adminHtml !== html) {
        const previous = editor.querySelector('#adminSkillMarkdown');
        if (previous) viewer?.unmountMarkdown?.(previous);
        replaceAdminHtml(editor, html);
      }
      const host = editor.querySelector('#adminSkillMarkdown');
      if (host) {
        const content = String(state.adminSkillEditor?.content || '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();
        if (host.__skillContent !== content) {
          if (viewer?.renderMarkdown) viewer.renderMarkdown(host, { content, messageKey: `admin-skill-${state.adminSelectedSkillKey}`, emptyText: '본문이 없습니다.' });
          else host.textContent = content || '본문이 없습니다.';
          host.__skillContent = content;
        }
      }
      editor.querySelectorAll('input, textarea, button').forEach(field => { field.disabled = state.adminSkillSaving === true; });
    }
    document.querySelectorAll('[data-admin-skill-action]').forEach(button => {
      if (!editor?.contains(button)) button.disabled = state.adminSkillSaving === true || state.adminSkillPackBusy === true;
    });
    updateAdminSkillDraftUi(state);
  }

  return { adminSkillKey, adminSkillByKey, filteredAdminSkills, adminSkillsHtml, renderAdminSkills, defaultSkillTemplate };
}

module.exports = { createAdminSkillsPage };
