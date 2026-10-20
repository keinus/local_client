const { setNotice } = require('../../shared/dom');
const { esc, escAttr } = require('../../shared/format');

function createAdminView({
  state,
  navigation,
  pages,
  draftState,
  settingsSearch,
  jobsView
}) {
  function adminPageByKey(key) {
    return pages.find((page) => page.key === key) || pages[0] || null;
  }

  function adminPageTitle(key) {
    for (const group of navigation.ADMIN_PAGE_GROUPS) {
      const page = group.pages.find((row) => row.key === key);
      if (page) return page.label;
    }
    return '관리 설정';
  }

  function adminCommandBarHtml() {
    return `
      <section class="admin-command-bar" aria-labelledby="adminPageTitle">
        <div class="admin-command-title-group">
          <p class="eyebrow">ADMIN</p>
          <h1 id="adminPageTitle">관리 설정</h1>
        </div>
        <div class="admin-command-search">
          <label class="admin-search-field" for="adminSettingsSearch">
            <span class="sr-only">설정 검색</span>
            <input id="adminSettingsSearch" type="search" autocomplete="off" placeholder="설정 검색" aria-controls="adminSettingsSearchResults" aria-expanded="false" />
            <kbd>/</kbd>
          </label>
          <div id="adminSettingsSearchResults" class="admin-search-results" role="region" aria-label="설정 검색 결과" hidden></div>
        </div>
        <label class="admin-modified-filter" for="adminModifiedOnly">
          <input id="adminModifiedOnly" type="checkbox" />
          <span>변경된 항목만</span>
        </label>
        <span id="adminDirtyCount" class="admin-dirty-count" aria-live="polite">변경 0</span>
        <span id="adminNotice" class="notice neutral" role="status" aria-live="polite">설정을 불러오는 중입니다.</span>
        <div class="admin-command-actions" aria-label="설정 작업">
          <button type="button" id="loadConfigBtn" class="secondary">다시 읽기</button>
          <button type="button" id="resetConfigDraftBtn" class="secondary">초안 되돌리기</button>
          <button type="button" id="saveConfigBtn" disabled>변경사항 저장</button>
        </div>
        <div class="admin-skill-command-actions" aria-label="Skill 라이브러리 작업">
          <button type="button" class="secondary" data-admin-skill-action="refresh">새로고침</button>
          <button type="button" class="secondary" data-admin-skill-action="import">폴더 가져오기</button>
          <button type="button" data-admin-skill-action="new">새 Skill</button>
        </div>
      </section>
    `;
  }

  function adminSearchResultsHtml(results) {
    const grouped = settingsSearch.groupAdminSearchResults(results);
    const groups = Object.entries(grouped);
    if (!groups.length) {
      return '<p class="admin-search-empty">일치하는 설정이 없습니다.</p>';
    }
    return groups.map(([page, rows]) => `
      <section class="admin-search-result-group" aria-label="${escAttr(adminPageTitle(page))}">
        <p>${esc(adminPageTitle(page))}</p>
        ${rows.map((row) => `
          <button type="button" data-admin-search-result="${escAttr(row.id)}" data-admin-search-page="${escAttr(row.page)}">
            <span>${esc(row.label)}</span>
            <small>${esc(row.page)}</small>
          </button>
        `).join('')}
      </section>
    `).join('');
  }

  function renderAdminDraftState() {
    const dirtyKeys = draftState.dirtyKeys();
    const dirtyCount = draftState.dirtyCount() + (state.adminMcpJsonDirty ? 1 : 0);
    const modifiedOnly = state.adminSettingsModifiedOnly === true;
    document.querySelectorAll('[data-admin-setting-id]').forEach((row) => {
      const fieldId = String(row.dataset.adminSettingId || '');
      const dirty = draftState.isDirty(fieldId);
      row.classList.toggle('admin-setting-dirty', dirty);
      row.classList.toggle('admin-setting-highlight', fieldId === state.adminSettingsHighlightId);
      if (dirty) row.setAttribute('data-admin-dirty', 'true');
      else row.removeAttribute('data-admin-dirty');
      row.hidden = row.dataset.generationUnsupported === 'true' || modifiedOnly && !dirty;

      let label = row.querySelector('.admin-setting-dirty-label');
      if (!label && dirty) {
        label = document.createElement('span');
        label.className = 'admin-setting-dirty-label';
        const labelHost = row.querySelector('.admin-setting-label') || row;
        labelHost.appendChild(label);
      }
      if (label) {
        label.textContent = '변경됨';
        label.hidden = !dirty;
      }
    });

    const count = document.getElementById('adminDirtyCount');
    if (count) count.textContent = `변경 ${dirtyCount}`;
    const save = document.getElementById('saveConfigBtn');
    if (save) {
      save.textContent = state.adminConfigSaving ? '저장 중…' : dirtyCount > 0 ? `변경사항 ${dirtyCount}개 저장` : '변경사항 저장';
      save.disabled = dirtyCount === 0 || draftState.hasErrors() || state.adminConfigSaving === true;
    }
    const reset = document.getElementById('resetConfigDraftBtn');
    if (reset) reset.disabled = dirtyCount === 0 || state.adminConfigSaving === true;

    const reload = document.getElementById('loadConfigBtn');
    if (reload) reload.disabled = state.adminConfigSaving === true;
    const host = document.querySelector?.('.admin-page-host');
    if (host) { host.inert = state.adminConfigSaving === true; host.setAttribute('aria-busy', String(state.adminConfigSaving === true)); }
    const empty = document.getElementById('adminModifiedEmpty');
    if (empty) {
      const visibleDirty = Array.from(document.querySelectorAll('[data-admin-page-panel]')).find(panel => panel.dataset.adminPagePanel === state.adminSection)?.querySelector('[data-admin-dirty="true"]');
      empty.hidden = state.adminSection === 'skills' || !modifiedOnly || Boolean(visibleDirty) || (state.adminSection === 'mcp' && state.adminMcpJsonDirty === true);
    }
    const searchInput = document.getElementById('adminSettingsSearch');
    const query = String(state.adminSettingsQuery || '');
    if (searchInput && searchInput.value !== query) searchInput.value = query;
    const modifiedFilter = document.getElementById('adminModifiedOnly');
    if (modifiedFilter) modifiedFilter.checked = modifiedOnly;
    const searchResults = document.getElementById('adminSettingsSearchResults');
    if (searchResults) {
      const results = settingsSearch.searchAdminSettings(query, {
        dirtyKeys,
        modifiedOnly
      });
      searchResults.innerHTML = adminSearchResultsHtml(results);
      searchResults.hidden = !query.trim();
      searchInput?.setAttribute('aria-expanded', String(!searchResults.hidden));
    }
  }

  function mountAdminView() {
    const admin = document.getElementById('view-admin');
    if (!admin) return;
    admin.innerHTML = `
      <div class="admin-shell admin-control-deck">
        ${adminCommandBarHtml()}
        <button type="button" id="adminNavigationToggle" class="admin-navigation-toggle" aria-controls="adminNavigation" aria-expanded="false" aria-label="설정 메뉴 열기" title="설정 메뉴">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 6h16M4 12h16M4 18h16"></path>
          </svg>
          <span class="sr-only">설정 메뉴</span>
        </button>
        <div class="admin-deck-layout">
          <aside id="adminNavigation" class="admin-navigation" aria-label="관리 설정">${navigation.adminNavigationHtml(state.adminSection)}</aside>
          <main class="admin-page-host"><div id="adminModifiedEmpty" class="admin-filter-empty" role="status" hidden><strong>이 화면에 변경된 설정이 없습니다.</strong><p>다른 메뉴의 변경사항도 상단 버튼으로 함께 저장됩니다.</p><button type="button" class="secondary" data-admin-clear-filter>모든 항목 보기</button></div>${pages.map((page) => page.html()).join('')}</main>
        </div>
        <button type="button" class="admin-navigation-scrim" data-admin-navigation-close aria-label="설정 메뉴 닫기"></button>
      </div>
    `;
    renderAdminUi();
  }

  function renderAdminUi() {
    state.adminSection = navigation.normalizeAdminPage(state.adminSection);
    document.querySelectorAll('[data-admin-page]').forEach((button) => {
      const active = button.dataset.adminPage === state.adminSection;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
      button.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('[data-admin-page-panel]').forEach((panel) => {
      const active = panel.dataset.adminPagePanel === state.adminSection;
      panel.hidden = !active;
      panel.classList.toggle('hidden', !active);
    });

    const title = document.getElementById('adminPageTitle');
    if (title) title.textContent = adminPageTitle(state.adminSection);
    const root = document.getElementById('view-admin');
    if (root) {
      root.classList.toggle('admin-navigation-open', state.adminNavigationOpen === true);
      root.setAttribute('data-admin-active-page', state.adminSection);
    }
    const navigationToggle = document.getElementById('adminNavigationToggle');
    if (navigationToggle) {
      navigationToggle.setAttribute('aria-expanded', String(state.adminNavigationOpen === true));
      navigationToggle.setAttribute('aria-label', state.adminNavigationOpen ? '설정 메뉴 닫기' : '설정 메뉴 열기');
    }
    const tokenInput = document.getElementById('upstreamToken');
    if (tokenInput) tokenInput.type = state.adminTokenVisible ? 'text' : 'password';
    const tokenToggle = document.getElementById('toggleUpstreamTokenVisibility');
    if (tokenToggle) {
      tokenToggle.textContent = state.adminTokenVisible ? '숨기기' : '보기';
      tokenToggle.setAttribute('aria-pressed', String(state.adminTokenVisible));
    }

    renderAdminDraftState();

    const activePage = adminPageByKey(state.adminSection);
    activePage?.render?.();
  }

  function renderAdminOverview() {
    adminPageByKey(state.adminSection)?.render?.();
  }

  function renderAdminModelCatalog() {
    adminPageByKey('ai-connection')?.renderModelCatalog?.();
  }

  function renderTokenMeta() {
    adminPageByKey('ai-connection')?.renderTokenMeta?.();
  }

  function selectHistoryReviewThread(options) {
    return adminPageByKey('records')?.selectHistoryReviewThread?.(options) || 'default';
  }

  function renderAdminHistoryReview(messages, groups, meta) {
    adminPageByKey('records')?.renderHistoryReview?.(messages, groups, meta);
  }

  function showAdminNotice(text, tone = 'neutral') {
    const id = state.adminSection === 'skills' ? 'adminSkillsActionNotice' : 'adminNotice';
    setNotice(id, text, tone);
    const notice = document.getElementById(id);
    if (notice) {
      notice.title = String(text || '');
      notice.hidden = !text;
    }
  }

  function renderAdminView() {
    renderAdminUi();
  }

  return {
    mount: mountAdminView,
    render: renderAdminView,
    renderAdminUi,
    renderDraftSummary: renderAdminDraftState,
    renderAdminOverview,
    renderAdminModelCatalog,
    renderTokenMeta,
    selectHistoryReviewThread,
    renderAdminHistoryReview,
    showAdminNotice,
    renderOpsSummary: jobsView.renderOpsSummary,
    renderAdminVectorStatus: jobsView.renderAdminVectorStatus
  };
}

module.exports = { createAdminView };
