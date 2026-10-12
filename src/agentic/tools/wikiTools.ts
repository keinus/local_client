const { searchWikiDocs, getWikiDoc } = require('../../wikiStore');
const { fetchWikiSearchChunks, readActiveWikiSearchManifest } = require('../../wikiSearchStore');
const { retrieveAgenticRag, createAgenticRagPager, MAX_RAG_PAGE_SIZE } = require('../rag');
const { MAX_PAGINATED_RAG_DOCS } = require('../../ragOptions');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function compactText(value, maxChars = 4000) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
}

function compactTextAroundQuery(value, query, maxChars = 4000) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length <= maxChars) return text;
  const terms = Array.from(new Set(
    (String(query || '').toLowerCase().match(/[^\s"'`,;!?()[\]{}<>|/\\]+/g) || [])
      .map((term) => term.replace(/^[.:-]+|[.:-]+$/g, ''))
      .filter((term) => term.length >= 3)
  )).sort((a: string, b: string) => b.length - a.length);
  const lower = text.toLowerCase();
  let matchIndex = -1;
  for (const term of terms) {
    matchIndex = lower.indexOf(term);
    if (matchIndex >= 0) break;
  }
  if (matchIndex < 0) return compactText(text, maxChars);
  const windowChars = Math.max(1, maxChars - 6);
  const start = Math.max(0, Math.min(matchIndex - Math.floor(windowChars / 2), text.length - windowChars));
  const end = Math.min(text.length, start + windowChars);
  return `${start > 0 ? '...' : ''}${text.slice(start, end).trim()}${end < text.length ? '...' : ''}`;
}

function semanticMatchedChunk(row, body) {
  const sources = Array.isArray(row?.search_sources) ? row.search_sources : [];
  const chunkId = String(row?.semantic_chunk_id || '').trim();
  const startOffset = Number(row?.semantic_start_offset);
  const endOffset = Number(row?.semantic_end_offset);
  const text = String(body || '');
  if (
    !sources.includes('semantic') ||
    !chunkId ||
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset <= startOffset ||
    endOffset > text.length
  ) {
    return null;
  }
  return {
    chunk_id: chunkId,
    chunk_index: Math.max(0, Number(row?.semantic_chunk_index || 0)),
    start_offset: startOffset,
    end_offset: endOffset,
    indexed_revision: Math.max(0, Number(row?.semantic_indexed_revision || 0)),
    body: text.slice(startOffset, endOffset)
  };
}

function isSafeWikiPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes('/../') || path.includes('/./') || path === '..' || path.startsWith('../')) return false;
  if (path.startsWith('raw/')) return false;
  return path.startsWith('wiki/') && path.endsWith('.md');
}

function isSafeRawPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  if (!path || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes('/../') || path.includes('/./') || path === '..' || path.startsWith('../')) return false;
  return path.startsWith('raw/') && path.endsWith('.md');
}

function isApprovedWikiDoc(row) {
  if (String(row?.layer || '') !== 'wiki') return false;
  if (String(row?.status || 'active') !== 'active') return false;
  const freshness = String(row?.freshness_status || row?.freshnessStatus || 'current');
  return freshness === 'current';
}

function assertApprovedWikiDoc(row, docPath = '') {
  if (isApprovedWikiDoc(row)) return;
  const freshness = String(row?.freshness_status || row?.freshnessStatus || 'unknown');
  throw new Error(`wiki_doc_not_approved:${docPath || row?.path || ''}:${freshness}`);
}

function compactDoc(row, options: any = {}) {
  const bodyLimit = clampInt(options.bodyLimit, 1800, 200, 12000);
  const layer = String(row?.layer || '');
  const body = row?.retrieval_text || row?.body_markdown || row?.bodyMarkdown || row?.body_text || '';
  const lanceMatchedChunk = Array.isArray(row?.matched_chunks) && row.matched_chunks.length
    ? {
        chunk_id: String(row.matched_chunks[0]?.chunk_id || ''),
        chunk_index: Math.max(0, Number(row.matched_chunks[0]?.chunk_index || 0)),
        start_offset: Math.max(0, Number(row.matched_chunks[0]?.start_offset ?? row.matched_chunks[0]?.char_start ?? 0)),
        end_offset: Math.max(0, Number(row.matched_chunks[0]?.end_offset ?? row.matched_chunks[0]?.char_end ?? 0)),
        indexed_revision: Math.max(0, Number(row.matched_chunks[0]?.indexed_revision ?? row?.revision ?? 0)),
        score: Number(row.matched_chunks[0]?.score || 0),
        sources: Array.isArray(row.matched_chunks[0]?.sources) ? row.matched_chunks[0].sources.slice(0, 4) : [],
        body: String(row.matched_chunks[0]?.text || '')
      }
    : null;
  const matchedChunk = lanceMatchedChunk || semanticMatchedChunk(row, body);
  const compactBody = matchedChunk
    ? compactTextAroundQuery(matchedChunk.body, options.query || '', bodyLimit)
    : compactTextAroundQuery(body, options.query || '', bodyLimit);
  const approvedWiki = isApprovedWikiDoc(row);
  return {
    path: String(row?.path || ''),
    title: String(row?.title || row?.path || ''),
    type: String(row?.type || ''),
    layer,
    trust_level: layer === 'raw' ? 'raw_source_evidence' : approvedWiki ? 'approved_wiki' : 'needs_review_wiki',
    not_approved_for_answer: layer === 'raw' || !approvedWiki,
    summary: compactText(row?.summary || '', 800),
    score: Number(row?.search_score || row?.score || 0),
    sources: Array.isArray(row?.search_sources) ? row.search_sources.slice(0, 4) : [],
    body: compactBody,
    ...(matchedChunk ? { matched_chunk: { ...matchedChunk, body: compactBody } } : {})
  };
}

function chunkTokenize(value) {
  return (String(value || '').toLowerCase().match(/[a-z0-9가-힣_.:-]{2,}/g) || [])
    .filter((term) => !new Set(['the', 'and', 'for', 'with', 'this', 'that']).has(term));
}

function chunkMarkdownDoc(row, options: any = {}) {
  const maxChars = clampInt(options.maxChars, 1800, 500, 6000);
  const path = String(row?.path || '');
  const title = String(row?.title || path || '');
  const lines = String(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '').split(/\r?\n/);
  const sections = [];
  let current = { heading: title, start: 0, lines: [] };
  lines.forEach((line, index) => {
    const heading = String(line || '').match(/^#{1,4}\s+(.+)$/);
    if (heading && current.lines.length) {
      sections.push(current);
      current = { heading: String(heading[1] || title).trim(), start: index, lines: [line] };
      return;
    }
    if (heading && !current.lines.length) current.heading = String(heading[1] || title).trim();
    current.lines.push(line);
  });
  if (current.lines.length) sections.push(current);

  const chunks = [];
  for (const section of sections) {
    let buffer = [];
    let bufferStart = section.start;
    const flush = (endLine) => {
      const body = buffer.join('\n').trim();
      if (!body) return;
      const index = chunks.length + 1;
      chunks.push({
        chunk_id: `${path}#chunk-${index}`,
        path,
        title,
        heading: section.heading || title,
        chunk_index: index,
        start_line: bufferStart + 1,
        end_line: endLine + 1,
        body,
        trust_level: row?.layer === 'raw' ? 'raw_source_evidence' : 'approved_wiki',
        not_approved_for_answer: row?.layer === 'raw'
      });
      buffer = [];
    };
    section.lines.forEach((line, sectionIndex) => {
      const absoluteLine = section.start + sectionIndex;
      if (buffer.length && `${buffer.join('\n')}\n${line}`.length > maxChars) {
        flush(Math.max(bufferStart, absoluteLine - 1));
        bufferStart = absoluteLine;
      }
      if (!buffer.length) bufferStart = absoluteLine;
      buffer.push(line);
    });
    flush(section.start + section.lines.length - 1);
  }
  return chunks;
}

function scoreChunk(chunk, query) {
  const terms = chunkTokenize(query);
  if (!terms.length) return 0;
  const body = String(chunk?.body || '').toLowerCase();
  const heading = String(chunk?.heading || '').toLowerCase();
  const title = String(chunk?.title || '').toLowerCase();
  return terms.reduce((score, term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const bodyMatches = (body.match(new RegExp(escaped, 'g')) || []).length;
    return score + (title.includes(term) ? 4 : 0) + (heading.includes(term) ? 3 : 0) + Math.min(6, bodyMatches);
  }, 0);
}

function parseChunkRef(input: any = {}) {
  const chunkId = String(input.chunkId || input.chunk_id || '').trim();
  if (chunkId) {
    if (/^wch_[a-f0-9]{24}$/i.test(chunkId)) return { path: '', chunkIndex: 0, chunkId, lanceChunkId: chunkId };
    const match = chunkId.match(/^(.*)#chunk-(\d+)$/);
    if (!match) throw new Error('invalid_chunk_id');
    return { path: String(match[1] || '').trim(), chunkIndex: Number(match[2] || 0), chunkId, lanceChunkId: '' };
  }
  return {
    path: String(input.path || '').trim().replaceAll('\\', '/'),
    chunkIndex: Number(input.chunkIndex || input.chunk_index || 0),
    chunkId: '',
    lanceChunkId: ''
  };
}

function toolSpec(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}

function createWikiTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const wikiConfig = options.wikiConfig || {};
  const maxOutputChars = clampInt(options.maxOutputChars, 12000, 1000, 60000);

  function assertNotAborted(signal) {
    if (signal?.aborted) {
      const err: any = new Error(String(signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      throw err;
    }
  }

  function lanceToolChunk(row) {
    return {
      chunk_id: String(row.chunk_id || ''),
      path: String(row.path || ''),
      title: String(row.title || ''),
      heading: String(row.heading || row.title || ''),
      chunk_index: Math.max(1, Number(row.chunk_index || 0) + 1),
      start_line: Math.max(1, Number(row.start_line || 1)),
      end_line: Math.max(1, Number(row.end_line || row.start_line || 1)),
      body: String(row.chunk_text || ''),
      trust_level: 'approved_wiki',
      not_approved_for_answer: false
    };
  }

  async function readWikiDocForChunk(input: any = {}) {
    const ref = parseChunkRef(input);
    if (ref.lanceChunkId) {
      const manifest = await readActiveWikiSearchManifest(dataRoot, { wiki: wikiConfig });
      if (!manifest) throw new Error('wiki_search_index_not_ready');
      const rows = await fetchWikiSearchChunks(dataRoot, [ref.lanceChunkId], [], {
        tableName: manifest.chunks_table,
        limit: 2
      });
      const row = rows.find((candidate) => String(candidate.chunk_id || '') === ref.lanceChunkId);
      if (!row) throw new Error(`wiki_chunk_not_found:${ref.lanceChunkId}`);
      const doc = getWikiDoc(dataRoot, String(row.path || ''), { wiki: wikiConfig });
      if (!doc) throw new Error(`wiki_doc_not_found:${row.path || row.doc_id}`);
      if (String(doc.layer || '') === 'raw') throw new Error('raw_doc_not_allowed');
      assertApprovedWikiDoc(doc, String(row.path || ''));
      if (Number(row.revision || 0) !== Number(doc.revision || 0)) throw new Error(`wiki_chunk_stale:${ref.lanceChunkId}`);
      const allRows = await fetchWikiSearchChunks(dataRoot, [], [String(row.doc_id || '')], {
        tableName: manifest.chunks_table,
        limit: 1000
      });
      const chunks = allRows
        .filter((candidate) => Number(candidate.revision || 0) === Number(doc.revision || 0))
        .sort((left, right) => Number(left.chunk_index || 0) - Number(right.chunk_index || 0))
        .map(lanceToolChunk);
      const chunk = chunks.find((candidate) => candidate.chunk_id === ref.lanceChunkId);
      if (!chunk) throw new Error(`wiki_chunk_not_found:${ref.lanceChunkId}`);
      return { doc, chunks, chunk };
    }
    if (!isSafeWikiPath(ref.path)) throw new Error('invalid_wiki_path');
    if (!Number.isInteger(ref.chunkIndex) || ref.chunkIndex <= 0) throw new Error('invalid_chunk_index');
    const doc = getWikiDoc(dataRoot, ref.path, { wiki: wikiConfig });
    if (!doc) throw new Error(`wiki_doc_not_found:${ref.path}`);
    if (String(doc.layer || '') === 'raw') throw new Error('raw_doc_not_allowed');
    assertApprovedWikiDoc(doc, ref.path);
    const chunks = chunkMarkdownDoc(doc);
    const chunk = chunks[ref.chunkIndex - 1];
    if (!chunk) throw new Error(`wiki_chunk_not_found:${ref.path}#chunk-${ref.chunkIndex}`);
    return { doc, chunks, chunk };
  }

  async function search(query, limit, input: any = {}) {
    return await searchWikiDocs(dataRoot, { query, limit, includeRaw: false, debug: true, ...input }, { wiki: wikiConfig });
  }

  return {
    rag_retrieve: {
      spec: toolSpec('rag_retrieve', 'Search the same approved Wiki and enabled read-only MCP sources as Chat RAG. Returns all matched evidence chunks for the selected documents. Use for additional knowledge searches when the initial reference notes are insufficient; workspace code review still requires source or Git evidence.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The retrieval query.' },
          topK: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum number of documents. Defaults to the Chat RAG setting.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        return await retrieveAgenticRag(options, input, ctx);
      }
    },
    rag_retrieve_page: {
      toolset: 'rag',
      readOnly: true,
      spec: toolSpec('rag_retrieve_page', 'Search approved Wiki and enabled read-only MCP RAG sources and browse up to 1000 documents with cursor pagination. Start with query, optional topK (default 1000) and pageSize (default 20, max 50). Continue with the same query and pagination.nextCursor as cursor until hasMore is false. Cursors reuse a ranked snapshot within this run (15 minutes, latest 3 searches); restart without cursor if expired. totalResults counts retrieved documents, not every match in the corpus; partial and ragTrace report incomplete search. MCP source limits still apply. Each page preserves matched evidence chunks. Workspace code review still requires source or Git evidence.', {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 4000, description: 'Retrieval query; keep it unchanged when continuing a cursor.' },
          topK: { type: 'integer', minimum: 1, maximum: MAX_PAGINATED_RAG_DOCS, description: 'Maximum documents across all pages, default 1000. Keep unchanged or omit on continuation.' },
          pageSize: { type: 'integer', minimum: 1, maximum: MAX_RAG_PAGE_SIZE, description: 'Documents per page, default 20. Omit to reuse the initial page size.' },
          cursor: { type: 'string', minLength: 1, description: 'pagination.nextCursor from the preceding page. Omit for a new search.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      execute: createAgenticRagPager(options)
    },
    wiki_search: {
      spec: toolSpec('wiki_search', 'Search local Wiki documents and return matching document metadata.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The Wiki search query.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of documents.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const query = String(input.query || '').trim().slice(0, 4000);
        if (!query) throw new Error('query_required');
        const limit = clampInt(input.limit, 8, 1, 20);
        const rows = await search(query, limit, { signal: ctx.signal });
        assertNotAborted(ctx.signal);
        return {
          query,
          partial: Boolean(rows?.debug?.sourceWarnings?.length),
          warnings: rows?.debug?.sourceWarnings || [],
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .filter(isApprovedWikiDoc)
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(600, maxOutputChars), query }))
        };
      }
    },
    wiki_search_docs: {
      spec: toolSpec('wiki_search_docs', 'Search approved Wiki documents and return document-level evidence.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The Wiki search query.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of documents.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const query = String(input.query || '').trim().slice(0, 4000);
        if (!query) throw new Error('query_required');
        const limit = clampInt(input.limit, 8, 1, 20);
        const rows = await search(query, limit, { signal: ctx.signal });
        assertNotAborted(ctx.signal);
        return {
          query,
          partial: Boolean(rows?.debug?.sourceWarnings?.length),
          warnings: rows?.debug?.sourceWarnings || [],
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .filter(isApprovedWikiDoc)
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(1800, maxOutputChars), query }))
        };
      }
    },
    wiki_search_chunks: {
      spec: toolSpec('wiki_search_chunks', 'Search approved Wiki documents and return ranked chunk-level snippets.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The chunk search query.' },
          limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum number of chunks.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const query = String(input.query || '').trim().slice(0, 4000);
        if (!query) throw new Error('query_required');
        const limit = clampInt(input.limit, 8, 1, 30);
        const rows = await search(query, Math.min(40, Math.max(limit * 3, 12)), { signal: ctx.signal });
        const docs = (Array.isArray(rows?.hits) ? rows.hits : rows).filter(isApprovedWikiDoc);
        const chunks = docs.flatMap((row) => {
          const matched = Array.isArray(row.matched_chunks) && row.matched_chunks.length
            ? row.matched_chunks.map((chunk) => ({
                ...chunk,
                path: row.path,
                title: row.title,
                chunk_index: Math.max(1, Number(chunk.chunk_index || 0) + 1),
                body: String(chunk.text || ''),
                trust_level: 'approved_wiki',
                not_approved_for_answer: false
              }))
            : chunkMarkdownDoc(row);
          return matched.map((chunk) => ({
            ...chunk,
            document_score: Number(row.search_score || row.score || 0),
            chunk_score: Number(chunk.score || scoreChunk(chunk, query)),
            search_sources: Array.isArray(chunk.sources)
              ? chunk.sources.slice(0, 4)
              : Array.isArray(row.search_sources) ? row.search_sources.slice(0, 4) : []
          }));
        });
        assertNotAborted(ctx.signal);
        return {
          query,
          partial: Boolean(rows?.debug?.sourceWarnings?.length),
          warnings: rows?.debug?.sourceWarnings || [],
          results: chunks
            .sort((a, b) =>
              Number(b.chunk_score || 0) - Number(a.chunk_score || 0) ||
              Number(b.document_score || 0) - Number(a.document_score || 0) ||
              String(a.chunk_id || '').localeCompare(String(b.chunk_id || ''))
            )
            .slice(0, limit)
            .map((chunk) => ({
              ...chunk,
              body: compactText(chunk.body, Math.min(1600, maxOutputChars)),
              score: Number(chunk.chunk_score || 0) + Number(chunk.document_score || 0)
            }))
        };
      }
    },
    wiki_read_chunk: {
      spec: toolSpec('wiki_read_chunk', 'Read one approved Wiki chunk by chunkId or by path plus chunkIndex.', {
        type: 'object',
        properties: {
          chunkId: { type: 'string', description: 'Chunk id, for example wiki/concepts/example.md#chunk-2.' },
          path: { type: 'string', description: 'Wiki path when chunkId is not supplied.' },
          chunkIndex: { type: 'integer', minimum: 1, maximum: 1000, description: '1-based chunk index when chunkId is not supplied.' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const { chunk } = await readWikiDocForChunk(input);
        assertNotAborted(ctx.signal);
        return { chunk: { ...chunk, body: compactText(chunk.body, maxOutputChars) } };
      }
    },
    wiki_read_neighbors: {
      spec: toolSpec('wiki_read_neighbors', 'Read an approved Wiki chunk with adjacent chunks and document links.', {
        type: 'object',
        properties: {
          chunkId: { type: 'string', description: 'Chunk id, for example wiki/concepts/example.md#chunk-2.' },
          path: { type: 'string', description: 'Wiki path when chunkId is not supplied.' },
          chunkIndex: { type: 'integer', minimum: 1, maximum: 1000, description: '1-based chunk index when chunkId is not supplied.' },
          before: { type: 'integer', minimum: 0, maximum: 5, description: 'Number of chunks before target.' },
          after: { type: 'integer', minimum: 0, maximum: 5, description: 'Number of chunks after target.' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const before = clampInt(input.before, 1, 0, 5);
        const after = clampInt(input.after, 1, 0, 5);
        const { doc, chunks, chunk } = await readWikiDocForChunk(input);
        const start = Math.max(0, Number(chunk.chunk_index || 1) - 1 - before);
        const end = Math.min(chunks.length, Number(chunk.chunk_index || 1) + after);
        assertNotAborted(ctx.signal);
        return {
          target: { ...chunk, body: compactText(chunk.body, maxOutputChars) },
          neighbors: chunks.slice(start, end).map((row) => ({ ...row, body: compactText(row.body, maxOutputChars) })),
          links: Array.isArray(doc.links) ? doc.links.slice(0, 20) : [],
          backlinks: Array.isArray(doc.backlinks) ? doc.backlinks.slice(0, 20) : [],
          evidence: Array.isArray(doc.evidence) ? doc.evidence.slice(0, 20) : []
        };
      }
    },
    raw_search_sources: {
      spec: toolSpec('raw_search_sources', 'Search raw source evidence. Raw results are not approved Wiki answers until materialized.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The raw source search query.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of raw source records.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const query = String(input.query || '').trim().slice(0, 4000);
        if (!query) throw new Error('query_required');
        const limit = clampInt(input.limit, 5, 1, 20);
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit: Math.min(100, Math.max(limit * 5, 20)),
          includeRaw: true,
          rawOnly: true,
          semantic: false,
          graph: false,
          rerank: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          partial: Boolean(rows?.debug?.sourceWarnings?.length),
          warnings: rows?.debug?.sourceWarnings || [],
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .filter((row) => row?.layer === 'raw' && isSafeRawPath(row.path))
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(2200, maxOutputChars), query }))
        };
      }
    },
    wiki_get_doc: {
      spec: toolSpec('wiki_get_doc', 'Read one local Wiki document by path.', {
        type: 'object',
        properties: { path: { type: 'string', description: 'Wiki path, for example wiki/concepts/example.md.' } },
        required: ['path'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const path = String(input.path || '').trim().replaceAll('\\', '/');
        if (!isSafeWikiPath(path)) throw new Error('invalid_wiki_path');
        const doc = getWikiDoc(dataRoot, path, { wiki: wikiConfig });
        if (!doc) throw new Error(`wiki_doc_not_found:${path}`);
        if (String(doc.layer || '') === 'raw') throw new Error('raw_doc_not_allowed');
        assertApprovedWikiDoc(doc, path);
        return {
          path: doc.path,
          title: doc.title,
          type: doc.type,
          layer: doc.layer,
          summary: compactText(doc.summary || '', 1200),
          bodyMarkdown: compactText(doc.body_markdown || doc.bodyMarkdown || '', maxOutputChars),
          tags: Array.isArray(doc.tags) ? doc.tags.slice(0, 20) : [],
          links: Array.isArray(doc.links) ? doc.links.slice(0, 20) : [],
          evidence: Array.isArray(doc.evidence) ? doc.evidence.slice(0, 20) : []
        };
      }
    }
  };
}

module.exports = { createWikiTools };
