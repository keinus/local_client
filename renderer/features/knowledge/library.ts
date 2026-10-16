const LAST_WIKI_PATH_KEY = 'knowledge.lastWikiPath';
const LAST_SOURCE_PATH_KEY = 'knowledge.lastSourcePath';
const READER_SCROLL_KEY = 'knowledge.wikiReaderScrollByPath';
const FAVORITE_PATHS_KEY = 'knowledge.wikiFavoritePaths';
const RECENT_PATHS_KEY = 'knowledge.wikiRecentPaths';
const COLLECTION_COLLAPSED_KEY = 'knowledge.collectionCollapsedPaths';
const CATALOG_COLUMN_WIDTHS_KEY = 'knowledge.catalogColumnWidths';
const CATALOG_SORT_KEY = 'knowledge.catalogSort';
const KNOWLEDGE_CATALOG_COLUMNS = [
  { id: 'title', label: '제목 및 요약', sortLabel: '제목', width: 340, min: 200, max: 2400, direction: 'asc' },
  { id: 'collection', label: '컬렉션', sortLabel: '컬렉션', width: 180, min: 110, max: 1600, direction: 'asc' },
  { id: 'updated', label: '업데이트', sortLabel: '업데이트', width: 160, min: 140, max: 1200, direction: 'desc' }
];
const READER_SCROLL_LIMIT = 20;
const RECENT_PATH_LIMIT = 20;

function createKnowledgeLibrary(dependencies: any = {}) {
  const { state = {}, storage = null } = dependencies;

  function preferenceStorage() {
    if (storage) return storage;
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }

  function readJson(key, fallback) {
    try {
      const value = preferenceStorage()?.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      preferenceStorage()?.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      // UI restoration is optional and must not block Knowledge.
    }
  }

  function hydrate() {
    // Retire navigation/filter preferences from the old Source workspace.
    state.knowledgeTab = 'wiki';
    if (state.knowledgeNavKey === 'source') state.knowledgeNavKey = 'all';
    state.wikiSourceFilter = 'all';
    if (state.wikiSortMode === 'source') state.wikiSortMode = 'sidebar';
    state.wikiLastPath = String(preferenceStorage()?.getItem(LAST_WIKI_PATH_KEY) || state.wikiLastPath || '');
    state.wikiLastSourcePath = String(preferenceStorage()?.getItem(LAST_SOURCE_PATH_KEY) || state.wikiLastSourcePath || '');
    state.wikiReaderScrollByPath = readJson(READER_SCROLL_KEY, state.wikiReaderScrollByPath || {});
    state.wikiFavoritePaths = normalizePaths(readJson(FAVORITE_PATHS_KEY, state.wikiFavoritePaths || []));
    state.wikiRecentPaths = normalizePaths(readJson(RECENT_PATHS_KEY, state.wikiRecentPaths || [])).slice(0, RECENT_PATH_LIMIT);
    state.knowledgeCollapsedCollections = normalizePaths(readJson(COLLECTION_COLLAPSED_KEY, []));
    state.knowledgeCatalogColumnWidths = readJson(CATALOG_COLUMN_WIDTHS_KEY, {});
    state.knowledgeCatalogColumnWidths = Object.fromEntries(catalogColumns().map((column) => [column.id, column.width]));
    const savedSort = readJson(CATALOG_SORT_KEY, null);
    if (savedSort && ['sidebar', ...KNOWLEDGE_CATALOG_COLUMNS.map((column) => column.id)].includes(savedSort.column)) {
      setCatalogSort(savedSort.column, savedSort.direction, { persist: false });
    }
    state.knowledgeSurface = ['catalog', 'reader', 'editor'].includes(String(state.knowledgeSurface || ''))
      ? state.knowledgeSurface
      : 'catalog';
    state.knowledgeNavKey = ['all', 'favorites', 'recent', 'collection', 'source'].includes(String(state.knowledgeNavKey || ''))
      ? state.knowledgeNavKey
      : 'all';
    state.knowledgeReaderContextTab = ['outline', 'related'].includes(String(state.knowledgeReaderContextTab || ''))
      ? state.knowledgeReaderContextTab
      : 'outline';
    state.wikiSearchActiveIndex = -1;
    return state;
  }

  function normalizePaths(value) {
    return [...new Set((Array.isArray(value) ? value : [])
      .map((path) => String(path || '').trim())
      .filter(Boolean))];
  }

  function catalogColumns() {
    return KNOWLEDGE_CATALOG_COLUMNS.map((column) => {
      const value = state.knowledgeCatalogColumnWidths?.[column.id];
      const width = typeof value === 'number' && Number.isFinite(value) ? value : column.width;
      return { ...column, width: Math.round(Math.min(column.max, Math.max(column.min, width))) };
    });
  }

  function setCatalogColumnWidth(id, value, options = {}) {
    const column = KNOWLEDGE_CATALOG_COLUMNS.find((item) => item.id === id);
    if (!column) return null;
    const width = Math.round(Math.min(column.max, Math.max(column.min, Number.isFinite(value) ? value : column.width)));
    state.knowledgeCatalogColumnWidths = { ...state.knowledgeCatalogColumnWidths, [id]: width };
    if (options.persist !== false) write(CATALOG_COLUMN_WIDTHS_KEY, state.knowledgeCatalogColumnWidths);
    return width;
  }

  function resetCatalogColumnWidth(id) {
    return setCatalogColumnWidth(id, KNOWLEDGE_CATALOG_COLUMNS.find((column) => column.id === id)?.width);
  }

  function catalogSort() {
    const column = KNOWLEDGE_CATALOG_COLUMNS.find((item) => item.id === state.wikiSortMode);
    return {
      column: column?.id || 'sidebar',
      direction: ['asc', 'desc'].includes(state.knowledgeCatalogSortDirection)
        ? state.knowledgeCatalogSortDirection : column?.direction || 'asc'
    };
  }

  function setCatalogSort(id, direction = '', options = {}) {
    const column = KNOWLEDGE_CATALOG_COLUMNS.find((item) => item.id === id);
    state.wikiSortMode = column?.id || 'sidebar';
    state.knowledgeCatalogSortDirection = ['asc', 'desc'].includes(direction) ? direction : column?.direction || 'asc';
    state.wikiSearchActiveIndex = -1;
    const sort = catalogSort();
    if (options.persist !== false) write(CATALOG_SORT_KEY, sort);
    return sort;
  }

  function preferredDocument(rows, layer = 'wiki') {
    const docs = (Array.isArray(rows) ? rows : []).filter((row) => row?.path && row.layer === layer);
    const rememberedPath = layer === 'raw' ? state.wikiLastSourcePath : state.wikiLastPath;
    const remembered = docs.find((row) => row.path === rememberedPath);
    if (remembered) return remembered;
    return [...docs].sort((left, right) => {
      const dateDelta = Date.parse(String(right.updated_at || '')) - Date.parse(String(left.updated_at || ''));
      return Number.isFinite(dateDelta) && dateDelta !== 0 ? dateDelta : String(left.path).localeCompare(String(right.path), 'ko');
    })[0] || null;
  }

  function rememberSelection(path, layer = 'wiki') {
    const value = String(path || '').trim();
    if (!value) return '';
    if (layer === 'raw') {
      state.wikiLastSourcePath = value;
      write(LAST_SOURCE_PATH_KEY, value);
    } else {
      state.wikiLastPath = value;
      write(LAST_WIKI_PATH_KEY, value);
    }
    return value;
  }

  function rememberReaderScroll(path, scrollTop) {
    const value = String(path || '').trim();
    if (!value) return 0;
    const next = { ...(state.wikiReaderScrollByPath || {}), [value]: Math.max(0, Math.round(Number(scrollTop || 0))) };
    const entries = Object.entries(next).slice(-READER_SCROLL_LIMIT);
    state.wikiReaderScrollByPath = Object.fromEntries(entries);
    write(READER_SCROLL_KEY, state.wikiReaderScrollByPath);
    return state.wikiReaderScrollByPath[value];
  }

  function readerScrollFor(path) {
    return Math.max(0, Number(state.wikiReaderScrollByPath?.[String(path || '')] || 0));
  }

  function isFavorite(path) {
    return normalizePaths(state.wikiFavoritePaths).includes(String(path || '').trim());
  }

  function toggleFavorite(path) {
    const value = String(path || '').trim();
    if (!value) return false;
    const paths = normalizePaths(state.wikiFavoritePaths);
    state.wikiFavoritePaths = paths.includes(value)
      ? paths.filter((item) => item !== value)
      : [value, ...paths];
    write(FAVORITE_PATHS_KEY, state.wikiFavoritePaths);
    return state.wikiFavoritePaths.includes(value);
  }

  function rememberRecent(path) {
    const value = String(path || '').trim();
    if (!value) return [];
    state.wikiRecentPaths = [value, ...normalizePaths(state.wikiRecentPaths).filter((item) => item !== value)]
      .slice(0, RECENT_PATH_LIMIT);
    write(RECENT_PATHS_KEY, state.wikiRecentPaths);
    return state.wikiRecentPaths;
  }

  function captureCatalogReturnState(options = {}) {
    const snapshot = {
      navKey: String(state.knowledgeNavKey || 'all'),
      collectionPath: String(state.knowledgeActiveCollectionPath || ''),
      query: String(state.wikiDocSearch || ''),
      queryDraft: String(state.wikiDocSearchDraft || ''),
      searchScope: String(state.wikiSearchScope || 'all'),
      category: String(state.wikiCategoryFilter || 'all'),
      sourceFilter: String(state.wikiSourceFilter || 'all'),
      sortMode: String(state.wikiSortMode || 'sidebar'),
      sortDirection: catalogSort().direction,
      scrollTop: Math.max(0, Math.round(Number(options.scrollTop ?? state.knowledgeCatalogScrollTop ?? 0))),
      scrollLeft: Math.max(0, Math.round(Number(options.scrollLeft ?? state.knowledgeCatalogScrollLeft ?? 0))),
      focusedPath: String(options.focusedPath || '')
    };
    state.knowledgeCatalogReturnState = snapshot;
    state.knowledgeCatalogScrollTop = snapshot.scrollTop;
    state.knowledgeCatalogScrollLeft = snapshot.scrollLeft;
    return snapshot;
  }

  function openReader(path, options = {}) {
    const value = String(path || '').trim();
    if (!value) return '';
    if (state.knowledgeSurface === 'catalog' || options.capture === true) {
      captureCatalogReturnState(options);
    }
    state.knowledgeSurface = 'reader';
    state.wikiSelectedPath = value;
    rememberSelection(value, 'wiki');
    rememberRecent(value);
    return value;
  }

  function returnToCatalog() {
    const snapshot = state.knowledgeCatalogReturnState && typeof state.knowledgeCatalogReturnState === 'object'
      ? state.knowledgeCatalogReturnState
      : null;
    if (snapshot) {
      state.knowledgeNavKey = String(snapshot.navKey || 'all');
      state.knowledgeActiveCollectionPath = String(snapshot.collectionPath || '');
      state.wikiDocSearch = String(snapshot.query || '');
      state.wikiDocSearchDraft = String(snapshot.queryDraft ?? snapshot.query ?? '');
      state.wikiSearchScope = String(snapshot.searchScope || 'all');
      state.wikiCategoryFilter = String(snapshot.category || 'all');
      state.wikiSourceFilter = String(snapshot.sourceFilter || 'all');
      state.wikiSortMode = String(snapshot.sortMode || 'sidebar');
      state.knowledgeCatalogSortDirection = snapshot.sortDirection;
      state.knowledgeCatalogScrollTop = Math.max(0, Number(snapshot.scrollTop || 0));
      state.knowledgeCatalogScrollLeft = Math.max(0, Number(snapshot.scrollLeft || 0));
    }
    state.knowledgeSurface = 'catalog';
    return snapshot;
  }

  function rewritePath(oldPath, nextPath) {
    const previous = String(oldPath || '').trim();
    const next = String(nextPath || '').trim();
    if (!previous || !next || previous === next) return;
    const rewrite = (path) => path === previous ? next : String(path || '').startsWith(`${previous}/`) ? `${next}${path.slice(previous.length)}` : path;
    state.wikiFavoritePaths = normalizePaths(state.wikiFavoritePaths).map(rewrite);
    state.wikiRecentPaths = normalizePaths(state.wikiRecentPaths).map(rewrite);
    state.knowledgeCollapsedCollections = normalizePaths(state.knowledgeCollapsedCollections).map(rewrite);
    state.knowledgeActiveCollectionPath = rewrite(state.knowledgeActiveCollectionPath);
    state.wikiLastPath = rewrite(state.wikiLastPath);
    state.wikiReaderScrollByPath = Object.fromEntries(Object.entries(state.wikiReaderScrollByPath || {}).map(([path, value]) => [rewrite(path), value]));
    if (state.knowledgeCatalogReturnState) {
      state.knowledgeCatalogReturnState = {
        ...state.knowledgeCatalogReturnState,
        focusedPath: rewrite(state.knowledgeCatalogReturnState.focusedPath),
        collectionPath: rewrite(state.knowledgeCatalogReturnState.collectionPath)
      };
    }
    write(COLLECTION_COLLAPSED_KEY, state.knowledgeCollapsedCollections);
    write(LAST_WIKI_PATH_KEY, state.wikiLastPath || '');
    write(READER_SCROLL_KEY, state.wikiReaderScrollByPath);
    write(FAVORITE_PATHS_KEY, state.wikiFavoritePaths);
    write(RECENT_PATHS_KEY, state.wikiRecentPaths);
  }

  function toggleCollection(path) {
    const collapsed = new Set(normalizePaths(state.knowledgeCollapsedCollections));
    const expanded = path === 'wiki' ? !collapsed.has(path) : state.wikiTreeCollapsedPaths?.[path] === false && !collapsed.has(path);
    if (expanded) collapsed.add(path);
    else collapsed.delete(path);
    if (path !== 'wiki') state.wikiTreeCollapsedPaths = { ...(state.wikiTreeCollapsedPaths || {}), [path]: expanded };
    state.knowledgeCollapsedCollections = [...collapsed];
    write(COLLECTION_COLLAPSED_KEY, state.knowledgeCollapsedCollections);
  }

  function removePaths(paths) {
    const removed = new Set(normalizePaths(paths));
    if (!removed.size) return;
    const isRemoved = (path) => [...removed].some((prefix) => path === prefix || String(path || '').startsWith(`${prefix}/`));
    state.wikiFavoritePaths = normalizePaths(state.wikiFavoritePaths).filter((path) => !isRemoved(path));
    state.wikiRecentPaths = normalizePaths(state.wikiRecentPaths).filter((path) => !isRemoved(path));
    state.knowledgeCollapsedCollections = normalizePaths(state.knowledgeCollapsedCollections).filter((path) => !isRemoved(path));
    state.wikiReaderScrollByPath = Object.fromEntries(Object.entries(state.wikiReaderScrollByPath || {}).filter(([path]) => !isRemoved(path)));
    if (isRemoved(state.wikiLastPath)) state.wikiLastPath = '';
    if (isRemoved(state.knowledgeActiveCollectionPath)) {
      state.knowledgeActiveCollectionPath = '';
      state.knowledgeNavKey = 'all';
      state.knowledgeCatalogScrollTop = 0;
    }
    if (isRemoved(state.knowledgeCatalogReturnState?.collectionPath)) state.knowledgeCatalogReturnState = null;
    if (isRemoved(state.knowledgeCatalogReturnState?.focusedPath)) {
      state.knowledgeCatalogReturnState = { ...(state.knowledgeCatalogReturnState || {}), focusedPath: '' };
    }
    write(COLLECTION_COLLAPSED_KEY, state.knowledgeCollapsedCollections);
    write(LAST_WIKI_PATH_KEY, state.wikiLastPath || '');
    write(READER_SCROLL_KEY, state.wikiReaderScrollByPath);
    write(FAVORITE_PATHS_KEY, state.wikiFavoritePaths);
    write(RECENT_PATHS_KEY, state.wikiRecentPaths);
  }

  function moveSearchSelection(rows, direction) {
    const count = Array.isArray(rows) ? rows.length : 0;
    if (!count) return resetSearchSelection();
    const delta = direction < 0 ? -1 : 1;
    const current = Number.isInteger(state.wikiSearchActiveIndex) ? state.wikiSearchActiveIndex : -1;
    state.wikiSearchActiveIndex = (current + delta + count) % count;
    return state.wikiSearchActiveIndex;
  }

  function resetSearchSelection() {
    state.wikiSearchActiveIndex = -1;
    return -1;
  }

  function searchResultRows(rows, query) {
    const needle = String(query || '').trim().toLocaleLowerCase('ko');
    if (!needle) return [];
    return (Array.isArray(rows) ? rows : []).map((row) => {
      const body = String(row.summary || row.body_markdown || row.body_text || '').replace(/\s+/g, ' ').trim();
      const lowerBody = body.toLocaleLowerCase('ko');
      const matchIndex = lowerBody.indexOf(needle);
      const start = Math.max(0, matchIndex < 0 ? 0 : matchIndex - 48);
      const snippet = body.slice(start, start + 150);
      return {
        row,
        title: String(row.title || row.path || ''),
        path: String(row.path || ''),
        snippet: `${start > 0 ? '…' : ''}${snippet}${start + 150 < body.length ? '…' : ''}`,
        tags: Array.isArray(row.tags) ? row.tags.slice(0, 3) : []
      };
    });
  }

  return {
    hydrate,
    catalogColumns,
    setCatalogColumnWidth,
    resetCatalogColumnWidth,
    catalogSort,
    setCatalogSort,
    preferredDocument,
    rememberSelection,
    rememberReaderScroll,
    readerScrollFor,
    isFavorite,
    toggleFavorite,
    rememberRecent,
    captureCatalogReturnState,
    openReader,
    returnToCatalog,
    rewritePath,
    toggleCollection,
    removePaths,
    moveSearchSelection,
    resetSearchSelection,
    searchResultRows
  };
}

module.exports = { createKnowledgeLibrary, KNOWLEDGE_CATALOG_COLUMNS };
