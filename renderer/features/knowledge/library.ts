const LAST_WIKI_PATH_KEY = 'knowledge.lastWikiPath';
const LAST_SOURCE_PATH_KEY = 'knowledge.lastSourcePath';
const READER_SCROLL_KEY = 'knowledge.wikiReaderScrollByPath';
const READER_SCROLL_LIMIT = 20;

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
    state.wikiSearchActiveIndex = -1;
    return state;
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

  return {
    hydrate,
    preferredDocument,
    rememberSelection,
    rememberReaderScroll,
    readerScrollFor,
    moveSearchSelection,
    resetSearchSelection
  };
}

module.exports = { createKnowledgeLibrary };
