const { randomBytes } = require('node:crypto');
const { ASSET_ID, LIMITS, boundedText, checkAbort, fail, hash, managedImages } = require('./contracts');
const { ordinalRanges } = require('./sourceRanges');
const { validateRewriteMarkdown, tableCells } = require('./rewriteValidation');
const { validateWikiSizeReceipt } = require('./wikiSizePolicy');

const string = { type: 'string' };
const integer = { type: 'integer', minimum: 1 };
const tool = (name, description, properties, required) => ({ type: 'function', name, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false } });
const WIKI_AUTHORING_TOOLS = [
  tool('read_document', 'Read the immutable source or one draft of this task. Reuse a returned cursor or omit it to start from the beginning.',
    { target: { type: 'string', enum: ['source', 'draft'] }, cursor: string, draftId: string, maxBytes: integer }, ['target']),
  tool('write_wiki', 'Append exact Markdown to the current draft, assigning the source through endCursor. Use sequence 1 with title and tags for a new draft. Set final to close a finished draft.',
    { draftId: string, sequence: integer, endCursor: string, body: string, title: string, tags: { type: 'array', items: string }, summary: string, final: { type: 'boolean' } },
    ['draftId', 'sequence', 'endCursor', 'body', 'final']),
  tool('finish_wikis', 'Declare authoring complete after reading and assigning all source content and finalizing every draft.', {}, [])
];
const defaultReadBytes = 12000;
const draftIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const toolError = (code, detail?) => fail('knowledge_wiki_agent_' + code, detail);

function isBoundary(text, offset) {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length &&
    !(/[\uD800-\uDBFF]/.test(text[offset - 1] || '') && /[\uDC00-\uDFFF]/.test(text[offset] || ''));
}

function markdownStructure(text) {
  const ranges = [];
  let fence, table, previous;
  for (const match of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const start = match.index, end = start + match[0].length, line = match[0].trimEnd();
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1][0] === fence.marker[0] && marker[1].length >= fence.marker.length && !marker[2].trim()) {
        ranges.push({ start: fence.start, end, type: 'fence' });
        fence = null;
      }
      continue;
    }
    if (table && (!line.includes('|') || marker)) {
      ranges.push({ start: table.start, end: start, type: 'table' });
      table = null;
    }
    if (marker) {
      fence = { start, marker: marker[1] };
      previous = null;
      continue;
    }
    if (!table && previous?.line.includes('|') && line.includes('|')) {
      const row = tableCells(line);
      if (row.length && row.every(cell => /^:?-+:?$/.test(cell))) table = { start: previous.start };
    }
    previous = { start, line };
  }
  if (table) ranges.push({ start: table.start, end: text.length, type: 'table' });
  if (fence) ranges.push({ start: fence.start, end: text.length, type: 'fence' });
  return { ranges, openFence: fence?.marker || null, trailingTable: Boolean(table) };
}

function positionWindow(text, start, maxBytes, maxBoundaries) {
  let end = start, naturalEnd = start, bytes = 0;
  const boundaries = [];
  while (end < text.length) {
    const char = String.fromCodePoint(text.codePointAt(end));
    const width = Buffer.byteLength(char);
    if (bytes + width > maxBytes) break;
    end += char.length; bytes += width;
    if (char === '\n' || /[.!?。！？]/.test(char) && /\s/u.test(text[end] || '')) {
      boundaries.push(end);
      naturalEnd = end;
      if (boundaries.length >= maxBoundaries) break;
    }
  }
  if (end < text.length && naturalEnd - start >= (end - start) / 2) end = naturalEnd;
  if (end === start && start !== text.length) toolError('read_limit', 'Use maxBytes at least 4.');
  return { end, positions: [...new Set([start, ...boundaries.filter(offset => offset <= end), end])] };
}

function initialWikiAuthoringState(sizePolicy) {
  return { version: 1, sizePolicy, cursorSalt: randomBytes(24).toString('hex'), threadId: null, readThrough: 0,
    writtenThrough: 0, completedThrough: 0, finished: false, active: null, completed: [], chunks: {} };
}

function createWikiAuthoringTools(options) {
  const { body, ir, meter, signal, persist, onProgress, title, imageAnalysis = [] } = options;
  let state = options.state ? { ...options.state, sizePolicy: meter.sizePolicy } : initialWikiAuthoringState(meter.sizePolicy);
  const sourceHash = hash(body);
  const sourceAtoms = markdownStructure(body).ranges;
  const images = managedImages(body);
  const allowedAssets = new Set(images.map(image => image.blobId));
  const maxReadBytes = options.maxReadBytes || (() => defaultReadBytes);
  const maxToolBytes = options.maxToolBytes || (() => defaultReadBytes * 2);
  let lane = Promise.resolve();
  let enabled = true;
  const errors = new Map<string, number>();
  const ensureEnabled = () => { checkAbort(signal); if (!enabled) toolError('inactive'); };

  function sourceBlock(offset) {
    let lo = 0, hi = ir.blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offset < ir.blocks[mid].endUtf16) hi = mid;
      else lo = mid + 1;
    }
    return ir.blocks[lo];
  }
  function cursor(offset, draftId = '') {
    const block = draftId ? null : sourceBlock(offset);
    const offsetInBlock = offset - (block?.startUtf16 || 0);
    const slot = block?.ordinal ?? -1;
    return `${slot.toString(36)}.${offsetInBlock.toString(36)}.${hash(JSON.stringify([state.cursorSalt, block?.id, draftId, offset])).slice(0, 20)}`;
  }
  function decode(value, text, draftId = '') {
    const parts = typeof value === 'string' && value.match(/^(-1|[0-9a-z]{1,7})\.([0-9a-z]{1,7})\.[0-9a-f]{20}$/);
    if (!parts) toolError('invalid_cursor');
    const block = draftId ? null : ir.blocks[parseInt(parts[1], 36)];
    const offset = (block?.startUtf16 || 0) + parseInt(parts[2], 36);
    if ((!draftId && !block) || !isBoundary(text, offset) || cursor(offset, draftId) !== value) toolError('invalid_cursor');
    return offset;
  }

  function completedList() {
    return state.completed.map(item => ({ draftId: item.draftId, title: item.title, tokens: item.sizeReceipt?.tokens ?? null,
      method: item.sizeReceipt?.method ?? null }));
  }
  function reportProgress() {
    onProgress?.({ items: structuredClone(state.completed), stage: 'writing', completedUnits: state.completed.length,
      processedElements: state.writtenThrough, totalElements: body.length, sizePolicy: meter.sizePolicy,
      activeWiki: state.active ? structuredClone(state.active.item) : null });
  }
  function commit(next, progress = false, current = ensureEnabled) {
    ensureEnabled();
    current();
    persist?.(next);
    state = next;
    if (progress) { errors.clear(); reportProgress(); }
  }
  function readWindow(text, start, bytes, draftId = '', outputBytes = maxToolBytes()) {
    for (;;) {
      const { end, positions } = positionWindow(text, start, bytes, Math.max(2, Math.floor(outputBytes / 95)));
      const boundaries = positions.map(offset => ({ cursor: cursor(offset, draftId), offsetUtf16: offset }));
      const result: any = { text: text.slice(start, end), startCursor: cursor(start, draftId), endCursor: cursor(end, draftId), boundaries,
        startUtf16: start, endUtf16: end, eof: end === text.length };
      const size = Buffer.byteLength(JSON.stringify(result));
      if (size + 120 > outputBytes && bytes > 4) { bytes = Math.max(4, Math.floor(bytes / 2)); continue; }
      if (!draftId) {
        let remaining = outputBytes - size - 120;
        for (const row of imageAnalysis) {
          if (!images.some(image => image.startUtf16 >= start && image.startUtf16 < end &&
              (image.occurrenceId === row.occurrenceId || image.blobId === row.blobId))) continue;
          const evidence = { occurrenceId: row.occurrenceId, ...row.result };
          const cost = Buffer.byteLength(JSON.stringify(evidence)) + 1;
          if (cost > remaining) { result.imageEvidenceIncomplete = true; continue; }
          (result.imageEvidence ||= []).push(evidence);
          remaining -= cost;
        }
      }
      return result;
    }
  }
  function noteRead(window, current?) {
    if (window.endUtf16 > state.readThrough) commit({ ...state, readThrough: window.endUtf16 }, false, current);
  }
  function read(args, current) {
    if (!['source', 'draft'].includes(args.target) || args.maxBytes !== undefined &&
        (!Number.isSafeInteger(args.maxBytes) || args.maxBytes < 4)) toolError('invalid_arguments');
    const bytes = Math.min(args.maxBytes ?? maxReadBytes(), maxReadBytes());
    if (args.target === 'draft') {
      if (typeof args.draftId !== 'string' || !draftIdPattern.test(args.draftId)) toolError('invalid_arguments');
      const item = state.active?.item.draftId === args.draftId ? state.active.item : state.completed.find(item => item.draftId === args.draftId);
      if (!item) toolError('unknown_draft');
      const start = args.cursor === undefined ? 0 : decode(args.cursor, item.body, args.draftId);
      return { ok: true, ...readWindow(item.body, start, bytes, args.draftId) };
    }
    if (args.draftId !== undefined) toolError('invalid_arguments');
    const start = args.cursor === undefined ? 0 : decode(args.cursor, body);
    if (start > state.readThrough) toolError('unread_cursor');
    const window = readWindow(body, start, bytes);
    noteRead(window, current);
    return { ok: true, ...window };
  }

  function sourceSpans(start, end) {
    const value = body.slice(start, end);
    const ranges = ordinalRanges(ir.blocks.slice(sourceBlock(start).ordinal, sourceBlock(end - 1).ordinal + 1).map(block => block.ordinal));
    return { first: ranges[0].first, last: ranges.at(-1).last, sourceRanges: ranges,
      sourceSpans: [{ elementId: 's_' + hash(JSON.stringify([sourceHash, start, end])).slice(0, 20), role: 'primary',
        startUtf16: start, endUtf16: end, hash: hash(value) }] };
  }
  function checkAssets(item, final) {
    const text = [item.title, item.summary, ...item.tags, item.body].join('\n');
    for (const [match, asset] of text.matchAll(/(?:\]\(\s*<?|(?:src|href)\s*=\s*["'])kb-asset:([a-zA-Z0-9]*)/gi)) {
      if (!final && text.endsWith(match) && asset.length < 64) continue;
      if (!ASSET_ID.test(asset) || !allowedAssets.has(asset)) toolError('unknown_asset', 'Use only kb-asset references present in the source.');
    }
  }
  function sizeFields(result) {
    return { sizeStatus: result.status, sizeMethod: result.method ?? null, tokens: result.tokens ?? null,
      upperBound: result.upperBound ?? null, remaining: result.remaining ?? null, targetTokens: meter.sizePolicy.targetTokens,
      maxTokens: meter.sizePolicy.maxTokens };
  }

  async function write(args, current) {
    const { draftId, sequence, endCursor, final } = args;
    if (typeof draftId !== 'string' || !draftIdPattern.test(draftId) || !Number.isSafeInteger(sequence) || sequence < 1 ||
        typeof final !== 'boolean') toolError('invalid_arguments');
    const chunk = boundedText(args.body, LIMITS.textBytes, 'body');
    const chunkHash = hash(JSON.stringify([draftId, sequence, endCursor, chunk, final, args.title, args.summary, args.tags]));
    const key = `${draftId}:${sequence}`;
    const replay = state.chunks[key];
    if (replay) {
      if (replay.hash !== chunkHash) toolError('chunk_conflict', 'Use the next sequence for any different content.');
      return replay.result;
    }
    if (state.finished || state.completed.some(item => item.draftId === draftId)) toolError('draft_completed');
    if (state.active && state.active.item.draftId !== draftId) toolError('active_draft_required');
    if (sequence !== (state.active?.nextSequence || 1)) toolError('chunk_sequence');
    if (!state.active && state.completed.length >= LIMITS.pages) toolError('page_limit');

    const end = decode(endCursor, body);
    if (end > state.readThrough || end < state.writtenThrough || (!chunk.trim() && !(final && !chunk && state.active && end === state.writtenThrough)) ||
        (chunk.trim() && end === state.writtenThrough)) toolError('invalid_chunk_range', 'A new nonempty chunk must advance to a read source cursor. Empty final must reuse the last accepted cursor.');
    const start = state.completedThrough;
    if (final && sourceAtoms.some(range => range.start < end && end < range.end)) {
      toolError('open_source_structure', 'Keep the source table or fenced code in one Wiki; write more chunks to the same draft.');
    }

    let metadata = state.active?.item;
    if (!state.active) {
      const title = boundedText(args.title, 600, 'title').trim();
      const summary = boundedText(args.summary ?? '', 2400, 'summary').trim();
      if (!title || !Array.isArray(args.tags) || args.tags.length > 20) toolError('invalid_metadata');
      const tags = args.tags.map(tag => boundedText(tag, 160, 'tag').trim());
      metadata = { draftId, title, summary, tags };
    } else if (['title', 'summary', 'tags'].some(field => args[field] !== undefined)) {
      toolError('immutable_metadata', 'Set title, tags and optional summary on sequence 1 only.');
    }
    const content = boundedText((state.active?.item.body || '') + chunk, LIMITS.textBytes, 'wiki_body');
    const item: any = { draftId, title: metadata.title, summary: metadata.summary, tags: metadata.tags, body: content,
      ...sourceSpans(start, end), sizePolicy: meter.sizePolicy };
    checkAssets(item, final);
    if (final) {
      if (markdownStructure(content).openFence) toolError('open_markdown_structure', 'Close the fenced code before finalizing this Wiki.');
      validateRewriteMarkdown(content, body.slice(start, end));
    }
    const size = await meter.measure(item);
    ensureEnabled();
    current();
    if (size.status === 'over_limit') {
      const accepted = state.active ? validateWikiSizeReceipt(state.active.item) : null;
      return { ok: false, error: 'knowledge_wiki_agent_size_limit', ...sizeFields(size), acceptedTokens: accepted?.tokens ?? null,
        acceptedRemaining: accepted?.remaining ?? null, nextCursor: cursor(state.writtenThrough),
        nextSequence: state.active?.nextSequence || 1, activeStructure: state.active ? markdownStructure(state.active.item.body).openFence : null };
    }
    if (size.sizeReceipt) item.sizeReceipt = size.sizeReceipt;
    item.sizeStatus = size.status;
    const completed = final ? [...state.completed, item] : state.completed;
    const result = { ok: true, draftId, sequence, final, ...sizeFields(size), nextCursor: cursor(end), nextSequence: final ? null : sequence + 1,
      ...(final ? { title: item.title, completedWikis: completed.map(row => ({ draftId: row.draftId, title: row.title, tokens: row.sizeReceipt?.tokens ?? null })) } : {}) };
    commit({ ...state, writtenThrough: end, completedThrough: final ? end : start,
      active: final ? null : { item, nextSequence: sequence + 1 },
      completed, chunks: { ...state.chunks, [key]: { hash: chunkHash, result } } }, true, current);
    return result;
  }

  function finish(current?) {
    if (state.active) toolError('unfinished_draft', 'Finalize the active Wiki before finishing.');
    if (state.readThrough !== body.length || state.completedThrough !== body.length || !state.completed.length) {
      toolError('incomplete_source', 'Read and write through the end of the source before finishing.');
    }
    let expected = 0;
    for (const item of state.completed) {
      const span = item.sourceSpans[0];
      if (span.startUtf16 !== expected || span.endUtf16 <= expected || span.hash !== hash(body.slice(expected, span.endUtf16))) toolError('invalid_coverage');
      expected = span.endUtf16;
      checkAssets(item, true);
    }
    if (expected !== body.length) toolError('invalid_coverage');
    if (state.completed.some(item => validateWikiSizeReceipt(item).status !== 'verified')) {
      return { ok: false, error: 'knowledge_wiki_agent_size_unverified', completedWikis: completedList(), nextCursor: cursor(expected) };
    }
    if (!state.finished) commit({ ...state, finished: true }, false, current);
    return { ok: true, completedWikis: completedList(), nextCursor: cursor(expected) };
  }

  async function call(name, args, current) {
    ensureEnabled();
    current();
    const definition = WIKI_AUTHORING_TOOLS.find(tool => tool.name === name);
    try {
      if (!definition) toolError('unknown_tool');
      if (!args || typeof args !== 'object' || Array.isArray(args)) toolError('invalid_arguments', 'Arguments must be a JSON object.');
      const missing = definition.inputSchema.required.filter(key => !Object.hasOwn(args, key));
      if (missing.length) toolError('invalid_arguments', 'Missing required arguments: ' + missing.join(', ') + '.' +
        (missing.includes('endCursor') ? ' Set endCursor to a cursor returned by read_document for the source covered by body. Read again from nextCursor if needed. A new nonempty chunk must advance beyond nextCursor.' : ''));
      if (!Object.keys(args).every(key => Object.hasOwn(definition.inputSchema.properties, key))) {
        toolError('invalid_arguments', 'Use only the declared arguments: ' + Object.keys(definition.inputSchema.properties).join(', ') + '.');
      }
      const result = name === 'read_document' ? read(args, current) : name === 'write_wiki' ? await write(args, current) : finish(current);
      if (!result.ok) noteError(result.error, name);
      return result;
    } catch (error) {
      ensureEnabled();
      current();
      if (!String(error.code || '').startsWith('knowledge_')) throw error;
      const code = error.code === 'knowledge_input_limit' ? 'knowledge_wiki_agent_invalid_arguments' : error.code;
      const detail = String(error.message || '').slice(code === error.code ? code.length + 1 : 0, 1200);
      noteError(code, name, detail);
      return { ok: false, error: code, detail,
        nextCursor: cursor(state.writtenThrough), nextSequence: state.active?.nextSequence || 1 };
    }
  }

  function progressKey() { return `${state.writtenThrough}:${state.completed.length}:${state.active?.nextSequence || 0}`; }
  function noteError(code, tool, detail = '') {
    const count = (errors.get(code) || 0) + 1;
    errors.set(code, count);
    // Rewrite diagnostics can contain source-derived URLs. Persist only controlled argument guidance.
    if (count > 2) options.onStalled?.(code, {
      tool: WIKI_AUTHORING_TOOLS.some(value => value.name === tool) ? tool : 'unknown', causeCode: code,
      detail: code === 'knowledge_wiki_agent_invalid_arguments' ? detail : '', attempts: count
    });
  }
  function execute(name, args, current = ensureEnabled) {
    const next = lane.then(() => call(name, args, current));
    lane = next.catch(() => {});
    return next;
  }
  function resumeInfo() {
    const active = state.active;
    const measured = active ? validateWikiSizeReceipt(active.item) : null;
    const structure = active ? markdownStructure(active.item.body) : null;
    const tailStart = active ? Math.max(0, active.item.body.length - 900) : 0;
    const tail = active?.item.body.slice(tailStart + (active && !isBoundary(active.item.body, tailStart) ? 1 : 0));
    return { nextCursor: cursor(state.writtenThrough), writtenThrough: state.writtenThrough,
      completedWikis: completedList(), ...(active ? { activeWiki: { draftId: active.item.draftId, title: active.item.title,
        nextSequence: active.nextSequence, endCursor: cursor(state.writtenThrough), ...sizeFields(measured),
        openFence: structure.openFence, trailingTable: structure.trailingTable, tail } } : {}) };
  }
  return { execute, finish, get state() { return state; }, progressKey, resumeInfo, reportProgress,
    stop() { enabled = false; }, setThread(threadId) { commit({ ...state, threadId }); },
    initialSource(maxBytes, outputBytes) { return readWindow(body, state.writtenThrough, maxBytes, '', outputBytes); }, noteRead,
    sourceHeader() { return { title, lengthUtf16: body.length, bytes: Buffer.byteLength(body), sourceHash,
      headings: ir.blocks.filter(block => block.heading).slice(0, 100).map(block => ({ title: block.heading.slice(0, 140), offsetUtf16: block.startUtf16 })) }; }
  };
}

module.exports = { WIKI_AUTHORING_TOOLS, createWikiAuthoringTools, initialWikiAuthoringState };
