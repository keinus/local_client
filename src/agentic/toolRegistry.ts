const {
  initWiki,
  searchWikiDocs,
  getWikiDoc
} = require('../wikiStore');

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

function isSafeWikiPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  if (!path) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes('/../') || path.includes('/./') || path === '..' || path.startsWith('../')) return false;
  if (path.startsWith('raw/')) return false;
  return path === 'index.md' || (path.startsWith('wiki/') && path.endsWith('.md'));
}

function isSafeRawPath(value) {
  const path = String(value || '').trim().replaceAll('\\', '/');
  if (!path) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  if (path.includes('/../') || path.includes('/./') || path === '..' || path.startsWith('../')) return false;
  return path.startsWith('raw/') && path.endsWith('.md');
}

function compactDoc(row, options: any = {}) {
  const bodyLimit = clampInt(options.bodyLimit, 1800, 200, 12000);
  const layer = String(row?.layer || '');
  return {
    path: String(row?.path || ''),
    title: String(row?.title || row?.path || ''),
    type: String(row?.type || ''),
    layer,
    trust_level: layer === 'raw' ? 'raw_source_evidence' : 'approved_wiki',
    not_approved_for_answer: layer === 'raw',
    summary: compactText(row?.summary || '', 800),
    score: Number(row?.search_score || row?.score || 0),
    sources: Array.isArray(row?.search_sources) ? row.search_sources.slice(0, 4) : [],
    body: compactText(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '', bodyLimit)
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
    const match = chunkId.match(/^(.*)#chunk-(\d+)$/);
    if (!match) throw new Error('invalid_chunk_id');
    return {
      path: String(match[1] || '').trim(),
      chunkIndex: Number(match[2] || 0),
      chunkId
    };
  }
  return {
    path: String(input.path || '').trim().replaceAll('\\', '/'),
    chunkIndex: Number(input.chunkIndex || input.chunk_index || 0),
    chunkId: ''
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
  const historyStore = options.historyStore || null;
  const threadId = String(options.threadId || 'default').trim() || 'default';
  const maxOutputChars = clampInt(options.maxOutputChars, 12000, 1000, 60000);

  function assertNotAborted(signal) {
    if (signal?.aborted) {
      const err: any = new Error(String(signal.reason || 'agentic_tool_aborted'));
      err.name = 'AbortError';
      throw err;
    }
  }

  function readWikiDocForChunk(input: any = {}) {
    const ref = parseChunkRef(input);
    if (!isSafeWikiPath(ref.path)) throw new Error('invalid_wiki_path');
    if (!Number.isInteger(ref.chunkIndex) || ref.chunkIndex <= 0) throw new Error('invalid_chunk_index');
    initWiki(dataRoot, { wiki: wikiConfig });
    const doc = getWikiDoc(dataRoot, ref.path, { wiki: wikiConfig });
    if (!doc) throw new Error(`wiki_doc_not_found:${ref.path}`);
    if (String(doc.layer || '') === 'raw') throw new Error('raw_doc_not_allowed');
    const chunks = chunkMarkdownDoc(doc);
    const chunk = chunks[ref.chunkIndex - 1];
    if (!chunk) throw new Error(`wiki_chunk_not_found:${ref.path}#chunk-${ref.chunkIndex}`);
    return { doc, chunks, chunk };
  }

  const tools = {
    rag_retrieve: {
      spec: toolSpec('rag_retrieve', 'Search local Wiki/RAG content and return compact evidence snippets with paths and titles.', {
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
        initWiki(dataRoot, { wiki: wikiConfig });
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(2200, maxOutputChars) }))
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
        initWiki(dataRoot, { wiki: wikiConfig });
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(600, maxOutputChars) }))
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
        initWiki(dataRoot, { wiki: wikiConfig });
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit,
          includeRaw: false
        }, { wiki: wikiConfig });
        assertNotAborted(ctx.signal);
        return {
          query,
          results: (Array.isArray(rows?.hits) ? rows.hits : rows)
            .slice(0, limit)
            .map((row) => compactDoc(row, { bodyLimit: Math.min(1800, maxOutputChars) }))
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
        initWiki(dataRoot, { wiki: wikiConfig });
        const rows = await searchWikiDocs(dataRoot, {
          query,
          limit: Math.min(40, Math.max(limit * 3, 12)),
          includeRaw: false
        }, { wiki: wikiConfig });
        const docs = (Array.isArray(rows?.hits) ? rows.hits : rows).filter((row) => row?.layer !== 'raw');
        const chunks = docs.flatMap((row) => chunkMarkdownDoc(row).map((chunk) => ({
          ...chunk,
          document_score: Number(row.search_score || row.score || 0),
          chunk_score: scoreChunk(chunk, query),
          search_sources: Array.isArray(row.search_sources) ? row.search_sources.slice(0, 4) : []
        })));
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
        const { chunk } = readWikiDocForChunk(input);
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
        const { doc, chunks, chunk } = readWikiDocForChunk(input);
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
        initWiki(dataRoot, { wiki: wikiConfig });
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
            .map((row) => compactDoc(row, { bodyLimit: Math.min(2200, maxOutputChars) }))
        };
      }
    },
    wiki_get_doc: {
      spec: toolSpec('wiki_get_doc', 'Read one local Wiki document by path.', {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Wiki path, for example index.md or wiki/concepts/example.md.' }
        },
        required: ['path'],
        additionalProperties: false
      }),
      async execute(input: any = {}, ctx: any = {}) {
        assertNotAborted(ctx.signal);
        const path = String(input.path || '').trim().replaceAll('\\', '/');
        if (!isSafeWikiPath(path)) throw new Error('invalid_wiki_path');
        initWiki(dataRoot, { wiki: wikiConfig });
        const doc = getWikiDoc(dataRoot, path, { wiki: wikiConfig });
        if (!doc) throw new Error(`wiki_doc_not_found:${path}`);
        if (String(doc.layer || '') === 'raw') throw new Error('raw_doc_not_allowed');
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

  return {
    toolSpecs() {
      return Object.values(tools).map((tool: any) => tool.spec);
    },
    async execute(name, input, ctx: any = {}) {
      const tool = tools[String(name || '')];
      if (!tool) throw new Error(`unknown_tool:${name}`);
      return await tool.execute(input, ctx);
    },
    names() {
      return Object.keys(tools);
    }
  };
}

module.exports = {
  createAgenticToolRegistry,
  compactText,
  isSafeWikiPath,
  isSafeRawPath
};
