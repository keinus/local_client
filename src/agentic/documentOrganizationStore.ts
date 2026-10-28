const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createWikiDoc, updateWikiDoc, getWikiDoc, initWiki } = require('../wikiStore');

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, value, { mode: 0o600 });
  fs.renameSync(temporary, file);
}
function slug(value) {
  return String(value).normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, '-').replace(/[. -]+$/g, '').slice(0, 70) || 'document';
}
function decodeSource(buffer) {
  let encoding = 'utf-8';
  if (buffer[0] === 0xff && buffer[1] === 0xfe) encoding = 'utf-16le';
  if (buffer[0] === 0xfe && buffer[1] === 0xff) encoding = 'utf-16be';
  let text;
  try { text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(buffer); }
  catch { throw new Error('document_source_encoding: UTF-8 또는 BOM이 있는 UTF-16 텍스트가 필요합니다. 원본을 보존하고 별도 파일로 변환해 주세요.'); }
  if (!text.trim() || text.includes('\0')) throw new Error('document_source_not_text');
  return { text, encoding };
}

function markdownSeparator(previous, next) {
  if (!previous) return '';
  const ordinary = '\n\n';
  // Change only the store-owned joiner. Never trim or rewrite model text.
  if (!next.startsWith('|') || !/\|\r?\n?$/.test(previous) || /\n\s*\n$/.test(previous)) return ordinary;
  let fence = null;
  for (const line of previous.split(/\r?\n/)) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!match) continue;
    if (!fence) fence = match[1];
    else if (match[1][0] === fence[0] && match[1].length >= fence.length && !line.slice(match[0].length).trim()) fence = null;
  }
  if (fence) return ordinary;
  const cellCount = line => /^\|.*\|$/.test(line) && !line.includes('\\|') && !line.includes('`') ? line.split('|').length - 2 : 0;
  const delimiter = line => /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
  const tail = previous.replace(/\r?\n$/, '').split(/\r?\n\s*\r?\n/).at(-1).split(/\r?\n/);
  const following = next.split(/\r?\n/);
  const width = cellCount(tail[0]);
  if (tail.length < 2 || !width || !delimiter(tail[1]) || !tail.every(line => cellCount(line) === width)
    || cellCount(following[0]) !== width || delimiter(following[1] || '')) return ordinary;
  return previous.endsWith('\n') ? '' : '\n';
}

// No content cleanup: every character, including copied page furniture, has a
// stable evidence position. This is input accounting, not a requirement that
// Wiki wording or layout match the source. Long lines lose no characters.
function sourceWindow(text, start, maxChars, maxUnitChars = maxChars, protectedRanges = []) {
  let units = [];
  let cursor = start;
  const ceiling = Math.min(text.length, start + maxChars);
  while (cursor < ceiling && units.length < 160) {
    const newline = text.indexOf('\n', cursor);
    if (newline >= ceiling && units.length && units.at(-1).text.endsWith('\n')) break;
    let end = Math.min(newline < 0 ? text.length : newline + 1, ceiling, cursor + Math.max(1, maxUnitChars));
    if (end < text.length && end === cursor + Math.max(1, maxUnitChars) && end !== newline + 1) {
      const space = text.lastIndexOf(' ', end - 1);
      if (space >= cursor + Math.floor((end - cursor) / 2)) end = space + 1;
    }
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
    if (end <= cursor) end = Math.min(text.length, cursor + 2);
    units.push({ id: `unit_${String(units.length + 1).padStart(4, '0')}`, start: cursor, end, text: text.slice(cursor, end) });
    cursor = end;
  }
  // Physical PDF line wraps frequently cut a clause before its verb. Prefer
  // an available paragraph or sentence boundary without dropping a character;
  // the next batch starts exactly at this batch's end. Long lines still use
  // the bounded fallback above, with adjacent context supplied by the caller.
  if (cursor < text.length && units.length > 1) {
    const floor = start + Math.floor((cursor - start) / 2);
    let paragraph = -1, sentence = -1;
    for (let index = units.length - 1; index >= 0 && units[index].end >= floor; index -= 1) {
      if (protectedRanges.some(row => row.start < units[index].end && row.end > units[index].end)) continue;
      if (paragraph < 0 && /^[\s\uFEFF]*$/.test(units[index].text)) paragraph = index;
      if (sentence < 0 && /[.!?。！？]["')\]”’」』]*\s*$/.test(units[index].text)) sentence = index;
    }
    const boundary = paragraph >= 0 ? paragraph : sentence;
    if (boundary >= 0) units = units.slice(0, boundary + 1);
  }
  // PDF table rows can span many physical lines. Prefer ending before a row
  // over handing its first half to the author as a complete independent range.
  // A row larger than the window still uses the bounded fallback; never skip
  // its source, expand beyond the context budget, or stall at the same cursor.
  while (units.length) {
    const end = units.at(-1).end;
    const crossing = protectedRanges.find(row => row.start > start && row.start < end && row.end > end);
    if (!crossing) break;
    const boundary = units.findIndex(unit => unit.end === crossing.start);
    if (boundary < 0) break;
    units = units.slice(0, boundary + 1);
  }
  return units;
}

function createOrganizationStore(options: any = {}) {
  if (!options.dataRoot) throw new Error('document_organization_data_root_required');
  const scope = hash(JSON.stringify([options.workspaceContext?.workspaceId || '', options.threadId || options.sessionId || '']));
  const root = path.join(options.dataRoot, 'agentic', 'document-organization', scope);
  const pointer = path.join(root, 'current.json');
  const lock = () => {
    fs.mkdirSync(root, { recursive: true });
    const file = path.join(root, 'run.lock');
    if (fs.existsSync(file)) {
      const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
      let alive = true;
      try { process.kill(previous.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
      if (alive) throw new Error('document_organization_already_running');
      fs.unlinkSync(file);
    }
    const token = crypto.randomUUID();
    try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, token }), { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      // Another writer can win between the existence check and exclusive open.
      if (error.code === 'EEXIST') throw new Error('document_organization_already_running');
      throw error;
    }
    return () => { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.unlinkSync(file); };
  };
  const directory = id => {
    if (!/^[a-f0-9-]{36}$/.test(String(id))) throw new Error('invalid_document_job_id');
    return path.join(root, id);
  };
  const save = state => atomic(path.join(directory(state.id), 'state.json'), JSON.stringify(state, null, 2));
  const current = () => {
    if (!fs.existsSync(pointer)) return null;
    const { id } = JSON.parse(fs.readFileSync(pointer, 'utf8'));
    return JSON.parse(fs.readFileSync(path.join(directory(id), 'state.json'), 'utf8'));
  };
  const source = state => {
    const bytes = fs.readFileSync(path.join(directory(state.id), 'source.original'));
    if (hash(bytes) !== state.sourceHash) throw new Error('document_source_snapshot_corrupt');
    const decoded = decodeSource(bytes);
    if (hash(decoded.text) !== state.textHash) throw new Error('document_source_text_corrupt');
    return decoded.text;
  };
  const create = (sourcePath, bytes, request, specification) => {
    const { text, encoding } = decodeSource(bytes);
    const id = crypto.randomUUID();
    const base = `wiki/documents/${slug(specification.title || path.basename(sourcePath, path.extname(sourcePath)))}-${id.slice(0, 8)}`;
    const state = { version: 1, id, sourcePath, sourceHash: hash(bytes), textHash: hash(text), encoding,
      sourceBytes: bytes.length, totalChars: text.length, cursor: 0, request, specification,
      folder: base, status: 'running', parts: [], documents: [], createdAt: new Date().toISOString() };
    atomic(path.join(directory(id), 'source.original'), bytes);
    save(state);
    atomic(pointer, JSON.stringify({ id }));
    return state;
  };
  const saveCandidate = (state, end, value, repair = null) => {
    const serialized = JSON.stringify(value);
    if (repair) fs.appendFileSync(path.join(directory(state.id), 'candidate-repairs.jsonl'), JSON.stringify({
      at: new Date().toISOString(), start: state.cursor, end, beforeHash: hash(JSON.stringify(repair.previous)),
      afterHash: hash(serialized), previous: repair.previous, edits: repair.edits, result: value }) + '\n');
    atomic(path.join(directory(state.id), 'candidate.json'), serialized);
    state.candidate = { start: state.cursor, end, hash: hash(serialized) };
    save(state);
  };
  const clearCandidate = state => { delete state.candidate; save(state); };
  const candidate = (state, end) => {
    if (state.candidate?.start !== state.cursor || state.candidate?.end !== end) return null;
    const serialized = fs.readFileSync(path.join(directory(state.id), 'candidate.json'), 'utf8');
    if (hash(serialized) !== state.candidate.hash) throw new Error('document_candidate_snapshot_corrupt');
    return JSON.parse(serialized); // Still requires source partition validation and LLM review.
  };
  const fragment = (state, row) => {
    const file = row.fragmentFile || `${row.start}.json`;
    if (!/^(?:\d+|\d+-[a-f0-9]{64}-\d+)\.json$/.test(file)) throw new Error('document_fragment_path_invalid');
    const value = JSON.parse(fs.readFileSync(path.join(directory(state.id), 'fragments', file), 'utf8'));
    if (value.start !== row.start || value.end !== row.end || value.translationHash !== row.translationHash
      || hash(value.markdown) !== row.translationHash) throw new Error('document_translation_snapshot_corrupt');
    return value;
  };
  const exportMapping = state => {
    const mapping = { version: 1, jobId: state.id, sourcePath: state.sourcePath, sourceHash: state.sourceHash,
      encoding: state.encoding, offsetUnit: 'UTF-16, zero-based, end-exclusive', sourceBytes: state.sourceBytes,
      totalChars: state.totalChars, coveredChars: state.cursor, complete: state.cursor === state.totalChars,
      instruction: state.request, documents: state.documents, parts: state.parts };
    atomic(path.join(directory(state.id), 'mapping.json'), JSON.stringify(mapping, null, 2));
    return mapping;
  };
  const commit = (state, text, parts, review, maxPageChars) => {
    const next = JSON.parse(JSON.stringify(state));
    delete next.candidate;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (part.start !== next.cursor || part.end <= part.start) throw new Error('document_source_coverage_gap');
      if (part.disposition === 'layout_only') {
        if (part.markdown !== '' || part.newDocument || !part.omissionReason?.trim()
          || review.checks[index]?.status !== 'pass' || review.checks[index]?.coverage?.status !== 'pass'
          || review.checks[index]?.fidelity?.status !== 'pass') throw new Error('document_layout_review_incomplete');
        const row = { start: part.start, end: part.end, sourceHash: hash(text.slice(part.start, part.end)),
          path: null, targetStart: null, targetEnd: null, translationHash: hash(''),
          disposition: 'layout_only', omissionReason: part.omissionReason, review: review.checks[index] };
        atomic(path.join(directory(state.id), 'fragments', `${row.start}.json`), JSON.stringify({ ...row, markdown: '' }));
        next.parts.push(row);
        next.cursor = row.end;
        continue;
      }
      let doc = next.documents.at(-1);
      let separator = doc?.chars ? markdownSeparator(assemble(next, doc), part.markdown) : '';
      const overflow = doc && doc.chars + separator.length + part.markdown.length > maxPageChars;
      if (part.newDocument || !doc || overflow) {
        const order = next.documents.length + 1;
        const sectionTitle = part.newDocument ? part.title : (doc.sectionTitle || doc.title);
        const continuation = part.newDocument ? 1 : (doc.continuation || 1) + 1;
        // Storage adds only a language-neutral sequence suffix. Reader-facing
        // words belong to the author in the requested target language.
        const title = part.newDocument ? part.title : `${sectionTitle} (${continuation})`;
        doc = { path: `${next.folder}/${String(order).padStart(4, '0')}-${slug(title)}.md`, title, order,
          sectionTitle, continuation,
          section: part.newDocument ? part.section : doc.section, chars: 0, publishedHash: '', publishedRevision: 0 };
        next.documents.push(doc);
        separator = '';
      }
      if (part.markdown.length > maxPageChars) throw new Error('document_translation_fragment_too_large');
      const targetStart = doc.chars + separator.length;
      const translationHash = hash(part.markdown);
      const row = { start: part.start, end: part.end, sourceHash: hash(text.slice(part.start, part.end)),
        path: doc.path, targetStart, targetEnd: targetStart + part.markdown.length, translationHash, separator,
        disposition: 'content',
        review: review.checks[index] };
      atomic(path.join(directory(state.id), 'fragments', `${row.start}.json`), JSON.stringify({ ...row, markdown: part.markdown }));
      next.parts.push(row);
      doc.chars = row.targetEnd;
      doc.dirty = true;
      next.cursor = row.end;
    }
    save(next); // Durable commit precedes publishing; resume repairs interrupted publication.
    delete state.candidate;
    Object.assign(state, next);
    exportMapping(state);
  };
  const assemble = (state, doc) => {
    let body = '';
    for (const row of state.parts.filter(part => part.path === doc.path)) {
      const value = fragment(state, row);
      const separator = row.separator ?? (body ? '\n\n' : '');
      if (!['', '\n', '\n\n'].includes(separator)) throw new Error('document_separator_invalid');
      body += separator;
      if (body.length !== row.targetStart) throw new Error('document_target_coverage_gap');
      body += value.markdown;
      if (body.length !== row.targetEnd) throw new Error('document_target_coverage_mismatch');
    }
    return body;
  };
  const translationTail = state => state.documents.length ? assemble(state, state.documents.at(-1)).slice(-600) : '';
  const publish = (state, complete = false) => {
    initWiki(options.dataRoot, options.wikiConfig);
    for (const doc of state.documents) {
      if (!complete && !doc.dirty) continue;
      const body = assemble(state, doc);
      const expectedHash = hash(body);
      const sourceUri = `agentic-document:${state.id}`;
      const existing = getWikiDoc(options.dataRoot, doc.path, options.wikiConfig);
      const desiredStatus = complete ? 'active' : 'draft';
      if (existing) {
        if (existing.source_uri !== sourceUri || (existing.content_hash !== doc.publishedHash && existing.content_hash !== expectedHash)) throw new Error(`document_wiki_conflict:${doc.path}`);
        if (existing.content_hash !== expectedHash || existing.status !== desiredStatus || existing.title !== doc.title) {
          const updated = updateWikiDoc(options.dataRoot, existing.id, { bodyMarkdown: body, status: desiredStatus, title: doc.title,
            expectedRevision: existing.revision, baseContentHash: existing.content_hash, editOrigin: 'agentic-document-organization' }, options.wikiConfig);
          if (updated.status === 'split_required') throw new Error('document_wiki_split_required');
        }
      } else {
        const created = createWikiDoc(options.dataRoot, { path: doc.path, title: doc.title, bodyMarkdown: body,
          layer: 'wiki', type: 'document_translation', category: state.specification.title, sortOrder: doc.order,
          status: desiredStatus, sourceUri, managementMode: 'human_curated', editOrigin: 'agentic-document-organization' }, options.wikiConfig);
        if (created.status === 'split_required') throw new Error('document_wiki_split_required');
      }
      const saved = getWikiDoc(options.dataRoot, doc.path, options.wikiConfig);
      if (!saved || saved.body_markdown !== body || saved.title !== doc.title) throw new Error(`document_wiki_save_mismatch:${doc.path}`);
      doc.publishedHash = expectedHash;
      doc.publishedRevision = saved.revision;
      // Portable Markdown copies and provenance stay outside the Wiki body.
      atomic(path.join(directory(state.id), 'markdown', path.basename(doc.path)), body);
      doc.dirty = false;
      save(state);
    }
    exportMapping(state);
  };
  const audit = (state, requireComplete = true) => {
    const text = source(state);
    let cursor = 0;
    for (const row of state.parts) {
      if (row.start !== cursor || row.end <= cursor || row.end > text.length || hash(text.slice(row.start, row.end)) !== row.sourceHash) throw new Error('document_source_coverage_mismatch');
      if (row.review?.status !== 'pass') throw new Error('document_semantic_review_incomplete');
      const value = fragment(state, row);
      if (state.specification.qualityContract === 'complete-meaning-v2'
        && (row.review.coverage?.status !== 'pass' || row.review.fidelity?.status !== 'pass')) throw new Error('document_semantic_review_incomplete');
      if (state.specification.reviewLanguage && row.review.language?.status !== 'pass') throw new Error('document_language_review_incomplete');
      if (row.disposition === 'layout_only') {
        if (row.path !== null || row.targetStart !== null || row.targetEnd !== null || value.markdown !== ''
          || !row.omissionReason?.trim() || row.omissionReason !== value.omissionReason
          || value.disposition !== 'layout_only' || row.review.coverage?.status !== 'pass'
          || row.review.fidelity?.status !== 'pass') throw new Error('document_layout_review_incomplete');
      } else if (!state.documents.some(doc => doc.path === row.path)) throw new Error('document_target_coverage_gap');
      cursor = row.end;
    }
    if (cursor !== state.cursor || (requireComplete && cursor !== text.length)) throw new Error('document_source_coverage_incomplete');
    for (const doc of state.documents) {
      const saved = getWikiDoc(options.dataRoot, doc.path, options.wikiConfig);
      const body = assemble(state, doc);
      if (!saved || saved.body_markdown !== body || saved.title !== doc.title
        || fs.readFileSync(path.join(directory(state.id), 'markdown', path.basename(doc.path)), 'utf8') !== body) throw new Error(`document_wiki_save_mismatch:${doc.path}`);
    }
    const mapping = exportMapping(state);
    return { complete: mapping.complete, coveredChars: cursor, totalChars: text.length, parts: state.parts.length,
      documents: state.documents.length, archivePath: directory(state.id), sourceHash: state.sourceHash };
  };
  const reviseFragment = (state, start, markdown, review, maxPageChars = 40000) => {
    audit(state, false); // Detect user edits before preparing any replacement.
    const next = JSON.parse(JSON.stringify(state));
    const target = next.parts.find(row => row.start === start);
    if (!target?.path || typeof markdown !== 'string' || !markdown.trim()) throw new Error('document_revision_target_invalid');
    if (review?.status !== 'pass' || review.coverage?.status !== 'pass' || review.fidelity?.status !== 'pass'
      || (next.specification.reviewLanguage && review.language?.status !== 'pass')) throw new Error('document_revision_review_incomplete');
    const doc = next.documents.find(row => row.path === target.path);
    const records = next.parts.filter(row => row.path === doc.path).map(row => ({ row, value: fragment(state, row) }));
    let offset = 0, body = '';
    for (const { row, value } of records) {
      if (row.start === start) { value.markdown = markdown; row.review = { ...review, boundary: row.review.boundary }; }
      row.separator = markdownSeparator(body, value.markdown);
      row.targetStart = offset + row.separator.length;
      row.targetEnd = row.targetStart + value.markdown.length;
      row.translationHash = hash(value.markdown);
      row.fragmentFile = `${row.start}-${row.translationHash}-${row.targetStart}.json`;
      offset = row.targetEnd;
      body += row.separator + value.markdown;
    }
    if (offset > maxPageChars) throw new Error('document_revision_page_limit');
    // Write new immutable versions before switching the atomic state pointer.
    // An interrupted repair therefore leaves the previous valid Wiki readable.
    for (const { row, value } of records) atomic(path.join(directory(state.id), 'fragments', row.fragmentFile), JSON.stringify({ ...row, markdown: value.markdown }));
    doc.chars = offset; doc.dirty = true;
    save(next); Object.assign(state, next); exportMapping(state);
    publish(state, state.status === 'complete');
    audit(state, false);
  };
  const reviseTitle = (state, docPath, title, review) => {
    audit(state, false);
    if (typeof title !== 'string' || !title.trim() || title.length > 300 || review?.status !== 'pass') throw new Error('document_title_revision_invalid');
    const next = JSON.parse(JSON.stringify(state));
    const doc = next.documents.find(row => row.path === docPath);
    if (!doc) throw new Error('document_title_revision_target_missing');
    doc.title = title; doc.sectionTitle = title; doc.dirty = true; doc.titleReview = review;
    save(next); Object.assign(state, next); publish(state, state.status === 'complete'); audit(state, false);
  };
  return { create, current, source, save, commit, publish, audit, directory, lock, saveCandidate, clearCandidate, candidate, translationTail, reviseFragment, reviseTitle, fragment };
}

module.exports = { createOrganizationStore, sourceWindow, decodeSource, hash, atomic, markdownSeparator };
