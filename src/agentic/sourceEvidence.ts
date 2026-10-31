const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveAuthoritativeContextWindowTokens } = require('./runtime/contextRecovery');

function sourceReadCharLimit(options: any = {}) {
  const window = resolveAuthoritativeContextWindowTokens({ runtime: options.runtime, modelProfile: options.modelProfile });
  // Leave room for reference, baseline, result and task instructions together.
  // This page allowance supplements the final serialized request budget guard.
  return window ? Math.max(512, Math.min(16000, Math.floor(window / 8))) : 0;
}

function sourceReadLines(lines, offset, limit, options) {
  const maxChars = sourceReadCharLimit(options);
  const page = []; let chars = 0;
  for (let index = offset - 1; index < Math.min(lines.length, offset - 1 + limit); index++) {
    const size = `${index + 1}|${lines[index]}`.length + (page.length ? 1 : 0);
    if (maxChars && chars + size > maxChars) break;
    page.push(lines[index]); chars += size;
  }
  return page;
}

function digest(text) { return crypto.createHash('sha256').update(text).digest('hex'); }
function mergeRanges(ranges) {
  const out = [];
  for (const range of ranges.filter(row => row.end > row.start).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else out.push({ start: range.start, end: range.end });
  }
  return out;
}

// Positions are UTF-16 character offsets into an immutable, versioned text.
// These records establish delivery/coverage, never semantic understanding.
function createSourceEvidenceStore(options: any = {}) {
  const scope = digest(JSON.stringify([options.workspaceId || options.workspaceContext?.workspaceId || '', options.sessionId || options.threadId || '']));
  const directory = options.dataRoot ? path.join(options.dataRoot, 'agentic', 'source-evidence', scope) : '';
  const records = new Map<string, any>();
  const texts = new Map<string, string>();
  const indexFile = directory ? path.join(directory, 'index.json') : '';
  if (indexFile && fs.existsSync(indexFile)) {
    for (const row of JSON.parse(fs.readFileSync(indexFile, 'utf8'))) records.set(row.sourceId, row);
  }
  const save = () => {
    if (!directory) return;
    fs.mkdirSync(directory, { recursive: true });
    if (fs.existsSync(indexFile)) for (const existing of JSON.parse(fs.readFileSync(indexFile, 'utf8'))) {
      const current = records.get(existing.sourceId);
      if (!current) records.set(existing.sourceId, existing);
      else {
        current.purposes = [...new Set([...existing.purposes, ...current.purposes])];
        current.observedRanges = mergeRanges([...existing.observedRanges, ...current.observedRanges]);
      }
    }
    const temporary = `${indexFile}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify([...records.values()]), { mode: 0o600 });
    fs.renameSync(temporary, indexFile);
  };
  const get = (sourceId) => {
    if (!/^[a-f0-9]{64}$/.test(String(sourceId)) || !records.has(sourceId)) throw new Error('source_snapshot_not_found');
    const text = directory ? fs.readFileSync(path.join(directory, `${sourceId}.txt`), 'utf8') : texts.get(sourceId);
    const record = records.get(sourceId);
    if (typeof text !== 'string' || digest(text) !== record.contentHash) throw new Error('source_snapshot_corrupt');
    return { ...record, text };
  };
  const capture = (filePath, text, purpose = 'read') => {
    const normalized = String(filePath).replaceAll('\\', '/');
    const contentHash = digest(text);
    const sourceId = digest(JSON.stringify([normalized, contentHash]));
    let row = records.get(sourceId);
    if (!row) {
      row = { sourceId, path: normalized, contentHash, totalChars: text.length, totalLines: text.split(/\r?\n/).length,
        purposes: [], observedRanges: [], createdAt: new Date().toISOString() };
      if (directory) {
        fs.mkdirSync(directory, { recursive: true });
        const filename = path.join(directory, `${sourceId}.txt`);
        try { fs.writeFileSync(filename, text, { mode: 0o600, flag: 'wx' }); }
        catch (error) { if (error.code !== 'EEXIST' || digest(fs.readFileSync(filename, 'utf8')) !== contentHash) throw error; }
      } else texts.set(sourceId, text);
      records.set(sourceId, row);
    }
    if (!row.purposes.includes(purpose)) { row.purposes.push(purpose); save(); }
    return { sourceId, path: normalized, contentHash, totalChars: text.length };
  };
  const observe = (sourceId, start, end) => {
    const row = records.get(sourceId);
    if (!row) return;
    row.observedRanges = mergeRanges([...row.observedRanges, { start, end }]);
    save();
  };
  const page = (input: any = {}) => {
    const source = get(input.sourceId);
    const offset = Math.min(source.text.length, Math.max(0, Math.floor(Number(input.offset) || 0)));
    let end = Math.min(source.text.length, offset + Math.max(1, Math.min(16000, Math.floor(Number(input.limit) || 8000))));
    if (end < source.text.length && /[\uD800-\uDBFF]/.test(source.text[end - 1])) end += 1;
    const content = source.text.slice(offset, end);
    observe(source.sourceId, offset, end);
    return { ok: true, path: source.path, content, offset, nextOffset: end < source.text.length ? end : null,
      truncated: end < source.text.length, totalChars: source.text.length,
      sourceEvidence: { sourceId: source.sourceId, contentHash: source.contentHash, start: offset, end, renderedHash: digest(content) } };
  };
  return { capture, get, page, observe, manifest: () => [...records.values()].map(row => ({ ...row })) };
}

function sourceReadMetadata(store, filePath, text, offset, pageLength, rendered) {
  const snapshot = store.capture(filePath, text);
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) if (text[index] === '\n') starts.push(index + 1);
  const start = starts[offset - 1] ?? text.length;
  const end = starts[offset - 1 + pageLength] ?? text.length;
  store.observe(snapshot.sourceId, start, end);
  return { ...snapshot, start, end, renderedHash: digest(rendered) };
}

function activeSourceRanges(messages) {
  const active = new Map<string, any[]>();
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    const evidence = value.sourceEvidence;
    if (evidence && typeof value.content === 'string' && digest(value.content) === evidence.renderedHash) {
      active.set(evidence.sourceId, mergeRanges([...(active.get(evidence.sourceId) || []), { start: evidence.start, end: evidence.end }]));
    }
    if (value.result) visit(value.result);
    if (value.output) visit(value.output);
  };
  for (const message of messages || []) {
    if (message.role !== 'tool' && message.agenticInternal !== 'tool_result') continue;
    const content = String(message.content || '');
    try { visit(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1))); } catch { /* Receipts/previews do not establish delivery. */ }
  }
  return active;
}

function sourceContextGuidance(store, messages) {
  if (!store) return '';
  const active = activeSourceRanges(messages);
  const rows = store.manifest().filter(row => row.observedRanges.length);
  if (!rows.length) return '';
  const selected = rows.slice(-8);
  return ['[Source evidence availability; reference data]',
    'Previously read does not mean present in this request. Summaries/previews are lossy. Before editing or verifying an absent range, call read_source with sourceId and character offset/limit. Use read_file for the current file version. Never reconstruct missing text from memory.',
    ...selected.map(row => JSON.stringify({ path: row.path, sourceId: row.sourceId, totalChars: row.totalChars,
      observedRanges: row.observedRanges.slice(-8), observedRangeCount: row.observedRanges.length,
      activeRanges: (active.get(row.sourceId) || []).slice(-8), activeRangeCount: (active.get(row.sourceId) || []).length,
      rangesOmitted: row.observedRanges.length > 8 || (active.get(row.sourceId) || []).length > 8 })),
    rows.length > selected.length ? `${rows.length - selected.length} other versions remain in source storage; call read_source without sourceId to list them.` : ''
  ].filter(Boolean).join('\n');
}

module.exports = { createSourceEvidenceStore, sourceReadMetadata, sourceReadCharLimit, sourceReadLines, activeSourceRanges, sourceContextGuidance, mergeRanges, digest };
