const { esc, escAttr } = require('../../shared/format');

const ADMIN_PAGE_GROUPS = Object.freeze([
  {
    key: 'configuration',
    label: '구성',
    pages: Object.freeze([
      { key: 'ai-connection', label: 'AI 연결', detail: '서버, 모델과 토큰' },
      { key: 'retrieval', label: '검색·근거', detail: 'RAG, context와 vector' },
      { key: 'agent-runtime', label: '에이전트 실행', detail: '승인, 터미널과 Python' }
    ])
  },
  {
    key: 'resources',
    label: '리소스',
    pages: Object.freeze([
      { key: 'skills', label: 'Skills', detail: '라이브러리와 편집기' },
      { key: 'mcp', label: 'MCP 서버', detail: '설치, 설정과 테스트' }
    ])
  },
  {
    key: 'operations',
    label: '운영',
    pages: Object.freeze([
      { key: 'operations', label: '상태·작업', detail: '진단, 작업과 프로세스' },
      { key: 'records', label: '기록·로그', detail: '대화 기록과 로그 정책' }
    ])
  }
]);

const ADMIN_PAGE_ALIASES = Object.freeze({
  runtime: 'ai-connection',
  retrieval: 'retrieval',
  tools: 'agent-runtime',
  skills: 'skills',
  mcp: 'mcp',
  history: 'records',
  advanced: 'ai-connection'
});

function adminPageKeys() {
  return ADMIN_PAGE_GROUPS.flatMap((group) => group.pages.map((page) => page.key));
}

function normalizeAdminPage(value) {
  const key = String(value || '').trim();
  const aliased = ADMIN_PAGE_ALIASES[key] || key;
  return adminPageKeys().includes(aliased) ? aliased : 'ai-connection';
}

function adminNavigationHtml(activePage) {
  const current = normalizeAdminPage(activePage);
  return ADMIN_PAGE_GROUPS.map((group) => `
    <section class="admin-nav-group" aria-labelledby="admin-nav-${escAttr(group.key)}">
      <h2 id="admin-nav-${escAttr(group.key)}" class="admin-nav-group-label">${esc(group.label)}</h2>
      ${group.pages.map((page) => `
        <button type="button" class="admin-nav-item" data-admin-page="${escAttr(page.key)}" ${page.key === current ? 'aria-current="page"' : ''}>
          <span>${esc(page.label)}</span><small>${esc(page.detail)}</small>
        </button>
      `).join('')}
    </section>
  `).join('');
}

module.exports = {
  ADMIN_PAGE_GROUPS,
  adminNavigationHtml,
  adminPageKeys,
  normalizeAdminPage
};
