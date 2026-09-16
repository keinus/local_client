const { renderKnowledgeIcon: icon } = require('./icons');

function createKnowledgeTree(dependencies: any = {}) {
  const knowledgeState = dependencies.state || {};
  const callbacks = dependencies.callbacks || {};
  const escapeHtml = dependencies.esc;
  const escapeAttribute = dependencies.escAttr;
  const formatCount = dependencies.formatNumber;
  const slugifyPath = dependencies.slugifyClient;
  const pathLeaf = dependencies.pathLeaf;
  const docDetailCache = dependencies.docDetailCache;
  const restoreScrollPosition = dependencies.restoreScrollablePosition;
  const WIKI_SOURCE_FILE_EXTENSION_RE = /\.(?:md|markdown|txt|pdf|docx?|html?|csv|json|ya?ml|xlsx?|pptx?|hwp|hwpx)$/i;
  const WIKI_ROOT_FOLDER_ORDER = ['security', 'detections', 'mitigations', 'guides', 'references', 'runbooks', 'techniques', 'templates'];
  const requestMoreWikiTreeDocs = (...args) => callbacks.loadMoreTreeDocs(...args);
  const requestMoreWikiFilterDocs = (...args) => callbacks.loadMoreFilterDocs(...args);

  const WIKI_DEFAULT_CATEGORIES = Object.freeze(['concept', 'source_summary', 'uncategorized']);

  const WIKI_TREE_LARGE_LIST_THRESHOLD = 1000;

  const WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT = 40;

  const WIKI_TREE_NODE_PAGE_RENDER_LIMIT = 100;

  const WIKI_LIST_FILTER_PAGE_LIMIT = 300;

  function wikiSearchMatches(row, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    return [
      row?.title,
      row?.path,
      row?.source_uri,
      row?.summary,
      row?.body_text,
      row?.body_markdown,
      Array.isArray(row?.tags) ? row.tags.join(' ') : row?.tags_text
    ].some((value) => String(value || '').toLowerCase().includes(q));
  }

  function wikiPageCategory(row) {
    const value = String(row?.category || row?.type || '').trim();
    return value || 'uncategorized';
  }

  function wikiSortOrder(row) {
    const n = Number(row?.sort_order ?? row?.sortOrder ?? 0);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  }

  function wikiPagePathDepth(pathValue) {
    const parts = String(pathValue || '').split('/').filter(Boolean);
    return Math.max(0, parts.length - 1);
  }

  function compareWikiSidebarRows(a, b) {
    const categoryCompare = wikiPageCategory(a).localeCompare(wikiPageCategory(b), 'ko');
    if (categoryCompare) return categoryCompare;
    const orderCompare = wikiSortOrder(a) - wikiSortOrder(b);
    if (orderCompare) return orderCompare;
    const depthCompare = wikiPagePathDepth(a.path) - wikiPagePathDepth(b.path);
    if (depthCompare) return depthCompare;
    return String(a.path || '').localeCompare(String(b.path || ''), 'ko');
  }

  function wikiAvailableCategories() {
    const categories = new Set(WIKI_DEFAULT_CATEGORIES);
    wikiDocs()
      .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
      .forEach((row) => categories.add(wikiPageCategory(row)));
    return [...categories].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
  }

  function renderWikiCategoryOptions(selectedValue = 'all', options = {}) {
    const selected = String(selectedValue || (options.includeAll ? 'all' : '')).trim();
    const allOption = options.includeAll ? `<option value="all" ${selected === 'all' ? 'selected' : ''}>전체 카테고리</option>` : '';
    return `${allOption}${wikiAvailableCategories().map((category) => `
      <option value="${escapeAttribute(category)}" ${selected === category ? 'selected' : ''}>${escapeHtml(category)}</option>
    `).join('')}`;
  }

  function nextWikiSortOrderForCategory(categoryValue) {
    const category = String(categoryValue || '').trim() || 'uncategorized';
    const maxOrder = wikiDocs()
      .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
      .filter((row) => wikiPageCategory(row) === category)
      .reduce((max, row) => Math.max(max, wikiSortOrder(row)), 0);
    return maxOrder + 10;
  }

  function wikiSortablePagesForCategory(categoryValue) {
    const category = String(categoryValue || '').trim() || 'uncategorized';
    return wikiDocs()
      .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
      .filter((row) => wikiPageCategory(row) === category)
      .sort(compareWikiSidebarRows);
  }

  function filteredWikiRawDocs() {
    return wikiRowsForLayer('raw')
      .filter((row) => wikiSearchMatches(row, knowledgeState.wikiRawSearch))
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  }

  function filteredWikiPages(sourceRows = null) {
    const categoryFilter = String(knowledgeState.wikiCategoryFilter || 'all').trim();
    const sourceFilter = String(knowledgeState.wikiSourceFilter || 'all').trim();
    const tagFilter = String(knowledgeState.wikiTagFilter || '').trim();
    const sortMode = String(knowledgeState.wikiSortMode || 'sidebar').trim();
    const searchScope = String(knowledgeState.wikiSearchScope || 'all').trim();
    const query = String(knowledgeState.wikiDocSearch || '').trim().toLowerCase();
    const rows = (Array.isArray(sourceRows)
      ? sourceRows.filter((row) => String(row?.layer || '') === 'wiki')
      : wikiRowsForLayer('wiki'))
      .filter((row) => !isAdminWikiSystemPath(row.path))
      .filter((row) => {
        if (!query) return true;
        if (searchScope === 'title') return String(row.title || '').toLowerCase().includes(query);
        if (searchScope === 'tag') return Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '').toLowerCase().includes(query));
        return wikiSearchMatches(row, query);
      })
      .filter((row) => categoryFilter === 'all' || wikiPageCategory(row) === categoryFilter)
      .filter((row) => !tagFilter || (Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '') === tagFilter)))
      .filter((row) => {
        if (sourceFilter === 'linked') return Number(row.source_link_count || row.linked_raw_paths?.length || 0) > 0;
        if (sourceFilter === 'unlinked') return Number(row.source_link_count || row.linked_raw_paths?.length || 0) === 0;
        return true;
      });
    if (sortMode === 'title') {
      return rows.sort((a, b) => String(a.title || a.path || '').localeCompare(String(b.title || b.path || ''), 'ko'));
    }
    if (sortMode === 'updated') {
      return rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')) || compareWikiSidebarRows(a, b));
    }
    if (sortMode === 'source') {
      return rows.sort((a, b) => Number(b.source_link_count || 0) - Number(a.source_link_count || 0) || compareWikiSidebarRows(a, b));
    }
    return rows.sort(compareWikiSidebarRows);
  }

  function isAdminWikiSystemPath(pathValue) {
    return ['schema.md', 'log.md'].includes(String(pathValue || '').trim());
  }

  function isGeneratedWikiPath(pathValue) {
    return ['index.md', 'log.md'].includes(String(pathValue || '').trim());
  }

  function canEditWikiDoc(doc) {
    if (!doc) return false;
    if (isGeneratedWikiPath(doc.path)) return false;
    if (doc.layer === 'raw') return true;
    if (doc.layer === 'wiki') return true;
    if (doc.path === 'schema.md') return true;
    return false;
  }

  function canDeleteWikiDoc(doc) {
    if (!doc) return false;
    return doc.layer !== 'system' && !isGeneratedWikiPath(doc.path) && doc.path !== 'schema.md';
  }

  function wikiDocs() {
    return Array.isArray(knowledgeState.wikiDocs) ? knowledgeState.wikiDocs : [];
  }

  function wikiFolders(layer = '') {
    const rows = Array.isArray(knowledgeState.wikiFolders) ? knowledgeState.wikiFolders : [];
    const layerValue = String(layer || '').trim();
    return layerValue ? rows.filter((row) => String(row.layer || '') === layerValue) : rows;
  }

  function wikiTreeLayer(layer = 'wiki') {
    return String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  }

  function wikiTreeRootPath(layer = 'wiki') {
    return wikiTreeLayer(layer);
  }

  function normalizeWikiTreeParentPath(layer = 'wiki', parentPath = '') {
    const layerValue = wikiTreeLayer(layer);
    const clean = String(parentPath || layerValue).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean || clean === layerValue) return layerValue;
    if (clean.startsWith('raw/') || clean.startsWith('wiki/')) return clean;
    return `${layerValue}/${clean}`;
  }

  function wikiTreeCacheKey(layer = 'wiki', parentPath = '') {
    const layerValue = wikiTreeLayer(layer);
    return `${layerValue}:${normalizeWikiTreeParentPath(layerValue, parentPath)}`;
  }

  function wikiTreeChildrenForPath(layer = 'wiki', parentPath = '') {
    const key = wikiTreeCacheKey(layer, parentPath);
    return knowledgeState.wikiTreeChildrenByPath?.[key] || null;
  }

  function isWikiTreePathLoading(layer = 'wiki', parentPath = '') {
    const key = wikiTreeCacheKey(layer, parentPath);
    return Boolean(knowledgeState.wikiTreeLoadingPaths?.[key]);
  }

  function wikiTreePathError(layer = 'wiki', parentPath = '') {
    const key = wikiTreeCacheKey(layer, parentPath);
    return String(knowledgeState.wikiTreeErrorByPath?.[key] || '');
  }

  function mergeWikiDocs(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    const byPath = new Map(wikiDocs().map((row) => [String(row.path || ''), row]));
    rows.forEach((row) => {
      const pathValue = String(row?.path || '').trim();
      if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
    });
    knowledgeState.wikiDocs = [...byPath.values()];
  }

  function mergeWikiFolders(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    const byPath = new Map(wikiFolders().map((row) => [String(row.path || ''), row]));
    rows.forEach((row) => {
      const pathValue = String(row?.path || '').trim();
      if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
    });
    knowledgeState.wikiFolders = [...byPath.values()];
  }

  function mergeWikiRowsByPath(previousRows, nextRows) {
    const byPath = new Map();
    [...(Array.isArray(previousRows) ? previousRows : []), ...(Array.isArray(nextRows) ? nextRows : [])].forEach((row) => {
      const pathValue = String(row?.path || '').trim();
      if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
    });
    return [...byPath.values()];
  }

  function wikiPathLayer(pathValue, fallbackLayer = 'wiki') {
    const first = String(pathValue || '').replace(/\\/g, '/').split('/').filter(Boolean)[0] || '';
    if (first === 'raw') return 'raw';
    if (first === 'wiki') return 'wiki';
    return wikiTreeLayer(fallbackLayer);
  }

  function wikiParentFolderPathForDoc(docPath, fallbackLayer = 'wiki') {
    const layerValue = wikiPathLayer(docPath, fallbackLayer);
    const parts = String(docPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length) return layerValue;
    if (parts[0] !== layerValue) parts.unshift(layerValue);
    parts.pop();
    return normalizeWikiTreeParentPath(layerValue, parts.join('/') || layerValue);
  }

  function wikiTreeAncestorPaths(folderPath, layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    const parts = normalizeWikiTreeParentPath(layerValue, folderPath).split('/').filter(Boolean);
    const paths = [];
    while (parts.length) {
      paths.push(normalizeWikiTreeParentPath(layerValue, parts.join('/')));
      if (parts.length === 1) break;
      parts.pop();
    }
    if (!paths.includes(layerValue)) paths.push(layerValue);
    return [...new Set(paths)];
  }

  function wikiTreeRefreshPathsForDocMove(oldPath, newPath, layer = 'wiki') {
    const layerValue = wikiPathLayer(newPath || oldPath, layer);
    const paths = new Set();
    [oldPath, newPath].forEach((pathValue) => {
      const clean = String(pathValue || '').trim();
      if (!clean) return;
      wikiTreeAncestorPaths(wikiParentFolderPathForDoc(clean, layerValue), layerValue)
        .forEach((parentPath) => paths.add(parentPath));
    });
    return [...paths];
  }

  function removeWikiDocPathFromState(docPath) {
    const pathValue = String(docPath || '').trim();
    if (!pathValue) return;
    knowledgeState.wikiDocs = wikiDocs().filter((row) => String(row.path || '') !== pathValue);
    delete docDetailCache()[pathValue];
    const stripPayloadDocs = (payload) => {
      if (!payload || !Array.isArray(payload.docs)) return payload;
      const docs = payload.docs.filter((row) => String(row.path || '') !== pathValue);
      return docs.length === payload.docs.length ? payload : { ...payload, docs };
    };
    knowledgeState.wikiTreeChildrenByPath = Object.fromEntries(
      Object.entries(knowledgeState.wikiTreeChildrenByPath || {})
        .map(([key, payload]) => [key, stripPayloadDocs(payload)])
    );
    knowledgeState.wikiFilterDocsByKey = {};
    knowledgeState.wikiFilterLoadingByKey = {};
    knowledgeState.wikiFilterErrorByKey = {};
  }

  function wikiTreeLoadedDocCount(payload) {
    return Array.isArray(payload?.docs) ? payload.docs.length : 0;
  }

  function wikiTreeHasMoreDocs(payload) {
    if (!payload) return false;
    if (typeof payload.has_more_docs === 'boolean') return payload.has_more_docs;
    return Number(payload.direct_doc_count || 0) > wikiTreeLoadedDocCount(payload);
  }

  function wikiTreeNextPageOffset(payload) {
    const explicit = Number(payload?.next_page_offset);
    if (Number.isFinite(explicit) && explicit >= 0) return explicit;
    return Math.max(0, Number(payload?.page_offset || 0)) + wikiTreeLoadedDocCount(payload);
  }

  function cacheWikiTreeChildren(layer, parentPath, payload, options = {}) {
    const layerValue = wikiTreeLayer(layer);
    const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
    const key = wikiTreeCacheKey(layerValue, pathValue);
    const previous = knowledgeState.wikiTreeChildrenByPath?.[key] || null;
    const append = Boolean(options.append && previous);
    const docs = append
      ? mergeWikiRowsByPath(previous.docs, payload?.docs)
      : (Array.isArray(payload?.docs) ? payload.docs : []);
    const folders = append
      ? mergeWikiRowsByPath(previous.folders, payload?.folders)
      : (Array.isArray(payload?.folders) ? payload.folders : []);
    const normalized = {
      ...(append ? previous : {}),
      ...(payload || {}),
      layer: layerValue,
      parentPath: pathValue,
      folders,
      docs,
      page_offset: append ? Number(previous.page_offset || 0) : Number(payload?.page_offset || 0),
      next_page_offset: Number(payload?.next_page_offset ?? docs.length),
      loaded: true
    };
    knowledgeState.wikiTreeChildrenByPath = {
      ...(knowledgeState.wikiTreeChildrenByPath || {}),
      [key]: normalized
    };
    mergeWikiDocs(normalized.docs);
    mergeWikiFolders(normalized.folders);
    return normalized;
  }

  function knowledgeTreeLoadMoreSentinel(list) {
    if (!list || typeof list.querySelectorAll !== 'function' || typeof list.getBoundingClientRect !== 'function') return null;
    const bounds = list.getBoundingClientRect();
    return [...list.querySelectorAll('[data-wiki-tree-load-more]')].find((row) => {
      if (!row || typeof row.getBoundingClientRect !== 'function') return false;
      const rect = row.getBoundingClientRect();
      return rect.top <= bounds.bottom + 160 && rect.bottom >= bounds.top - 80;
    }) || null;
  }

  function knowledgeFilterLoadMoreSentinel(list) {
    if (!list || typeof list.querySelectorAll !== 'function' || typeof list.getBoundingClientRect !== 'function') return null;
    const bounds = list.getBoundingClientRect();
    return [...list.querySelectorAll('[data-wiki-filter-load-more]')].find((row) => {
      if (!row || typeof row.getBoundingClientRect !== 'function') return false;
      const rect = row.getBoundingClientRect();
      return rect.top <= bounds.bottom + 160 && rect.bottom >= bounds.top - 80;
    }) || null;
  }

  function handleKnowledgeTreeScroll(event) {
    const list = event?.target;
    if (!list?.classList?.contains('wiki-structure-list')) return;
    const sentinel = knowledgeTreeLoadMoreSentinel(list);
    if (sentinel) {
      const layer = sentinel.dataset.wikiTreeLayer || knowledgeListTabFromElement(list) || knowledgeState.knowledgeTab;
      const parentPath = sentinel.dataset.wikiTreeLoadMore || wikiTreeRootPath(layer);
      void requestMoreWikiTreeDocs(layer, parentPath);
      return;
    }
    const filterSentinel = knowledgeFilterLoadMoreSentinel(list);
    if (!filterSentinel) return;
    const layer = filterSentinel.dataset.wikiFilterLoadMore || knowledgeListTabFromElement(list) || knowledgeState.knowledgeTab;
    void requestMoreWikiFilterDocs(layer);
  }

  function wikiFilterModeActive(layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    if (layerValue === 'raw') return Boolean(String(knowledgeState.wikiRawSearch || '').trim());
    // The catalog always pages within its current scope, including an unfiltered collection.
    return true;
  }

  function wikiFilterSearchQuery(layer = 'wiki') {
    return String(wikiTreeLayer(layer) === 'raw' ? knowledgeState.wikiRawSearch : knowledgeState.wikiDocSearch || '').trim();
  }

  function wikiFilterCacheKey(layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    if (layerValue === 'raw') {
      return JSON.stringify({
        layer: layerValue,
        query: wikiFilterSearchQuery(layerValue)
      });
    }
    return JSON.stringify({
      layer: layerValue,
      query: wikiFilterSearchQuery(layerValue),
      searchScope: String(knowledgeState.wikiSearchScope || 'all'),
      category: String(knowledgeState.wikiCategoryFilter || 'all'),
      source: String(knowledgeState.wikiSourceFilter || 'all'),
      sort: String(knowledgeState.wikiSortMode || 'sidebar'),
      direction: String(knowledgeState.knowledgeCatalogSortDirection || ''),
      navigation: String(knowledgeState.knowledgeNavKey || 'all'),
      parentPath: knowledgeState.knowledgeNavKey === 'collection' ? String(knowledgeState.knowledgeActiveCollectionPath || '') : '',
      paths: knowledgeState.knowledgeNavKey === 'favorites' ? knowledgeState.wikiFavoritePaths || []
        : knowledgeState.knowledgeNavKey === 'recent' ? knowledgeState.wikiRecentPaths || [] : null,
      tag: String(knowledgeState.wikiTagFilter || '')
    });
  }

  function wikiFilterCache(layer = 'wiki') {
    if (!wikiFilterModeActive(layer)) return null;
    const key = wikiFilterCacheKey(layer);
    return knowledgeState.wikiFilterDocsByKey?.[key] || null;
  }

  function wikiFilterLoading(layer = 'wiki') {
    if (!wikiFilterModeActive(layer)) return false;
    return Boolean(knowledgeState.wikiFilterLoadingByKey?.[wikiFilterCacheKey(layer)]);
  }

  function wikiFilterError(layer = 'wiki') {
    if (!wikiFilterModeActive(layer)) return '';
    return String(knowledgeState.wikiFilterErrorByKey?.[wikiFilterCacheKey(layer)] || '');
  }

  function wikiRowsForLayer(layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    if (wikiFilterModeActive(layerValue)) {
      const cached = wikiFilterCache(layerValue);
      return Array.isArray(cached?.docs) ? cached.docs : [];
    }
    return wikiDocs().filter((row) => String(row.layer || '') === layerValue);
  }

  function wikiDocByPath(docPath) {
    const pathValue = String(docPath || '').trim();
    if (!pathValue) return null;
    return docDetailCache()[pathValue] || wikiDocs().find((row) => String(row.path || '') === pathValue) || null;
  }

  function wikiTreeLeafTitle(row) {
    const title = String(row?.title || '').trim();
    if (title) {
      const parts = String(row?.path || '').split('/').filter(Boolean);
      const parentTitle = parts.length > 1 ? String(parts[parts.length - 2] || '').trim() : '';
      if (parentTitle && title.startsWith(`${parentTitle} `)) return title.slice(parentTitle.length).trim();
      return title;
    }
    const leaf = pathLeaf(row?.path || '').replace(WIKI_SOURCE_FILE_EXTENSION_RE, '').trim();
    if (!leaf) return row?.layer === 'raw' ? '원본' : '제목 없음';
    try {
      return decodeURIComponent(leaf);
    } catch {
      return leaf;
    }
  }

  function wikiTreePathParts(row) {
    const pathValue = String(row?.path || '').trim();
    if (!pathValue) return [];
    const normalized = pathValue.startsWith('wiki/') || pathValue.startsWith('raw/')
      ? pathValue
      : `${row?.layer === 'raw' ? 'raw' : 'wiki'}/${pathValue}`;
    return normalized
      .replace(/\.md$/i, '')
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
  }

  function createWikiTreeNode(name, parts = []) {
    return {
      name,
      parts,
      children: new Map(),
      pages: []
    };
  }

  function wikiTreeNodeKey(parts) {
    return (Array.isArray(parts) ? parts : []).join('/');
  }

  function wikiTreeNodeExpanded(parts, context = {}) {
    const key = wikiTreeNodeKey(parts);
    if (!key) return true;
    if (knowledgeState.wikiTreeCollapsedPaths && Object.prototype.hasOwnProperty.call(knowledgeState.wikiTreeCollapsedPaths, key)) {
      return knowledgeState.wikiTreeCollapsedPaths[key] !== true;
    }
    return !(context.largeTree && parts.length > 1);
  }

  function wikiFolderDescendantDocCount(folderPath) {
    const prefix = `${String(folderPath || '').replace(/\/+$/g, '')}/`;
    return wikiDocs().filter((row) => String(row.path || '').startsWith(prefix)).length;
  }

  function buildWikiTree(rows, layer = 'wiki') {
    const root = createWikiTreeNode('root', []);
    const layerPrefix = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
    for (const folder of wikiFolders(layerPrefix)) {
      const parts = String(folder.path || '').split('/').filter(Boolean);
      if (!parts.length || parts[0] !== layerPrefix) continue;
      let node = root;
      for (const part of parts) {
        if (!node.children.has(part)) {
          node.children.set(part, createWikiTreeNode(part, [...node.parts, part]));
        }
        node = node.children.get(part);
        node.folder = folder;
      }
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      const parts = wikiTreePathParts(row);
      const leafName = parts.pop() || row.title || row.path || 'wiki';
      let node = root;
      for (const part of parts) {
        if (!node.children.has(part)) {
          node.children.set(part, createWikiTreeNode(part, [...node.parts, part]));
        }
        node = node.children.get(part);
      }
      node.pages.push({ ...row, treeLeafName: leafName });
    }
    return root;
  }

  function wikiTreeCountCache(context) {
    if (!context.countCache || typeof context.countCache.get !== 'function') {
      context.countCache = new Map();
    }
    return context.countCache;
  }

  function wikiTreePageCount(node, context = {}) {
    if (!node) return 0;
    const key = wikiTreeNodeKey(node.parts);
    const cache = wikiTreeCountCache(context);
    if (cache.has(key)) return cache.get(key);
    let count = Array.isArray(node.pages) ? node.pages.length : 0;
    for (const child of node.children.values()) {
      count += wikiTreePageCount(child, context);
    }
    cache.set(key, count);
    return count;
  }

  function createWikiTreeRenderContext(rows, layer) {
    const list = Array.isArray(rows) ? rows : [];
    return {
      layer: String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki',
      listLength: list.length,
      largeTree: list.length > WIKI_TREE_LARGE_LIST_THRESHOLD,
      filterActive: false,
      countCache: new Map(),
      tree: buildWikiTree(list, layer)
    };
  }

  function compareWikiTreePages(a, b) {
    const orderCompare = wikiSortOrder(a) - wikiSortOrder(b);
    if (orderCompare) return orderCompare;
    return String(a.title || a.path || '').localeCompare(String(b.title || b.path || ''), 'ko');
  }

  function wikiDocFolderPath(doc) {
    const parts = String(doc?.path || '').split('/').filter(Boolean);
    if (parts.length <= 1) return doc?.layer === 'raw' ? 'raw' : 'wiki';
    parts.pop();
    return parts.join('/');
  }

  function wikiDocFileName(doc) {
    const parts = String(doc?.path || '').split('/').filter(Boolean);
    return parts[parts.length - 1] || `${slugifyPath(doc?.title || 'page')}.md`;
  }

  function wikiFolderParentPath(folderPath, layer = 'wiki') {
    const layerValue = wikiTreeLayer(layer);
    const parts = String(folderPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length) return layerValue;
    if (parts[0] !== layerValue) parts.unshift(layerValue);
    parts.pop();
    return parts.join('/') || layerValue;
  }

  function canMoveWikiDoc(doc) {
    return Boolean(doc?.path) && doc?.layer !== 'system' && !isGeneratedWikiPath(doc.path) && doc.path !== 'schema.md';
  }

  function wikiMoveSelectionSet() {
    return new Set(Array.isArray(knowledgeState.wikiMoveSelectedPaths) ? knowledgeState.wikiMoveSelectedPaths : []);
  }

  function isWikiMoveDocSelected(pathValue) {
    return wikiMoveSelectionSet().has(String(pathValue || '').trim());
  }

  function setWikiMoveDocSelected(pathValue, selected) {
    const pathKey = String(pathValue || '').trim();
    if (!pathKey) return;
    const selectedSet = wikiMoveSelectionSet();
    if (selected) selectedSet.add(pathKey);
    else selectedSet.delete(pathKey);
    knowledgeState.wikiMoveSelectedPaths = [...selectedSet];
  }

  function selectedWikiMoveDocs(layer = knowledgeState.knowledgeTab) {
    const layerValue = wikiTreeLayer(layer);
    const selectedSet = wikiMoveSelectionSet();
    return wikiDocs()
      .filter((row) => selectedSet.has(String(row.path || '')))
      .filter((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)
      .filter(canMoveWikiDoc);
  }

  function selectedWikiDeleteDocs(layer = knowledgeState.knowledgeTab) {
    const layerValue = wikiTreeLayer(layer);
    if (layerValue !== 'wiki') return [];
    const selectedSet = wikiMoveSelectionSet();
    return wikiDocs()
      .filter((row) => selectedSet.has(String(row.path || '')))
      .filter((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)
      .filter(canDeleteWikiDoc);
  }

  function clearWikiMoveSelection(layer = '') {
    const layerValue = String(layer || '').trim();
    if (!layerValue) {
      knowledgeState.wikiMoveSelectedPaths = [];
      return;
    }
    knowledgeState.wikiMoveSelectedPaths = [...wikiMoveSelectionSet()]
      .filter((pathValue) => wikiPathLayer(pathValue, layerValue) !== wikiTreeLayer(layerValue));
  }

  function openWikiFolderDraft(mode, options = {}) {
    const layer = String(options.layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
    const pathValue = String(options.path || '').trim();
    const parentPath = String(options.parentPath || '').trim() || layer;
    knowledgeState.wikiFolderDraft = {
      mode: mode === 'rename' ? 'rename' : 'create',
      layer,
      parentPath,
      path: pathValue,
      name: String(options.name || '').trim()
    };
  }

  function openWikiFolderMoveDraft(options = {}) {
    const layer = wikiTreeLayer(options.layer || (String(options.path || '').startsWith('raw') ? 'raw' : 'wiki'));
    const pathValue = normalizeWikiTreeParentPath(layer, options.path || layer);
    knowledgeState.wikiFolderMoveDraft = {
      layer,
      path: pathValue,
      targetParentPath: wikiFolderParentPath(pathValue, layer)
    };
  }

  function activeWikiFolderDraft(layer) {
    const draft = knowledgeState.wikiFolderDraft && typeof knowledgeState.wikiFolderDraft === 'object' ? knowledgeState.wikiFolderDraft : null;
    if (!draft) return null;
    const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
    return draft.layer === layerValue ? draft : null;
  }

  function activeWikiFolderMoveDraft(layer) {
    const draft = knowledgeState.wikiFolderMoveDraft && typeof knowledgeState.wikiFolderMoveDraft === 'object' ? knowledgeState.wikiFolderMoveDraft : null;
    if (!draft) return null;
    const layerValue = wikiTreeLayer(layer);
    return draft.layer === layerValue ? draft : null;
  }

  function wikiFolderDraftTargetPath(draft) {
    if (!draft) return '';
    const slug = slugifyPath(draft.name || 'folder', 'folder');
    const parent = String(draft.parentPath || draft.layer || 'wiki').replace(/\/+$/g, '') || draft.layer || 'wiki';
    return `${parent}/${slug}`;
  }

  function wikiFolderMoveTargetPath(draft) {
    if (!draft) return '';
    const targetParent = String(draft.targetParentPath || draft.layer || 'wiki').replace(/\/+$/g, '') || draft.layer || 'wiki';
    const name = String(draft.path || '').split('/').filter(Boolean).pop() || 'folder';
    return `${targetParent}/${name}`;
  }

  function rewriteWikiPathPrefix(value, oldPrefix, nextPrefix) {
    const text = String(value || '').trim();
    const oldText = String(oldPrefix || '').replace(/\/+$/g, '');
    const nextText = String(nextPrefix || '').replace(/\/+$/g, '');
    if (!text || !oldText || !nextText) return text;
    if (text === oldText) return nextText;
    if (text.startsWith(`${oldText}/`)) return `${nextText}${text.slice(oldText.length)}`;
    return text;
  }

  function rewriteWikiTreeCollapsedPathPrefix(oldPrefix, nextPrefix) {
    const nextState: Record<string, any> = {};
    Object.entries(knowledgeState.wikiTreeCollapsedPaths || {}).forEach(([pathValue, collapsed]) => {
      const rewritten = rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix);
      if (rewritten) nextState[rewritten] = collapsed;
    });
    knowledgeState.wikiTreeCollapsedPaths = nextState;
  }

  function removeWikiTreeCollapsedPathPrefix(pathPrefix) {
    const prefix = String(pathPrefix || '').replace(/\/+$/g, '');
    if (!prefix) return;
    knowledgeState.wikiTreeCollapsedPaths = Object.fromEntries(
      Object.entries(knowledgeState.wikiTreeCollapsedPaths || {})
        .filter(([pathValue]) => pathValue !== prefix && !pathValue.startsWith(`${prefix}/`))
    );
  }

  function rewriteWikiClientPathState(oldPrefix, nextPrefix) {
    rewriteWikiTreeCollapsedPathPrefix(oldPrefix, nextPrefix);
    knowledgeState.wikiSelectedPath = rewriteWikiPathPrefix(knowledgeState.wikiSelectedPath, oldPrefix, nextPrefix);
    knowledgeState.wikiEditingPath = rewriteWikiPathPrefix(knowledgeState.wikiEditingPath, oldPrefix, nextPrefix);
    knowledgeState.wikiMaterializingPath = rewriteWikiPathPrefix(knowledgeState.wikiMaterializingPath, oldPrefix, nextPrefix);
    knowledgeState.wikiMoveSelectedPaths = (Array.isArray(knowledgeState.wikiMoveSelectedPaths) ? knowledgeState.wikiMoveSelectedPaths : [])
      .map((pathValue) => rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix));
    knowledgeState.wikiBulkMoveTargetByLayer = Object.fromEntries(
      Object.entries(knowledgeState.wikiBulkMoveTargetByLayer || {})
        .map(([layer, pathValue]) => [layer, rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix)])
    );
  }

  function removeWikiClientPathState(pathPrefix) {
    const prefix = String(pathPrefix || '').replace(/\/+$/g, '');
    if (!prefix) return;
    removeWikiTreeCollapsedPathPrefix(prefix);
    const isWithin = (pathValue) => {
      const value = String(pathValue || '').trim();
      return value === prefix || value.startsWith(`${prefix}/`);
    };
    if (isWithin(knowledgeState.wikiSelectedPath)) knowledgeState.wikiSelectedPath = '';
    if (isWithin(knowledgeState.wikiEditingPath)) knowledgeState.wikiEditingPath = '';
    if (isWithin(knowledgeState.wikiMaterializingPath)) knowledgeState.wikiMaterializingPath = '';
    knowledgeState.wikiMoveSelectedPaths = (Array.isArray(knowledgeState.wikiMoveSelectedPaths) ? knowledgeState.wikiMoveSelectedPaths : [])
      .filter((pathValue) => !isWithin(pathValue));
  }

  function knowledgeListTabFromElement(el) {
    if (!el || typeof el.closest !== 'function') return '';
    if (el.closest('.wiki-source-stack')) return 'raw';
    if (el.closest('.wiki-navigator-stack')) return 'wiki';
    return '';
  }

  function captureKnowledgeListScroll() {
    const el = document.querySelector('#knowledgeSidebar .wiki-structure-list, #knowledgeSidebar .wiki-search-results');
    if (!el) return null;
    return {
      tab: knowledgeListTabFromElement(el),
      scrollTop: Number(el.scrollTop || 0)
    };
  }

  function restoreKnowledgeListScroll(snapshot) {
    if (!snapshot || snapshot.tab !== String(knowledgeState.knowledgeTab || '')) return;
    const restore = () => {
      const el = document.querySelector('#knowledgeSidebar .wiki-structure-list, #knowledgeSidebar .wiki-search-results');
      if (!el || knowledgeListTabFromElement(el) !== snapshot.tab) return;
      if (getComputedStyle(el).display === 'none') return;
      restoreScrollPosition(el, snapshot.scrollTop);
    };
    restore();
    window.requestAnimationFrame(() => {
      restore();
      window.requestAnimationFrame(restore);
    });
  }

  function renderWikiFolderDraftPanel(layer) {
    const draft = activeWikiFolderDraft(layer);
    if (!draft) return '';
    const mode = draft.mode === 'rename' ? 'rename' : 'create';
    const targetPath = wikiFolderDraftTargetPath(draft);
    return `
      <section class="knowledge-rail-panel wiki-folder-draft-panel" data-wiki-folder-draft-panel>
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">${mode === 'rename' ? 'RENAME FOLDER' : 'NEW FOLDER'}</p>
            <h3>${escapeHtml(mode === 'rename' ? '폴더 이름 변경' : '폴더 추가')}</h3>
          </div>
        </div>
        <div class="wiki-folder-draft-grid">
          <label class="field" for="wikiFolderDraftName">
            <span>폴더 이름</span>
            <input id="wikiFolderDraftName" type="text" value="${escapeAttribute(draft.name || '')}" placeholder="폴더 이름" autocomplete="off" data-wiki-folder-draft-name autofocus />
          </label>
          <label class="field" for="wikiFolderDraftTargetPath">
            <span>대상 path</span>
            <input id="wikiFolderDraftTargetPath" value="${escapeAttribute(targetPath)}" readonly />
          </label>
        </div>
        <div class="toolbar wrap wiki-folder-draft-actions">
          <button type="button" data-wiki-folder-draft-save="1">${mode === 'rename' ? '이름 변경' : '추가'}</button>
          <button type="button" class="secondary" data-wiki-folder-draft-cancel="1">취소</button>
        </div>
      </section>
    `;
  }

  function renderWikiFolderMoveOptions(layer, movingPath, selectedPath = '') {
    const layerValue = wikiTreeLayer(layer);
    const currentPath = String(movingPath || '').replace(/\/+$/g, '');
    const selected = String(selectedPath || wikiFolderParentPath(currentPath, layerValue)).trim() || layerValue;
    const folders = [
      { path: layerValue, name: layerValue === 'raw' ? 'Raw root' : 'Wiki root' },
      ...wikiFolders(layerValue)
        .filter((row) => String(row.path || '').startsWith(`${layerValue}/`))
        .filter((row) => {
          const folderPath = String(row.path || '').replace(/\/+$/g, '');
          return folderPath && folderPath !== currentPath && !folderPath.startsWith(`${currentPath}/`);
        })
        .sort((a, b) => String(a.path || '').localeCompare(String(b.path || ''), 'ko'))
    ];
    return folders.map((row) => {
      const value = String(row.path || '').trim();
      const label = value === layerValue ? row.name : value;
      return `<option value="${escapeAttribute(value)}" ${selected === value ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
  }

  function renderWikiFolderMovePanel(layer) {
    const draft = activeWikiFolderMoveDraft(layer);
    if (!draft) return '';
    const targetPath = wikiFolderMoveTargetPath(draft);
    const samePath = targetPath === draft.path;
    return `
      <section class="knowledge-rail-panel wiki-folder-move-panel" data-wiki-folder-move-panel>
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">MOVE FOLDER</p>
            <h3>폴더 이동</h3>
          </div>
        </div>
        <label class="field">
          <span>이동할 폴더</span>
          <input value="${escapeAttribute(draft.path)}" readonly />
        </label>
        <label class="field">
          <span>대상 부모 폴더</span>
          <select data-wiki-folder-move-target="${escapeAttribute(draft.layer)}">
            ${renderWikiFolderMoveOptions(draft.layer, draft.path, draft.targetParentPath)}
          </select>
        </label>
        <div class="wiki-move-preview ${samePath ? 'muted' : ''}">
          <span>Preview</span>
          <code>${escapeHtml(targetPath)}</code>
        </div>
        <div class="toolbar wrap wiki-folder-draft-actions">
          <button type="button" data-wiki-folder-move-save="1" ${samePath ? 'disabled' : ''}>이동</button>
          <button type="button" class="secondary" data-wiki-folder-move-cancel="1">취소</button>
        </div>
      </section>
    `;
  }

  function renderWikiFolderOptions(layer, selectedPath = '') {
    const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
    const folders = wikiFolders(layerValue)
      .filter((row) => String(row.path || '').startsWith(`${layerValue}/`))
      .sort((a, b) => String(a.path || '').localeCompare(String(b.path || ''), 'ko'));
    const rootLabel = layerValue === 'raw' ? 'Sources root' : 'Wiki root';
    const rootValue = layerValue;
    return [
      `<option value="${escapeAttribute(rootValue)}" ${selectedPath === rootValue ? 'selected' : ''}>${escapeHtml(rootLabel)}</option>`,
      ...folders.map((row) => `<option value="${escapeAttribute(row.path)}" ${selectedPath === row.path ? 'selected' : ''}>${escapeHtml(row.path)}</option>`)
    ].join('');
  }

  function renderWikiMoveControl(doc) {
    if (!canMoveWikiDoc(doc)) return '';
    const layer = doc.layer === 'raw' ? 'raw' : 'wiki';
    return `
      <select class="wiki-folder-move-select" data-wiki-move-doc-folder="${escapeAttribute(doc.path)}" aria-label="폴더로 이동">
        ${renderWikiFolderOptions(layer, wikiDocFolderPath(doc))}
      </select>
    `;
  }

  function renderWikiBulkMoveBar(layer) {
    const layerValue = wikiTreeLayer(layer);
    const selectedDocs = selectedWikiMoveDocs(layerValue);
    const deleteDocs = selectedWikiDeleteDocs(layerValue);
    const count = selectedDocs.length;
    const target = String(knowledgeState.wikiBulkMoveTargetByLayer?.[layerValue] || layerValue);
    const disabled = count === 0;
    const deleteDisabled = deleteDocs.length === 0;
    const deleteButton = layerValue === 'wiki'
      ? `<button type="button" class="danger" data-wiki-bulk-delete="${escapeAttribute(layerValue)}" ${deleteDisabled ? 'disabled' : ''}>삭제</button>`
      : '';
    return `
      <section class="knowledge-rail-panel wiki-bulk-move-panel ${disabled ? 'is-idle' : ''}" data-wiki-bulk-move-panel="${escapeAttribute(layerValue)}">
        <div class="wiki-bulk-move-copy">
          <strong>${escapeHtml(`선택 ${formatCount(count)}개`)}</strong>
          <span>${escapeHtml(disabled ? '이동할 문서를 선택하세요.' : '선택한 문서를 한 번에 폴더로 이동합니다.')}</span>
        </div>
        <div class="wiki-bulk-move-controls">
          <select data-wiki-bulk-move-target="${escapeAttribute(layerValue)}" ${disabled ? 'disabled' : ''}>
            ${renderWikiFolderOptions(layerValue, target)}
          </select>
          ${deleteButton}
          <button type="button" class="secondary" data-wiki-clear-move-selection="${escapeAttribute(layerValue)}" ${disabled ? 'disabled' : ''}>해제</button>
          <button type="button" data-wiki-bulk-move="${escapeAttribute(layerValue)}" ${disabled ? 'disabled' : ''}>이동</button>
        </div>
      </section>
    `;
  }

  function wikiSelectionModeEnabled(layer) {
    return Boolean(knowledgeState.wikiSelectionModeByLayer?.[wikiTreeLayer(layer)]);
  }

  function renderWikiSelectionModeToggle(layer) {
    const layerValue = wikiTreeLayer(layer);
    const active = wikiSelectionModeEnabled(layerValue);
    return `<button type="button" class="secondary slim-btn wiki-selection-mode-toggle ${active ? 'active' : ''}" data-wiki-toggle-selection-mode="${escapeAttribute(layerValue)}" aria-pressed="${active ? 'true' : 'false'}">${active ? '선택 종료' : '여러 항목'}</button>`;
  }

  function renderWikiTreeDocActions(row) {
    const pathValue = String(row?.path || '').trim();
    if (!pathValue) return '';
    const editable = canEditWikiDoc(row);
    const moveable = canMoveWikiDoc(row);
    const deletable = canDeleteWikiDoc(row);
    const reorderable = editable && wikiPathLayer(pathValue, row.layer || 'wiki') === 'wiki';
    if (!editable && !moveable && !deletable) return '';
    return `
      <details class="wiki-tree-action-menu wiki-tree-doc-actions">
        <summary aria-label="${escapeAttribute(`${wikiTreeLeafTitle(row)} 관리`)}" title="관리">
          <svg class="wiki-tree-more-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <circle cx="3" cy="8" r="1.25"></circle>
            <circle cx="8" cy="8" r="1.25"></circle>
            <circle cx="13" cy="8" r="1.25"></circle>
          </svg>
        </summary>
        <div class="wiki-tree-action-popover" role="group" aria-label="문서 작업">
          ${editable ? `<button type="button" class="secondary slim-btn" data-wiki-edit-doc="${escapeAttribute(pathValue)}">이름·내용 편집</button>` : ''}
          ${moveable ? `
            <label class="wiki-tree-action-field">
              <span>폴더 이동</span>
              ${renderWikiMoveControl(row)}
            </label>
          ` : ''}
          ${reorderable ? `
            <div class="wiki-tree-reorder-actions" aria-label="Wiki 순서 변경">
              <button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escapeAttribute(pathValue)}" data-wiki-reorder-dir="-1">위로</button>
              <button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escapeAttribute(pathValue)}" data-wiki-reorder-dir="1">아래로</button>
            </div>
          ` : ''}
          ${deletable ? `<button type="button" class="danger slim-btn" data-wiki-delete-doc="${escapeAttribute(pathValue)}">삭제</button>` : ''}
        </div>
      </details>
    `;
  }

  function renderWikiTreeLeaf(row, depth) {
    const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    const active = String(row.path || '') === String(knowledgeState.wikiSelectedPath || '');
    const title = wikiTreeLeafTitle(row);
    const moveable = canMoveWikiDoc(row);
    const checked = isWikiMoveDocSelected(row.path);
    const selectionMode = checked || wikiSelectionModeEnabled(row.layer || wikiPathLayer(row.path));
    return `
      <div class="wiki-tree-row wiki-tree-page-shell ${selectionMode ? 'selection-mode' : ''} depth-${leafDepth}">
        <label class="wiki-tree-select-box" title="여러 항목 선택">
          <input type="checkbox" aria-label="${escapeAttribute(`${title} 여러 항목 선택`)}" data-wiki-select-move-doc="${escapeAttribute(row.path || '')}" data-wiki-select-move-layer="${escapeAttribute(row.layer || wikiPathLayer(row.path))}" ${checked ? 'checked' : ''} ${moveable ? '' : 'disabled'} />
        </label>
        <button type="button" class="wiki-tree-page ${active ? 'active' : ''}" data-wiki-select-doc="${escapeAttribute(row.path || '')}" role="treeitem" aria-selected="${active ? 'true' : 'false'}" aria-label="${escapeAttribute(`${title} 열기`)}">
          ${icon('file-text', 'wiki-tree-document-icon')}
          <span class="wiki-tree-page-copy" title="${escapeAttribute(title)}">
            <strong>${escapeHtml(title)}</strong>
          </span>
          ${active ? '<span class="wiki-tree-active-dot" aria-hidden="true"></span>' : ''}
        </button>
        ${renderWikiTreeDocActions(row)}
      </div>
    `;
  }

  function renderWikiTreeFolderActions(folderPath, layer, rootFolder) {
    return `
      <details class="wiki-tree-action-menu wiki-tree-folder-actions">
        <summary aria-label="${escapeAttribute(`${folderPath} 폴더 관리`)}" title="폴더 관리">
          <svg class="wiki-tree-more-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <circle cx="3" cy="8" r="1.25"></circle>
            <circle cx="8" cy="8" r="1.25"></circle>
            <circle cx="13" cy="8" r="1.25"></circle>
          </svg>
        </summary>
        <div class="wiki-tree-action-popover" role="group" aria-label="폴더 작업">
          <button type="button" class="secondary slim-btn" data-wiki-add-folder="${escapeAttribute(folderPath)}" data-wiki-folder-layer="${escapeAttribute(layer)}">하위 폴더 추가</button>
          ${rootFolder ? '' : `
            <button type="button" class="secondary slim-btn" data-wiki-rename-folder="${escapeAttribute(folderPath)}" data-wiki-folder-layer="${escapeAttribute(layer)}">이름 변경</button>
            <button type="button" class="secondary slim-btn" data-wiki-move-folder="${escapeAttribute(folderPath)}" data-wiki-folder-layer="${escapeAttribute(layer)}">이동</button>
            <button type="button" class="danger slim-btn" data-wiki-delete-folder="${escapeAttribute(folderPath)}" data-wiki-folder-layer="${escapeAttribute(layer)}">삭제</button>
          `}
        </div>
      </details>
    `;
  }

  function wikiTreeRenderedPageLimit(node, context = {}) {
    if (!context.largeTree || context.filterActive) return Number.POSITIVE_INFINITY;
    if (!node || !Array.isArray(node.pages)) return Number.POSITIVE_INFINITY;
    return WIKI_TREE_NODE_PAGE_RENDER_LIMIT;
  }

  function renderWikiTreeOverflow(total, rendered, depth) {
    const remaining = Math.max(0, Number(total || 0) - Number(rendered || 0));
    if (!remaining) return '';
    const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    return `
      <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="note">
        <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
        <span class="wiki-tree-page-copy">
          <strong>${escapeHtml(`추가 ${formatCount(remaining)}개`)}</strong>
          <small>더 보기</small>
        </span>
      </div>
    `;
  }

  function renderWikiTreeLoadMoreRow(payload, depth, layer, parentPath) {
    const docs = Array.isArray(payload?.docs) ? payload.docs : [];
    const remaining = Math.max(0, Number(payload?.direct_doc_count || 0) - docs.length);
    if (!remaining || !wikiTreeHasMoreDocs(payload)) return '';
    const layerValue = wikiTreeLayer(layer);
    const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
    const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    return `
      <button type="button" class="wiki-tree-row wiki-tree-overflow wiki-tree-load-more depth-${leafDepth}" data-wiki-tree-load-more="${escapeAttribute(pathValue)}" data-wiki-tree-layer="${escapeAttribute(layerValue)}">
        <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
        <span class="wiki-tree-page-copy">
          <strong>${escapeHtml(`추가 ${formatCount(remaining)}개`)}</strong>
          <small>아래로 스크롤하면 더 불러옵니다.</small>
        </span>
      </button>
    `;
  }

  function renderWikiFilterLoadMoreRow(layer) {
    const layerValue = wikiTreeLayer(layer);
    const cache = wikiFilterCache(layerValue);
    if (!cache?.hasMore) return '';
    const loading = wikiFilterLoading(layerValue);
    const loaded = Array.isArray(cache.docs) ? cache.docs.length : 0;
    return `
      <button type="button" class="wiki-tree-row wiki-tree-overflow wiki-tree-load-more depth-0" data-wiki-filter-load-more="${escapeAttribute(layerValue)}" ${loading ? 'disabled' : ''}>
        <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
        <span class="wiki-tree-page-copy">
          <strong>${escapeHtml(loading ? 'Loading...' : 'Load more')}</strong>
          <small>${escapeHtml(`${formatCount(loaded)} loaded`)}</small>
        </span>
      </button>
    `;
  }

  function wikiLazyTreeFolderExpanded(folderPath) {
    const key = String(folderPath || '').trim();
    return Boolean(key) && knowledgeState.wikiTreeCollapsedPaths[key] === false;
  }

  function renderWikiTreeLoadingRow(depth) {
    const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    return `
      <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="status">
        <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
        <span class="wiki-tree-page-copy"><strong>불러오는 중</strong></span>
      </div>
    `;
  }

  function renderWikiTreeErrorRow(message, depth) {
    const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    return `
      <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="alert">
        <span class="wiki-tree-page-icon" aria-hidden="true">!</span>
        <span class="wiki-tree-page-copy"><strong>${escapeHtml(message || '목록을 불러오지 못했습니다.')}</strong></span>
      </div>
    `;
  }

  function renderLazyWikiFolder(folder, depth, layer) {
    const folderDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    const folderPath = String(folder?.path || '').trim();
    if (!folderPath) return '';
    const layerValue = wikiTreeLayer(layer || folder.layer);
    const expanded = wikiLazyTreeFolderExpanded(folderPath);
    const childDocCount = Number(folder?.child_doc_count ?? folder?.doc_count ?? 0);
    const rootFolder = folderPath === 'raw' || folderPath === 'wiki';
    const childPayload = expanded ? wikiTreeChildrenForPath(layerValue, folderPath) : null;
    const loading = expanded && isWikiTreePathLoading(layerValue, folderPath);
    const error = expanded ? wikiTreePathError(layerValue, folderPath) : '';
    const childDocs = Array.isArray(childPayload?.docs) ? childPayload.docs : [];
    const childFolders = Array.isArray(childPayload?.folders) ? childPayload.folders : [];
    const fallbackName = folderPath.split('/').filter(Boolean).pop() || folderPath;
    const childHtml = expanded
      ? [
          loading ? renderWikiTreeLoadingRow(folderDepth) : '',
          error ? renderWikiTreeErrorRow(error, folderDepth) : '',
          childDocs.map((row) => renderWikiTreeLeaf(row, folderDepth)).join(''),
          renderWikiTreeLoadMoreRow(childPayload, folderDepth, layerValue, folderPath),
          childFolders.map((child) => renderLazyWikiFolder(child, folderDepth + 1, layerValue)).join('')
        ].join('')
      : '';
    return `
      <section class="wiki-tree-folder depth-${folderDepth}" role="none">
        <button type="button" class="wiki-tree-folder-head" data-wiki-toggle-tree="${escapeAttribute(folderPath)}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}">
          ${icon(expanded ? 'chevron-down' : 'chevron-right', 'wiki-tree-caret')}
          ${icon(expanded ? 'folder-open' : 'folder', 'wiki-tree-folder-icon')}
          <span class="wiki-tree-folder-name">${escapeHtml(folder.name || fallbackName)}</span>
          <span class="wiki-tree-count">${escapeHtml(`${formatCount(childDocCount)}개`)}</span>
        </button>
        ${renderWikiTreeFolderActions(folderPath, layerValue, rootFolder)}
        <div class="wiki-tree-children ${expanded ? '' : 'collapsed'}" role="group">
          ${childHtml}
        </div>
      </section>
    `;
  }

  function renderLazyWikiTree(layer) {
    const layerValue = wikiTreeLayer(layer);
    const rootPath = wikiTreeRootPath(layerValue);
    const root = wikiTreeChildrenForPath(layerValue, rootPath);
    if (isWikiTreePathLoading(layerValue, rootPath)) return renderWikiTreeLoadingRow(0);
    const error = wikiTreePathError(layerValue, rootPath);
    if (error) return renderWikiTreeErrorRow(error, 0);
    if (!root) return '<p class="empty-note">목록을 불러오지 않았습니다.</p>';
    const docs = Array.isArray(root.docs) ? root.docs : [];
    const folders = Array.isArray(root.folders) ? [...root.folders].sort((a, b) => {
      const aName = String(a?.name || '').trim().toLowerCase();
      const bName = String(b?.name || '').trim().toLowerCase();
      const aPriority = WIKI_ROOT_FOLDER_ORDER.indexOf(aName);
      const bPriority = WIKI_ROOT_FOLDER_ORDER.indexOf(bName);
      if (aPriority >= 0 || bPriority >= 0) {
        if (aPriority < 0) return 1;
        if (bPriority < 0) return -1;
        if (aPriority !== bPriority) return aPriority - bPriority;
      }
      return Number(a?.sort_order || 0) - Number(b?.sort_order || 0)
        || aName.localeCompare(bName, 'ko');
    }) : [];
    if (!docs.length && !folders.length) return `<p class="empty-note">${layerValue === 'raw' ? 'Source가 없습니다.' : 'Wiki가 없습니다.'}</p>`;
    return `
      <div class="wiki-tree-list" role="tree" aria-label="Wiki tree">
        ${docs.map((row) => renderWikiTreeLeaf(row, 0)).join('')}
        ${renderWikiTreeLoadMoreRow(root, 0, layerValue, rootPath)}
        ${folders.map((folder) => renderLazyWikiFolder(folder, 1, layerValue)).join('')}
      </div>
    `;
  }

  function renderWikiTreeNode(node, depth = 0, context = {}) {
    if (!node) return '';
    const folderDepth = Math.max(0, Math.min(6, Number(depth || 0)));
    const root = node.name === 'root';
    const expanded = root || wikiTreeNodeExpanded(node.parts, context);
    const childDocCount = wikiTreePageCount(node, context);
    const sortedPages = expanded ? [...(node.pages || [])].sort(compareWikiTreePages) : [];
    const pageLimit = wikiTreeRenderedPageLimit(node, context);
    const visiblePages = Number.isFinite(pageLimit) ? sortedPages.slice(0, pageLimit) : sortedPages;
    const pagesHtml = visiblePages
      .map((row) => renderWikiTreeLeaf(row, folderDepth))
      .join('');
    const overflowHtml = renderWikiTreeOverflow(sortedPages.length, visiblePages.length, folderDepth);
    const childrenHtml = expanded
      ? [...node.children.values()]
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
        .map((child) => renderWikiTreeNode(child, folderDepth + 1, context))
        .join('')
      : '';
    if (root) return `${pagesHtml}${overflowHtml}${childrenHtml}`;
    const nodeKey = wikiTreeNodeKey(node.parts);
    const layer = node.parts[0] === 'raw' ? 'raw' : 'wiki';
    const rootFolder = nodeKey === 'raw' || nodeKey === 'wiki';
    return `
      <section class="wiki-tree-folder depth-${folderDepth}" role="none">
        <button type="button" class="wiki-tree-folder-head" data-wiki-toggle-tree="${escapeAttribute(nodeKey)}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}">
          ${icon(expanded ? 'chevron-down' : 'chevron-right', 'wiki-tree-caret')}
          ${icon(expanded ? 'folder-open' : 'folder', 'wiki-tree-folder-icon')}
          <span class="wiki-tree-folder-name">${escapeHtml(node.name)}</span>
          <span class="wiki-tree-count">${escapeHtml(`${childDocCount}개`)}</span>
        </button>
        ${renderWikiTreeFolderActions(nodeKey, layer, rootFolder)}
        <div class="wiki-tree-children ${expanded ? '' : 'collapsed'}" role="group">
          ${pagesHtml}${overflowHtml}${childrenHtml}
        </div>
      </section>
    `;
  }

  function renderWikiStructureList(rows, options = {}) {
    const list = Array.isArray(rows) ? rows : [];
    const layer = String(options.layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
    if (!options.filterActive) return renderLazyWikiTree(layer);
    if (wikiFilterLoading(layer) && !list.length) return renderWikiTreeLoadingRow(0);
    const filterError = wikiFilterError(layer);
    if (filterError && !list.length) return renderWikiTreeErrorRow(filterError, 0);
    const context = createWikiTreeRenderContext(list, layer);
    context.filterActive = Boolean(options.filterActive);
    if (!list.length && !wikiFolders(layer).length) return `<p class="empty-note">${layer === 'raw' ? 'Source가 없습니다.' : 'Wiki가 없습니다.'}</p>`;
    return `
      <div class="wiki-tree-list" role="tree" aria-label="Wiki tree">
        ${renderWikiTreeNode(context.tree, 0, context)}
        ${renderWikiFilterLoadMoreRow(layer)}
      </div>
    `;
  }

  function renderWikiNavigatorFilters(rows) {
    const tagSet = new Set();
    wikiDocs().forEach((row) => {
      if (row.layer !== 'wiki') return;
      (Array.isArray(row.tags) ? row.tags : []).forEach((tag) => {
        const value = String(tag || '').trim();
        if (value) tagSet.add(value);
      });
    });
    const tags = [...tagSet].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, 24);
    const filterActive =
      String(knowledgeState.wikiSearchScope || 'all') !== 'all' ||
      String(knowledgeState.wikiCategoryFilter || 'all') !== 'all' ||
      String(knowledgeState.wikiSourceFilter || 'all') !== 'all' ||
      String(knowledgeState.wikiSortMode || 'sidebar') !== 'sidebar' ||
      String(knowledgeState.wikiTagFilter || '').trim();
    return `
      <details class="wiki-filter-details" ${filterActive ? 'open' : ''}>
        <summary>
          <span>필터 / 정렬</span>
          <strong>${escapeHtml(`${rows.length}개`)}</strong>
        </summary>
        <div class="wiki-navigator-filter-grid">
          <label class="field">
            <span>검색 범위</span>
            <select id="wikiSearchScope">
              <option value="all" ${knowledgeState.wikiSearchScope === 'all' ? 'selected' : ''}>전체</option>
              <option value="title" ${knowledgeState.wikiSearchScope === 'title' ? 'selected' : ''}>제목만</option>
              <option value="tag" ${knowledgeState.wikiSearchScope === 'tag' ? 'selected' : ''}>태그만</option>
            </select>
          </label>
          <label class="field">
            <span>카테고리</span>
            <select id="wikiCategoryFilter">
              ${renderWikiCategoryOptions(knowledgeState.wikiCategoryFilter, { includeAll: true })}
            </select>
          </label>
          <label class="field">
            <span>Source</span>
            <select id="wikiSourceFilter">
              <option value="all" ${knowledgeState.wikiSourceFilter === 'all' ? 'selected' : ''}>전체</option>
              <option value="linked" ${knowledgeState.wikiSourceFilter === 'linked' ? 'selected' : ''}>Source 연결</option>
              <option value="unlinked" ${knowledgeState.wikiSourceFilter === 'unlinked' ? 'selected' : ''}>Source 없음</option>
            </select>
          </label>
          <label class="field">
            <span>정렬</span>
            <select id="wikiSortMode">
              <option value="sidebar" ${knowledgeState.wikiSortMode === 'sidebar' ? 'selected' : ''}>Sidebar 순서</option>
              <option value="updated" ${knowledgeState.wikiSortMode === 'updated' ? 'selected' : ''}>최근 수정</option>
              <option value="title" ${knowledgeState.wikiSortMode === 'title' ? 'selected' : ''}>Title A-Z</option>
              <option value="source" ${knowledgeState.wikiSortMode === 'source' ? 'selected' : ''}>Source 연결 우선</option>
            </select>
          </label>
        </div>
        ${knowledgeState.wikiTagFilter ? `
          <div class="wiki-active-filter">
            <span class="pill good">#${escapeHtml(knowledgeState.wikiTagFilter)}</span>
            <button type="button" class="secondary slim-btn" data-wiki-clear-tag-filter="1">태그 해제</button>
          </div>
        ` : ''}
        ${tags.length ? `
          <div class="wiki-tag-cloud" aria-label="Wiki tags">
            ${tags.map((tag) => `<button type="button" class="pill subtle wiki-tag-button ${tag === knowledgeState.wikiTagFilter ? 'active' : ''}" data-wiki-filter-tag="${escapeAttribute(tag)}">#${escapeHtml(tag)}</button>`).join('')}
          </div>
        ` : ''}
      </details>
    `;
  }


  return {
    pageCategory: wikiPageCategory,
    sortOrder: wikiSortOrder,
    sortablePagesForCategory: wikiSortablePagesForCategory,
    canEditDoc: canEditWikiDoc,
    canDeleteDoc: canDeleteWikiDoc,
    docs: wikiDocs,
    folders: wikiFolders,
    treeLayer: wikiTreeLayer,
    pathLayer: wikiPathLayer,
    docByPath: wikiDocByPath,
    treeAncestorPaths: wikiTreeAncestorPaths,
    treeRefreshPathsForDocMove: wikiTreeRefreshPathsForDocMove,
    rowsForLayer: wikiRowsForLayer,
    cacheTreeChildren: cacheWikiTreeChildren,
    removeDocPathFromState: removeWikiDocPathFromState,
    rewriteClientPathState: rewriteWikiClientPathState,
    removeClientPathState: removeWikiClientPathState,
    openFolderDraft: openWikiFolderDraft,
    openFolderMoveDraft: openWikiFolderMoveDraft,
    selectedMoveDocs: selectedWikiMoveDocs,
    selectedDeleteDocs: selectedWikiDeleteDocs,
    clearMoveSelection: clearWikiMoveSelection,
    renderStructureList: renderWikiStructureList,
    renderNavigatorFilters: renderWikiNavigatorFilters,
    handleTreeScroll: handleKnowledgeTreeScroll,
    initialPageRenderLimit: WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT,
    nodePageRenderLimit: WIKI_TREE_NODE_PAGE_RENDER_LIMIT,
    filterPageLimit: WIKI_LIST_FILTER_PAGE_LIMIT,
    availableCategories: wikiAvailableCategories,
    renderCategoryOptions: renderWikiCategoryOptions,
    nextSortOrderForCategory: nextWikiSortOrderForCategory,
    filteredRawDocs: filteredWikiRawDocs,
    filteredPages: filteredWikiPages,
    isAdminSystemPath: isAdminWikiSystemPath,
    isGeneratedPath: isGeneratedWikiPath,
    treeRootPath: wikiTreeRootPath,
    normalizeTreeParentPath: normalizeWikiTreeParentPath,
    treeCacheKey: wikiTreeCacheKey,
    treeChildrenForPath: wikiTreeChildrenForPath,
    isTreePathLoading: isWikiTreePathLoading,
    mergeDocs: mergeWikiDocs,
    mergeRowsByPath: mergeWikiRowsByPath,
    parentFolderPathForDoc: wikiParentFolderPathForDoc,
    treeLoadedDocCount: wikiTreeLoadedDocCount,
    treeHasMoreDocs: wikiTreeHasMoreDocs,
    treeNextPageOffset: wikiTreeNextPageOffset,
    filterModeActive: wikiFilterModeActive,
    filterSearchQuery: wikiFilterSearchQuery,
    filterCacheKey: wikiFilterCacheKey,
    filterCache: wikiFilterCache,
    filterLoading: wikiFilterLoading,
    folderDescendantDocCount: wikiFolderDescendantDocCount,
    docFileName: wikiDocFileName,
    setMoveDocSelected: setWikiMoveDocSelected,
    activeFolderDraft: activeWikiFolderDraft,
    activeFolderMoveDraft: activeWikiFolderMoveDraft,
    folderDraftTargetPath: wikiFolderDraftTargetPath,
    folderMoveTargetPath: wikiFolderMoveTargetPath,
    removeTreeCollapsedPathPrefix: removeWikiTreeCollapsedPathPrefix,
    captureListScroll: captureKnowledgeListScroll,
    restoreListScroll: restoreKnowledgeListScroll,
    renderFolderDraftPanel: renderWikiFolderDraftPanel,
    renderFolderMovePanel: renderWikiFolderMovePanel,
    renderFolderOptions: renderWikiFolderOptions,
    renderMoveControl: renderWikiMoveControl,
    renderBulkMoveBar: renderWikiBulkMoveBar,
    selectionModeEnabled: wikiSelectionModeEnabled,
    renderSelectionModeToggle: renderWikiSelectionModeToggle
  };
}

module.exports = { createKnowledgeTree };
