const { esc, escAttr } = require('../../shared/format');

const ADMIN_VIEWS = Object.freeze({
  settings: '환경 설정',
  'settings/model': '모델과 연결 옵션',
  'settings/search': '검색 옵션',
  'settings/agent': '에이전트 옵션',
  tools: '도구 관리',
  'tools/json': 'MCP 서버 JSON 편집',
  operations: '작업과 기록',
  'operations/maintenance': '인덱스 유지보수',
  'operations/logs': '로그 설정'
});

const ADMIN_PAGE_ALIASES = Object.freeze({
  runtime: 'settings',
  'ai-connection': 'settings',
  advanced: 'settings/model',
  retrieval: 'settings/search',
  'agent-runtime': 'settings/agent',
  skills: 'tools',
  mcp: 'tools',
  records: 'operations',
  history: 'operations'
});

function adminViewKeys() {
  return Object.keys(ADMIN_VIEWS);
}

function adminPageKeys() {
  return adminViewKeys().filter(key => !key.includes('/'));
}

function normalizeAdminPage(value) {
  const key = String(value || '').trim();
  if (Object.hasOwn(ADMIN_VIEWS, key)) return key;
  return Object.hasOwn(ADMIN_PAGE_ALIASES, key) ? ADMIN_PAGE_ALIASES[key] : 'settings';
}

function primaryAdminPage(value) {
  return normalizeAdminPage(value).split('/')[0];
}

function adminPageTitle(value) {
  return ADMIN_VIEWS[normalizeAdminPage(value)];
}

function adminNavigationHtml(activePage) {
  const current = primaryAdminPage(activePage);
  return adminPageKeys().map(key => `
    <button type="button" class="admin-nav-item" data-admin-page="${escAttr(key)}" ${key === current ? 'aria-current="page"' : ''}>${esc(adminPageTitle(key))}</button>
  `).join('');
}

module.exports = { adminNavigationHtml, adminPageKeys, adminViewKeys, adminPageTitle, normalizeAdminPage, primaryAdminPage };
