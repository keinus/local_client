const WIKI_EXPLORER_COLLAPSED_KEY = 'knowledge.wikiExplorerCollapsed';
const KNOWLEDGE_PANEL_WIDTHS = Object.freeze({
  navigation: { stateKey: 'wikiExplorerWidth', storageKey: 'knowledge.wikiExplorerWidth', min: 200, max: 480, defaultWidth: 232 },
  source: { stateKey: 'knowledgeSourceExplorerWidth', storageKey: 'knowledge.sourceExplorerWidth', min: 220, max: 600, defaultWidth: 260 },
  context: { stateKey: 'knowledgeContextWidth', storageKey: 'knowledge.contextWidth', min: 240, max: 560, defaultWidth: 304 }
});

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

  function clampPanelWidth(panel, value) {
    const settings = KNOWLEDGE_PANEL_WIDTHS[panel];
    const numberValue = Number(value);
    if (value == null || value === '' || !Number.isFinite(numberValue)) return settings.defaultWidth;
    return Math.min(settings.max, Math.max(settings.min, Math.round(numberValue)));
  }

  function persist(key, value) {
    try {
      preferenceStorage()?.setItem(key, String(value));
    } catch {
      // Layout preferences are optional and must never block the Knowledge view.
    }
  }

  function hydrate() {
    let storedCollapsed = null;
    try {
      storedCollapsed = preferenceStorage()?.getItem(WIKI_EXPLORER_COLLAPSED_KEY) ?? null;
    } catch {
      // Fall back to the in-memory defaults when preference storage is unavailable.
    }
    for (const [panel, settings] of Object.entries(KNOWLEDGE_PANEL_WIDTHS)) {
      let storedWidth = null;
      try { storedWidth = preferenceStorage()?.getItem(settings.storageKey) ?? null; } catch { /* Use the in-memory width. */ }
      state[settings.stateKey] = clampPanelWidth(panel, storedWidth ?? state[settings.stateKey]);
    }
    state.wikiExplorerCollapsed = storedCollapsed === null
      ? Boolean(state.wikiExplorerCollapsed)
      : storedCollapsed === 'true';
    state.wikiDocumentInfoDrawerOpen = false;
    state.wikiExplorerDrawerOpen = false;
    return state;
  }

  function setExplorerWidth(width) {
    return setPanelWidth('navigation', width);
  }

  function setPanelWidth(panel, width, options = {}) {
    const settings = KNOWLEDGE_PANEL_WIDTHS[panel];
    if (!settings) return null;
    state[settings.stateKey] = clampPanelWidth(panel, width);
    if (options.persist !== false) persist(settings.storageKey, state[settings.stateKey]);
    return state[settings.stateKey];
  }

  function resetPanelWidth(panel) {
    const settings = KNOWLEDGE_PANEL_WIDTHS[panel];
    return settings ? setPanelWidth(panel, settings.defaultWidth) : null;
  }

  function panelWidths(options = {}) {
    const viewport = Number(options.viewportWidth) || 1440;
    const stage = Math.max(0, Number(options.stageWidth) || viewport);
    const wikiEditing = state.knowledgeTab !== 'raw' && ['edit', 'create'].includes(state.wikiEditorMode);
    const navigationDocked = viewport >= (wikiEditing ? 1180 : 900) && !state.wikiExplorerCollapsed;
    const contextDocked = viewport >= 1180 && state.knowledgeSurface !== 'catalog' && options.hasContext && state.wikiDocumentInfoDrawerOpen;
    const minimumContent = state.knowledgeTab === 'raw' ? 540 : wikiEditing ? 640 : 360;
    const widths = Object.fromEntries(Object.entries(KNOWLEDGE_PANEL_WIDTHS).map(([panel, settings]) => [panel, {
      width: clampPanelWidth(panel, state[settings.stateKey]), min: settings.min, max: settings.max
    }]));
    const bound = (panel, available) => {
      const result = widths[panel];
      result.max = Math.max(result.min, Math.min(result.max, Math.floor(available)));
      result.width = Math.min(result.width, result.max);
    };
    bound('context', contextDocked ? stage - minimumContent - (navigationDocked ? widths.navigation.min : 0) : stage - 40);
    bound('navigation', navigationDocked ? stage - minimumContent - (contextDocked ? widths.context.width : 0) : stage - 40);
    if (contextDocked) bound('context', stage - minimumContent - (navigationDocked ? widths.navigation.width : 0));
    const contentWidth = stage - (navigationDocked ? widths.navigation.width : 0) - (contextDocked ? widths.context.width : 0);
    bound('source', contentWidth - 320);
    return widths;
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
    setPanelWidth,
    resetPanelWidth,
    panelWidths,
    toggleExplorer,
    toggleExplorerDrawer,
    toggleDocumentInfo,
    closeOverlays
  };
}

module.exports = { createKnowledgeLayout };
