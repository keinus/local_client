import { useSyncExternalStore } from 'react';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';

const { normalizeRagCitationId, isRagCitationSeparatorText } = require('../shared/citations');

export const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
export const CITATION_LINK_PREFIX = 'rag-citation:';

export function normalizeCitationMap(value) {
  if (!value || typeof value !== 'object') return {};
  if (Array.isArray(value)) {
    return value.reduce((out, row) => {
      const id = normalizeRagCitationId(row?.citation_id || row?.id);
      if (id) out[id] = { ...row, citation_id: id };
      return out;
    }, {});
  }
  return Object.entries(value).reduce((out, [key, row]) => {
    const id = normalizeRagCitationId(row?.citation_id || key);
    if (id) out[id] = { ...(row || {}), citation_id: id };
    return out;
  }, {});
}

function createTextNode(value) {
  return {
    type: 'text',
    value: String(value || '')
  };
}

function createCitationLinkNode(citationId, label) {
  return {
    type: 'link',
    url: `${CITATION_LINK_PREFIX}${encodeURIComponent(citationId)}`,
    title: null,
    children: [createTextNode(label || `[${citationId}]`)]
  };
}

function citationGroupNodes(inner, availableIds, openBracket, closeBracket) {
  const text = String(inner || '');
  const tokenRe = /\bD\d{1,4}\b/gi;
  const tokens = [];
  let match;

  while ((match = tokenRe.exec(text))) {
    tokens.push({
      raw: match[0],
      id: normalizeRagCitationId(match[0]),
      start: match.index,
      end: match.index + match[0].length
    });
  }

  if (!tokens.length) return null;
  if (!tokens.some((token) => availableIds.has(token.id))) return null;
  if (!isRagCitationSeparatorText(text.replace(tokenRe, ''))) return null;

  const trimmed = text.trim();
  if (
    tokens.length === 1 &&
    availableIds.has(tokens[0].id) &&
    normalizeRagCitationId(trimmed) === tokens[0].id &&
    openBracket === '[' &&
    closeBracket === ']'
  ) {
    return [createCitationLinkNode(tokens[0].id)];
  }

  const nodes = [createTextNode(openBracket)];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start > cursor) {
      nodes.push(createTextNode(text.slice(cursor, token.start)));
    }
    nodes.push(availableIds.has(token.id) ? createCitationLinkNode(token.id, token.id) : createTextNode(token.raw));
    cursor = token.end;
  }
  if (cursor < text.length) {
    nodes.push(createTextNode(text.slice(cursor)));
  }
  nodes.push(createTextNode(closeBracket));
  return nodes;
}

function splitCitationText(value, availableIds) {
  const source = String(value || '');
  const re = /(\[([^\[\]\n]{1,160})\]|【([^【】\n]{1,160})】)/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = re.exec(source))) {
    const raw = match[0];
    const openBracket = raw.startsWith('【') ? '【' : '[';
    const closeBracket = openBracket === '【' ? '】' : ']';
    const inner = openBracket === '【' ? match[3] : match[2];
    const replacement = citationGroupNodes(inner, availableIds, openBracket, closeBracket);
    if (!replacement) continue;
    if (match.index > lastIndex) {
      parts.push(createTextNode(source.slice(lastIndex, match.index)));
    }
    parts.push(...replacement);
    lastIndex = match.index + raw.length;
  }

  if (!parts.length) return null;
  if (lastIndex < source.length) {
    parts.push(createTextNode(source.slice(lastIndex)));
  }
  return parts;
}

function createCitationLinkPlugin(citationMap) {
  const availableIds = new Set(Object.keys(normalizeCitationMap(citationMap)));
  return () => (tree) => {
    if (!availableIds.size) return;

    const visit = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      if (['link', 'linkReference', 'definition', 'code', 'inlineCode'].includes(node.type)) return;

      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        const child = node.children[index];
        if (child?.type === 'text') {
          const replacement = splitCitationText(child.value, availableIds);
          if (replacement) {
            node.children.splice(index, 1, ...replacement);
          }
          continue;
        }
        visit(child);
      }
    };

    visit(tree);
  };
}

export function createRemarkPlugins(citationMap) {
  const normalized = normalizeCitationMap(citationMap);
  return Object.keys(normalized).length
    ? [...REMARK_PLUGINS, createCitationLinkPlugin(normalized)]
    : REMARK_PLUGINS;
}

// Inline references are React nodes, while the evidence panel belongs to the shell.
let selectedMessage = '';
let selectedCitation = '';
const selectionListeners = new Set<() => void>();

export function setActiveCitation(messageKey = '', citationId = '') {
  if (messageKey === selectedMessage && citationId === selectedCitation) return;
  selectedMessage = messageKey;
  selectedCitation = citationId;
  selectionListeners.forEach((notify) => notify());
}

function subscribeSelection(notify: () => void) {
  selectionListeners.add(notify);
  return () => { selectionListeners.delete(notify); };
}

export function CitationLink({ href, children, citationMap, messageKey }) {
  const citationId = normalizeRagCitationId(decodeURIComponent(href.slice(CITATION_LINK_PREFIX.length)));
  const normalizedMap = normalizeCitationMap(citationMap);
  const citation = normalizedMap[citationId] || null;
  const active = useSyncExternalStore(subscribeSelection, () =>
    Boolean(citation) && messageKey === selectedMessage && citationId === selectedCitation);
  return (
    <button
      type="button"
      className="markdown-citation-btn"
      data-rag-citation-id={citationId}
      aria-current={active || undefined}
      disabled={!citation}
      title={citation ? `${citationId} 근거 보기` : `${citationId} 근거를 찾을 수 없습니다`}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!citation) return;
        window.dispatchEvent(new CustomEvent('chat:citation-click', {
          detail: {
            citationId,
            citation,
            messageKey
          }
        }));
      }}
    >
      {children}
    </button>
  );
}
