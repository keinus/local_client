import { useEffect, useMemo, useRef, useState } from 'react';
import mermaid from 'mermaid';
import DOMPurify from 'dompurify';
import { CopyButton } from './copy-button';
import { UML_LANGUAGES, formatMermaidError, preprocessMermaidSource, preprocessUmlSource } from './diagram-source';
import { clampNumber } from './layout';

let mermaidInitialized = false;
let mermaidSequence = 0;
const mermaidRenderCache = new Map();
const MERMAID_RENDER_CACHE_LIMIT = 80;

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

export function MermaidBlock({ source, layoutTier, language = 'mermaid' }) {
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
