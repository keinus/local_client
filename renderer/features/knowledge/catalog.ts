const { KNOWLEDGE_CATALOG_COLUMNS } = require('./library');
const { renderKnowledgeIcon: icon } = require('./icons');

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
    if (!parts.length) return '기본 컬렉션';
    return full ? parts.join(' › ') : parts[parts.length - 1];
  }

  function collectionExpanded(path) {
    return !(state.knowledgeCollapsedCollections || []).includes(path)
      && (path === 'wiki' || state.wikiTreeCollapsedPaths?.[path] === false);
  }

  function collectionEntries(rows = wikiRows()) {
    const docs = Array.isArray(rows) ? rows : [];
    const paths = new Set();
    (Array.isArray(tree.folders?.()) ? tree.folders() : [])
      .filter((folder) => String(folder?.layer || 'wiki') === 'wiki')
      .forEach((folder) => {
        const path = String(folder?.path || '').replace(/\/+$/g, '');
        if (!path.startsWith('wiki/')) return;
        const parts = wikiPathParts(path);
        for (let index = 2; index <= parts.length; index += 1) paths.add(parts.slice(0, index).join('/'));
      });
    docs.forEach((doc) => {
      const parts = wikiPathParts(doc?.path);
      for (let index = 2; index < parts.length; index += 1) {
        paths.add(parts.slice(0, index).join('/'));
      }
    });
    const folderRows = new Map((tree.folders?.() || []).map((folder) => [folder.path, folder]));
    const folderOrder = new Map((tree.folders?.() || []).map((folder) => [folder.path, Number(folder.sort_order || 0)]));
    const entries = [...paths]
      .map((path) => ({
        path,
        depth: Math.max(0, wikiPathParts(path).length - 2),
        label: collectionLabel(path),
        count: Number(tree.treeChildrenForPath?.('wiki', path)?.descendant_doc_count
          ?? folderRows.get(path)?.child_doc_count ?? docs.filter((doc) => String(doc?.path || '').startsWith(`${path}/`)).length)
      }))
      .sort((left, right) => Number(folderOrder.get(left.path) || 0) - Number(folderOrder.get(right.path) || 0) || left.path.localeCompare(right.path, 'ko'));
    const children = new Map();
    entries.forEach((entry) => {
      const parent = collectionPathForDoc(entry);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(entry);
    });
    const ordered = [];
    const visit = (parent) => (children.get(parent) || []).forEach((entry) => {
      const cached = tree.treeChildrenForPath?.('wiki', entry.path);
      ordered.push({ ...entry, hasChildren: cached?.loaded ? Boolean(cached.folders?.length) : true });
      visit(entry.path);
    });
    visit('wiki');
    return [{ path: 'wiki', depth: 0, label: collectionLabel('wiki'),
      count: Number(tree.treeChildrenForPath?.('wiki', 'wiki')?.direct_doc_count
        ?? docs.filter((doc) => collectionPathForDoc(doc) === 'wiki').length), hasChildren: false }, ...ordered];
  }

  function documentSiblings(path) {
    const parent = collectionPathForDoc({ path });
    return wikiRows().filter((row) => collectionPathForDoc(row) === parent)
      .sort((left, right) => Number(left.sort_order || 0) - Number(right.sort_order || 0) || left.path.localeCompare(right.path, 'ko'));
  }

  function organizerRows(draft = state.knowledgeOrganizer) {
    if (!draft) return [];
    return draft.kind === 'collection'
      ? collectionEntries().filter((row) => draft.path !== 'wiki' && row.path !== 'wiki' && collectionPathForDoc(row) === collectionPathForDoc(draft))
      : documentSiblings(draft.path);
  }

  function renderOrganizer() {
    const draft = state.knowledgeOrganizer;
    if (!draft) return '';
    const collection = draft.kind === 'collection';
    const defaultCollection = collection && draft.path === 'wiki';
    const emptyDefaultCollection = defaultCollection && !wikiRows().some((doc) => collectionPathForDoc(doc) === 'wiki');
    const label = collection ? collectionLabel(draft.path) : String(tree.docByPath?.(draft.path)?.title || wikiPathParts(draft.path).pop());
    const siblings = organizerRows(draft);
    const index = siblings.findIndex((row) => row.path === draft.path);
    const targets = [{ path: 'wiki', label: collection && !defaultCollection ? '최상위 컬렉션' : collectionLabel('wiki') }, ...collectionEntries()
      .filter((row) => row.path !== 'wiki' && (!collection || defaultCollection || (row.path !== draft.path && !row.path.startsWith(`${draft.path}/`))))
      .map((row) => ({ path: row.path, label: collectionLabel(row.path, true) }))];
    return `
      <dialog class="knowledge-organizer" aria-labelledby="knowledgeOrganizerTitle" data-knowledge-organizer-dialog>
        <header><div><h2 id="knowledgeOrganizerTitle">${collection ? '컬렉션 관리' : 'Wiki 위치 이동'}</h2><p>${esc(label)}</p></div><button type="button" class="knowledge-icon-button" data-knowledge-organizer-close aria-label="닫기">×</button></header>
        <fieldset ${draft.busy ? 'disabled' : ''}>
          <legend>${defaultCollection ? '기본 컬렉션의 문서 관리' : '현재 컬렉션 안에서 순서 변경'}</legend>
          ${defaultCollection ? '' : `
          <div class="knowledge-organizer-order">
            <button type="button" class="secondary" data-knowledge-organizer-reorder="-1" ${index <= 0 ? 'disabled' : ''}>↑ 위로</button>
            <button type="button" class="secondary" data-knowledge-organizer-reorder="1" ${index < 0 || index >= siblings.length - 1 ? 'disabled' : ''}>↓ 아래로</button>
            <span>${esc(formatNumber(index + 1))} / ${esc(formatNumber(siblings.length))}</span>
          </div>`}
          <label class="field"><span>${collection && !defaultCollection ? '상위 컬렉션' : '대상 컬렉션'}</span><select data-knowledge-organizer-target>${targets.map((row) => `<option value="${escAttr(row.path)}" ${draft.targetParentPath === row.path ? 'selected' : ''}>${esc(row.label)}</option>`).join('')}</select></label>
          <p class="knowledge-organizer-hint">${defaultCollection ? '기본 컬렉션에 있는 Wiki만 이동하거나 삭제합니다. 기본 컬렉션은 비워도 유지됩니다.' : collection ? '하위 컬렉션과 Wiki도 함께 이동합니다.' : 'Wiki의 본문과 연결을 유지한 채 이동합니다. 순서 변경은 컬렉션 순 정렬에 반영됩니다.'}</p>
          <p class="knowledge-organizer-feedback" role="status">${esc(draft.message || '')}</p>
          <footer>${collection ? `<button type="button" class="danger" data-knowledge-organizer-delete ${emptyDefaultCollection ? 'disabled' : ''}>${defaultCollection ? '문서 전체 삭제' : '컬렉션 삭제'}</button>` : ''}<button type="button" class="secondary" data-knowledge-organizer-close>닫기</button><button type="button" data-knowledge-organizer-move ${emptyDefaultCollection || draft.targetParentPath === collectionPathForDoc(draft) ? 'disabled' : ''}>${defaultCollection ? '문서 전체 이동' : '이동'}</button></footer>
        </fieldset>
      </dialog>`;
  }

  function catalogRows(rows) {
    let source = Array.isArray(rows) ? [...rows] : [];
    const navKey = String(state.knowledgeNavKey || 'all');
    if (navKey === 'favorites') {
      const favorites = new Set(Array.isArray(state.wikiFavoritePaths) ? state.wikiFavoritePaths : []);
      source = source.filter((row) => favorites.has(String(row?.path || '')));
    } else if (navKey === 'recent') {
      const recent = new Set(state.wikiRecentPaths || []);
      source = source.filter((row) => recent.has(row.path));
    } else if (navKey === 'collection') {
      const prefix = String(state.knowledgeActiveCollectionPath || '').replace(/\/+$/g, '');
      if (prefix) source = source.filter((row) => String(row?.layer || '') === 'wiki' && collectionPathForDoc(row) === prefix);
    } else if (navKey === 'trash') return [];

    const column = KNOWLEDGE_CATALOG_COLUMNS.find((item) => item.id === state.wikiSortMode);
    if (column) {
      const direction = state.knowledgeCatalogSortDirection || column.direction;
      const multiplier = direction === 'desc' ? -1 : 1;
      const compareText = (left, right) => String(left || '').localeCompare(String(right || ''), 'ko', { numeric: true, sensitivity: 'base' });
      source.sort((left, right) => {
        let result = 0;
        if (column.id === 'title') result = compareText(left.title || left.path, right.title || right.path);
        if (column.id === 'collection') result = compareText(collectionLabel(collectionPathForDoc(left), true), collectionLabel(collectionPathForDoc(right), true));
        if (column.id === 'source') result = sourceCountFor(left) - sourceCountFor(right);
        if (column.id === 'updated') {
          const leftTime = Date.parse(String(left.updated_at || ''));
          const rightTime = Date.parse(String(right.updated_at || ''));
          if (Number.isFinite(leftTime) !== Number.isFinite(rightTime)) return Number.isFinite(leftTime) ? -1 : 1;
          result = Number.isFinite(leftTime) ? leftTime - rightTime : 0;
        }
        return result * multiplier || compareText(left.path, right.path);
      });
    } else if (navKey === 'recent') {
      const order = new Map((state.wikiRecentPaths || []).map((path, index) => [path, index]));
      source.sort((left, right) => Number(order.get(left.path)) - Number(order.get(right.path)));
    } else {
      const order = new Map(collectionEntries().map((row, index) => [row.path, index]));
      source.sort((left, right) => Number(order.get(collectionPathForDoc(left)) ?? -1) - Number(order.get(collectionPathForDoc(right)) ?? -1)
        || Number(left.sort_order || 0) - Number(right.sort_order || 0) || left.path.localeCompare(right.path, 'ko'));
    }
    return source;
  }

  function sourceCountFor(row) {
    const count = Number(row?.source_link_count ?? row?.linked_raw_paths?.length ?? 0);
    return Number.isFinite(count) ? Math.max(0, count) : 0;
  }

  function navTitle() {
    const navKey = String(state.knowledgeNavKey || 'all');
    if (navKey === 'favorites') return '즐겨찾기';
    if (navKey === 'recent') return '최근 열람';
    if (navKey === 'collection') return collectionLabel(state.knowledgeActiveCollectionPath, true);
    if (navKey === 'trash') return '휴지통';
    return '전체 지식';
  }

  function navButton(key, label, count, iconName) {
    const active = String(state.knowledgeNavKey || 'all') === key;
    return `
      <button type="button" class="knowledge-library-nav-item${active ? ' active' : ''}" data-knowledge-nav="${escAttr(key)}" aria-current="${active ? 'page' : 'false'}">
        ${icon(iconName)}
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
    const collapsed = new Set(state.knowledgeCollapsedCollections || []);
    const sourceActive = state.knowledgeTab === 'raw' || state.knowledgeNavKey === 'source';
    return `
      <div class="knowledge-library-navigation">
        <header class="knowledge-library-navigation-head">
          <strong>지식 탐색</strong>
        </header>
        <nav class="knowledge-library-primary-nav" aria-label="Knowledge Base 탐색">
          ${navButton('all', '전체 지식', editor.statCount?.('byLayer', 'wiki') ?? rows.length, 'library')}
          ${navButton('favorites', '즐겨찾기', favoriteSet.size, 'star')}
          ${navButton('recent', '최근 열람', recentSet.size, 'clock-3')}
        </nav>
        <section class="knowledge-library-collections" aria-label="컬렉션">
          <div class="knowledge-library-section-head">
            <button type="button" class="knowledge-collections-toggle" data-knowledge-toggle-collection="wiki" aria-expanded="${!collapsed.has('wiki')}" aria-controls="knowledgeCollectionList">${icon(collapsed.has('wiki') ? 'chevron-right' : 'chevron-down')} 컬렉션</button>
            <button type="button" class="knowledge-icon-button" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki" aria-label="컬렉션 추가">${icon('plus')}</button>
          </div>
          <div id="knowledgeCollectionList" class="knowledge-library-collection-list" ${collapsed.has('wiki') ? 'hidden' : ''}>
            ${collections.filter((collection) => !wikiPathParts(collection.path).slice(2).some((_part, index) => !collectionExpanded(wikiPathParts(collection.path).slice(0, index + 2).join('/')))).map((collection) => {
              const active = state.knowledgeNavKey === 'collection' && state.knowledgeActiveCollectionPath === collection.path;
              const expanded = collectionExpanded(collection.path);
              return `
                <div class="knowledge-collection-row" style="--collection-depth:${collection.depth}" data-knowledge-collection-row="${escAttr(collection.path)}">
                ${collection.hasChildren ? `<button type="button" class="knowledge-collection-toggle" data-knowledge-toggle-collection="${escAttr(collection.path)}" aria-expanded="${expanded}" aria-label="${escAttr(`${collection.label} ${expanded ? '접기' : '펼치기'}`)}">${icon(expanded ? 'chevron-down' : 'chevron-right')}</button>` : '<span class="knowledge-collection-toggle-spacer"></span>'}
                <button type="button" class="knowledge-collection-nav-item${active ? ' active' : ''}" data-knowledge-collection="${escAttr(collection.path)}" aria-current="${active ? 'page' : 'false'}">
                  ${icon(expanded ? 'folder-open' : 'folder')}
                  <span title="${escAttr(collectionLabel(collection.path, true))}">${esc(collection.label)}</span>
                  <span>${esc(formatNumber(collection.count))}</span>
                </button>
                <button type="button" class="knowledge-icon-button knowledge-organize-button" data-knowledge-organize="${escAttr(collection.path)}" data-knowledge-organize-kind="collection" aria-label="${escAttr(`${collection.label} 컬렉션 관리`)}" title="컬렉션 관리 · 이동 및 삭제">${icon('ellipsis')}</button>
                </div>
              `;
            }).join('') || '<p class="knowledge-library-nav-empty">아직 컬렉션이 없습니다.</p>'}
          </div>
          ${tree.renderFolderDraftPanel?.('wiki') || ''}
          ${tree.renderFolderMovePanel?.('wiki') || ''}
        </section>
        <nav class="knowledge-library-secondary-nav" aria-label="보조 지식 영역">
          <button type="button" class="knowledge-library-nav-item${sourceActive ? ' active' : ''}" data-knowledge-open-sources aria-current="${sourceActive ? 'page' : 'false'}">
            ${icon('file-text')}
            <span>Source</span>
            <span class="knowledge-library-nav-count">${esc(formatNumber(editor.statCount?.('byLayer', 'raw') || 0))}</span>
          </button>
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
    const sourceCount = sourceCountFor(row);
    const freshness = freshnessMeta(row);
    const favorite = library.isFavorite?.(path) || false;
    const active = index === Number(state.wikiSearchActiveIndex);
    return `
      <tr id="wikiSearchResult-${index}" class="knowledge-catalog-row${active ? ' active' : ''}" data-wiki-catalog-open="${escAttr(path)}" data-wiki-search-result="${escAttr(path)}" tabindex="0" aria-selected="${active ? 'true' : 'false'}" aria-label="${escAttr(`${title} 열기`)}">
        <td class="knowledge-catalog-title-cell"><div class="knowledge-catalog-title-content">
          <button type="button" class="knowledge-favorite-button${favorite ? ' active' : ''}" data-wiki-toggle-favorite="${escAttr(path)}" aria-label="${escAttr(favorite ? `${title} 즐겨찾기 해제` : `${title} 즐겨찾기 추가`)}" aria-pressed="${favorite ? 'true' : 'false'}">${icon('star')}</button>
          ${icon('file-text', 'knowledge-catalog-doc-icon')}
          <span class="knowledge-catalog-title-copy"><strong title="${escAttr(title)}">${esc(title)}</strong><span title="${escAttr(summary)}">${esc(summary)}</span><small class="knowledge-catalog-row-meta">${esc(collectionLabel(collectionPathForDoc(row)))} · ${esc(freshness.label)} · ${esc(formatUpdated(row?.updated_at))}</small></span>
        </div></td>
        <td class="knowledge-catalog-collection-cell" title="${escAttr(collectionLabel(collectionPathForDoc(row), true))}">${icon('folder')}<span>${esc(collectionLabel(collectionPathForDoc(row)))}</span></td>
        <td class="knowledge-catalog-source-cell"><div class="knowledge-catalog-source-content"><span>${sourceCount ? `연결 Source ${esc(formatNumber(sourceCount))}` : '내 Wiki'}</span><small class="${escAttr(freshness.tone)}"><i aria-hidden="true"></i>${esc(freshness.label)}</small></div></td>
        <td class="knowledge-catalog-updated-cell"><time>${esc(formatUpdated(row?.updated_at))}</time><button type="button" class="knowledge-icon-button knowledge-organize-button" data-knowledge-organize="${escAttr(path)}" data-knowledge-organize-kind="document" aria-label="${escAttr(`${title} Wiki 위치 이동`)}" title="Wiki 위치 이동">${icon('ellipsis')}</button></td>
      </tr>
    `;
  }

  function renderCatalog(rows) {
    const visibleRows = catalogRows(rows);
    const columns = library.catalogColumns?.() || KNOWLEDGE_CATALOG_COLUMNS;
    const totalWidth = columns.reduce((sum, column) => sum + column.width, 0);
    const customWidths = columns.some((column, index) => column.width !== KNOWLEDGE_CATALOG_COLUMNS[index].width);
    const sortColumn = columns.find((column) => column.id === state.wikiSortMode);
    const sortDirection = state.knowledgeCatalogSortDirection || sortColumn?.direction || 'asc';
    const cache = tree.filterCache?.('wiki');
    const loading = Boolean((state.wikiLibraryLoading || tree.filterLoading?.('wiki')) && !rows.length);
    const error = String(state.wikiFilterErrorByKey?.[tree.filterCacheKey?.('wiki')] || '');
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
            <p>${esc(formatNumber(visibleRows.length))}개의 Wiki${cache?.hasMore ? ' · 더 있음' : ''}${filterActive ? ' · 필터 적용 중' : ''}</p>
          </div>
          <div class="knowledge-catalog-filters" aria-label="카탈로그 필터">
            <label><span class="sr-only">카테고리</span><select id="wikiCategoryFilter">${tree.renderCategoryOptions?.(state.wikiCategoryFilter, { includeAll: true }) || ''}</select></label>
            <label><span class="sr-only">Source 연결</span><select id="wikiSourceFilter"><option value="all" ${state.wikiSourceFilter === 'all' ? 'selected' : ''}>모든 Source 상태</option><option value="linked" ${state.wikiSourceFilter === 'linked' ? 'selected' : ''}>Source 연결됨</option><option value="unlinked" ${state.wikiSourceFilter === 'unlinked' ? 'selected' : ''}>Source 없음</option></select></label>
            <label><span class="sr-only">정렬</span><select id="wikiSortMode"><option value="sidebar" ${!sortColumn ? 'selected' : ''}>컬렉션 순</option>${columns.map((column) => `<option value="${column.id}" ${sortColumn?.id === column.id ? 'selected' : ''}>${esc(column.sortLabel)}${sortColumn?.id === column.id ? (sortDirection === 'asc' ? ' ↑' : ' ↓') : ''}</option>`).join('')}</select></label>
          </div>
        </header>
        <div class="knowledge-catalog-scroll" tabindex="0" role="region" aria-label="Wiki 문서 목록">
          ${loading ? `<div class="knowledge-catalog-skeleton" aria-busy="true" aria-label="지식 목록 불러오는 중">${Array.from({ length: 8 }, () => '<span></span>').join('')}</div>` : ''}
          ${error ? '<p role="alert">문서 목록을 불러오지 못했습니다. <button type="button" class="secondary" data-wiki-refresh="all">다시 불러오기</button></p>' : ''}
          ${!loading && visibleRows.length ? `
            <table id="knowledgeCatalogTable" class="knowledge-catalog-table" data-catalog-sizing="${customWidths ? 'fixed' : 'fluid'}" aria-label="Wiki 문서" style="width:${customWidths ? `${totalWidth}px` : '100%'}">
              <colgroup>${columns.map((column) => `<col data-knowledge-catalog-column="${column.id}" style="width:${customWidths ? `${column.width}px` : `${column.width / totalWidth * 100}%`}">`).join('')}</colgroup>
              <thead><tr>${columns.map((column) => {
                const active = sortColumn?.id === column.id;
                const nextDirection = active ? (sortDirection === 'asc' ? 'desc' : 'asc') : column.direction;
                return `<th scope="col" aria-sort="${active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="knowledge-catalog-sort" data-knowledge-catalog-sort="${column.id}" aria-label="${escAttr(`${column.sortLabel} ${nextDirection === 'asc' ? '오름차순' : '내림차순'} 정렬`)}" title="${escAttr(`${column.sortLabel} 기준 정렬`)}"><span>${esc(column.label)}</span>${icon(active ? (sortDirection === 'asc' ? 'arrow-up' : 'arrow-down') : 'arrow-up-down', 'knowledge-catalog-sort-icon')}</button><button type="button" class="knowledge-catalog-column-resizer" data-knowledge-catalog-resize="${column.id}" role="separator" aria-orientation="vertical" aria-label="${escAttr(`${column.label} 컬럼 너비 조절`)}" aria-controls="knowledgeCatalogTable" aria-valuemin="${column.min}" aria-valuemax="${column.max}" aria-valuenow="${column.width}" aria-valuetext="${column.width}픽셀" title="드래그 또는 방향키로 컬럼 너비 조절 · 더블클릭으로 초기화"></button></th>`;
              }).join('')}</tr></thead>
              <tbody>${visibleRows.map(renderCatalogRow).join('')}</tbody>
            </table>
          ` : ''}
          ${cache?.hasMore ? `<button type="button" class="secondary" data-wiki-filter-load-more="wiki" ${tree.filterLoading?.('wiki') ? 'disabled' : ''}>문서 더 보기</button>` : ''}
          ${!loading && !error && !visibleRows.length ? `
            <div class="knowledge-catalog-empty" role="status">
              ${icon('file-text')}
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
          <button type="button" class="knowledge-handoff-button" data-knowledge-handoff="chat">${icon('message-circle')}<span>Chat으로 질문</span><span aria-hidden="true">→</span></button>
          <button type="button" class="knowledge-handoff-button" data-knowledge-handoff="agentic">${icon('zap')}<span>Agentic 조사 시작</span><span aria-hidden="true">→</span></button>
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
            ${recent.map((row) => `<button type="button" data-wiki-catalog-open="${escAttr(row.path)}">${icon('file-text')}<span><strong>${esc(row.title || row.path)}</strong><small>${esc(formatUpdated(row.updated_at))}</small></span></button>`).join('') || '<p class="knowledge-utility-empty">아직 열람한 Wiki가 없습니다.</p>'}
          </div>
        </section>
        <section class="knowledge-utility-section">
          <header><strong>관련 컬렉션</strong></header>
          <div class="knowledge-utility-link-list">
            ${collections.map((row) => `<button type="button" data-knowledge-collection="${escAttr(row.path)}">${icon('folder')}<span><strong>${esc(row.label)}</strong><small>${esc(formatNumber(row.count))} Wiki</small></span></button>`).join('') || '<p class="knowledge-utility-empty">컬렉션이 없습니다.</p>'}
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
    collectionPathForDoc,
    collections: collectionEntries,
    documentSiblings,
    organizerRows,
    organizer: renderOrganizer
  };
}

module.exports = { createKnowledgeCatalog };
