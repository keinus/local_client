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

function compactDoc(row, options: any = {}) {
  const bodyLimit = clampInt(options.bodyLimit, 1800, 200, 12000);
  return {
    path: String(row?.path || ''),
    title: String(row?.title || row?.path || ''),
    type: String(row?.type || ''),
    layer: String(row?.layer || ''),
    summary: compactText(row?.summary || '', 800),
    score: Number(row?.search_score || row?.score || 0),
    sources: Array.isArray(row?.search_sources) ? row.search_sources.slice(0, 4) : [],
    body: compactText(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '', bodyLimit)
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
          includeRaw: true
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
  isSafeWikiPath
};
