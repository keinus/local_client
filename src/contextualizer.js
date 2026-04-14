const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { HEURISTIC_CONTEXTUALIZER_MODEL_ID, resolveContextualizationRuntime } = require('./ragOptions');

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function safeExcerpt(text, maxChars = 220) {
  const src = compactWhitespace(text);
  if (!src) return '';
  if (src.length <= maxChars) return src;
  return `${src.slice(0, Math.max(0, maxChars - 1))}…`;
}

function summarySentences(text, maxParts = 2, maxChars = 260) {
  const src = compactWhitespace(text);
  if (!src) return '';
  const parts = src
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const summary = (parts.length ? parts.slice(0, maxParts) : [src]).join(' ');
  if (summary.length <= maxChars) return summary;
  return `${summary.slice(0, Math.max(0, maxChars - 1))}…`;
}

function cachePath(dataRoot, kbType, kbId) {
  return path.join(dataRoot, `${kbType}_kb`, kbId, 'contextualization-cache.json');
}

function loadCache(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveCache(filePath, value) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function computeCacheKey(parts) {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function heuristicDocContext(payload) {
  const lines = [];
  if (payload.title) lines.push(`Document: ${payload.title}`);
  if (payload.sectionPath) lines.push(`Section Path: ${payload.sectionPath}`);
  if (payload.parentSummary) lines.push(`Parent Summary: ${payload.parentSummary}`);
  if (payload.chunkSummary) lines.push(`Chunk Summary: ${payload.chunkSummary}`);
  lines.push('Chunk Body:');
  lines.push(payload.bodyText || '');
  return lines.join('\n');
}

function heuristicCodeContext(payload) {
  const lines = [];
  if (payload.repoPath) lines.push(`Repo Path: ${payload.repoPath}`);
  if (payload.filePath) lines.push(`File Path: ${payload.filePath}`);
  if (payload.language) lines.push(`Language: ${payload.language}`);
  if (payload.symbols) lines.push(`Symbols: ${payload.symbols}`);
  if (payload.fileSummary) lines.push(`File Summary: ${payload.fileSummary}`);
  if (payload.chunkSummary) lines.push(`Chunk Purpose: ${payload.chunkSummary}`);
  lines.push('Code Body:');
  lines.push(payload.bodyText || '');
  return lines.join('\n');
}

async function callChatContextualizer(prompt, runtime) {
  if (!runtime.baseUrl) {
    throw new Error('contextualizer_base_url_required');
  }
  const urls = [];
  const normalized = String(runtime.baseUrl || '').trim().replace(/\/$/, '');
  if (normalized.endsWith('/v1/chat/completions') || normalized.endsWith('/api/chat/completions') || normalized.endsWith('/api/v1/chat/completions')) {
    urls.push(normalized);
  } else {
    urls.push(`${normalized}/v1/chat/completions`);
    urls.push(`${normalized}/api/v1/chat/completions`);
    urls.push(`${normalized}/api/chat/completions`);
  }

  let fallback = null;
  for (const url of urls) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {})
      },
      body: JSON.stringify({
        model: runtime.model,
        stream: false,
        temperature: 0,
        messages: [
          {
            role: 'system',
            content:
              'Produce a concise retrieval-focused context block. Preserve factual details. Do not add markdown lists unless needed.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (resp.ok) {
      const payload = await resp.json();
      const content = payload?.choices?.[0]?.message?.content;
      return compactWhitespace(content).replace(/\\n/g, '\n');
    }

    if (resp.status === 404 || resp.status === 405) {
      fallback = resp;
      continue;
    }
    throw new Error(`contextualizer_request_failed:${resp.status}`);
  }

  if (fallback) {
    throw new Error(`contextualizer_request_failed:${fallback.status}`);
  }
  throw new Error('contextualizer_request_failed');
}

async function contextualizeDocumentRows({ dataRoot, kbId, title, parentRows, childRows, ragConfig = {}, upstreamConfig = {} }) {
  const runtime = resolveContextualizationRuntime(ragConfig, upstreamConfig);
  const filePath = cachePath(dataRoot, 'doc', kbId);
  const cache = loadCache(filePath);
  let dirty = false;
  const contextualizedAt = new Date().toISOString();
  const modelId = runtime.provider === 'heuristic' ? HEURISTIC_CONTEXTUALIZER_MODEL_ID : runtime.model;

  for (const parentRow of parentRows) {
    const parentSummary = summarySentences(parentRow.body_text, 2, 280);
    const key = computeCacheKey({
      kind: 'doc-parent',
      hash: parentRow.hash,
      modelId,
      version: runtime.version,
      title,
      sectionPath: parentRow.section_path,
      summary: parentSummary
    });
    let retrievalText = cache[key];
    if (!retrievalText) {
      const payload = {
        title,
        sectionPath: parentRow.section_path,
        parentSummary,
        chunkSummary: safeExcerpt(parentRow.body_text, 240),
        bodyText: String(parentRow.body_text || '')
      };
      retrievalText =
        runtime.provider === 'heuristic'
          ? heuristicDocContext(payload)
          : await callChatContextualizer(
              [
                `Document title: ${payload.title || '-'}`,
                `Section path: ${payload.sectionPath || '-'}`,
                `Parent summary: ${payload.parentSummary || '-'}`,
                `Chunk text:`,
                payload.bodyText
              ].join('\n'),
              runtime
            );
      cache[key] = retrievalText;
      dirty = true;
    }
    parentRow.raw_body_text = String(parentRow.body_text || '');
    parentRow.retrieval_text = String(retrievalText || parentRow.body_text || '');
    parentRow.contextual_text = parentRow.retrieval_text;
    parentRow.contextualization_model_id = modelId;
    parentRow.contextualization_version = runtime.version;
    parentRow.contextualized_at = contextualizedAt;
    parentRow.parent_summary = parentSummary;
  }

  const parentById = new Map(parentRows.map((row) => [String(row.parent_id || ''), row]));
  for (const childRow of childRows) {
    const parentRow = parentById.get(String(childRow.parent_id || ''));
    const parentSummary = summarySentences(parentRow?.body_text || '', 2, 280);
    const chunkSummary = summarySentences(childRow.body_text, 2, 240);
    const key = computeCacheKey({
      kind: 'doc-child',
      hash: childRow.hash,
      parentHash: parentRow?.hash || '',
      modelId,
      version: runtime.version,
      title,
      sectionPath: childRow.section_path,
      parentSummary,
      chunkSummary
    });
    let retrievalText = cache[key];
    if (!retrievalText) {
      const payload = {
        title,
        sectionPath: childRow.section_path,
        parentSummary,
        chunkSummary,
        bodyText: String(childRow.body_text || '')
      };
      retrievalText =
        runtime.provider === 'heuristic'
          ? heuristicDocContext(payload)
          : await callChatContextualizer(
              [
                `Document title: ${payload.title || '-'}`,
                `Section path: ${payload.sectionPath || '-'}`,
                `Parent chunk summary: ${payload.parentSummary || '-'}`,
                `Current child chunk summary: ${payload.chunkSummary || '-'}`,
                `Current child chunk text:`,
                payload.bodyText
              ].join('\n'),
              runtime
            );
      cache[key] = retrievalText;
      dirty = true;
    }
    childRow.raw_body_text = String(childRow.body_text || '');
    childRow.retrieval_text = String(retrievalText || childRow.body_text || '');
    childRow.contextual_text = childRow.retrieval_text;
    childRow.contextualization_model_id = modelId;
    childRow.contextualization_version = runtime.version;
    childRow.contextualized_at = contextualizedAt;
    childRow.parent_summary = parentSummary;
    childRow.chunk_summary = chunkSummary;
  }

  if (dirty) saveCache(filePath, cache);
  return {
    parentRows,
    childRows,
    modelId,
    version: runtime.version
  };
}

async function contextualizeCodeRows({ dataRoot, codeKbId, repoRoot, filePath, relPath, language, fileSummary, rows, ragConfig = {}, upstreamConfig = {} }) {
  const runtime = resolveContextualizationRuntime(ragConfig, upstreamConfig);
  const cacheFile = cachePath(dataRoot, 'code', codeKbId);
  const cache = loadCache(cacheFile);
  let dirty = false;
  const contextualizedAt = new Date().toISOString();
  const modelId = runtime.provider === 'heuristic' ? HEURISTIC_CONTEXTUALIZER_MODEL_ID : runtime.model;

  for (const row of rows) {
    const chunkSummary = summarySentences(row.raw_body_text || row.snippet || '', 2, 220);
    const symbols = String(row.symbols || '').trim();
    const key = computeCacheKey({
      kind: 'code',
      hash: row.content_sha256 || row.hash || '',
      modelId,
      version: runtime.version,
      repoRoot,
      relPath,
      language,
      symbols,
      chunkSummary
    });
    let retrievalText = cache[key];
    if (!retrievalText) {
      const payload = {
        repoPath: relPath,
        filePath,
        language,
        symbols,
        fileSummary,
        chunkSummary,
        bodyText: String(row.raw_body_text || row.snippet || '')
      };
      retrievalText =
        runtime.provider === 'heuristic'
          ? heuristicCodeContext(payload)
          : await callChatContextualizer(
              [
                `Repo relative path: ${payload.repoPath || '-'}`,
                `Absolute file path: ${payload.filePath || '-'}`,
                `Language: ${payload.language || '-'}`,
                `Extracted symbols: ${payload.symbols || '-'}`,
                `File or module summary: ${payload.fileSummary || '-'}`,
                `Current code chunk purpose: ${payload.chunkSummary || '-'}`,
                'Current code chunk:',
                payload.bodyText
              ].join('\n'),
              runtime
            );
      cache[key] = retrievalText;
      dirty = true;
    }
    row.retrieval_text = String(retrievalText || row.raw_body_text || row.snippet || '');
    row.contextual_text = row.retrieval_text;
    row.contextualization_model_id = modelId;
    row.contextualization_version = runtime.version;
    row.contextualized_at = contextualizedAt;
    row.file_summary = fileSummary;
    row.chunk_summary = chunkSummary;
  }

  if (dirty) saveCache(cacheFile, cache);
  return {
    rows,
    modelId,
    version: runtime.version
  };
}

module.exports = {
  safeExcerpt,
  summarySentences,
  contextualizeDocumentRows,
  contextualizeCodeRows
};
