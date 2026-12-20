import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeHighlight from 'rehype-highlight';
import { KnowledgeAssetImage, KnowledgeAssetOwner } from './knowledge-asset-image';
import { CITATION_LINK_PREFIX, CitationLink, REMARK_PLUGINS, createRemarkPlugins, normalizeCitationMap, setActiveCitation } from './markdown/citation-links';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './markdown/table';
import { CopyButton } from './markdown/copy-button';
import { UML_LANGUAGES } from './markdown/diagram-source';
import { applyFindHighlights, clearFindHighlights, openContainingDetails, refreshFindHighlights } from './markdown/find-highlights';
import { applyResponsiveLayout, clampNumber } from './markdown/layout';
import { MermaidBlock } from './markdown/mermaid-block';

const { parseThinkTaggedContent } = require('../src/thinkingContent');
const viewers = new WeakMap();
const CodeDisplayContext = React.createContext(null);
const CodeSectionContext = React.createContext(0);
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
function headingText(node) {
  if (node.type === 'text') return node.value;
  if (node.tagName === 'img') return node.properties?.alt || '';
  return (node.children || []).map(headingText).join('');
}

const REHYPE_PLUGINS = [
  rehypeRaw,
  [rehypeSanitize, MARKDOWN_HTML_SANITIZE_SCHEMA],
  rehypeSlug,
  [
    rehypeAutolinkHeadings,
    {
      behavior: 'append',
      properties: (heading) => ({
        className: ['markdown-anchor'],
        ariaLabel: `${headingText(heading).trim() || heading.properties.id} 제목으로 이동`
      }),
      content: {
        type: 'text',
        value: '#'
      }
    }
  ],
  rehypeHighlight
];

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

function markdownUrlTransform(url, key?, node?) {
  const value = String(url || '');
  if (key === 'src' && node?.tagName === 'img' && /^kb-asset:[a-f0-9]{64}$/.test(value)) return value;
  if (value.startsWith(CITATION_LINK_PREFIX)) return value;
  return defaultUrlTransform(value);
}

function parseMessageSections(content) {
  return parseThinkTaggedContent(content);
}

function formatTime(value, compact = false) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  if (compact) return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  return date.toLocaleString('ko-KR');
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
          {display.allowWide && <button type="button" aria-pressed={mode.wide} onClick={() => toggle('wide')}>{mode.wide ? '폭 줄이기' : '넓게 보기'}</button>}
          <CopyButton text={codeText} />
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
  const display = React.useContext(CodeDisplayContext);
  const rawHref = String(href || '');
  if (rawHref.startsWith(CITATION_LINK_PREFIX)) {
    return <CitationLink href={rawHref} citationMap={citationMap} messageKey={messageKey}>{children}</CitationLink>;
  }

  const external = /^(https?:)?\/\//i.test(rawHref);
  const localHash = rawHref.startsWith('#');
  const file = display && !localHash && rawHref.match(/(?:^|[/\\])([^/\\?#:]+\.([a-z0-9]{1,8}))(?::(\d+)(?::\d+)?|#L(\d+)(?:-L?\d+)?)?$/i);
  const line = file && (file[3] || file[4]);
  const showFile = file && (!external || line) && typeof children === 'string';
  const fileLabel = showFile && !external && children === rawHref ? file[1] : children;
  return (
    <a
      {...rest}
      className={joinClassNames(rest.className, showFile && 'markdown-file-link')}
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer noopener' : undefined}
      onAuxClick={localHash ? (event) => { if (event.button === 1) event.preventDefault(); } : rest.onAuxClick}
      onClick={localHash ? navigateMarkdownFragment : rest.onClick}
    >
      {showFile ? <>
        <span className="markdown-file-type" aria-hidden="true">{file[2].slice(0, 3).toUpperCase()}</span>
        {fileLabel}
        {line && !/(?:#L|:|line\s*)\d+|\d+행/i.test(fileLabel) && <span>({line}행)</span>}
      </> : children}
    </a>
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
    table: Table,
    thead: TableHeader,
    tbody: TableBody,
    tr: TableRow,
    th: TableHead,
    td: TableCell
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
    refreshFindHighlights(detailsRef.current?.closest('.messages'));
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
          <CopyButton text={content} label="사고 과정 복사" className="message-think-copy" />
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
      name: String(attachment?.name || (attachment?.kind === 'text' ? 'attached text' : 'attached image')).trim(),
      kind: attachment?.kind,
      text: attachment?.text ?? attachment?.preview ?? '',
      src: String(attachment?.thumbnailDataUrl || attachment?.dataUrl || '').trim(),
      width: Number(attachment?.width || 0),
      height: Number(attachment?.height || 0)
    }))
    .filter((attachment) => attachment.kind === 'text' || attachment.src);
  if (!rows.length) return null;
  return (
    <div className="message-attachments">
      {rows.map((attachment, index) => attachment.kind === 'text' ? (
        <details className="message-attachment message-text-file" key={`${attachment.id || 'attachment'}-${index}`}>
          <summary>{attachment.name}</summary>
          <pre>{attachment.text}</pre>
        </details>
      ) : (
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
    prevMessage?.model === nextMessage?.model &&
    String(prevMessage?.created_at || '') === String(nextMessage?.created_at || '') &&
    String(prevMessage?.content || '') === String(nextMessage?.content || '') &&
    prevMessage.copyContent === nextMessage.copyContent &&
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
  const copyContent = role === 'assistant' ? String(parsedContent.visibleContent || content).trim() || content : message?.copyContent ?? content;

  return (
    <article className={joinClassNames('message', role)} key={`${message?.created_at || 'msg'}-${index}`}>
      <div className="message-meta">
        <span className="message-role">{roleName}</span>
        {role === 'assistant' && message?.model ? <span className="message-model">{message.model}</span> : null}
        <span title={formatTime(message?.created_at)}>{formatTime(message?.created_at, true)}</span>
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
    <CodeDisplayContext.Provider value={payload.codeDisplay}>
      <MarkdownDocumentView
        content={payload.content}
        emptyText={payload.emptyText}
        citations={payload.citations}
        messageKey={payload.messageKey}
        layoutTier={layoutTier}
      />
    </CodeDisplayContext.Provider>
    {payload.showCopyButton && String(payload.content || '').trim() ? (
      <div className="message-footer">
        {payload.responseTiming ? (
          <span className="agentic-response-timing">
            <span>응답 완료 <time data-agentic-response-time dateTime={payload.responseTiming.at} title={payload.responseTiming.title}>{payload.responseTiming.label}</time></span>
            <span>작업 경과 <span data-agentic-response-elapsed>{payload.responseTiming.elapsed}</span></span>
          </span>
        ) : null}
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
      codeDisplay: { states: new Map(), allowWide: kind === 'conversation' },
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
    codeDisplay: payload.displayContext === 'agentic' || container.closest('#view-knowledge, #view-admin, .wiki-authoring-dialog')
      ? viewer.codeDisplay : null,
    content: String(payload.content || ''),
    emptyText: payload.emptyText,
    citations: payload.citations,
    messageKey: payload.messageKey,
    assetOwner: payload.assetOwner,
    showCopyButton: payload.showCopyButton === true,
    responseTiming: payload.responseTiming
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

if (typeof window !== 'undefined') {
  window.ChatMarkdownViewer = {
    setActiveCitation,
    renderConversation,
    renderMarkdown,
    renderArtifacts,
    unmountConversation,
    unmountMarkdown,
    unmountArtifacts,
    applyFindHighlights,
    clearFindHighlights
  };
}
