const LAST_WIKI_PATH_KEY = 'knowledge.lastWikiPath';
const LAST_SOURCE_PATH_KEY = 'knowledge.lastSourcePath';
const READER_SCROLL_KEY = 'knowledge.wikiReaderScrollByPath';
const FAVORITE_PATHS_KEY = 'knowledge.wikiFavoritePaths';
const RECENT_PATHS_KEY = 'knowledge.wikiRecentPaths';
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
    state.wikiLastPath = String(preferenceStorage()?.getItem(LAST_WIKI_PATH_KEY) || state.wikiLastPath || '');
    state.wikiLastSourcePath = String(preferenceStorage()?.getItem(LAST_SOURCE_PATH_KEY) || state.wikiLastSourcePath || '');
    state.wikiReaderScrollByPath = readJson(READER_SCROLL_KEY, state.wikiReaderScrollByPath || {});
    state.wikiFavoritePaths = normalizePaths(readJson(FAVORITE_PATHS_KEY, state.wikiFavoritePaths || []));
    state.wikiRecentPaths = normalizePaths(readJson(RECENT_PATHS_KEY, state.wikiRecentPaths || [])).slice(0, RECENT_PATH_LIMIT);
    state.knowledgeSurface = ['catalog', 'reader', 'editor'].includes(String(state.knowledgeSurface || ''))
      ? state.knowledgeSurface
      : 'catalog';
    state.knowledgeNavKey = ['all', 'favorites', 'recent', 'collection', 'source', 'trash'].includes(String(state.knowledgeNavKey || ''))
      ? state.knowledgeNavKey
      : 'all';
    state.knowledgeReaderContextTab = ['outline', 'sources', 'related'].includes(String(state.knowledgeReaderContextTab || ''))
      ? state.knowledgeReaderContextTab
      : 'sources';
    state.wikiSearchActiveIndex = -1;
    return state;
  }

  function normalizePaths(value) {
    return [...new Set((Array.isArray(value) ? value : [])
      .map((path) => String(path || '').trim())
      .filter(Boolean))];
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
      scrollTop: Math.max(0, Math.round(Number(options.scrollTop ?? state.knowledgeCatalogScrollTop ?? 0))),
      focusedPath: String(options.focusedPath || '')
    };
    state.knowledgeCatalogReturnState = snapshot;
    state.knowledgeCatalogScrollTop = snapshot.scrollTop;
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
      state.knowledgeCatalogScrollTop = Math.max(0, Number(snapshot.scrollTop || 0));
    }
    state.knowledgeSurface = 'catalog';
    return snapshot;
  }

  function rewritePath(oldPath, nextPath) {
    const previous = String(oldPath || '').trim();
    const next = String(nextPath || '').trim();
    if (!previous || !next || previous === next) return;
    state.wikiFavoritePaths = normalizePaths(state.wikiFavoritePaths).map((path) => path === previous ? next : path);
    state.wikiRecentPaths = normalizePaths(state.wikiRecentPaths).map((path) => path === previous ? next : path);
    if (state.knowledgeCatalogReturnState?.focusedPath === previous) {
      state.knowledgeCatalogReturnState = { ...state.knowledgeCatalogReturnState, focusedPath: next };
    }
    write(FAVORITE_PATHS_KEY, state.wikiFavoritePaths);
    write(RECENT_PATHS_KEY, state.wikiRecentPaths);
  }

  function removePaths(paths) {
    const removed = new Set(normalizePaths(paths));
    if (!removed.size) return;
    state.wikiFavoritePaths = normalizePaths(state.wikiFavoritePaths).filter((path) => !removed.has(path));
    state.wikiRecentPaths = normalizePaths(state.wikiRecentPaths).filter((path) => !removed.has(path));
    if (removed.has(String(state.knowledgeCatalogReturnState?.focusedPath || ''))) {
      state.knowledgeCatalogReturnState = { ...(state.knowledgeCatalogReturnState || {}), focusedPath: '' };
    }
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
    removePaths,
    moveSearchSelection,
    resetSearchSelection,
    searchResultRows
  };
}

module.exports = { createKnowledgeLibrary };
