import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeHighlight from 'rehype-highlight';
import mermaid from 'mermaid';
import DOMPurify from 'dompurify';
import { KnowledgeAssetImage, KnowledgeAssetOwner } from './knowledge-asset-image';

const { parseThinkTaggedContent } = require('../src/thinkingContent');
const viewers = new WeakMap();
const CodeDisplayContext = React.createContext(null);
const CodeSectionContext = React.createContext(0);
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
const CITATION_LINK_PREFIX = 'rag-citation:';
const STARUML_LANGUAGES = new Set(['staruml', 'star-uml', 'star_uml']);
const UML_LANGUAGES = new Set(['uml', 'plantuml', 'puml', ...STARUML_LANGUAGES]);
const HTML_PREVIEW_LANGUAGES = new Set(['html', 'htm']);
const SCROLL_RESTORE_FRAME_COUNT = 2;
const MARKDOWN_HTML_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames || []), 'mark'],
  protocols: {
    ...(defaultSchema.protocols || {}),
    href: [...(defaultSchema.protocols?.href || []), 'rag-citation'],
    src: [...(defaultSchema.protocols?.src || []), 'kb-asset']
  }
};
const REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeSanitize, MARKDOWN_HTML_SANITIZE_SCHEMA],
  rehypeSlug,
  [
    rehypeAutolinkHeadings,
    {
      behavior: 'append',
      properties: {
        className: ['markdown-anchor'],
        ariaLabel: 'Jump to heading'
      },
      content: {
        type: 'text',
        value: '#'
      }
    }
  ],
  rehypeHighlight
];

let mermaidInitialized = false;
let mermaidSequence = 0;
const mermaidRenderCache = new Map();
const MERMAID_RENDER_CACHE_LIMIT = 80;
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
  return Boolean(window.CSS?.highlights && typeof window.Highlight === 'function');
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

function clearFindHighlights(container, options: any = {}) {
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

function openContainingDetails(element) {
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

function applyFindHighlights(container, options: any = {}) {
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

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function scrollDistanceFromEnd(el, axis = 'y') {
  if (!el) return 0;
  if (axis === 'x') {
    return Math.max(0, Number(el.scrollWidth || 0) - Number(el.scrollLeft || 0) - Number(el.clientWidth || 0));
  }
  return Math.max(0, Number(el.scrollHeight || 0) - Number(el.scrollTop || 0) - Number(el.clientHeight || 0));
}

function canScrollElement(el) {
  if (!el || typeof window.getComputedStyle !== 'function') return false;
  const style = window.getComputedStyle(el);
  const yScrollable = /(auto|scroll|overlay)/.test(style.overflowY || '') && Number(el.scrollHeight || 0) > Number(el.clientHeight || 0) + 1;
  const xScrollable = /(auto|scroll|overlay)/.test(style.overflowX || '') && Number(el.scrollWidth || 0) > Number(el.clientWidth || 0) + 1;
  return yScrollable || xScrollable;
}

function isConnectedScrollElement(el) {
  if (!el) return false;
  return el === document.scrollingElement || document.documentElement.contains(el);
}

function captureScrollTarget(el) {
  return {
    el,
    top: Number(el.scrollTop || 0),
    left: Number(el.scrollLeft || 0),
    bottomDistance: scrollDistanceFromEnd(el, 'y'),
    rightDistance: scrollDistanceFromEnd(el, 'x'),
    pinnedToBottom: scrollDistanceFromEnd(el, 'y') <= 4,
    pinnedToRight: scrollDistanceFromEnd(el, 'x') <= 4
  };
}

function captureScrollableAncestors(container) {
  if (!container) return [];
  const seen = new Set();
  const targets = [];
  const addTarget = (el, force = false) => {
    if (!el || seen.has(el)) return;
    // Agentic's transcript controller owns anchoring and explicit result jumps.
    if (el.dataset?.scrollOwner === 'agentic') return;
    const scrollable = force
      ? Number(el.scrollHeight || 0) > Number(el.clientHeight || 0) + 1 || Number(el.scrollWidth || 0) > Number(el.clientWidth || 0) + 1
      : canScrollElement(el);
    if (!scrollable) return;
    seen.add(el);
    targets.push(captureScrollTarget(el));
  };

  for (let el = container; el; el = el.parentElement) {
    addTarget(el);
  }
  addTarget(document.scrollingElement || document.documentElement, true);
  return targets;
}

function restoreScrollTargets(targets) {
  (Array.isArray(targets) ? targets : []).forEach((target) => {
    const el = target?.el;
    if (!isConnectedScrollElement(el)) return;
    const maxTop = Math.max(0, Number(el.scrollHeight || 0) - Number(el.clientHeight || 0));
    const maxLeft = Math.max(0, Number(el.scrollWidth || 0) - Number(el.clientWidth || 0));
    const nextTop = target.pinnedToBottom ? maxTop - Number(target.bottomDistance || 0) : Number(target.top || 0);
    const nextLeft = target.pinnedToRight ? maxLeft - Number(target.rightDistance || 0) : Number(target.left || 0);
    el.scrollTop = clampNumber(nextTop, 0, maxTop);
    el.scrollLeft = clampNumber(nextLeft, 0, maxLeft);
  });
}

function scheduleScrollRestore(targets) {
  if (!Array.isArray(targets) || !targets.length) return;
  let remaining = SCROLL_RESTORE_FRAME_COUNT;
  const restore = () => {
    restoreScrollTargets(targets);
    remaining -= 1;
    if (remaining > 0) window.requestAnimationFrame(restore);
  };
  window.requestAnimationFrame(restore);
}

function preserveScrollDuring(container, callback) {
  const targets = captureScrollableAncestors(container);
  try {
    return callback();
  } finally {
    scheduleScrollRestore(targets);
  }
}

function pickResponsiveLayout(width) {
  const safeWidth = Math.max(320, Math.round(Number(width) || 0));
  const layoutName =
    safeWidth >= 1500 ? 'cinema' : safeWidth >= 1120 ? 'wide' : safeWidth >= 760 ? 'cozy' : 'compact';

  if (layoutName === 'cinema') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 64, 1040, 1480)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.62), 420, 900)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 160, 920, 1040)}px`,
      proseSize: '16.8px',
      proseLineHeight: '1.82',
      blockGap: '18px',
      blockPadding: '20px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'wide') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 40, 900, 1260)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.64), 400, 800)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 120, 840, 960)}px`,
      proseSize: '16px',
      proseLineHeight: '1.76',
      blockGap: '16px',
      blockPadding: '18px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'cozy') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.68), 360, 620)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      proseSize: '15px',
      proseLineHeight: '1.72',
      blockGap: '14px',
      blockPadding: '16px',
      tableMinWidth: '420px',
      mermaidWidth: '100%'
    };
  }

  return {
    name: layoutName,
    assistantMaxWidth: `${clampNumber(safeWidth - 16, 300, 720)}px`,
    userMaxWidth: `${clampNumber(safeWidth - 20, 260, 620)}px`,
    proseMaxWidth: '100%',
    proseSize: '14px',
    proseLineHeight: '1.68',
    blockGap: '12px',
    blockPadding: '14px',
    tableMinWidth: '360px',
    mermaidWidth: '100%'
  };
}

function applyResponsiveLayout(container, width) {
  if (!container) return pickResponsiveLayout(width);
  const availableWidth = width || container.clientWidth || container.getBoundingClientRect().width || 0;
  const layout = pickResponsiveLayout(availableWidth);
  container.dataset.layout = layout.name;
  if (container.closest('.workspace-focus-canvas, .agentic-run-canvas')) {
    layout.assistantMaxWidth = '100%';
    layout.userMaxWidth = 'min(88%, 580px)';
    layout.proseMaxWidth = '100%';
    layout.proseSize = '15px';
    layout.proseLineHeight = '1.75';
    layout.blockGap = '15px';
  }
  container.style.setProperty('--assistant-message-max-width', layout.assistantMaxWidth);
  container.style.setProperty('--user-message-max-width', layout.userMaxWidth);
  container.style.setProperty('--markdown-content-max-width', layout.assistantMaxWidth);
  container.style.setProperty('--markdown-prose-max-width', layout.proseMaxWidth);
  container.style.setProperty('--chat-prose-size', layout.proseSize);
  container.style.setProperty('--chat-prose-line-height', layout.proseLineHeight);
  container.style.setProperty('--chat-block-gap', layout.blockGap);
  container.style.setProperty('--chat-block-padding', layout.blockPadding);
  container.style.setProperty('--markdown-table-min-width', layout.tableMinWidth);
  container.style.setProperty('--chat-mermaid-width', layout.mermaidWidth);
  return layout;
}

function initMermaid() {
  if (mermaidInitialized) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'neutral',
    suppressErrorRendering: true,
    flowchart: { htmlLabels: false },
    fontFamily: 'Noto Sans KR, Noto Sans CJK KR, Malgun Gothic, Segoe UI, sans-serif'
  });
  mermaidInitialized = true;
}

function sanitizeMermaidSvg(value) {
  const source = String(value || '');
  const parser = new DOMParser();
  const sourceDocument = parser.parseFromString(source, 'image/svg+xml');
  if (sourceDocument.querySelector('parsererror')) throw new Error('mermaid_svg_parse_failed');
  const sanitizedLabels = Array.from(sourceDocument.querySelectorAll('foreignObject')).map((foreignObject) => (
    DOMPurify.sanitize(foreignObject.innerHTML, {
      ALLOWED_TAGS: ['div', 'span', 'p', 'br'],
      ALLOWED_ATTR: ['class', 'xmlns'],
      ALLOW_UNKNOWN_PROTOCOLS: false
    })
  ));
  const sanitized = DOMPurify.sanitize(source, {
    ADD_TAGS: ['foreignObject'],
    ADD_ATTR: ['xmlns'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
    ALLOW_UNKNOWN_PROTOCOLS: false
  });
  if (!/<svg(?:\s|>)/i.test(sanitized)) throw new Error('mermaid_svg_sanitization_failed');
  const sanitizedDocument = parser.parseFromString(sanitized, 'image/svg+xml');
  if (sanitizedDocument.querySelector('parsererror')) throw new Error('mermaid_svg_sanitization_failed');
  Array.from(sanitizedDocument.querySelectorAll('foreignObject')).forEach((foreignObject, index) => {
    const template = document.createElement('template');
    template.innerHTML = sanitizedLabels[index] || '';
    const fragment = sanitizedDocument.importNode(template.content, true);
    foreignObject.replaceChildren(fragment);
  });
  return new XMLSerializer().serializeToString(sanitizedDocument.documentElement);
}

function cacheMermaidRender(key, value) {
  if (!key) return;
  if (mermaidRenderCache.has(key)) mermaidRenderCache.delete(key);
  mermaidRenderCache.set(key, value);
  while (mermaidRenderCache.size > MERMAID_RENDER_CACHE_LIMIT) {
    const oldestKey = mermaidRenderCache.keys().next().value;
    mermaidRenderCache.delete(oldestKey);
  }
}

function joinClassNames(...parts) {
  return parts.filter(Boolean).join(' ');
}

function parseLanguage(className) {
  const match = /language-([A-Za-z0-9_-]+)/.exec(String(className || ''));
  return match ? match[1].toLowerCase() : '';
}

function flattenText(value) {
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(flattenText).join('');
  if (React.isValidElement(value)) return flattenText(value.props?.children);
  return '';
}

function isPreviewableHtmlBlock(language, codeText) {
  const lang = String(language || '').trim().toLowerCase();
  if (HTML_PREVIEW_LANGUAGES.has(lang)) return true;
  const text = String(codeText || '').trim();
  return /^<!doctype\s+html\b/i.test(text) || /<html(?:\s|>)/i.test(text);
}

function normalizeCitationId(value) {
  const match = String(value || '').trim().match(/^D(\d+)$/i);
  return match ? `D${Number(match[1])}` : '';
}

function normalizeCitationMap(value) {
  if (!value || typeof value !== 'object') return {};
  if (Array.isArray(value)) {
    return value.reduce((out, row) => {
      const id = normalizeCitationId(row?.citation_id || row?.id);
      if (id) out[id] = { ...row, citation_id: id };
      return out;
    }, {});
  }
  return Object.entries(value).reduce((out, [key, row]) => {
    const id = normalizeCitationId(row?.citation_id || key);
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

function isCitationSeparatorText(value) {
  const stripped = String(value || '')
    .replace(/\band\b/gi, '')
    .replace(/및|그리고|와|과/g, '')
    .replace(/[\s,;:/\\|&+·ㆍ、，.。-]+/g, '');
  return stripped.length === 0;
}

function citationGroupNodes(inner, availableIds, openBracket, closeBracket) {
  const text = String(inner || '');
  const tokenRe = /\bD\d{1,4}\b/gi;
  const tokens = [];
  let match;

  while ((match = tokenRe.exec(text))) {
    tokens.push({
      raw: match[0],
      id: normalizeCitationId(match[0]),
      start: match.index,
      end: match.index + match[0].length
    });
  }

  if (!tokens.length) return null;
  if (!tokens.some((token) => availableIds.has(token.id))) return null;
  if (!isCitationSeparatorText(text.replace(tokenRe, ''))) return null;

  const trimmed = text.trim();
  if (
    tokens.length === 1 &&
    availableIds.has(tokens[0].id) &&
    normalizeCitationId(trimmed) === tokens[0].id &&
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

function createRemarkPlugins(citationMap) {
  const normalized = normalizeCitationMap(citationMap);
  return Object.keys(normalized).length
    ? [...REMARK_PLUGINS, createCitationLinkPlugin(normalized)]
    : REMARK_PLUGINS;
}

function markdownUrlTransform(url, key?, node?) {
  const value = String(url || '');
  if (key === 'src' && node?.tagName === 'img' && /^kb-asset:[a-f0-9]{64}$/.test(value)) return value;
  if (value.startsWith(CITATION_LINK_PREFIX)) return value;
  return defaultUrlTransform(value);
}

function parseMessageSections(content) {
  return parseThinkTaggedContent(content);
}

async function copyText(text) {
  const normalized = String(text == null ? '' : text);
  if (!normalized) return false;

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(normalized);
      return true;
    } catch {
      // Fall back to selection-based copy below.
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = normalized;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, normalized.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

function formatTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('ko-KR');
}

function CopyButton({ text, label = 'Copy', doneLabel = 'Copied', className = '' }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [text]);

  async function handleClick() {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button
      type="button"
      className={joinClassNames('markdown-copy-btn', className)}
      onClick={handleClick}
      aria-label={label}
    >
      {copied ? doneLabel : label}
    </button>
  );
}

function normalizeWrappedLabel(value) {
  const trimmed = String(value == null ? '' : value).trim();
  if (!trimmed) return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeLookupKey(value) {
  return normalizeWrappedLabel(value).replace(/\s+/g, ' ').trim().toLowerCase();
}

function escapeMermaidLabel(value) {
  return String(value == null ? '' : value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;');
}

function makeCompatId(prefix, value, index) {
  const base = normalizeWrappedLabel(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}_${base || 'node'}_${index}`;
}

function stripUmlEnvelope(source) {
  return String(source || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !/^@startuml\b/i.test(trimmed) && !/^@enduml\b/i.test(trimmed);
    })
    .join('\n')
    .trim();
}

function firstNonEmptyLine(source) {
  return String(source || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) || '';
}

function isMermaidDiagramHeader(line) {
  return /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|requirementDiagram|quadrantChart|xychart-beta|block-beta|architecture|packet-beta|kanban|sankey-beta|radar-beta|treemap)\b/i.test(
    String(line || '').trim()
  );
}

function preprocessSequenceUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const lines = body.split('\n');
  const output = ['sequenceDiagram'];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|header\b|footer\b|legend\b|endlegend\b|scale\b|newpage\b)/i.test(line)) continue;

    const declaration = /^(participant|actor|boundary|control|entity|database|collections|queue)\s+(.+)$/i.exec(line);
    if (declaration) {
      const keyword = /^actor$/i.test(declaration[1]) ? 'actor' : 'participant';
      const aliasMatch = /^"(.+?)"\s+as\s+([A-Za-z0-9_]+)$/i.exec(declaration[2]) || /^(.+?)\s+as\s+([A-Za-z0-9_]+)$/i.exec(declaration[2]);
      if (aliasMatch) {
        output.push(`${keyword} ${aliasMatch[2]} as ${normalizeWrappedLabel(aliasMatch[1])}`);
      } else {
        const label = normalizeWrappedLabel(declaration[2]);
        output.push(/\s/.test(label) ? `${keyword} ${makeCompatId('participant', label, output.length)} as ${label}` : `${keyword} ${label}`);
      }
      continue;
    }

    if (/^(autonumber|activate\b|deactivate\b|destroy\b|create\b|loop\b|alt\b|else\b|opt\b|par\b|and\b|break\b|critical\b|option\b|end\b|Note\b|box\b|end box\b)/i.test(line)) {
      output.push(line);
      continue;
    }

    const arrow = /^(.*?)\s+([ox<]*[-.]+[->ox]+)\s+(.*?)(?:\s*:\s*(.+))?$/.exec(line);
    if (arrow) {
      let from = normalizeWrappedLabel(arrow[1]);
      let to = normalizeWrappedLabel(arrow[3]);
      const reverse = arrow[2].startsWith('<');
      if (reverse) {
        [from, to] = [to, from];
      }
      const token = arrow[2];
      const mermaidArrow = token.includes('--') || token.includes('..') ? '-->>' : '->>';
      const label = String(arrow[4] || '').trim();
      output.push(`${from}${mermaidArrow}${to}${label ? `: ${label}` : ''}`);
      continue;
    }

    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-sequence',
    note: 'Compatibility render: UML sequence syntax was rendered via Mermaid.'
  };
}

function preprocessClassUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const output = ['classDiagram'];

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|left to right direction\b)/i.test(line)) continue;

    const interfaceMatch = /^interface\s+(.+)$/i.exec(line);
    if (interfaceMatch) {
      output.push(`class ${normalizeWrappedLabel(interfaceMatch[1])}`);
      continue;
    }

    const abstractMatch = /^abstract\s+class\s+(.+)$/i.exec(line);
    if (abstractMatch) {
      output.push(`class ${normalizeWrappedLabel(abstractMatch[1])}`);
      continue;
    }

    const enumMatch = /^enum\s+(.+)$/i.exec(line);
    if (enumMatch) {
      output.push(`class ${normalizeWrappedLabel(enumMatch[1])}`);
      continue;
    }

    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-class',
    note: 'Compatibility render: UML class syntax was rendered via Mermaid.'
  };
}

function preprocessStateUmlSource(source) {
  const body = stripUmlEnvelope(source);
  const output = ['stateDiagram-v2'];

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith("'") || line.startsWith('//')) continue;
    if (/^(skinparam|hide\b|title\b|caption\b|left to right direction\b)/i.test(line)) continue;
    output.push(line);
  }

  return {
    code: output.join('\n'),
    mode: 'uml-state',
    note: 'Compatibility render: UML state syntax was rendered via Mermaid.'
  };
}

function hasSequenceUmlMarkers(body) {
  return (
    /^\s*(participant|actor|boundary|control|entity|database|collections|queue)\b/im.test(body) ||
    /^\s*(autonumber|activate|deactivate|destroy|create|loop|alt|else|opt|par|and|break|critical|option|end|Note|box|end box)\b/im.test(body) ||
    /^\s*.+\s+[ox<]*[-.]+[->ox]+\s+.+?\s*:\s*.+$/m.test(body)
  );
}

function hasClassUmlMarkers(body) {
  return (
    /^\s*(class|interface|enum|abstract\s+class)\b/im.test(body) ||
    /<\|--|--\|>|<\|\.\.|\.\.\|>|--\*|\*--|--o|o--|\.\.>|<\.\./m.test(body)
  );
}

function preprocessUmlSource(source, language = 'uml') {
  const body = stripUmlEnvelope(source);
  const header = firstNonEmptyLine(body);
  const preferClassForAmbiguousRelations = STARUML_LANGUAGES.has(language);
  const hasArrowRelations = /^\s*.+\s+[ox<]*[-.]+[->ox]+\s+.+?(?:\s*:\s*.+)?$/m.test(body);
  if (!body) {
    return { code: String(source || ''), mode: 'native', note: '' };
  }

  if (isMermaidDiagramHeader(header)) {
    return {
      code: body,
      mode: 'uml-mermaid',
      note: 'UML fenced block rendered via Mermaid.'
    };
  }

  if (/\((.+)\)/.test(body) || /^\s*rectangle\s+.+\{$/im.test(body)) {
    const compat = preprocessMermaidSource(`usecaseDiagram\n${body}`);
    return {
      ...compat,
      mode: 'uml-usecase',
      note: 'Compatibility render: UML use-case syntax was rendered via Mermaid.'
    };
  }

  if (/^\s*state\b/im.test(body) || /^\s*\[\*\]/m.test(body)) {
    return preprocessStateUmlSource(body);
  }

  if (hasClassUmlMarkers(body)) {
    return preprocessClassUmlSource(body);
  }

  if (hasSequenceUmlMarkers(body)) {
    if (preferClassForAmbiguousRelations && /^\s*(class|interface|enum|abstract\s+class)\b/im.test(body)) {
      return preprocessClassUmlSource(body);
    }
    return preprocessSequenceUmlSource(body);
  }

  if (preferClassForAmbiguousRelations && hasArrowRelations) {
    return preprocessClassUmlSource(body);
  }

  if (hasArrowRelations) {
    return preprocessSequenceUmlSource(body);
  }

  return {
    code: body,
    mode: 'uml-raw',
    note: 'UML block could not be typed exactly, so the source was passed to Mermaid as-is.'
  };
}

function unwrapUseCaseRef(value) {
  const trimmed = String(value == null ? '' : value).trim();
  const match = /^\((.+)\)$/.exec(trimmed);
  return match ? normalizeWrappedLabel(match[1]) : '';
}

function splitUseCaseRelation(line) {
  const tokens = ['<--', '-->', '<..', '..>', '==>', '<==', '---', '--', '..'];
  let best = null;
  for (const token of tokens) {
    const idx = line.indexOf(token);
    if (idx < 0) continue;
    if (!best || idx < best.idx || (idx === best.idx && token.length > best.token.length)) {
      best = { token, idx };
    }
  }
  if (!best) return null;

  const left = line.slice(0, best.idx).trim();
  let right = line.slice(best.idx + best.token.length).trim();
  let label = '';

  const labelMatch = /^(.*?)(?:\s+:\s+(.+))?$/.exec(right);
  if (labelMatch) {
    right = labelMatch[1].trim();
    label = String(labelMatch[2] || '').trim();
  }

  if (!left || !right) return null;
  return { left, right, token: best.token, label };
}

function preprocessMermaidSource(source) {
  const raw = String(source || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const firstNonEmpty = lines.find((line) => line.trim()) || '';
  const header = firstNonEmpty.trim();

  if (!/^usecaseDiagram$/i.test(header) && !/^useCaseDiagram$/i.test(header)) {
    return {
      code: raw,
      mode: 'native',
      note: ''
    };
  }

  const actors = [];
  const useCases = [];
  const groups = [];
  const actorRefs = new Map();
  const useCaseRefs = new Map();
  const groupRefs = new Map();
  const relations = [];
  let currentGroup = null;

  function ensureGroup(label) {
    const normalized = normalizeWrappedLabel(label);
    const key = normalizeLookupKey(normalized);
    if (groupRefs.has(key)) return groupRefs.get(key);
    const group = {
      id: makeCompatId('group', normalized, groups.length + 1),
      label: normalized || `Group ${groups.length + 1}`,
      itemIds: []
    };
    groups.push(group);
    groupRefs.set(key, group);
    return group;
  }

  function ensureActor(label, alias = '') {
    const finalLabel = normalizeWrappedLabel(label) || normalizeWrappedLabel(alias) || `Actor ${actors.length + 1}`;
    const existing = actorRefs.get(normalizeLookupKey(alias || finalLabel)) || actorRefs.get(normalizeLookupKey(finalLabel));
    if (existing) return existing;

    const actor = {
      id: makeCompatId('actor', alias || finalLabel, actors.length + 1),
      label: finalLabel
    };
    actors.push(actor);
    actorRefs.set(normalizeLookupKey(finalLabel), actor);
    if (alias) actorRefs.set(normalizeLookupKey(alias), actor);
    return actor;
  }

  function ensureUseCase(label, alias = '', group = null) {
    const finalLabel = normalizeWrappedLabel(label) || normalizeWrappedLabel(alias) || `Use Case ${useCases.length + 1}`;
    const key = normalizeLookupKey(alias || finalLabel);
    const existing = useCaseRefs.get(key) || useCaseRefs.get(normalizeLookupKey(finalLabel));
    if (existing) {
      if (group && !existing.groupId) {
        existing.groupId = group.id;
        if (!group.itemIds.includes(existing.id)) group.itemIds.push(existing.id);
      }
      return existing;
    }

    const useCase = {
      id: makeCompatId('usecase', alias || finalLabel, useCases.length + 1),
      label: finalLabel,
      groupId: group ? group.id : ''
    };
    useCases.push(useCase);
    useCaseRefs.set(normalizeLookupKey(finalLabel), useCase);
    if (alias) useCaseRefs.set(normalizeLookupKey(alias), useCase);
    if (group) group.itemIds.push(useCase.id);
    return useCase;
  }

  function resolveEndpoint(ref) {
    const useCaseLabel = unwrapUseCaseRef(ref);
    if (useCaseLabel) return ensureUseCase(useCaseLabel);

    const normalizedRef = normalizeWrappedLabel(ref);
    const actor = actorRefs.get(normalizeLookupKey(normalizedRef));
    if (actor) return actor;

    const useCase = useCaseRefs.get(normalizeLookupKey(normalizedRef));
    if (useCase) return useCase;

    return ensureActor(normalizedRef);
  }

  for (const rawLine of lines.slice(lines.indexOf(firstNonEmpty) + 1)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%')) continue;

    if (line === '}') {
      currentGroup = null;
      continue;
    }

    const rectangleMatch = /^rectangle\s+(.+?)\s*\{$/i.exec(line);
    if (rectangleMatch) {
      currentGroup = ensureGroup(rectangleMatch[1]);
      continue;
    }

    const actorWithAliasMatch = /^actor\s+(.+?)\s+as\s+([A-Za-z0-9_-]+)$/i.exec(line);
    if (actorWithAliasMatch) {
      ensureActor(actorWithAliasMatch[1], actorWithAliasMatch[2]);
      continue;
    }

    const actorMatch = /^actor\s+(.+)$/i.exec(line);
    if (actorMatch) {
      ensureActor(actorMatch[1]);
      continue;
    }

    const useCaseWithAliasMatch = /^\((.+)\)\s+as\s+([A-Za-z0-9_-]+)$/i.exec(line);
    if (useCaseWithAliasMatch) {
      ensureUseCase(useCaseWithAliasMatch[1], useCaseWithAliasMatch[2], currentGroup);
      continue;
    }

    const useCaseMatch = /^\((.+)\)$/.exec(line);
    if (useCaseMatch) {
      ensureUseCase(useCaseMatch[1], '', currentGroup);
      continue;
    }

    const relation = splitUseCaseRelation(line);
    if (relation) {
      const left = resolveEndpoint(relation.left);
      const right = resolveEndpoint(relation.right);
      const reverse = relation.token.startsWith('<');
      relations.push({
        from: reverse ? right.id : left.id,
        to: reverse ? left.id : right.id,
        label: relation.label
      });
    }
  }

  if (!actors.length && !useCases.length) {
    return {
      code: raw,
      mode: 'native',
      note: ''
    };
  }

  const groupedUseCaseIds = new Set();
  const compatLines = [
    'flowchart LR',
    'classDef actorCompat fill:#eef2ff,stroke:#64748b,stroke-width:1.2px,color:#111827;',
    'classDef usecaseCompat fill:#f8fafc,stroke:#64748b,stroke-width:1.2px,color:#111827;'
  ];

  for (const actor of actors) {
    compatLines.push(`${actor.id}["${escapeMermaidLabel(actor.label)}"]`);
  }

  for (const group of groups) {
    compatLines.push(`subgraph ${group.id}["${escapeMermaidLabel(group.label)}"]`);
    for (const itemId of group.itemIds) {
      const useCase = useCases.find((entry) => entry.id === itemId);
      if (!useCase) continue;
      groupedUseCaseIds.add(useCase.id);
      compatLines.push(`  ${useCase.id}(["${escapeMermaidLabel(useCase.label)}"])`);
    }
    compatLines.push('end');
  }

  for (const useCase of useCases) {
    if (groupedUseCaseIds.has(useCase.id)) continue;
    compatLines.push(`${useCase.id}(["${escapeMermaidLabel(useCase.label)}"])`);
  }

  for (const relation of relations) {
    const label = relation.label ? `|${escapeMermaidLabel(relation.label)}|` : '';
    compatLines.push(`${relation.from} -->${label} ${relation.to}`);
  }

  if (actors.length) {
    compatLines.push(`class ${actors.map((entry) => entry.id).join(',')} actorCompat;`);
  }
  if (useCases.length) {
    compatLines.push(`class ${useCases.map((entry) => entry.id).join(',')} usecaseCompat;`);
  }

  return {
    code: compatLines.join('\n'),
    mode: 'usecase-compat',
    note: 'Compatibility render: usecaseDiagram was converted to Mermaid flowchart.'
  };
}

function formatMermaidError(errorText, compatMode) {
  const raw = String(errorText || '').trim();
  if (!raw) return 'Mermaid render failed';
  if (compatMode === 'usecase-compat') {
    return `usecaseDiagram compatibility render failed. ${raw}`;
  }
  return raw;
}

function safeFileTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function parseSvgLength(value, fallback = 0) {
  const text = String(value || '').trim();
  if (!text || text.endsWith('%')) return fallback;
  const n = Number.parseFloat(text);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function svgExportSize(svgElement) {
  const rect = svgElement?.getBoundingClientRect?.();
  const viewBox = svgElement?.viewBox?.baseVal;
  const width =
    Math.ceil(Number(rect?.width || 0)) ||
    Math.ceil(parseSvgLength(svgElement?.getAttribute?.('width'), 0)) ||
    Math.ceil(Number(viewBox?.width || 0)) ||
    1200;
  const height =
    Math.ceil(Number(rect?.height || 0)) ||
    Math.ceil(parseSvgLength(svgElement?.getAttribute?.('height'), 0)) ||
    Math.ceil(Number(viewBox?.height || 0)) ||
    800;
  return {
    width: clampNumber(width, 1, 10000),
    height: clampNumber(height, 1, 10000)
  };
}

function serializedSvgForExport(svgElement, width, height) {
  const clone = svgElement.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }
  return new XMLSerializer().serializeToString(clone);
}

function canvasBlob(canvas, mimeType, quality = 0.92) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas_export_failed'));
    }, mimeType, quality);
  });
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('svg_image_load_failed'));
    image.src = url;
  });
}

function svgDataUrl(svgText) {
  const bytes = new TextEncoder().encode(svgText);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return `data:image/svg+xml;base64,${window.btoa(binary)}`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportSvgElement(svgElement, format = 'png') {
  if (!svgElement) throw new Error('mermaid_svg_missing');
  const normalizedFormat = String(format || 'png').toLowerCase() === 'jpg' ? 'jpeg' : String(format || 'png').toLowerCase();
  const isJpeg = normalizedFormat === 'jpeg';
  const mimeType = isJpeg ? 'image/jpeg' : 'image/png';
  const extension = isJpeg ? 'jpg' : 'png';
  const { width, height } = svgExportSize(svgElement);
  const svgText = serializedSvgForExport(svgElement, width, height);
  const image: any = await loadImageFromUrl(svgDataUrl(svgText));
  const scale = clampNumber(Number(window.devicePixelRatio || 1), 1, 3);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_context_unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await canvasBlob(canvas, mimeType, isJpeg ? 0.92 : undefined);
  downloadBlob(blob, `mermaid-diagram-${safeFileTimestamp()}.${extension}`);
}

function MermaidBlock({ source, layoutTier, language = 'mermaid' }) {
  const compat = useMemo(
    () => (language === 'mermaid' ? preprocessMermaidSource(source) : preprocessUmlSource(source, language)),
    [source, language]
  );
  const languageLabel = UML_LANGUAGES.has(language) ? 'uml' : 'mermaid';
  const renderCacheKey = useMemo(
    () => [languageLabel, compat.mode, compat.code].join('\n---\n'),
    [languageLabel, compat.mode, compat.code]
  );
  const initialCachedRender: any = mermaidRenderCache.get(renderCacheKey) || null;
  const [svg, setSvg] = useState(initialCachedRender?.svg || '');
  const [error, setError] = useState(initialCachedRender?.error || '');
  const [exporting, setExporting] = useState('');
  const bindRef = useRef(null);
  const bindFunctionsRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const graphId = `chat-mermaid-${++mermaidSequence}`;
    const cached: any = mermaidRenderCache.get(renderCacheKey) || null;

    if (cached) {
      setSvg(cached.svg || '');
      setError(cached.error || '');
      bindFunctionsRef.current = null;
      return () => {
        cancelled = true;
      };
    }

    initMermaid();
    setSvg('');
    setError('');
    bindFunctionsRef.current = null;

    (async () => {
      try {
        const rendered = await mermaid.render(graphId, compat.code || '');
        if (cancelled) return;
        bindFunctionsRef.current = rendered.bindFunctions || null;
        const nextSvg = sanitizeMermaidSvg(rendered.svg || '');
        cacheMermaidRender(renderCacheKey, { svg: nextSvg, error: '' });
        setSvg(nextSvg);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err || 'mermaid_render_failed');
        console.warn('[ChatMarkdownViewer] Mermaid render failed:', formatMermaidError(message, compat.mode));
        cacheMermaidRender(renderCacheKey, { svg: '', error: message });
        setError(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [compat.code, compat.mode, renderCacheKey]);

  useEffect(() => {
    if (!svg || !bindRef.current || typeof bindFunctionsRef.current !== 'function') return;
    bindFunctionsRef.current(bindRef.current);
  }, [svg]);

  async function handleExport(format) {
    if (exporting || !bindRef.current) return;
    const svgElement = bindRef.current.querySelector('svg');
    setExporting(format);
    try {
      await exportSvgElement(svgElement, format);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err || 'mermaid_export_failed');
      console.warn('[ChatMarkdownViewer] Mermaid export failed:', message);
    } finally {
      setExporting('');
    }
  }

  return (
    <div className="markdown-code-shell mermaid-shell">
      <div className="markdown-code-toolbar">
        <span className="markdown-code-language">{languageLabel}</span>
        {compat.note ? <span className="markdown-code-note">{compat.note}</span> : <span className="markdown-code-note"></span>}
      </div>
      <div className="mermaid-stage">
        {error ? (
          <div className="mermaid-error" role="alert">
            <strong>Diagram render failed</strong>
            <p>{formatMermaidError(error, compat.mode)}</p>
          </div>
        ) : svg ? (
          <>
            <div className="mermaid-export-toolbar" aria-label="Export Mermaid diagram">
              <button
                type="button"
                className="mermaid-export-btn"
                title="Export Mermaid diagram as PNG"
                aria-label="Export Mermaid diagram as PNG"
                disabled={Boolean(exporting)}
                onClick={() => handleExport('png')}
              >
                <span className="mermaid-export-icon" aria-hidden="true"></span>
                <span className="mermaid-export-format">PNG</span>
              </button>
              <button
                type="button"
                className="mermaid-export-btn"
                title="Export Mermaid diagram as JPG"
                aria-label="Export Mermaid diagram as JPG"
                disabled={Boolean(exporting)}
                onClick={() => handleExport('jpg')}
              >
                <span className="mermaid-export-icon" aria-hidden="true"></span>
                <span className="mermaid-export-format">JPG</span>
              </button>
            </div>
            <div ref={bindRef} className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: svg }} />
          </>
        ) : (
          <div className="mermaid-loading">Rendering diagram...</div>
        )}
      </div>
      <div className="markdown-code-footer">
        <CopyButton text={source} />
      </div>
    </div>
  );
}

function HtmlPreviewButton({ html, title = 'HTML Preview' }) {
  const [state, setState] = useState('idle');
  const disabled = state === 'opening';

  async function handleClick() {
    if (disabled) return;
    const api = (window as any).appApi;
    if (!api || typeof api.previewHtmlSnippet !== 'function') {
      setState('error');
      window.setTimeout(() => setState('idle'), 1500);
      return;
    }
    setState('opening');
    try {
      await api.previewHtmlSnippet({ html, title });
      setState('idle');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err || 'html_preview_failed');
      console.warn('[ChatMarkdownViewer] HTML preview failed:', message);
      setState('error');
      window.setTimeout(() => setState('idle'), 1500);
    }
  }

  return (
    <button
      type="button"
      className={joinClassNames('markdown-copy-btn', 'markdown-html-preview-btn', state === 'error' ? 'error' : '')}
      title="HTML 코드를 내장 브라우저로 렌더링"
      aria-label="HTML 코드를 내장 브라우저로 렌더링"
      disabled={disabled}
      onClick={handleClick}
    >
      {state === 'opening' ? '여는 중' : state === 'error' ? '열기 실패' : '브라우저로 열기'}
    </button>
  );
}

function MarkdownPlainFallback({ content }) {
  return <div className="markdown-plain-fallback">{String(content || '')}</div>;
}

class MarkdownRenderBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    const message = error instanceof Error ? error.message : String(error || 'markdown_render_failed');
    console.warn('[ChatMarkdownViewer] Markdown render failed:', message);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback || null;
    }
    return this.props.children;
  }
}

function MarkdownPre({ children, layoutTier, node, messageKey = '' }) {
  const display = React.useContext(CodeDisplayContext);
  const sectionIndex = React.useContext(CodeSectionContext);
  const blockKey = JSON.stringify([messageKey, sectionIndex, node?.position?.start?.offset || 0]);
  const [mode, setMode] = useState(() => display?.states.get(blockKey) || { wrap: false, wide: false });
  const toggle = (key) => setMode((previous) => {
    const next = { ...previous, [key]: !previous[key] };
    display?.states.set(blockKey, next);
    return next;
  });
  const codeElement = React.Children.toArray(children)[0];
  if (!React.isValidElement(codeElement)) return <pre>{children}</pre>;
  const language = parseLanguage(codeElement.props?.className);
  const codeText = flattenText(codeElement.props?.children).replace(/\n$/, '');
  const canPreviewHtml = isPreviewableHtmlBlock(language, codeText);
  if (language === 'mermaid' || UML_LANGUAGES.has(language)) {
    return <MermaidBlock source={codeText} layoutTier={layoutTier} language={language} />;
  }
  return (
    <div className={joinClassNames('markdown-code-shell', display && mode.wide && 'is-wide', display && mode.wrap && 'is-wrapped')}>
      <div className="markdown-code-toolbar">
        <span className="markdown-code-language">{language || 'text'}</span>
        {display ? <div className="markdown-code-actions">
          {canPreviewHtml ? <HtmlPreviewButton html={codeText} title="HTML Preview" /> : null}
          <button type="button" aria-pressed={mode.wrap} onClick={() => toggle('wrap')}>줄바꿈</button>
          <button type="button" aria-pressed={mode.wide} onClick={() => toggle('wide')}>{mode.wide ? '폭 줄이기' : '넓게 보기'}</button>
          <CopyButton text={codeText} label="복사" />
        </div> : null}
      </div>
      <pre className="markdown-pre">{children}</pre>
      {!display ? <div className="markdown-code-footer">
        {canPreviewHtml ? <HtmlPreviewButton html={codeText} title="HTML Preview" /> : null}
        <CopyButton text={codeText} />
      </div> : null}
    </div>
  );
}

function MarkdownCode({ className, children, ...rest }) {
  const language = parseLanguage(className);
  if (language) {
    return (
      <code {...rest} className={className}>
        {children}
      </code>
    );
  }

  return (
    <code {...rest} className={joinClassNames('markdown-inline-code', className)}>
      {children}
    </code>
  );
}

function navigateMarkdownFragment(event: React.MouseEvent<HTMLAnchorElement>) {
  event.preventDefault();
  const link = event.currentTarget;
  const viewer = link.closest('.markdown-viewer');
  const raw = link.hash.slice(1);
  if (!viewer || !raw) return;
  let fragment;
  try {
    fragment = decodeURIComponent(raw);
  } catch {
    return;
  }
  const prefix = MARKDOWN_HTML_SANITIZE_SCHEMA.clobberPrefix;
  const ids = [fragment, prefix + fragment];
  // GFM keeps non-ASCII footnote IDs percent-encoded in the DOM.
  if (fragment !== raw) ids.push(raw, prefix + raw);
  for (const id of ids) {
    const escaped = CSS.escape(id);
    const target = Array.from(viewer.querySelectorAll<HTMLElement>(`#${escaped}, a[name=${escaped}]`))
      .find(element => element.closest('.markdown-viewer') === viewer);
    if (!target) continue;
    openContainingDetails(target);
    if (!target.matches('a[href], button, input, select, textarea, summary, [tabindex]')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', inline: 'nearest' });
    target.dispatchEvent(new Event('markdown:fragment-navigate', { bubbles: true }));
    return;
  }
}

function MarkdownLink({ href, children, citationMap = {}, messageKey = '', ...rest }) {
  const rawHref = String(href || '');
  if (rawHref.startsWith(CITATION_LINK_PREFIX)) {
    const citationId = normalizeCitationId(decodeURIComponent(rawHref.slice(CITATION_LINK_PREFIX.length)));
    const normalizedMap = normalizeCitationMap(citationMap);
    const citation = normalizedMap[citationId] || null;
    return (
      <button
        type="button"
        className="markdown-citation-btn"
        data-rag-citation-id={citationId}
        disabled={!citation}
        title={citation ? `Open source ${citationId}` : `Source ${citationId} is unavailable`}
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

  const external = /^(https?:)?\/\//i.test(rawHref);
  const localHash = rawHref.startsWith('#');
  return (
    <a
      {...rest}
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer noopener' : undefined}
      onAuxClick={localHash ? (event) => { if (event.button === 1) event.preventDefault(); } : rest.onAuxClick}
      onClick={localHash ? navigateMarkdownFragment : rest.onClick}
    >
      {children}
    </a>
  );
}

function MarkdownTable({ children, ...rest }) {
  return (
    <div className="markdown-table-wrap">
      <table {...rest}>{children}</table>
    </div>
  );
}

function MarkdownImage({ src, alt, ...rest }) {
  const imageUrl = String(src || '').trim();
  if (/^kb-asset:[a-f0-9]{64}$/.test(imageUrl)) return <KnowledgeAssetImage blobId={imageUrl.slice(9)} alt={alt} />;
  const embedded = /^(data:image\/|blob:)/i.test(imageUrl);
  if (!embedded) {
    return (
      <span className="markdown-remote-image-blocked" role="note">
        <span>{alt || '원격 이미지'}</span>
        {imageUrl ? (
          <a href={imageUrl} target="_blank" rel="noreferrer noopener">명시적으로 열기</a>
        ) : null}
      </span>
    );
  }
  return <img {...rest} src={imageUrl} alt={alt || ''} loading="lazy" className="markdown-image" />;
}

function MarkdownBlockquote({ children, ...rest }) {
  return (
    <blockquote {...rest} className={joinClassNames('markdown-blockquote', rest.className)}>
      {children}
    </blockquote>
  );
}

function MarkdownInput({ type, checked, ...rest }) {
  if (type === 'checkbox') {
    return <input {...rest} type="checkbox" checked={checked} readOnly disabled className="markdown-task-box" />;
  }
  return <input {...rest} type={type} checked={checked} readOnly />;
}

function createMarkdownComponents(layoutTier, citationMap = {}, messageKey = '') {
  return {
    a: (props) => <MarkdownLink {...props} citationMap={citationMap} messageKey={messageKey} />,
    blockquote: MarkdownBlockquote,
    code: MarkdownCode,
    img: MarkdownImage,
    input: MarkdownInput,
    pre: (props) => <MarkdownPre {...props} layoutTier={layoutTier} messageKey={messageKey} />,
    table: MarkdownTable
  };
}

function MarkdownSection({ content, markdownComponents, remarkPlugins = REMARK_PLUGINS }) {
  return (
    <MarkdownRenderBoundary resetKey={content} fallback={<MarkdownPlainFallback content={content} />}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={REHYPE_PLUGINS}
        components={markdownComponents}
        urlTransform={markdownUrlTransform}
      >
        {content}
      </ReactMarkdown>
    </MarkdownRenderBoundary>
  );
}

function ThinkBlock({ content, markdownComponents, remarkPlugins, streaming, closed }) {
  const [expanded, setExpanded] = useState(false);
  const detailsRef = useRef(null);
  useEffect(() => {
    // Opening a find result replaces the plain text with markdown. Rebuild the
    // saved ranges once that render commits, without moving the user's scroll.
    const container = detailsRef.current?.closest('.messages');
    const find = container && findHighlightsByContainer.get(container);
    if (find?.query) applyFindHighlights(container, { ...find, namespace: find.namespace, scroll: false });
  }, [expanded]);
  return (
    <details ref={detailsRef} className="message-think-details" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="message-think-summary">
        <span className="message-think-title">Thinking</span>
        <span className="message-think-summary-spacer"></span>
        {!closed && streaming ? <span className="message-think-state">streaming</span> : null}
      </summary>
      <div className="message-think-body">
        <div className="message-think-toolbar">
          <span className="message-think-note">
            {!closed && streaming ? '스트리밍 중인 thinking 내용' : '모델이 생성한 thinking 내용'}
          </span>
          <CopyButton text={content} label="Copy thinking" className="message-think-copy" />
        </div>
        <div className="message-think-markdown markdown-viewer">
          {streaming || !expanded
            ? <div className="message-stream-plain">{content}</div>
            : <MarkdownSection content={content} markdownComponents={markdownComponents} remarkPlugins={remarkPlugins} />}
        </div>
      </div>
    </details>
  );
}

function MessageAttachments({ attachments = [] }) {
  const rows = (Array.isArray(attachments) ? attachments : [])
    .map((attachment) => ({
      id: String(attachment?.id || attachment?.path || attachment?.name || '').trim(),
      name: String(attachment?.name || 'attached image').trim(),
      src: String(attachment?.thumbnailDataUrl || attachment?.dataUrl || '').trim(),
      width: Number(attachment?.width || 0),
      height: Number(attachment?.height || 0)
    }))
    .filter((attachment) => attachment.src);
  if (!rows.length) return null;
  return (
    <div className="message-attachments">
      {rows.map((attachment, index) => (
        <figure className="message-attachment" key={`${attachment.id || 'attachment'}-${index}`}>
          <img src={attachment.src} alt={attachment.name} loading="lazy" />
          <figcaption>
            <span title={attachment.name}>{attachment.name}</span>
            {attachment.width && attachment.height ? <small>{`${attachment.width}x${attachment.height}`}</small> : null}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

function stablePropSignature(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value || '');
  }
}

function messageThinkingSignature(message) {
  return String(message?.thinking || message?.reasoning || message?.reasoning_content || message?.thinking_content || '').trim();
}

function messageCardPropsEqual(prev, next) {
  if (prev.message === next.message && prev.index === next.index && prev.layoutTier === next.layoutTier &&
    prev.inheritedCitations === next.inheritedCitations) return true;
  const prevMessage = prev?.message || {};
  const nextMessage = next?.message || {};
  const prevMessageCitationKey = String(prev?.messageCitationKey || stablePropSignature(prevMessage?.citations));
  const nextMessageCitationKey = String(next?.messageCitationKey || stablePropSignature(nextMessage?.citations));
  const prevInheritedCitationKey = String(prev?.inheritedCitationKey || stablePropSignature(prev?.inheritedCitations));
  const nextInheritedCitationKey = String(next?.inheritedCitationKey || stablePropSignature(next?.inheritedCitations));
  return prev?.index === next?.index &&
    prev?.layoutTier === next?.layoutTier &&
    String(prevMessage?.role || '') === String(nextMessage?.role || '') &&
    String(prevMessage?.id || prevMessage?.message_id || '') === String(nextMessage?.id || nextMessage?.message_id || '') &&
    String(prevMessage?.created_at || '') === String(nextMessage?.created_at || '') &&
    String(prevMessage?.content || '') === String(nextMessage?.content || '') &&
    messageThinkingSignature(prevMessage) === messageThinkingSignature(nextMessage) &&
    Boolean(prevMessage?.streaming) === Boolean(nextMessage?.streaming) &&
    stablePropSignature(prevMessage?.attachments) === stablePropSignature(nextMessage?.attachments) &&
    prevMessageCitationKey === nextMessageCitationKey &&
    prevInheritedCitationKey === nextInheritedCitationKey;
}

function MessageCardBase({ message, index, layoutTier, inheritedCitations = {} }) {
  const role = message?.role === 'user' ? 'user' : 'assistant';
  const roleName = role === 'user' ? '나' : 'Assistant';
  const content = String(message?.content || '');
  const thinking = String(message?.thinking || message?.reasoning || message?.reasoning_content || message?.thinking_content || '').trim();
  const attachments = role === 'user' && Array.isArray(message?.attachments) ? message.attachments : [];
  const messageKey = String(message?.id || message?.message_id || `${message?.created_at || 'msg'}-${index}`);
  const citationMap = useMemo(() => {
    if (role !== 'assistant') return {};
    return {
      ...normalizeCitationMap(inheritedCitations),
      ...normalizeCitationMap(message?.citations)
    };
  }, [inheritedCitations, message?.citations, role]);
  const remarkPlugins = useMemo(() => createRemarkPlugins(citationMap), [citationMap]);
  const markdownComponents = useMemo(
    () => createMarkdownComponents(layoutTier, citationMap, messageKey),
    [layoutTier, citationMap, messageKey]
  );
  const parsedContent = useMemo(
    () => (role === 'assistant' ? parseMessageSections(content) : { sections: [{ type: 'text', content }], visibleContent: content }),
    [content, role]
  );
  const sections = useMemo(
    () => (role === 'assistant' && thinking
      ? [{ type: 'think', content: thinking, closed: false }, ...parsedContent.sections]
      : parsedContent.sections),
    [parsedContent.sections, role, thinking]
  );
  const copyContent = role === 'assistant' ? String(parsedContent.visibleContent || content).trim() || content : content;

  return (
    <article className={joinClassNames('message', role)} key={`${message?.created_at || 'msg'}-${index}`}>
      <div className="message-meta">
        <span className="message-role">{roleName}</span>
        <span>{formatTime(message?.created_at)}</span>
        {message?.streaming ? <span className="message-streaming">streaming</span> : null}
      </div>
      <div className="message-body markdown-viewer">
        <MessageAttachments attachments={attachments} />
        {sections.map((section, sectionIndex) => (
          <CodeSectionContext.Provider key={`${messageKey}-${sectionIndex}`} value={sectionIndex}>
          {section.type === 'think' ? (
            <ThinkBlock
              key={`think-${message?.created_at || 'msg'}-${index}-${sectionIndex}`}
              content={section.content}
              markdownComponents={markdownComponents}
              remarkPlugins={remarkPlugins}
              streaming={Boolean(message?.streaming)}
              closed={section.closed}
            />
          ) : (
            message?.streaming ? (
              <div className="message-stream-plain" key={`text-${message?.created_at || 'msg'}-${index}-${sectionIndex}`}>
                {section.content}
              </div>
            ) : (
              <MarkdownSection
                key={`text-${message?.created_at || 'msg'}-${index}-${sectionIndex}`}
                content={section.content}
                markdownComponents={markdownComponents}
                remarkPlugins={remarkPlugins}
              />
            )
          )}
          </CodeSectionContext.Provider>
        ))}
      </div>
      <div className="message-footer">
        <CopyButton text={copyContent} label="본문 복사" className="message-action message-copy-footer" />
      </div>
    </article>
  );
}

const MessageCard = React.memo(MessageCardBase, messageCardPropsEqual);

function ConversationView({ messages, emptyText, layoutTier }) {
  const previousRows = useRef([]);
  const emptyCitations = useRef({});
  if (!Array.isArray(messages) || !messages.length) {
    previousRows.current = [];
    return <p className="empty-note">{emptyText || 'No messages yet.'}</p>;
  }

  const messagesWithCitationCarry = [];
  let carriedCitations = emptyCitations.current;
  messages.forEach((message, index) => {
    const previous = previousRows.current[index];
    if (previous?.message === message && previous.inheritedCitations === carriedCitations) {
      messagesWithCitationCarry.push(previous);
      carriedCitations = previous.nextCitations;
      return;
    }
    const ownCitations = normalizeCitationMap(message?.citations);
    const nextCitations = message?.role === 'assistant' && Object.keys(ownCitations).length
      ? { ...carriedCitations, ...ownCitations } : carriedCitations;
    messagesWithCitationCarry.push({
      message,
      inheritedCitations: carriedCitations,
      inheritedCitationKey: stablePropSignature(carriedCitations),
      messageCitationKey: stablePropSignature(ownCitations),
      nextCitations
    });
    carriedCitations = nextCitations;
  });
  previousRows.current = messagesWithCitationCarry;

  return (
    <>
      {messagesWithCitationCarry.map(({ message, inheritedCitations, inheritedCitationKey, messageCitationKey }, index) => (
        <MessageCard
          key={String(message?.id || message?.message_id || `${message?.created_at || 'msg'}-${index}`)}
          message={message}
          index={index}
          layoutTier={layoutTier}
          inheritedCitations={inheritedCitations}
          inheritedCitationKey={inheritedCitationKey}
          messageCitationKey={messageCitationKey}
        />
      ))}
    </>
  );
}

function MarkdownDocumentView({ content, emptyText, layoutTier, citations = {}, messageKey = 'markdown-doc' }) {
  const markdown = String(content || '');
  const citationMap = useMemo(() => normalizeCitationMap(citations), [citations]);
  const remarkPlugins = useMemo(() => createRemarkPlugins(citationMap), [citationMap]);
  const markdownComponents = useMemo(
    () => createMarkdownComponents(layoutTier, citationMap, messageKey),
    [layoutTier, citationMap, messageKey]
  );
  if (!markdown.trim()) {
    const resolvedEmptyText = emptyText == null ? 'No content.' : String(emptyText);
    return resolvedEmptyText ? <p className="empty-note">{resolvedEmptyText}</p> : null;
  }

  return (
    <div className="markdown-document markdown-viewer">
      <MarkdownSection content={markdown} markdownComponents={markdownComponents} remarkPlugins={remarkPlugins} />
    </div>
  );
}

function formatArtifactBytes(value) {
  const bytes = Math.max(0, Number(value || 0));
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function normalizeImageArtifact(value) {
  const artifact = value && typeof value === 'object' ? value : {};
  const relativePath = String(artifact.relativePath || artifact.relative_path || artifact.path || '').trim().replaceAll('\\', '/');
  if (!relativePath || !/\.(?:png|jpe?g|webp|gif)$/i.test(relativePath)) return null;
  const previewDataUrl = String(artifact.previewDataUrl || artifact.preview_data_url || '').trim();
  return {
    id: String(artifact.id || `artifact-${relativePath}`),
    kind: 'image',
    name: String(artifact.name || relativePath.split('/').pop() || 'image'),
    relativePath,
    mimeType: String(artifact.mimeType || artifact.mime_type || ''),
    byteSize: Math.max(0, Number(artifact.byteSize ?? artifact.byte_size ?? artifact.size ?? 0) || 0),
    updatedAt: String(artifact.updatedAt || artifact.updated_at || ''),
    previewDataUrl: previewDataUrl.length <= 3 * 1024 * 1024 && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(previewDataUrl)
      ? previewDataUrl
      : ''
  };
}

function ArtifactLightbox({ preview, onClose }) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!preview?.src || !document.body) return null;
  return createPortal(
    <div className="markdown-artifact-lightbox" role="dialog" aria-modal="true" aria-label={`${preview.artifact.name} 크게 보기`} onMouseDown={onClose}>
      <div className="markdown-artifact-lightbox-panel" onMouseDown={(event) => event.stopPropagation()}>
        <div className="markdown-artifact-lightbox-toolbar">
          <span title={preview.artifact.relativePath}>{preview.artifact.name}</span>
          <button type="button" onClick={onClose} aria-label="이미지 크게 보기 닫기">닫기</button>
        </div>
        <img src={preview.src} alt={preview.artifact.name} />
      </div>
    </div>,
    document.body
  );
}

function ArtifactImageItem({ artifact, workspaceId, onPreview }) {
  const [previewSrc, setPreviewSrc] = useState(artifact.previewDataUrl || '');
  const [status, setStatus] = useState(artifact.previewDataUrl ? 'ready' : 'loading');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let active = true;
    if (artifact.previewDataUrl) {
      setPreviewSrc(artifact.previewDataUrl);
      setStatus('ready');
      return () => { active = false; };
    }
    const api = (window as any).appApi;
    if (!workspaceId || typeof api?.resolveAgenticArtifact !== 'function') {
      setPreviewSrc('');
      setStatus('error');
      return () => { active = false; };
    }
    setPreviewSrc('');
    setStatus('loading');
    Promise.resolve(api.resolveAgenticArtifact({ workspaceId, path: artifact.relativePath }))
      .then((result) => {
        if (!active) return;
        const src = String(result?.dataUrl || '');
        if (result?.ok !== true || !/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(src)) {
          throw new Error('image_artifact_preview_invalid');
        }
        setPreviewSrc(src);
        setStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        setPreviewSrc('');
        setStatus('error');
      });
    return () => { active = false; };
  }, [artifact.previewDataUrl, artifact.relativePath, workspaceId]);

  async function runArtifactAction(method) {
    const api = (window as any).appApi;
    setActionError('');
    try {
      if (!workspaceId || typeof api?.[method] !== 'function') throw new Error('artifact_action_unavailable');
      await api[method]({ workspaceId, path: artifact.relativePath });
    } catch {
      setActionError('파일 작업을 완료하지 못했습니다.');
    }
  }

  const openPreview = () => {
    if (previewSrc) onPreview({ artifact, src: previewSrc });
  };
  const sizeLabel = formatArtifactBytes(artifact.byteSize);
  return (
    <article className="markdown-artifact" data-markdown-artifact={artifact.relativePath}>
      <button
        type="button"
        className="markdown-artifact-preview"
        onClick={openPreview}
        disabled={!previewSrc}
        aria-label={`${artifact.name} 크게 보기`}
        data-markdown-artifact-preview
      >
        {status === 'ready' && previewSrc ? <img src={previewSrc} alt={artifact.name} loading="lazy" /> : null}
        {status === 'loading' ? <span className="markdown-artifact-state">이미지 불러오는 중...</span> : null}
        {status === 'error' ? <span className="markdown-artifact-state markdown-artifact-state-error">이미지를 불러올 수 없습니다.</span> : null}
      </button>
      <div className="markdown-artifact-meta">
        <div className="markdown-artifact-identity">
          <button type="button" className="markdown-artifact-link" onClick={openPreview} disabled={!previewSrc} title={artifact.relativePath}>
            {artifact.name}
          </button>
          <span className="markdown-artifact-path" title={artifact.relativePath}>{artifact.relativePath}</span>
          {sizeLabel ? <span className="markdown-artifact-size">{sizeLabel}</span> : null}
        </div>
        <div className="markdown-artifact-actions" aria-label={`${artifact.name} 파일 작업`}>
          <button type="button" onClick={() => runArtifactAction('openAgenticArtifact')}>파일 열기</button>
          <button type="button" onClick={() => runArtifactAction('revealAgenticArtifact')}>탐색기</button>
          <CopyButton text={artifact.relativePath} label="경로 복사" doneLabel="복사됨" className="markdown-artifact-copy" />
        </div>
      </div>
      {actionError ? <p className="markdown-artifact-action-error" role="status">{actionError}</p> : null}
    </article>
  );
}

function ArtifactGallery({ artifacts, resourceContext = {} }) {
  const normalized = useMemo(() => (Array.isArray(artifacts) ? artifacts : []).map(normalizeImageArtifact).filter(Boolean), [artifacts]);
  const [preview, setPreview] = useState(null);
  if (!normalized.length) return null;
  return (
    <>
      <section className="markdown-artifacts" aria-label="생성된 이미지">
        <div className="markdown-artifacts-heading">
          <span>생성된 이미지</span>
          <span>{normalized.length}</span>
        </div>
        <div className="markdown-artifacts-list">
          {normalized.map((artifact) => (
            <ArtifactImageItem
              key={`${artifact.id}-${artifact.relativePath}`}
              artifact={artifact}
              workspaceId={String(resourceContext.workspaceId || resourceContext.workspace_id || '')}
              onPreview={setPreview}
            />
          ))}
        </div>
      </section>
      {preview ? <ArtifactLightbox preview={preview} onClose={() => setPreview(null)} /> : null}
    </>
  );
}

function renderConversationElement(payload, layoutTier) {
  return (
    <CodeDisplayContext.Provider value={payload.codeDisplay || null}>
    <ConversationView
      messages={Array.isArray(payload.messages) ? payload.messages : []}
      emptyText={payload.emptyText}
      layoutTier={layoutTier}
    />
    </CodeDisplayContext.Provider>
  );
}

function renderMarkdownElement(payload, layoutTier) {
  return (
    <KnowledgeAssetOwner.Provider value={payload.assetOwner || null}>
    <MarkdownDocumentView
      content={payload.content}
      emptyText={payload.emptyText}
      citations={payload.citations}
      messageKey={payload.messageKey}
      layoutTier={layoutTier}
    />
    {payload.showCopyButton && String(payload.content || '').trim() ? (
      <div className="message-footer">
        <CopyButton text={payload.content} label="본문 복사" className="message-action message-copy-footer" />
      </div>
    ) : null}
    </KnowledgeAssetOwner.Provider>
  );
}

function renderArtifactsElement(payload, _layoutTier) {
  return <ArtifactGallery artifacts={payload.artifacts} resourceContext={payload.resourceContext} />;
}

function unmountViewer(container) {
  const viewer = viewers.get(container);
  clearFindHighlights(container);
  if (!viewer) return;
  if (viewer.frameId) window.cancelAnimationFrame(viewer.frameId);
  if (viewer.observer) viewer.observer.disconnect();
  viewer.root.unmount();
  viewers.delete(container);
}

function getResponsiveViewer(container, kind, renderElement) {
  let viewer = viewers.get(container);
  if (viewer && viewer.kind !== kind) {
    unmountViewer(container);
    viewer = null;
  }

  if (!viewer) {
    const root = createRoot(container);
    const initialLayout = applyResponsiveLayout(container);
    viewer = {
      kind,
      root,
      payload: {},
      codeDisplay: { states: new Map() },
      layoutTier: initialLayout.name,
      observer: null,
      frameId: 0,
      renderElement,
      render(options = {}) {
        const renderNow = () => {
          this.root.render(this.renderElement(this.payload, this.layoutTier));
        };
        if (options.preserveScroll) {
          preserveScrollDuring(container, renderNow);
          return;
        }
        renderNow();
      }
    };

    viewer.observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect?.width || container.clientWidth || 0;
      if (viewer.frameId) window.cancelAnimationFrame(viewer.frameId);
      viewer.frameId = window.requestAnimationFrame(() => {
        const layout = applyResponsiveLayout(container, nextWidth);
        const nextTier = layout.name;
        if (viewer.layoutTier !== nextTier) {
          viewer.layoutTier = nextTier;
          viewer.render({ preserveScroll: true });
        }
      });
    });
    viewer.observer.observe(container);
    viewers.set(container, viewer);
  }

  return viewer;
}

function renderConversation(container, payload = {}) {
  if (!container) return;

  const viewer = getResponsiveViewer(container, 'conversation', renderConversationElement);
  viewer.payload = {
    messages: Array.isArray(payload.messages) ? payload.messages : [],
    codeDisplay: payload.displayContext === 'chat' ? viewer.codeDisplay : null,
    emptyText: payload.emptyText
  };
  const messageKeys = new Set(viewer.payload.messages.map((message, index) => String(message.id || message.message_id || (message.created_at || 'msg') + '-' + index)));
  for (const key of viewer.codeDisplay.states.keys()) {
    if (!messageKeys.has(JSON.parse(key)[0])) viewer.codeDisplay.states.delete(key);
  }
  applyResponsiveLayout(container);
  viewer.render();
}

function renderMarkdown(container, payload = {}) {
  if (!container) return;

  const viewer = getResponsiveViewer(container, 'markdown', renderMarkdownElement);
  viewer.payload = {
    content: String(payload.content || ''),
    emptyText: payload.emptyText,
    citations: payload.citations,
    messageKey: payload.messageKey,
    assetOwner: payload.assetOwner,
    showCopyButton: payload.showCopyButton === true
  };
  applyResponsiveLayout(container);
  viewer.render({ preserveScroll: payload.preserveScroll !== false });
}

function renderArtifacts(container, payload = {}) {
  if (!container) return;
  const viewer = getResponsiveViewer(container, 'artifacts', renderArtifactsElement);
  viewer.payload = {
    artifacts: Array.isArray(payload.artifacts) ? payload.artifacts : [],
    resourceContext: payload.resourceContext && typeof payload.resourceContext === 'object' ? payload.resourceContext : {}
  };
  applyResponsiveLayout(container);
  viewer.render({ preserveScroll: true });
}

function unmountConversation(container) {
  unmountViewer(container);
}

function unmountMarkdown(container) {
  unmountViewer(container);
}

function unmountArtifacts(container) {
  unmountViewer(container);
}

window.ChatMarkdownViewer = {
  renderConversation,
  renderMarkdown,
  renderArtifacts,
  unmountConversation,
  unmountMarkdown,
  unmountArtifacts,
  applyFindHighlights,
  clearFindHighlights
};
