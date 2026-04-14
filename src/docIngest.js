const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  replaceDocChunksBySource,
  replaceDocParentsBySource,
  ensureKbSeed
} = require('./ragRetrievers');
const { embedDocuments, tokenize, truncateTokens, MAX_TOKENS } = require('./embedder');
const { buildDocChunks } = require('./docChunker');
const { upsertDocChunks, hasLanceSupport, hasDocSqliteSupport } = require('./docKbStore');
const { normalizeError } = require('./errors');
const { contextualizeDocumentRows } = require('./contextualizer');

const FILE_ALLOWLIST = new Set(['.txt', '.md', '.markdown']);
const DEFAULT_URL_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_REDIRECT_LIMIT = 5;
const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_READ_TIMEOUT_MS = 30000;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });
const HTML_ENTITY_MAP = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
});

function sourceTypeFromUri(sourceUri) {
  const s = String(sourceUri || '');
  if (s.startsWith('http://') || s.startsWith('https://')) return 'url';
  if (s.startsWith('paste://')) return 'paste';
  return 'file';
}

function normalizeTags(input) {
  if (!Array.isArray(input)) return null;
  const out = input
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .slice(0, 32);
  return out.length > 0 ? out : null;
}

function decodeUtf8Strict(buffer) {
  try {
    return UTF8_FATAL_DECODER.decode(buffer);
  } catch {
    throw new Error('decode_error');
  }
}

function isLikelyHtmlPrefix(prefix) {
  const low = prefix.toLowerCase();
  return low.includes('<!doctype html') || low.includes('<html') || low.includes('<head') || low.includes('<body');
}

function isAllowedContentType(contentType) {
  const c = String(contentType || '').toLowerCase();
  if (!c) return true;
  if (c.includes('text/plain')) return true;
  if (c.includes('markdown')) return true;
  if (c.includes('text/html')) return true;
  if (c.includes('application/xhtml+xml')) return true;
  if (c.includes('application/pdf')) return false;
  return false;
}

function decodeHtmlEntities(text) {
  return String(text || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const key = String(entity || '').toLowerCase();
    if (key in HTML_ENTITY_MAP) return HTML_ENTITY_MAP[key];
    if (key.startsWith('#x')) {
      const codePoint = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (key.startsWith('#')) {
      const codePoint = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return match;
  });
}

function normalizeExtractedText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function extractHtmlDocument(html) {
  const source = String(html || '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const rawTitle = titleMatch ? titleMatch[1] : '';

  const withoutNoise = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');

  const blockSeparated = withoutNoise
    .replace(/<(br|hr)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|aside|header|footer|main|nav|blockquote|pre|code|li|ul|ol|table|tr|td|th|h[1-6])>/gi, '\n')
    .replace(/<(p|div|section|article|aside|header|footer|main|nav|blockquote|pre|code|li|ul|ol|table|tr|td|th|h[1-6])\b[^>]*>/gi, '\n');

  const rawText = blockSeparated.replace(/<[^>]+>/g, ' ');
  const text = normalizeExtractedText(decodeHtmlEntities(rawText));
  const title = normalizeExtractedText(decodeHtmlEntities(rawTitle));

  return { title, text };
}

async function fetchWithRedirectLimit(url, maxRedirects, connectTimeoutMs) {
  let current = url;
  for (let i = 0; i <= maxRedirects; i += 1) {
    const controller = new AbortController();
    const connectTimer = setTimeout(() => controller.abort('connect_timeout'), connectTimeoutMs);
    let resp;
    try {
      resp = await fetch(current, { redirect: 'manual', signal: controller.signal });
    } finally {
      clearTimeout(connectTimer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) throw new Error('redirect_without_location');
      current = new URL(location, current).toString();
      if (i === maxRedirects) throw new Error('redirect_limit_exceeded');
      continue;
    }

    return { resp, finalUrl: current };
  }

  throw new Error('redirect_limit_exceeded');
}

async function embedChildRows(rows, options = {}) {
  const prepared = rows.map((row) => {
    const tokens = tokenize(String(row.contextual_text || row.text || ''));
    const truncated = truncateTokens(tokens, MAX_TOKENS);
    const truncatedText = truncated.join(' ');
    return {
      ...row,
      text: truncatedText,
      _embedding_input: truncatedText,
      token_count: truncated.length,
      token_truncated: truncated.length < tokens.length
    };
  });

  const { provider, vectors } = await embedDocuments(
    prepared.map((row) => row._embedding_input),
    { ragConfig: options.ragConfig, upstreamConfig: options.upstreamConfig }
  );

  return prepared.map((row, index) => ({
    ...row,
    _embedding_input: undefined,
    vector: Array.isArray(vectors[index]) ? vectors[index] : [],
    embedding_model_id: provider.modelId,
    embedding_version: provider.version,
    embedded_at: new Date().toISOString()
  }));
}

async function putChunks(dataRoot, kbId, sourceUri, title, text, options = {}) {
  const onStatus = options.onStatus || (() => {});
  const shouldCancel = options.shouldCancel || (() => false);
  const docStoreMode = options.docStoreMode || 'lancedb_prefer';
  const tags = normalizeTags(options.tags);
  const docId = crypto.createHash('sha256').update(`${kbId}|${sourceUri}`).digest('hex');
  const sourceType = sourceTypeFromUri(sourceUri);

  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('chunking');
  ensureKbSeed(dataRoot, kbId, 'default');

  const structured = buildDocChunks({
    crypto,
    kbId,
    docId,
    sourceUri,
    sourceType,
    title,
    text,
    tags
  });

  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('contextualizing');
  const contextualized = await contextualizeDocumentRows({
    dataRoot,
    kbId,
    title,
    parentRows: structured.parentRows,
    childRows: structured.childRows,
    ragConfig: options.ragConfig,
    upstreamConfig: options.upstreamConfig
  });

  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('embedding');
  const childRows = await embedChildRows(contextualized.childRows, {
    ragConfig: options.ragConfig,
    upstreamConfig: options.upstreamConfig
  });
  const parentRows = contextualized.parentRows.map((row) => ({
    ...row,
    embedding_model_id: childRows[0]?.embedding_model_id || '',
    embedding_version: childRows[0]?.embedding_version || '',
    embedded_at: childRows[0]?.embedded_at || ''
  }));

  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('upserting');
  replaceDocParentsBySource(dataRoot, kbId, sourceUri, parentRows);
  replaceDocChunksBySource(dataRoot, kbId, sourceUri, childRows);

  if (shouldCancel()) throw new Error('job_canceled');
  const stores = await upsertDocChunks(dataRoot, kbId, sourceUri, childRows, parentRows, { mode: docStoreMode });

  return {
    chunks: childRows.length,
    parent_chunks: parentRows.length,
    doc_store: stores.store,
    dense_store: stores.dense_store,
    sparse_store: stores.sparse_store,
    lance_enabled: hasLanceSupport(),
    sqlite_enabled: hasDocSqliteSupport(),
    embedding_model_id: childRows[0]?.embedding_model_id || '',
    embedding_version: childRows[0]?.embedding_version || '',
    contextualization_model_id: childRows[0]?.contextualization_model_id || '',
    contextualization_version: childRows[0]?.contextualization_version || ''
  };
}

async function ingestText({ dataRoot, kbId, text, title, sourceUri }) {
  const onStatus = arguments[0]?.onStatus || (() => {});
  const shouldCancel = arguments[0]?.shouldCancel || (() => false);
  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('validating');
  return putChunks(
    dataRoot,
    kbId,
    String(sourceUri || `paste://${crypto.randomUUID()}`),
    title || 'paste',
    text || '',
    {
      onStatus,
      shouldCancel,
      docStoreMode: arguments[0]?.docStoreMode,
      tags: arguments[0]?.tags,
      ragConfig: arguments[0]?.ragConfig,
      upstreamConfig: arguments[0]?.upstreamConfig
    }
  );
}

async function ingestFile({ dataRoot, kbId, filePath, title }) {
  const onStatus = arguments[0]?.onStatus || (() => {});
  const shouldCancel = arguments[0]?.shouldCancel || (() => false);
  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('validating');
  const ext = path.extname(filePath).toLowerCase();
  if (!FILE_ALLOWLIST.has(ext)) {
    throw new Error(`unsupported_file_type:${ext}`);
  }
  onStatus('reading');
  const text = decodeUtf8Strict(fs.readFileSync(filePath));
  return putChunks(dataRoot, kbId, filePath, title || path.basename(filePath), text, {
    onStatus,
    shouldCancel,
    docStoreMode: arguments[0]?.docStoreMode,
    tags: arguments[0]?.tags,
    ragConfig: arguments[0]?.ragConfig,
    upstreamConfig: arguments[0]?.upstreamConfig
  });
}

async function ingestUrl({
  dataRoot,
  kbId,
  url,
  title,
  maxUrlBytes = DEFAULT_URL_MAX_BYTES,
  redirectLimit = DEFAULT_REDIRECT_LIMIT,
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  readTimeoutMs = DEFAULT_READ_TIMEOUT_MS
}) {
  const shouldCancel = arguments[0]?.shouldCancel || (() => false);
  const onStatus = arguments[0]?.onStatus || (() => {});
  if (shouldCancel()) throw new Error('job_canceled');
  onStatus('downloading');

  if (/\.pdf(\?|#|$)/i.test(url)) {
    throw new Error('unsupported_content_type:pdf_url');
  }

  const { resp, finalUrl } = await fetchWithRedirectLimit(url, redirectLimit, connectTimeoutMs);
  if (!resp.ok) {
    throw new Error(`url_http_error:${resp.status}`);
  }
  const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
  const isHtmlContent = contentType.includes('text/html') || contentType.includes('application/xhtml+xml');
  onStatus('validating');

  if (contentType.includes('application/pdf')) throw new Error('unsupported_content_type:application_pdf');
  if (!isAllowedContentType(contentType)) {
    throw new Error(`unsupported_content_type:${contentType || 'unknown'}`);
  }

  const reader = resp.body.getReader();
  const parts = [];
  let bytes = 0;

  while (true) {
    if (shouldCancel()) throw new Error('job_canceled');
    let readTimer = null;
    const readPromise = reader.read();
    const timeoutPromise = new Promise((_, reject) => {
      readTimer = setTimeout(() => reject(new Error('read_timeout')), readTimeoutMs);
    });
    const { done, value } = await Promise.race([readPromise, timeoutPromise]).finally(() => {
      if (readTimer) clearTimeout(readTimer);
    });
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxUrlBytes) {
      throw new Error('url_too_large');
    }
    parts.push(value);
  }

  const buffer = Buffer.concat(parts.map((part) => Buffer.from(part)));
  const prefix = buffer.slice(0, 4096).toString('utf8');
  const sniffedHtml = !contentType && isLikelyHtmlPrefix(prefix);
  const treatAsHtml = isHtmlContent || sniffedHtml;

  const text = decodeUtf8Strict(buffer);
  const extracted = treatAsHtml ? extractHtmlDocument(text) : null;
  const finalText = extracted ? extracted.text : text;
  const finalTitle = title || extracted?.title || finalUrl;
  if (!finalText.trim()) {
    throw new Error(treatAsHtml ? 'html_text_empty' : 'url_text_empty');
  }

  return putChunks(dataRoot, kbId, finalUrl, finalTitle, finalText, {
    onStatus,
    shouldCancel,
    docStoreMode: arguments[0]?.docStoreMode,
    tags: arguments[0]?.tags,
    ragConfig: arguments[0]?.ragConfig,
    upstreamConfig: arguments[0]?.upstreamConfig
  });
}

module.exports = {
  ingestText,
  ingestFile,
  ingestUrl,
  ingestTextResult: async (args) => {
    try {
      return { ok: true, value: await ingestText(args) };
    } catch (err) {
      return { ok: false, error: normalizeError(err, 'doc_ingest_failed') };
    }
  },
  ingestFileResult: async (args) => {
    try {
      return { ok: true, value: await ingestFile(args) };
    } catch (err) {
      return { ok: false, error: normalizeError(err, 'doc_ingest_failed') };
    }
  },
  ingestUrlResult: async (args) => {
    try {
      return { ok: true, value: await ingestUrl(args) };
    } catch (err) {
      return { ok: false, error: normalizeError(err, 'doc_ingest_failed') };
    }
  }
};
