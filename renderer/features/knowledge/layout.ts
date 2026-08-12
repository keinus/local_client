const WIKI_EXPLORER_WIDTH_KEY = 'knowledge.wikiExplorerWidth';
const WIKI_EXPLORER_COLLAPSED_KEY = 'knowledge.wikiExplorerCollapsed';
const WIKI_EXPLORER_MIN_WIDTH = 180;
const WIKI_EXPLORER_MAX_WIDTH = 280;
const WIKI_EXPLORER_DEFAULT_WIDTH = 200;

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
    state.wikiSourceDrawerOpen = false;
    state.wikiOutlineDrawerOpen = false;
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

  function toggleSourceDrawer(open = !state.wikiSourceDrawerOpen) {
    state.wikiSourceDrawerOpen = Boolean(open);
    if (state.wikiSourceDrawerOpen) state.wikiOutlineDrawerOpen = false;
    return state.wikiSourceDrawerOpen;
  }

  function toggleOutlineDrawer(open = !state.wikiOutlineDrawerOpen) {
    state.wikiOutlineDrawerOpen = Boolean(open);
    if (state.wikiOutlineDrawerOpen) state.wikiSourceDrawerOpen = false;
    return state.wikiOutlineDrawerOpen;
  }

  function closeDrawers() {
    state.wikiSourceDrawerOpen = false;
    state.wikiOutlineDrawerOpen = false;
  }

  return {
    hydrate,
    setExplorerWidth,
    toggleExplorer,
    toggleSourceDrawer,
    toggleOutlineDrawer,
    closeDrawers
  };
}

module.exports = { createKnowledgeLayout };
