function createKnowledgeCatalog(dependencies: any = {}) {
  const {
    state = {},
    esc,
    escAttr,
    formatNumber,
    safeDateLabel,
    tree = {},
    editor = {},
    library = {}
  } = dependencies;

  function wikiRows() {
    return (Array.isArray(tree.docs?.()) ? tree.docs() : [])
      .filter((row) => String(row?.layer || '') === 'wiki' && !tree.isAdminSystemPath?.(row.path));
  }

  function wikiPathParts(pathValue) {
    return String(pathValue || '').replace(/\\/g, '/').split('/').filter(Boolean);
  }

  function collectionPathForDoc(doc) {
    const parts = wikiPathParts(doc?.path);
    return parts.length > 2 ? parts.slice(0, -1).join('/') : 'wiki';
  }

  function collectionLabel(pathValue, full = false) {
    const parts = wikiPathParts(pathValue).filter((part, index) => !(index === 0 && part === 'wiki'));
    if (!parts.length) return '분류 없음';
    return full ? parts.join(' › ') : parts[parts.length - 1];
  }

  function collectionEntries(rows = wikiRows()) {
    const docs = Array.isArray(rows) ? rows : [];
    const paths = new Set();
    (Array.isArray(tree.folders?.()) ? tree.folders() : [])
      .filter((folder) => String(folder?.layer || 'wiki') === 'wiki')
      .forEach((folder) => {
        const path = String(folder?.path || '').replace(/\/+$/g, '');
        if (path && path !== 'wiki') paths.add(path);
      });
    docs.forEach((doc) => {
      const parts = wikiPathParts(doc?.path);
      for (let index = 2; index < parts.length; index += 1) {
        paths.add(parts.slice(0, index).join('/'));
      }
    });
    return [...paths]
      .map((path) => ({
        path,
        depth: Math.max(0, wikiPathParts(path).length - 2),
        label: collectionLabel(path),
        count: docs.filter((doc) => String(doc?.path || '').startsWith(`${path}/`)).length
      }))
      .filter((row) => row.count > 0)
      .sort((left, right) => left.path.localeCompare(right.path, 'ko'));
  }

  function catalogRows(rows) {
    const source = Array.isArray(rows) ? [...rows] : [];
    const navKey = String(state.knowledgeNavKey || 'all');
    if (navKey === 'favorites') {
      const favorites = new Set(Array.isArray(state.wikiFavoritePaths) ? state.wikiFavoritePaths : []);
      return source.filter((row) => favorites.has(String(row?.path || '')));
    }
    if (navKey === 'recent') {
      const recent = Array.isArray(state.wikiRecentPaths) ? state.wikiRecentPaths : [];
      const order = new Map(recent.map((path, index) => [String(path), index]));
      return source.filter((row) => order.has(String(row?.path || '')))
        .sort((left, right) => Number(order.get(String(left?.path || ''))) - Number(order.get(String(right?.path || ''))));
    }
    if (navKey === 'collection') {
      const prefix = String(state.knowledgeActiveCollectionPath || '').replace(/\/+$/g, '');
      return prefix ? source.filter((row) => String(row?.path || '').startsWith(`${prefix}/`)) : source;
    }
    if (navKey === 'trash') return [];
    return source;
  }

  function navTitle() {
    const navKey = String(state.knowledgeNavKey || 'all');
    if (navKey === 'favorites') return '즐겨찾기';
    if (navKey === 'recent') return '최근 열람';
    if (navKey === 'collection') return collectionLabel(state.knowledgeActiveCollectionPath, true);
    if (navKey === 'trash') return '휴지통';
    return '전체 지식';
  }

  function navButton(key, label, count, icon) {
    const active = String(state.knowledgeNavKey || 'all') === key;
    return `
      <button type="button" class="knowledge-library-nav-item${active ? ' active' : ''}" data-knowledge-nav="${escAttr(key)}" aria-current="${active ? 'page' : 'false'}">
        <span class="wiki-ui-icon" aria-hidden="true">${icon}</span>
        <span>${esc(label)}</span>
        <span class="knowledge-library-nav-count">${esc(formatNumber(count))}</span>
      </button>
    `;
  }

  function renderNavigation() {
    const rows = wikiRows();
    const favoriteSet = new Set(Array.isArray(state.wikiFavoritePaths) ? state.wikiFavoritePaths : []);
    const recentSet = new Set(Array.isArray(state.wikiRecentPaths) ? state.wikiRecentPaths : []);
    const collections = collectionEntries(rows);
    const sourceActive = state.knowledgeTab === 'raw' || state.knowledgeNavKey === 'source';
    return `
      <div class="knowledge-library-navigation">
        <header class="knowledge-library-navigation-head">
          <strong>지식 탐색</strong>
        </header>
        <nav class="knowledge-library-primary-nav" aria-label="Knowledge Base 탐색">
          ${navButton('all', '전체 지식', rows.length, '&#xE8A5;')}
          ${navButton('favorites', '즐겨찾기', rows.filter((row) => favoriteSet.has(String(row.path || ''))).length, '&#xE734;')}
          ${navButton('recent', '최근 열람', rows.filter((row) => recentSet.has(String(row.path || ''))).length, '&#xE823;')}
        </nav>
        <section class="knowledge-library-collections" aria-label="컬렉션">
          <div class="knowledge-library-section-head">
            <span>컬렉션</span>
            <button type="button" class="knowledge-icon-button" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki" aria-label="컬렉션 추가">+</button>
          </div>
          <div class="knowledge-library-collection-list">
            ${collections.map((collection) => {
              const active = state.knowledgeNavKey === 'collection' && state.knowledgeActiveCollectionPath === collection.path;
              return `
                <button type="button" class="knowledge-collection-nav-item${active ? ' active' : ''}" style="--collection-depth:${collection.depth}" data-knowledge-collection="${escAttr(collection.path)}" aria-current="${active ? 'page' : 'false'}">
                  <span class="wiki-ui-icon" aria-hidden="true">&#xE8B7;</span>
                  <span title="${escAttr(collectionLabel(collection.path, true))}">${esc(collection.label)}</span>
                  <span>${esc(formatNumber(collection.count))}</span>
                </button>
              `;
            }).join('') || '<p class="knowledge-library-nav-empty">아직 컬렉션이 없습니다.</p>'}
          </div>
        </section>
        <nav class="knowledge-library-secondary-nav" aria-label="보조 지식 영역">
          <button type="button" class="knowledge-library-nav-item${sourceActive ? ' active' : ''}" data-knowledge-open-sources aria-current="${sourceActive ? 'page' : 'false'}">
            <span class="wiki-ui-icon" aria-hidden="true">&#xE7C3;</span>
            <span>Source</span>
            <span class="knowledge-library-nav-count">${esc(formatNumber(editor.statCount?.('byLayer', 'raw') || 0))}</span>
          </button>
          ${navButton('trash', '휴지통', 0, '&#xE74D;')}
        </nav>
      </div>
    `;
  }

  function formatUpdated(value) {
    const parsed = Date.parse(String(value || ''));
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
    const label = safeDateLabel?.(value);
    return label && label !== '-' ? label : '—';
  }

  function freshnessMeta(row) {
    const status = String(editor.docFreshnessStatus?.(row) || row?.freshness_status || 'current');
    if (status === 'needs_refresh') return { label: '갱신 필요', tone: 'warning' };
    if (status === 'conflict') return { label: '충돌', tone: 'danger' };
    return { label: '최신', tone: 'good' };
  }

  function renderCatalogRow(row, index) {
    const path = String(row?.path || '');
    const title = String(row?.title || path || '제목 없음');
    const summary = String(row?.summary || '').replace(/\s+/g, ' ').trim() || '요약이 없습니다.';
    const sourceCount = Number(row?.source_link_count || row?.linked_raw_paths?.length || 0);
    const freshness = freshnessMeta(row);
    const favorite = library.isFavorite?.(path) || false;
    const active = index === Number(state.wikiSearchActiveIndex);
    return `
      <tr id="wikiSearchResult-${index}" class="knowledge-catalog-row${active ? ' active' : ''}" data-wiki-catalog-open="${escAttr(path)}" data-wiki-search-result="${escAttr(path)}" tabindex="0" aria-selected="${active ? 'true' : 'false'}" aria-label="${escAttr(`${title} 열기`)}">
        <td class="knowledge-catalog-title-cell">
          <button type="button" class="knowledge-favorite-button${favorite ? ' active' : ''}" data-wiki-toggle-favorite="${escAttr(path)}" aria-label="${escAttr(favorite ? `${title} 즐겨찾기 해제` : `${title} 즐겨찾기 추가`)}" aria-pressed="${favorite ? 'true' : 'false'}">${favorite ? '&#xE735;' : '&#xE734;'}</button>
          <span class="wiki-ui-icon knowledge-catalog-doc-icon" aria-hidden="true">&#xE8A5;</span>
          <span class="knowledge-catalog-title-copy"><strong>${esc(title)}</strong><span>${esc(summary)}</span></span>
        </td>
        <td class="knowledge-catalog-collection-cell"><span class="wiki-ui-icon" aria-hidden="true">&#xE8B7;</span><span>${esc(collectionLabel(collectionPathForDoc(row), true))}</span></td>
        <td class="knowledge-catalog-source-cell"><span>${sourceCount ? `연결 Source ${esc(formatNumber(sourceCount))}` : '내 Wiki'}</span><small class="${escAttr(freshness.tone)}"><i aria-hidden="true"></i>${esc(freshness.label)}</small></td>
        <td class="knowledge-catalog-updated-cell"><time>${esc(formatUpdated(row?.updated_at))}</time></td>
      </tr>
    `;
  }

  function renderCatalog(rows) {
    const visibleRows = catalogRows(rows);
    const loading = Boolean(state.wikiLibraryLoading && !rows.length);
    const filterActive = Boolean(
      String(state.wikiDocSearch || '').trim()
      || String(state.wikiCategoryFilter || 'all') !== 'all'
      || String(state.wikiSourceFilter || 'all') !== 'all'
      || String(state.wikiSortMode || 'sidebar') !== 'sidebar'
      || String(state.wikiTagFilter || '').trim()
    );
    return `
      <section class="knowledge-catalog" aria-labelledby="knowledgeCatalogTitle">
        <header class="knowledge-catalog-head">
          <div>
            <h2 id="knowledgeCatalogTitle" tabindex="-1">${esc(navTitle())}</h2>
            <p>${esc(formatNumber(visibleRows.length))}개의 Wiki${filterActive ? ' · 필터 적용 중' : ''}</p>
          </div>
          <div class="knowledge-catalog-filters" aria-label="카탈로그 필터">
            <label><span class="sr-only">카테고리</span><select id="wikiCategoryFilter">${tree.renderCategoryOptions?.(state.wikiCategoryFilter, { includeAll: true }) || ''}</select></label>
            <label><span class="sr-only">Source 연결</span><select id="wikiSourceFilter"><option value="all" ${state.wikiSourceFilter === 'all' ? 'selected' : ''}>모든 Source 상태</option><option value="linked" ${state.wikiSourceFilter === 'linked' ? 'selected' : ''}>Source 연결됨</option><option value="unlinked" ${state.wikiSourceFilter === 'unlinked' ? 'selected' : ''}>Source 없음</option></select></label>
            <label><span class="sr-only">정렬</span><select id="wikiSortMode"><option value="sidebar" ${state.wikiSortMode === 'sidebar' ? 'selected' : ''}>컬렉션 순</option><option value="updated" ${state.wikiSortMode === 'updated' ? 'selected' : ''}>최근 업데이트</option><option value="title" ${state.wikiSortMode === 'title' ? 'selected' : ''}>제목</option><option value="source" ${state.wikiSortMode === 'source' ? 'selected' : ''}>Source 수</option></select></label>
          </div>
        </header>
        <div class="knowledge-catalog-scroll" tabindex="-1">
          ${loading ? `<div class="knowledge-catalog-skeleton" aria-busy="true" aria-label="지식 목록 불러오는 중">${Array.from({ length: 8 }, () => '<span></span>').join('')}</div>` : ''}
          ${!loading && visibleRows.length ? `
            <table id="knowledgeCatalogTable" class="knowledge-catalog-table">
              <thead><tr><th>제목 및 요약</th><th>컬렉션</th><th>출처 / 최신성</th><th>업데이트</th></tr></thead>
              <tbody>${visibleRows.map(renderCatalogRow).join('')}</tbody>
            </table>
          ` : ''}
          ${!loading && !visibleRows.length ? `
            <div class="knowledge-catalog-empty" role="status">
              <span class="wiki-ui-icon" aria-hidden="true">&#xE8A5;</span>
              <strong>${state.knowledgeNavKey === 'trash' ? '휴지통이 비어 있습니다.' : '조건에 맞는 Wiki가 없습니다.'}</strong>
              <p>${state.knowledgeNavKey === 'favorites' ? '자주 읽는 Wiki에 별표를 표시해 보세요.' : '검색어나 필터를 바꾸거나 새 지식을 추가하세요.'}</p>
              ${filterActive ? '<button type="button" class="secondary" data-knowledge-clear-filters>필터 초기화</button>' : ''}
            </div>
          ` : ''}
        </div>
      </section>
    `;
  }

  function renderAskBlock(scopeLabel = 'Knowledge Base 전체') {
    return `
      <section class="knowledge-utility-section knowledge-ask-section">
        <header><strong>이 지식에 질문하기</strong><span>${esc(scopeLabel)}</span></header>
        <label class="knowledge-query-field">
          <span class="sr-only">질문</span>
          <textarea data-knowledge-query-draft rows="2" placeholder="무엇이든 물어보세요…">${esc(state.knowledgeQueryDraft || '')}</textarea>
        </label>
        <div class="knowledge-handoff-actions">
          <button type="button" class="knowledge-handoff-button" data-knowledge-handoff="chat"><span class="wiki-ui-icon" aria-hidden="true">&#xE8BD;</span><span>Chat으로 질문</span><span aria-hidden="true">→</span></button>
          <button type="button" class="knowledge-handoff-button" data-knowledge-handoff="agentic"><span class="wiki-ui-icon" aria-hidden="true">&#xE945;</span><span>Agentic 조사 시작</span><span aria-hidden="true">→</span></button>
        </div>
      </section>
    `;
  }

  function renderCatalogUtility() {
    const rows = wikiRows();
    const recent = (Array.isArray(state.wikiRecentPaths) ? state.wikiRecentPaths : [])
      .map((path) => rows.find((row) => String(row?.path || '') === String(path)))
      .filter(Boolean)
      .slice(0, 5);
    const collections = collectionEntries(rows)
      .filter((row) => row.depth === 0)
      .sort((left, right) => right.count - left.count)
      .slice(0, 5);
    return `
      <div class="knowledge-utility-content knowledge-catalog-utility">
        ${renderAskBlock(state.knowledgeNavKey === 'collection' ? collectionLabel(state.knowledgeActiveCollectionPath, true) : navTitle())}
        <section class="knowledge-utility-section">
          <header><strong>최근 열람</strong></header>
          <div class="knowledge-utility-link-list">
            ${recent.map((row) => `<button type="button" data-wiki-catalog-open="${escAttr(row.path)}"><span class="wiki-ui-icon" aria-hidden="true">&#xE8A5;</span><span><strong>${esc(row.title || row.path)}</strong><small>${esc(formatUpdated(row.updated_at))}</small></span></button>`).join('') || '<p class="knowledge-utility-empty">아직 열람한 Wiki가 없습니다.</p>'}
          </div>
        </section>
        <section class="knowledge-utility-section">
          <header><strong>관련 컬렉션</strong></header>
          <div class="knowledge-utility-link-list">
            ${collections.map((row) => `<button type="button" data-knowledge-collection="${escAttr(row.path)}"><span class="wiki-ui-icon" aria-hidden="true">&#xE8B7;</span><span><strong>${esc(row.label)}</strong><small>${esc(formatNumber(row.count))} Wiki</small></span></button>`).join('') || '<p class="knowledge-utility-empty">컬렉션이 없습니다.</p>'}
          </div>
        </section>
      </div>
    `;
  }

  return {
    rows: catalogRows,
    navigation: renderNavigation,
    catalog: renderCatalog,
    catalogUtility: renderCatalogUtility,
    askBlock: renderAskBlock,
    collectionLabel,
    collectionPathForDoc
  };
}

module.exports = { createKnowledgeCatalog };
