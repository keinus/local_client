const WIKI_EXPLORER_WIDTH_KEY = 'knowledge.wikiExplorerWidth';
const WIKI_EXPLORER_COLLAPSED_KEY = 'knowledge.wikiExplorerCollapsed';
const WIKI_EXPLORER_MIN_WIDTH = 220;
const WIKI_EXPLORER_MAX_WIDTH = 320;
const WIKI_EXPLORER_DEFAULT_WIDTH = 268;

function createKnowledgeLayout(dependencies: any = {}) {
  const { state = {}, storage = null } = dependencies;

  function preferenceStorage() {
    if (storage) return storage;
    try {
      return globalThis.localStorage || null;
    } catch {
      return null;
    }
  }

  function clampExplorerWidth(value) {
    const numberValue = Number(value);
    if (!Number.isFinite(numberValue)) return WIKI_EXPLORER_DEFAULT_WIDTH;
    return Math.min(WIKI_EXPLORER_MAX_WIDTH, Math.max(WIKI_EXPLORER_MIN_WIDTH, Math.round(numberValue)));
  }

  function persist(key, value) {
    try {
      preferenceStorage()?.setItem(key, String(value));
    } catch {
      // Layout preferences are optional and must never block the Knowledge view.
    }
  }

  function hydrate() {
    let storedWidth = null;
    let storedCollapsed = null;
    try {
      storedWidth = preferenceStorage()?.getItem(WIKI_EXPLORER_WIDTH_KEY) ?? null;
      storedCollapsed = preferenceStorage()?.getItem(WIKI_EXPLORER_COLLAPSED_KEY) ?? null;
    } catch {
      // Fall back to the in-memory defaults when preference storage is unavailable.
    }
    state.wikiExplorerWidth = clampExplorerWidth(storedWidth ?? state.wikiExplorerWidth);
    state.wikiExplorerCollapsed = storedCollapsed === null
      ? Boolean(state.wikiExplorerCollapsed)
      : storedCollapsed === 'true';
    state.wikiDocumentInfoDrawerOpen = false;
    state.wikiExplorerDrawerOpen = false;
    return state;
  }

  function setExplorerWidth(width) {
    state.wikiExplorerWidth = clampExplorerWidth(width);
    persist(WIKI_EXPLORER_WIDTH_KEY, state.wikiExplorerWidth);
    return state.wikiExplorerWidth;
  }

  function toggleExplorer(collapsed = !state.wikiExplorerCollapsed) {
    state.wikiExplorerCollapsed = Boolean(collapsed);
    persist(WIKI_EXPLORER_COLLAPSED_KEY, state.wikiExplorerCollapsed);
    return state.wikiExplorerCollapsed;
  }

  function toggleExplorerDrawer(open = !state.wikiExplorerDrawerOpen) {
    state.wikiExplorerDrawerOpen = Boolean(open);
    return state.wikiExplorerDrawerOpen;
  }

  function toggleDocumentInfo(open = !state.wikiDocumentInfoDrawerOpen) {
    state.wikiDocumentInfoDrawerOpen = Boolean(open);
    return state.wikiDocumentInfoDrawerOpen;
  }

  function closeOverlays() {
    state.wikiDocumentInfoDrawerOpen = false;
    state.wikiExplorerDrawerOpen = false;
  }

  return {
    hydrate,
    setExplorerWidth,
    toggleExplorer,
    toggleExplorerDrawer,
    toggleDocumentInfo,
    closeOverlays
  };
}

module.exports = { createKnowledgeLayout };
