const findHighlightsByContainer = new WeakMap();

function normalizeFindNamespace(value) {
  const text = String(value || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  return text || 'default';
}

function findHighlightNames(namespace) {
  const safe = normalizeFindNamespace(namespace);
  return {
    match: `localrag-${safe}-find-match`,
    active: `localrag-${safe}-find-active`
  };
}

function supportedHighlightApi() {
  return Boolean(typeof window !== 'undefined' && window.CSS?.highlights && typeof window.Highlight === 'function');
}

function removeHighlightNames(names) {
  if (!supportedHighlightApi() || !names) return;
  try {
    window.CSS.highlights.delete(names.match);
    window.CSS.highlights.delete(names.active);
  } catch {
    // Highlight cleanup is best-effort.
  }
}

export function clearFindHighlights(container, options: any = {}) {
  if (!container) return;
  const previous = findHighlightsByContainer.get(container);
  if (previous?.names) removeHighlightNames(previous.names);
  const namespace = options?.namespace;
  if (namespace) removeHighlightNames(findHighlightNames(namespace));
  findHighlightsByContainer.delete(container);
}

function textNodeExcludedFromFind(node) {
  const parent = node?.parentElement;
  if (!parent) return true;
  if (!String(node.nodeValue || '').trim()) return true;
  return Boolean(parent.closest([
    'script',
    'style',
    'textarea',
    'input',
    'select',
    'button',
    'svg',
    '.message-meta',
    '.message-footer',
    '.message-action',
    '.markdown-copy-btn'
  ].join(',')));
}

function collectFindRanges(container, query) {
  const needle = String(query || '').toLocaleLowerCase();
  if (!container || !needle) return [];
  const ranges = [];
  const walker = document.createTreeWalker(
    container,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        return textNodeExcludedFromFind(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = String(node.nodeValue || '');
    const haystack = text.toLocaleLowerCase();
    let cursor = 0;
    while (cursor <= haystack.length) {
      const index = haystack.indexOf(needle, cursor);
      if (index < 0) break;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      ranges.push(range);
      cursor = index + Math.max(1, needle.length);
    }
  }
  return ranges;
}

function rangeElement(range) {
  const node = range?.startContainer;
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node;
  return node.parentElement || null;
}

export function openContainingDetails(element) {
  for (let el = element; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
  }
}

function scrollRangeIntoView(range) {
  const el = rangeElement(range);
  if (!el || typeof el.scrollIntoView !== 'function') return;
  try {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  } catch {
    el.scrollIntoView();
  }
}

export function applyFindHighlights(container, options: any = {}) {
  if (!container) return { ok: false, supported: supportedHighlightApi(), query: '', matchCount: 0, activeIndex: -1 };
  const query = String(options.query || '').trim();
  const namespace = normalizeFindNamespace(options.namespace);
  const names = findHighlightNames(namespace);
  clearFindHighlights(container, { namespace });
  if (!query) {
    return { ok: true, supported: supportedHighlightApi(), query, matchCount: 0, activeIndex: -1 };
  }
  if (!supportedHighlightApi()) {
    return { ok: false, supported: false, query, matchCount: 0, activeIndex: -1 };
  }

  const ranges = collectFindRanges(container, query);
  const matchCount = ranges.length;
  const activeIndex = matchCount
    ? Math.max(0, Math.min(matchCount - 1, Number(options.activeIndex || 0)))
    : -1;

  try {
    if (matchCount) {
      window.CSS.highlights.set(names.match, new window.Highlight(...ranges));
      window.CSS.highlights.set(names.active, new window.Highlight(ranges[activeIndex]));
    }
    findHighlightsByContainer.set(container, { names, namespace, query, activeIndex, matchCount });
  } catch {
    removeHighlightNames(names);
    findHighlightsByContainer.delete(container);
    return { ok: false, supported: true, query, matchCount: 0, activeIndex: -1 };
  }

  if (options.scroll === true && activeIndex >= 0) {
    openContainingDetails(rangeElement(ranges[activeIndex]));
    scrollRangeIntoView(ranges[activeIndex]);
  }

  return { ok: true, supported: true, query, matchCount, activeIndex };
}

export function refreshFindHighlights(container) {
  const find = container && findHighlightsByContainer.get(container);
  if (find?.query) applyFindHighlights(container, { ...find, scroll: false });
}
