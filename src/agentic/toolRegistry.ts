const {
  searchWikiDocs,
  getWikiDoc
} = require('../wikiStore');
const {
  fetchWikiSearchChunks,
  readActiveWikiSearchManifest
} = require('../wikiSearchStore');
const {
  resolveToolsetNames,
  resolveAllowedToolNames,
  getAvailableToolsets
} = require('./toolsets');
const { createMemoryTools } = require('./tools/memoryTool');
const { createSessionSearchTools } = require('./tools/sessionSearchTool');
const { createFileTools } = require('./tools/fileTools');
const { createTerminalTools } = require('./tools/terminalTool');
const { createExtensionStubTools } = require('./tools/extensionStubs');
const { createDelegateTools } = require('./tools/delegateTool');
const { createTodoTools } = require('./tools/todoTool');
const { createSkillsTools } = require('./tools/skillsTool');
const { createClarifyTools } = require('./tools/clarifyTool');
const { createCodeExecutionTools } = require('./tools/codeExecutionTool');
const { createCronjobTools } = require('./tools/cronjobTool');
const { createKanbanTools } = require('./tools/kanbanTools');
const { createMcpTools } = require('./tools/mcpTools');
const { createMcpToolSearchController } = require('./mcpToolSearch');
const { createGitTools } = require('./tools/gitTool');
const { readPersistedToolResult } = require('./toolOutput');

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
  if (!path) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes('/../') || path.includes('/./') || path === '..' || path.startsWith('../')) return false;
  if (path.startsWith('raw/')) return false;
  return path.startsWith('wiki/') && path.endsWith('.md');
}

function isSafeRawPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  if (!path) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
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
  const compactMatchedChunk = matchedChunk ? { ...matchedChunk, body: compactBody } : null;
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
    ...(compactMatchedChunk ? { matched_chunk: compactMatchedChunk } : {})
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
    return score
      + (title.includes(term) ? 4 : 0)
      + (heading.includes(term) ? 3 : 0)
      + Math.min(6, bodyMatches);
  }, 0);
}

function parseChunkRef(input: any = {}) {
  const chunkId = String(input.chunkId || input.chunk_id || '').trim();
  if (chunkId) {
    if (/^wch_[a-f0-9]{24}$/i.test(chunkId)) {
      return { path: '', chunkIndex: 0, chunkId, lanceChunkId: chunkId };
    }
    const match = chunkId.match(/^(.*)#chunk-(\d+)$/);
    if (!match) throw new Error('invalid_chunk_id');
    return {
      path: String(match[1] || '').trim(),
      chunkIndex: Number(match[2] || 0),
      chunkId,
      lanceChunkId: ''
    };
  }
  return {
    path: String(input.path || '').trim().replaceAll('\\', '/'),
    chunkIndex: Number(input.chunkIndex || input.chunk_index || 0),
    chunkId: '',
    lanceChunkId: ''
  };
}

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters
    }
  };
}

function createAgenticToolRegistry(options: any = {}) {
  const dataRoot = options.dataRoot;
  const wikiConfig = options.wikiConfig || {};
  const ragConfig = options.ragConfig || {};
  const historyStore = options.historyStore || null;
  const threadId = String(options.threadId || 'default').trim() || 'default';
  const maxOutputChars = clampInt(options.maxOutputChars, 12000, 1000, 60000);
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object' ? options.agenticConfig : {};
  const workspaceContext = options.workspaceContext && typeof options.workspaceContext === 'object' ? options.workspaceContext : {};
  const workspaceId = String(workspaceContext.workspaceId || workspaceContext.workspace_id || options.workspaceId || '').trim();
  const mcpDiscoveries = Array.isArray(options.mcpDiscoveries || options.mcpDiscovery)
    ? (options.mcpDiscoveries || options.mcpDiscovery)
    : [];
  const mcpToolSearchController = options.mcpToolSearchController
    || options.mcp_tool_search_controller
    || createMcpToolSearchController();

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
      if (Number(row.revision || 0) !== Number(doc.revision || 0)) {
        throw new Error(`wiki_chunk_stale:${ref.lanceChunkId}`);
      }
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

  const tools = {
    rag_retrieve: {
      spec: toolSpec('rag_retrieve', 'Search approved local Wiki/RAG knowledge and return compact evidence snippets with paths and titles. Use this for knowledge-base questions, not as a substitute for reading workspace source or Git evidence during code review.', {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The retrieval query.' },
          topK: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of snippets.' }
        },
        required: ['query'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const query = String(input.query || '').trim().slice(0, 4000);
        if (!query) throw new Error('query_required');
        const limit = clampInt(input.topK || input.limit, 8, 1, 20);
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .filter((row) => isApprovedWikiDoc(row))
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(2200, maxOutputChars), query }))
        };
      }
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
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        const hits = (Array.isArray(rows?.hits) ? rows.hits : rows)
          .filter((row) => isApprovedWikiDoc(row))
          .slice(0, limit);
        return {
          query,
          results: hits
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
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .filter((row) => isApprovedWikiDoc(row))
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
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit: Math.min(40, Math.max(limit * 3, 12)),
          includeRaw: false
        }, { wiki: wikiConfig });
        const docs = (Array.isArray(rows?.hits) ? rows.hits : rows).filter((row) => isApprovedWikiDoc(row));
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
        properties: {
          path: { type: 'string', description: 'Wiki path, for example wiki/concepts/example.md.' }
        },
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
    },
    conversation_context: {
      spec: toolSpec('conversation_context', 'Read recent visible messages from the current conversation thread.', {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum number of recent messages.' }
        },
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const limit = clampInt(input.limit, 8, 1, 20);
        const rows = typeof historyStore?.listRecentMessages === 'function'
          ? historyStore.listRecentMessages(threadId, limit).reverse()
          : [];
        return {
          threadId,
          messages: rows.map((row) => ({
            role: String(row?.role || ''),
            content: compactText(row?.content || '', 1000)
          }))
        };
      }
    }
  };

  Object.assign(tools, createMemoryTools({ dataRoot, workspaceId }));
  Object.assign(tools, createSessionSearchTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createFileTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    policy: workspaceContext.policy || {},
    sessionId: options.sessionId || threadId,
    maxOutputChars,
    agenticConfig
  }));
  (tools as any).read_tool_result = {
    toolset: 'file',
    readOnly: true,
    spec: {
      name: 'read_tool_result',
      description: 'Read a persisted large tool result by resultId with 1-indexed line pagination. Use this when a prior tool result returned storedToolResult=true.',
      parameters: {
        type: 'object',
        properties: {
          resultId: { type: 'string' },
          offset: { type: 'integer', minimum: 1, description: '1-indexed line number to start reading from.' },
          limit: { type: 'integer', minimum: 1, maximum: 2000, description: 'Maximum number of lines to read.' }
        },
        required: ['resultId'],
        additionalProperties: false
      }
    },
    execute: async (input: any = {}) => readPersistedToolResult(dataRoot, input)
  };
  Object.assign(tools, createTerminalTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    policy: workspaceContext.policy || {},
    sessionId: options.sessionId || threadId,
    agenticConfig,
    onEvent: options.onEvent
  }));
  Object.assign(tools, createGitTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    sessionId: options.sessionId || threadId
  }));
  Object.assign(tools, createDelegateTools({
    dataRoot,
    wikiConfig,
    historyStore,
    ragConfig,
    threadId,
    sessionId: options.sessionId || threadId,
    workspaceContext,
    runtime: options.runtime,
    modelProfile: options.modelProfile,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
    toolTimeoutMs: options.toolTimeoutMs,
    toolOutputMaxChars: options.maxOutputChars,
    delegationDepth: Number(options.delegationDepth || 0),
    onEvent: options.onEvent
  }));
  Object.assign(tools, createTodoTools({
    sessionId: options.sessionId || threadId,
    store: options.todoStore,
    protectActiveTodos: options.protectActiveTodos === true
  }));
  Object.assign(tools, createSkillsTools({
    dataRoot,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    agenticConfig
  }));
  Object.assign(tools, createClarifyTools());
  Object.assign(tools, createCodeExecutionTools({
    dataRoot,
    workspaceId,
    workspaceRoot: workspaceContext.workspaceRoot || workspaceContext.root || '',
    policy: workspaceContext.policy || {},
    sessionId: options.sessionId || threadId,
    agenticConfig,
    onEvent: options.onEvent
  }));
  Object.assign(tools, createExtensionStubTools());
  Object.assign(tools, createCronjobTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createKanbanTools({ dataRoot, workspaceId, sessionId: options.sessionId || threadId }));
  Object.assign(tools, createMcpTools({
    dataRoot,
    workspaceId,
    sessionId: options.sessionId || threadId,
    agenticConfig,
    signal: options.signal,
    onEvent: options.onEvent,
    mcpManager: options.mcpManager,
    mcpDiscoveries,
    mcpToolSearchController,
    mcpServerScope: options.mcpServerScope || options.mcp_server_scope,
    usedNames: Object.keys(tools)
  }));

  const defaultToolsets = options.toolsets || options.toolset || 'default';
  const registry = createToolRegistry();
  const legacyToolNames = new Set([
    'memory_read',
    'memory_write',
    'patch_file',
    'delegate',
    'cron_list',
    'cron_create',
    'cron_update',
    'kanban_update'
  ]);
  for (const [name, tool] of Object.entries(tools)) {
    const item: any = tool || {};
    const canonicalToolset = item.toolset || (
      name.startsWith('wiki_') || name === 'rag_retrieve' || name === 'raw_search_sources' ? 'rag'
        : name === 'conversation_context' ? 'conversation'
          : name === 'memory' || name.startsWith('memory_') ? 'memory'
            : name === 'session_search' ? 'session_search'
              : ['read_file', 'read_tool_result', 'search_files', 'write_file', 'patch', 'patch_file'].includes(name) ? 'file'
                : ['terminal', 'process'].includes(name) ? 'terminal'
                  : name === 'todo' ? 'todo'
                    : name.startsWith('skills_') ? 'skills'
                      : name === 'clarify' ? 'clarify'
                        : name === 'execute_code' ? 'code_execution'
                          : ['delegate_task', 'delegate'].includes(name) ? 'delegation'
                            : name.startsWith('cron') ? 'cronjob'
                              : name.startsWith('kanban_') ? 'kanban'
                                : name.startsWith('git_') ? 'git'
                                : 'misc'
    );
    registry.register({
      name,
      toolset: canonicalToolset,
      schema: item.spec,
      handler: item.execute,
      checkFn: item.checkFn,
      dynamicSchemaOverrides: item.dynamicSchemaOverrides,
      readOnly: item.readOnly === true,
      interactive: item.interactive === true,
      mutates: item.mutates === true,
      pathArg: item.pathArg || 'path',
      metadata: item.metadata || item.meta || (item.mcp ? { mcp: item.mcp } : null)
    });
  }
  const availableToolNames = () => registry.getAvailableToolNames().filter((name) => !legacyToolNames.has(name));
  const availableToolsetNames = () => registry.getAvailableToolsets().map((row: any) => row.name);
  const selectedToolNames = (selection = defaultToolsets) => resolveAllowedToolNames(selection, availableToolNames(), {
    availableToolsets: availableToolsetNames(),
    toolsetForTool: (name) => registry.getToolsetForTool(name)
  });

  return {
    toolSpecs(filterOptions: any = {}) {
      const allowed = new Set(selectedToolNames(filterOptions.toolsets || filterOptions.toolset || defaultToolsets));
      const exposed = new Set([...allowed].filter((name) => {
        const mcp = registry.getEntry(name)?.metadata?.mcp;
        return mcp?.deferred !== true || mcpToolSearchController.isRevealed(name);
      }));
      return registry.getDefinitions(exposed, filterOptions);
    },
    async execute(name, input, ctx: any = {}) {
      const mcp = registry.getEntry(name)?.metadata?.mcp;
      if (mcp?.deferred === true && !mcpToolSearchController.isRevealed(name)) {
        throw new Error(`mcp_tool_not_loaded:${name}`);
      }
      return await registry.execute(name, input, ctx);
    },
    names(filterOptions: any = {}) {
      return selectedToolNames(filterOptions.toolsets || filterOptions.toolset || defaultToolsets);
    },
    getAvailableToolsets() {
      const declared = getAvailableToolsets(availableToolNames());
      const declaredByName = new Map(declared.map((row: any) => [row.name, row]));
      const dynamic = registry.getAvailableToolsets()
        .filter((row: any) => row.name.startsWith('mcp:') && !declaredByName.has(row.name))
        .map((row: any) => ({
          name: row.name,
          description: `MCP server ${row.name.slice(4)} discovered tools.`,
          tools: row.tools || [],
          declaredTools: row.tools || [],
          available: row.available !== false,
          requirements: row.requirements || []
        }));
      const dynamicNames = new Set(dynamic.map((row: any) => row.name));
      const unavailable = mcpDiscoveries
        .filter((discovery: any) => discovery?.server?.id && !dynamicNames.has(`mcp:${discovery.server.id}`))
        .map((discovery: any) => ({
          name: `mcp:${discovery.server.id}`,
          description: `MCP server ${discovery.server.id} discovered tools.`,
          tools: [],
          declaredTools: [],
          available: discovery.available === true,
          requirements: discovery.available === true ? [] : discovery.error ? [discovery.error] : ['mcp_unavailable'],
          error: discovery.error || ''
        }));
      const mcp: any = declaredByName.get('mcp');
      if (mcp) {
        const mcpDynamicTools = dynamic.flatMap((row: any) => row.tools || []);
        mcp.tools = [...new Set([...(mcp.tools || []), ...mcpDynamicTools])];
      }
      return [...declared, ...dynamic, ...unavailable];
    },
    getEntry(name) {
      return registry.getEntry(name);
    },
    getDefinitions(toolNames, filterOptions: any = {}) {
      return registry.getDefinitions(toolNames, filterOptions);
    },
    resolveToolsetNames(selection = defaultToolsets) {
      return resolveToolsetNames(selection, { availableToolsets: availableToolsetNames() });
    },
    syncMcpToolScope(scopeId) {
      return mcpToolSearchController.syncScope(scopeId);
    },
    clearRevealedMcpTools() {
      return mcpToolSearchController.clear();
    },
    getRevealedMcpToolNames() {
      return mcpToolSearchController.getRevealedNames();
    },
    revealMcpTool(serverId, toolName) {
      return mcpToolSearchController.revealExact(serverId, toolName);
    },
    registry
  };
}

const CHECK_FN_TTL_MS = 30000;

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function normalizeSchema(name, schema: any = {}) {
  const fn = schema.function && typeof schema.function === 'object' ? schema.function : schema;
  return {
    name: String(fn.name || name || '').trim(),
    description: String(fn.description || ''),
    parameters: fn.parameters && typeof fn.parameters === 'object'
      ? fn.parameters
      : { type: 'object', properties: {}, additionalProperties: false }
  };
}

function mergeSchema(base, overrides) {
  if (!overrides || typeof overrides !== 'object') return base;
  return {
    ...base,
    ...overrides,
    parameters: overrides.parameters && typeof overrides.parameters === 'object'
      ? overrides.parameters
      : base.parameters
  };
}

function createToolRegistry() {
  const entries = new Map();
  const checkCache = new Map();
  let generation = 0;

  function checkAvailable(entry) {
    if (typeof entry.checkFn !== 'function') return true;
    const now = Date.now();
    const cached = checkCache.get(entry.checkFn);
    if (cached && now - cached.at < CHECK_FN_TTL_MS) return cached.value;
    let value = false;
    try {
      value = Boolean(entry.checkFn());
    } catch {
      value = false;
    }
    checkCache.set(entry.checkFn, { at: now, value });
    return value;
  }

  return {
    register(entry: any = {}) {
      const name = String(entry.name || '').trim();
      if (!name) throw new Error('tool_name_required');
      if (entries.has(name) && entry.allowOverride !== true && entry.allow_override !== true) {
        throw new Error(`tool_name_shadowed:${name}`);
      }
      const schema = normalizeSchema(name, entry.schema || entry.spec || {});
      entries.set(name, {
        name,
        toolset: String(entry.toolset || 'misc'),
        schema,
        handler: entry.handler || entry.execute,
        checkFn: entry.checkFn || entry.check_fn || null,
        isAsync: entry.isAsync !== false,
        description: String(entry.description || schema.description || ''),
        emoji: String(entry.emoji || ''),
        maxResultSizeChars: entry.maxResultSizeChars || entry.max_result_size_chars || null,
      dynamicSchemaOverrides: entry.dynamicSchemaOverrides || entry.dynamic_schema_overrides || null,
      readOnly: entry.readOnly === true,
      interactive: entry.interactive === true,
      mutates: entry.mutates === true,
      pathArg: String(entry.pathArg || 'path'),
        metadata: entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : null
      });
      generation += 1;
    },
    deregister(name) {
      if (entries.delete(String(name || ''))) generation += 1;
    },
    invalidateCheckCache() {
      checkCache.clear();
    },
    get generation() {
      return generation;
    },
    getEntry(name) {
      return entries.get(String(name || '').trim()) || null;
    },
    getAllToolNames() {
      return [...entries.keys()].sort();
    },
    getAvailableToolNames() {
      return [...entries.values()]
        .filter((entry) => checkAvailable(entry))
        .map((entry) => entry.name)
        .sort();
    },
    isToolAvailable(name) {
      const entry = this.getEntry(name);
      return entry ? checkAvailable(entry) : false;
    },
    getToolsetForTool(name) {
      return this.getEntry(name)?.toolset || '';
    },
    getDefinitions(toolNames, options: any = {}) {
      const requested = toolNames instanceof Set
        ? [...toolNames]
        : Array.isArray(toolNames) ? toolNames : this.getAllToolNames();
      const out = [];
      for (const name of requested.map((value) => String(value || '').trim()).filter(Boolean).sort()) {
        const entry = this.getEntry(name);
        if (!entry) continue;
        if (!checkAvailable(entry)) continue;
        let schema = cloneJson(entry.schema);
        if (typeof entry.dynamicSchemaOverrides === 'function') {
          try {
            schema = mergeSchema(schema, entry.dynamicSchemaOverrides(options));
          } catch {
            schema = cloneJson(entry.schema);
          }
        }
        out.push({ type: 'function', function: { ...schema, name: entry.name } });
      }
      return out;
    },
    getAvailableToolsets() {
      const grouped = {};
      for (const entry of entries.values()) {
        const toolset = entry.toolset;
        if (!grouped[toolset]) grouped[toolset] = { name: toolset, available: true, tools: [], requirements: [] };
        const available = checkAvailable(entry);
        grouped[toolset].available = grouped[toolset].available && available;
        if (available) grouped[toolset].tools.push(entry.name);
      }
      return Object.values(grouped).sort((a: any, b: any) => a.name.localeCompare(b.name));
    },
    async execute(name, input, ctx: any = {}) {
      const entry = this.getEntry(name);
      if (!entry) throw new Error(`unknown_tool:${name}`);
      if (!checkAvailable(entry)) throw new Error(`tool_unavailable:${name}`);
      if (typeof entry.handler !== 'function') throw new Error(`tool_handler_missing:${name}`);
      return await entry.handler(input || {}, ctx || {});
    }
  };
}

function registerToolMap(registry, tools, toolset, metadata: any = {}) {
  for (const [name, tool] of Object.entries(tools || {})) {
    const item: any = tool || {};
    registry.register({
      name,
      toolset: item.toolset || toolset,
      schema: item.spec,
      handler: item.execute,
      checkFn: item.checkFn,
      dynamicSchemaOverrides: item.dynamicSchemaOverrides,
      readOnly: item.readOnly ?? metadata.readOnly,
      interactive: item.interactive ?? metadata.interactive,
      mutates: item.mutates ?? metadata.mutates,
      pathArg: item.pathArg || metadata.pathArg,
      metadata: item.metadata || item.meta || metadata.metadata || null
    });
  }
}

module.exports = {
  createToolRegistry,
  createAgenticToolRegistry,
  compactText
};
