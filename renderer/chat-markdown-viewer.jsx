import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import rehypeSlug from 'rehype-slug';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeHighlight from 'rehype-highlight';
import mermaid from 'mermaid';

const viewers = new WeakMap();
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
const REHYPE_PLUGINS = [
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

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function pickResponsiveLayout(width) {
  const safeWidth = Math.max(320, Math.round(Number(width) || 0));
  const layoutName =
    safeWidth >= 1500 ? 'cinema' : safeWidth >= 1120 ? 'wide' : safeWidth >= 760 ? 'cozy' : 'compact';

  if (layoutName === 'cinema') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 96, 980, 1440)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.76), 420, 1120)}px`,
      proseSize: '16.8px',
      proseLineHeight: '1.82',
      blockGap: '18px',
      blockPadding: '20px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'wide') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 72, 860, 1180)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.8), 400, 980)}px`,
      proseSize: '16px',
      proseLineHeight: '1.76',
      blockGap: '16px',
      blockPadding: '18px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'cozy') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 44, 620, 860)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.88), 360, 760)}px`,
      proseSize: '15px',
      proseLineHeight: '1.72',
      blockGap: '14px',
      blockPadding: '16px',
      mermaidWidth: '100%'
    };
  }

  return {
    name: layoutName,
    assistantMaxWidth: `${clampNumber(safeWidth - 28, 280, 640)}px`,
    userMaxWidth: `${clampNumber(safeWidth - 20, 260, 620)}px`,
    proseSize: '14px',
    proseLineHeight: '1.68',
    blockGap: '12px',
    blockPadding: '14px',
    mermaidWidth: '100%'
  };
}

function applyResponsiveLayout(container, width) {
  if (!container) return pickResponsiveLayout(width);
  const layout = pickResponsiveLayout(width || container.clientWidth || container.getBoundingClientRect().width || 0);
  container.dataset.layout = layout.name;
  container.style.setProperty('--assistant-message-max-width', layout.assistantMaxWidth);
  container.style.setProperty('--user-message-max-width', layout.userMaxWidth);
  container.style.setProperty('--chat-prose-size', layout.proseSize);
  container.style.setProperty('--chat-prose-line-height', layout.proseLineHeight);
  container.style.setProperty('--chat-block-gap', layout.blockGap);
  container.style.setProperty('--chat-block-padding', layout.blockPadding);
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
    fontFamily: 'Noto Sans KR, Noto Sans CJK KR, Malgun Gothic, Segoe UI, sans-serif'
  });
  mermaidInitialized = true;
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

function MermaidSourceFallback({ source, note = '' }) {
  return (
    <div className="markdown-code-shell mermaid-shell">
      <div className="markdown-code-toolbar">
        <span className="markdown-code-language">mermaid</span>
        {note ? <span className="markdown-code-note">{note}</span> : <span className="markdown-code-note"></span>}
        <CopyButton text={source} />
      </div>
      <pre className="markdown-pre">
        <code>{source}</code>
      </pre>
    </div>
  );
}

function MermaidBlock({ source, layoutTier }) {
  const compat = preprocessMermaidSource(source);
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const bindRef = useRef(null);
  const bindFunctionsRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const graphId = `chat-mermaid-${++mermaidSequence}`;

    initMermaid();
    setSvg('');
    setError('');
    bindFunctionsRef.current = null;

    (async () => {
      try {
        const rendered = await mermaid.render(graphId, compat.code || '');
        if (cancelled) return;
        bindFunctionsRef.current = rendered.bindFunctions || null;
        setSvg(rendered.svg || '');
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err || 'mermaid_render_failed');
        console.warn('[ChatMarkdownViewer] Mermaid render failed:', formatMermaidError(message, compat.mode));
        setError(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [compat.code, layoutTier]);

  useEffect(() => {
    if (!svg || !bindRef.current || typeof bindFunctionsRef.current !== 'function') return;
    bindFunctionsRef.current(bindRef.current);
  }, [svg]);

  return (
    error ? (
      <MermaidSourceFallback source={source} note={compat.note} />
    ) : (
      <div className="markdown-code-shell mermaid-shell">
        <div className="markdown-code-toolbar">
          <span className="markdown-code-language">mermaid</span>
          {compat.note ? <span className="markdown-code-note">{compat.note}</span> : <span className="markdown-code-note"></span>}
          <CopyButton text={source} />
        </div>
        <div className="mermaid-stage">
          {svg ? (
            <div ref={bindRef} className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <div className="mermaid-loading">Rendering diagram...</div>
          )}
        </div>
      </div>
    )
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

function MarkdownPre({ children, layoutTier }) {
  const codeElement = React.Children.toArray(children)[0];
  if (!React.isValidElement(codeElement)) {
    return <pre>{children}</pre>;
  }

  const language = parseLanguage(codeElement.props?.className);
  const codeText = flattenText(codeElement.props?.children).replace(/\n$/, '');

  if (language === 'mermaid') {
    return <MermaidBlock source={codeText} layoutTier={layoutTier} />;
  }

  return (
    <div className="markdown-code-shell">
      <div className="markdown-code-toolbar">
        <span className="markdown-code-language">{language || 'text'}</span>
        <CopyButton text={codeText} />
      </div>
      <pre className="markdown-pre">{children}</pre>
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

function MarkdownLink({ href, children, ...rest }) {
  const external = /^(https?:)?\/\//i.test(String(href || ''));
  return (
    <a
      {...rest}
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer noopener' : undefined}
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
  return <img {...rest} src={src} alt={alt || ''} loading="lazy" className="markdown-image" />;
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

function createMarkdownComponents(layoutTier) {
  return {
    a: MarkdownLink,
    blockquote: MarkdownBlockquote,
    code: MarkdownCode,
    img: MarkdownImage,
    input: MarkdownInput,
    pre: (props) => <MarkdownPre {...props} layoutTier={layoutTier} />,
    table: MarkdownTable
  };
}

function MessageCard({ message, index, layoutTier }) {
  const role = message?.role === 'user' ? 'user' : 'assistant';
  const roleName = role === 'user' ? 'You' : 'Assistant';
  const content = String(message?.content || '');
  const markdownComponents = useMemo(() => createMarkdownComponents(layoutTier), [layoutTier]);

  return (
    <article className={joinClassNames('message', role)} key={`${message?.created_at || 'msg'}-${index}`}>
      <div className="message-meta">
        <span className="message-role">{roleName}</span>
        <span>{formatTime(message?.created_at)}</span>
        {message?.streaming ? <span className="message-streaming">streaming</span> : null}
        <span className="message-meta-spacer"></span>
        <CopyButton text={content} className="message-action" />
      </div>
      <div className="message-body markdown-viewer">
        <MarkdownRenderBoundary resetKey={content} fallback={<MarkdownPlainFallback content={content} />}>
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={REHYPE_PLUGINS}
            components={markdownComponents}
          >
            {content}
          </ReactMarkdown>
        </MarkdownRenderBoundary>
      </div>
    </article>
  );
}

function ConversationView({ messages, emptyText, layoutTier }) {
  if (!Array.isArray(messages) || !messages.length) {
    return <p className="empty-note">{emptyText || 'No messages yet.'}</p>;
  }

  return (
    <>
      {messages.map((message, index) => (
        <MessageCard
          key={`${message?.created_at || 'msg'}-${index}`}
          message={message}
          index={index}
          layoutTier={layoutTier}
        />
      ))}
    </>
  );
}

function renderConversation(container, payload = {}) {
  if (!container) return;

  let viewer = viewers.get(container);
  if (!viewer) {
    const root = createRoot(container);
    const initialLayout = applyResponsiveLayout(container);
    viewer = {
      root,
      payload: { messages: [], emptyText: '' },
      layoutTier: initialLayout.name,
      observer: null,
      frameId: 0,
      render() {
        this.root.render(
          <ConversationView
            messages={Array.isArray(this.payload.messages) ? this.payload.messages : []}
            emptyText={this.payload.emptyText}
            layoutTier={this.layoutTier}
          />
        );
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
          viewer.render();
        }
      });
    });
    viewer.observer.observe(container);
    viewers.set(container, viewer);
  }

  viewer.payload = {
    messages: Array.isArray(payload.messages) ? payload.messages : [],
    emptyText: payload.emptyText
  };
  applyResponsiveLayout(container);
  viewer.render();
}

function unmountConversation(container) {
  const viewer = viewers.get(container);
  if (!viewer) return;
  if (viewer.frameId) window.cancelAnimationFrame(viewer.frameId);
  if (viewer.observer) viewer.observer.disconnect();
  viewer.root.unmount();
  viewers.delete(container);
}

window.ChatMarkdownViewer = {
  renderConversation,
  unmountConversation
};
