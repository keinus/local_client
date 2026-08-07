const { setNotice } = require('../../shared/dom');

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
          <div id="adminSettingsSearchResults" class="admin-search-results" role="listbox" hidden></div>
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
      </section>
    `;
  }

  function mountAdminView() {
    const admin = document.getElementById('view-admin');
    if (!admin) return;
    admin.innerHTML = `
      <div class="admin-shell admin-control-deck">
        ${adminCommandBarHtml()}
        <button type="button" id="adminNavigationToggle" class="admin-navigation-toggle" aria-controls="adminNavigation" aria-expanded="false">설정 메뉴</button>
        <div class="admin-deck-layout">
          <aside id="adminNavigation" class="admin-navigation" aria-label="관리 설정">${navigation.adminNavigationHtml(state.adminSection)}</aside>
          <main class="admin-page-host">${pages.map((page) => page.html()).join('')}</main>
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
    if (root) root.classList.toggle('admin-navigation-open', state.adminNavigationOpen === true);
    const navigationToggle = document.getElementById('adminNavigationToggle');
    if (navigationToggle) {
      navigationToggle.setAttribute('aria-expanded', String(state.adminNavigationOpen === true));
    }
    const tokenInput = document.getElementById('upstreamToken');
    if (tokenInput) tokenInput.type = state.adminTokenVisible ? 'text' : 'password';
    const tokenToggle = document.getElementById('toggleUpstreamTokenVisibility');
    if (tokenToggle) {
      tokenToggle.textContent = state.adminTokenVisible ? '숨기기' : '보기';
      tokenToggle.setAttribute('aria-pressed', String(state.adminTokenVisible));
    }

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
    setNotice('adminNotice', text, tone);
  }

  function renderAdminView() {
    renderAdminUi();
  }

  return {
    mount: mountAdminView,
    render: renderAdminView,
    renderAdminUi,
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
