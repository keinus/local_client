const { replaceAdminHtml, syncAdminResourceDialog, updateAdminSkillDraftUi } = require('../interaction');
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
    const info = [originLabel(skill.origin), skill.name, skill.pinned && '고정됨'].filter(Boolean).join(' · ');
    return `
      <article class="admin-resource-row">
        <div class="admin-row-copy"><strong title="${escAttr(skill.description || '')}">${esc(skill.title || skill.name)}</strong><small>${esc(info)}</small></div>
        ${skill.enabled === false ? '<span class="admin-overview-badge neutral">사용 안 함</span>' : ''}
        <div class="admin-row-actions">
          <button type="button" id="adminSkillSelect-${escAttr(encodeURIComponent(key))}" class="secondary" data-admin-skill-action="view" data-admin-skill-key="${escAttr(key)}" aria-haspopup="dialog" aria-controls="adminSkillDialog" aria-label="${escAttr(skill.title || skill.name)} 열기">열기</button>
        </div>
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
      ${skill.deletable ? `<button type="button" class="secondary danger" data-admin-skill-action="delete" data-admin-skill-key="${key}">삭제</button>` : ''}
      ${skill.origin === 'user' ? `<button type="button" class="secondary" data-admin-skill-action="pin" data-admin-skill-key="${key}">${skill.pinned ? '고정 해제' : '고정'}</button>` : ''}
      ${skill.origin === 'builtin' ? `<button type="button" class="secondary" data-admin-skill-action="toggle" data-admin-skill-key="${key}">${skill.enabled === false ? '사용' : '사용 안 함'}</button>` : ''}
    `;
  }

  function adminSkillEditorHtml() {
    const editor = state.adminSkillEditor;
    if (!editor) return '';
    const editable = editor.mode === 'create' || editor.mode === 'edit';
    const skill = adminSkillByKey(editor.key);
    const title = editor.mode === 'create' ? '새 스킬' : editor.title || skill?.title || editor.name;
    const description = editor.description || skill?.description || '';
    const source = editor.documentView === 'source';
    const actions = editable
      ? '<button type="button" class="secondary" data-admin-skill-action="cancel-edit">편집 취소</button><button type="button" id="adminSkillSaveBtn" data-admin-skill-action="save">스킬 저장</button>'
      : adminSkillActionsHtml(skill) + (editor.editable ? '<button type="button" data-admin-skill-action="edit-selected">편집</button>' : '');
    return `
      <header class="admin-section-heading">
        <h2 id="adminSkillDetailTitle" tabindex="-1">${esc(title)}</h2>
        <button type="button" id="adminSkillCloseBtn" class="secondary" data-admin-resource-dismiss data-admin-skill-action="close">닫기</button>
      </header>
      <div class="admin-skill-editor-body">
        <span id="adminSkillDraftStatus" class="admin-skill-draft-status" role="status" aria-live="polite"></span>
        ${!editable && description ? `<p class="admin-skill-description">${esc(description)}</p>` : ''}
        ${editor.mode === 'create' ? `
          <label class="field"><span>스킬 이름</span><input id="adminSkillNameInput" value="${escAttr(editor.name || '')}" placeholder="skill-name" autocomplete="off" aria-describedby="adminSkillNameHelp" /></label>
          <p id="adminSkillNameHelp" class="admin-section-copy">영문 소문자, 숫자, 하이픈(-), 밑줄(_)을 사용하세요.</p>
        ` : `<p class="admin-skill-identifier">${esc(originLabel(editor.origin))} · ${esc(editor.name)}${skill?.packId ? ` · ${esc(skill.packId)}` : ''}${skill?.hasReferences ? ' · 참고 파일 포함' : ''}${skill?.usage?.patchCount ? ` · 패치 ${formatNumber(skill.usage.patchCount)}개` : ''}</p>`}
        <p id="adminSkillEditorFeedback" class="notice danger" role="status" ${state.adminSkillEditorError ? '' : 'hidden'}>${esc(state.adminSkillEditorError || '')}</p>
        ${editable ? `
          <label class="field admin-skill-content-field"><span>SKILL.md</span><textarea id="adminSkillContentInput" spellcheck="false">\n${esc(editor.content || '')}</textarea></label>
          ${editor.mode === 'create' ? `<label class="field checkbox-field"><span>같은 이름의 사용자 스킬 덮어쓰기</span><input id="adminSkillOverwriteInput" class="toggle-switch" type="checkbox" ${editor.overwrite ? 'checked' : ''} /></label>` : ''}
        ` : `
          <div class="admin-skill-document-controls" role="group" aria-label="문서 표시 방식">
            <button type="button" id="adminSkillPreviewBtn" class="secondary" data-admin-skill-action="preview" aria-pressed="${!source}" aria-controls="adminSkillDocument">미리보기</button>
            <button type="button" id="adminSkillSourceBtn" class="secondary" data-admin-skill-action="source" aria-pressed="${source}" aria-controls="adminSkillDocument">원문</button>
          </div>
          <div id="adminSkillDocument" class="admin-skill-document" aria-label="스킬 문서">
            ${source ? `<pre class="admin-skill-source" tabindex="0" aria-label="SKILL.md 원문">\n${esc(editor.content || '')}</pre>` : '<div id="adminSkillMarkdown" class="admin-skill-markdown"></div>'}
          </div>
        `}
      </div>
      ${actions ? `<footer class="toolbar wrap admin-row-actions">${actions}</footer>` : ''}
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
      <div class="admin-resource-row">
        <div class="admin-row-copy"><strong>Superpowers 패키지</strong><small>${status}</small></div>
        <div class="admin-row-actions"><button type="button" class="secondary" data-admin-skill-action="install-superpowers" ${state.adminSkillPackBusy ? 'disabled' : ''}>${state.adminSkillPackBusy ? '설치 중…' : installed ? 'Git 버전 업데이트' : 'Git 버전 설치'}</button></div>
      </div>
    `;
  }

  function adminSkillsHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="tools" aria-labelledby="admin-skills-page-title">
        <div class="admin-sheet admin-sheet-start">
          <header class="admin-section-heading">
            <h2 id="admin-skills-page-title" tabindex="-1">스킬 라이브러리</h2>
            <div class="admin-row-actions">
              <button type="button" class="secondary" data-admin-skill-action="refresh">새로고침</button>
              <button type="button" id="adminSkillImportBtn" class="secondary" data-admin-skill-action="import">폴더 가져오기</button>
              <button type="button" id="adminSkillNewBtn" data-admin-skill-action="new" aria-haspopup="dialog" aria-controls="adminSkillDialog">새 스킬</button>
            </div>
          </header>
          <div class="admin-sheet-body">
            <div class="admin-list-tools">
              <input id="adminSkillQuery" type="search" aria-label="스킬 목록 검색" aria-controls="adminSkillList" value="${escAttr(state.adminSkillQuery || '')}" placeholder="이름, 설명으로 검색" />
              <select id="adminSkillFilter" aria-label="스킬 분류" aria-controls="adminSkillList">${['all', 'builtin', 'user', 'pack', 'disabled'].map(value => `<option value="${value}" ${state.adminSkillFilter === value ? 'selected' : ''}>${({ all: '모든 분류', builtin: '기본 제공', user: '사용자', pack: '패키지', disabled: '사용 안 함' })[value]}</option>`).join('')}</select>
              <button type="button" id="adminSkillClearSearch" class="secondary" data-admin-skill-action="clear-search" hidden>검색 초기화</button>
              <span id="adminSkillsNotice" class="admin-skill-count" role="status" aria-live="polite"></span>
            </div>
            <div id="adminSkillList" role="region" aria-label="스킬 목록"></div>
            <div id="adminSkillPackMount" class="admin-skill-package" tabindex="-1">${adminSkillPackSummaryHtml()}</div>
          </div>
        </div>
        <dialog id="adminSkillDialog" class="admin-resource-dialog" aria-labelledby="adminSkillDetailTitle">
          <section id="adminSkillEditor" class="admin-skill-editor"></section>
          <p id="adminSkillsActionNotice" class="notice neutral" data-admin-resource-notice role="status" aria-live="polite" hidden></p>
        </dialog>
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
      replaceAdminHtml(list, rows.length ? rows.map(adminSkillRowHtml).join('') : `<p class="empty-note">${state.adminSkillsLoading ? '스킬을 불러오는 중입니다…' : filtered ? '일치하는 스킬이 없습니다. 검색어나 분류를 바꿔보세요.' : '아직 스킬이 없습니다. 새 스킬을 만들거나 폴더를 가져오세요.'}</p>`);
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
    const focusByMode = { create: 'adminSkillNameInput', edit: 'adminSkillContentInput', view: 'adminSkillDetailTitle' };
    syncAdminResourceDialog(document.getElementById('adminSkillDialog'), {
      active: state.view === 'admin' && state.adminSection === 'tools',
      focusId: focusByMode[state.adminSkillEditor?.mode],
      returnFocusId: state.adminSelectedSkillKey ? `adminSkillSelect-${encodeURIComponent(state.adminSelectedSkillKey)}` : 'adminSkillNewBtn',
      fallbackFocusId: 'adminSkillNewBtn'
    });
  }

  return { adminSkillKey, adminSkillByKey, filteredAdminSkills, adminSkillsHtml, renderAdminSkills, defaultSkillTemplate };
}

module.exports = { createAdminSkillsPage };
