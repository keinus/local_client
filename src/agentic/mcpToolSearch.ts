const { capabilityTokens, capabilityDomain } = require('./capabilitySearch');
const DEFAULT_SEARCH_LIMIT = 3;
const MAX_SEARCH_LIMIT = 10;
const MAX_RESULT_DESCRIPTION_CHARS = 400;

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  return [value];
}

function compactText(value, maxChars = MAX_RESULT_DESCRIPTION_CHARS) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
}

function tokenize(value) {
  const expanded = String(value || '')
    .normalize('NFKC')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .toLowerCase();
  return expanded.match(/[\p{L}\p{N}]+/gu) || [];
}

function collectParameterNames(schema: any = {}, prefix = '', out: string[] = []) {
  if (!schema || typeof schema !== 'object' || out.length >= 100) return out;
  const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  for (const [name, child] of Object.entries(properties)) {
    const path = prefix ? `${prefix}.${name}` : name;
    out.push(path);
    if (out.length >= 100) break;
    collectParameterNames(child, path, out);
  }
  if (schema.items && typeof schema.items === 'object') collectParameterNames(schema.items, prefix, out);
  return out;
}

function normalizeCatalog(toolMap: any = {}, discoveries: any[] = []) {
  const serverById = new Map((Array.isArray(discoveries) ? discoveries : [])
    .map((discovery) => discovery?.server)
    .filter((server) => server?.id)
    .map((server) => [String(server.id), server]));
  const rows = [];
  for (const [name, value] of Object.entries(toolMap || {})) {
    const tool: any = value || {};
    const mcp = tool.mcp && typeof tool.mcp === 'object' ? tool.mcp : null;
    if (!mcp?.serverId || !mcp?.toolName) continue;
    const fn = tool.spec?.function && typeof tool.spec.function === 'object' ? tool.spec.function : {};
    const server = serverById.get(String(mcp.serverId)) || {};
    const parameterNames = collectParameterNames(fn.parameters);
    const description = compactText(fn.description || mcp.toolName, 1200);
    const searchText = [
      name,
      mcp.toolName,
      mcp.toolName,
      mcp.serverId,
      server.title,
      server.description,
      description,
      ...parameterNames
    ].filter(Boolean).join(' ');
    rows.push({
      name: String(name),
      serverId: String(mcp.serverId),
      serverTitle: String(server.title || mcp.serverId),
      toolName: String(mcp.toolName),
      description,
      readOnly: mcp.readOnly === true,
      domain: capabilityDomain(`${mcp.serverId} ${server.title || ''} ${description}`),
      schemaTokens: Math.ceil(JSON.stringify(tool.spec || {}).length / 4) + 8,
      parameterNames,
      tokens: tokenize(searchText)
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function bm25Scores(entries, queryTokens) {
  const scores = new Map();
  if (!entries.length || !queryTokens.length) return scores;
  const averageLength = entries.reduce((sum, entry) => sum + entry.tokens.length, 0) / entries.length || 1;
  const documentFrequency = new Map();
  for (const term of new Set(queryTokens)) {
    documentFrequency.set(term, entries.filter((entry) => entry.tokens.includes(term)).length);
  }
  const k1 = 1.5;
  const b = 0.75;
  for (const entry of entries) {
    const frequencies = new Map();
    for (const token of entry.tokens) frequencies.set(token, Number(frequencies.get(token) || 0) + 1);
    let score = 0;
    for (const term of queryTokens) {
      const frequency = Number(frequencies.get(term) || 0);
      if (!frequency) continue;
      const df = Number(documentFrequency.get(term) || 0);
      const idf = Math.log(1 + ((entries.length - df + 0.5) / (df + 0.5)));
      const denominator = frequency + k1 * (1 - b + b * (entry.tokens.length / averageLength));
      score += idf * ((frequency * (k1 + 1)) / denominator);
    }
    if (score > 0) scores.set(entry.name, score);
  }
  return scores;
}

function exactKeys(entry) {
  return [
    entry.name,
    entry.toolName,
    `${entry.serverId}:${entry.toolName}`,
    `${entry.serverId}/${entry.toolName}`
  ].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
}

function publicMatch(entry, score = 0) {
  return {
    name: entry.name,
    serverId: entry.serverId,
    serverTitle: entry.serverTitle,
    toolName: entry.toolName,
    description: compactText(entry.description),
    readOnly: entry.readOnly,
    score: Number(score.toFixed(4))
  };
}

function createMcpToolSearchController(options: any = {}) {
  let catalog = [];
  let catalogByName = new Map();
  let unavailableServers = [];
  let scopeId = '';
  const revealed = new Set<string>();
  const maxRevealedTools = Math.max(1, Math.min(50, Number(options.maxRevealedTools) || 12));
  const maxSchemaTokens = Math.max(256, Math.min(60000, Number(options.maxSchemaTokens) || 6000));
  const revealedTokens = () => [...revealed].reduce((sum, name) => sum + Number(catalogByName.get(name)?.schemaTokens || 0), 0);
  const activate = (entries) => {
    const loaded = [];
    const skipped = [];
    const evicted = [];
    for (const entry of entries) {
      if (entry.schemaTokens > maxSchemaTokens) { skipped.push(entry.name); continue; }
      revealed.delete(entry.name);
      while (revealed.size && (revealed.size >= maxRevealedTools || revealedTokens() + entry.schemaTokens > maxSchemaTokens)) {
        const oldest = [...revealed].find((name) => !loaded.includes(name));
        if (!oldest) break;
        revealed.delete(oldest);
        evicted.push(oldest);
      }
      if (revealed.size >= maxRevealedTools || revealedTokens() + entry.schemaTokens > maxSchemaTokens) { skipped.push(entry.name); continue; }
      revealed.add(entry.name);
      loaded.push(entry.name);
    }
    return { loaded, skipped, evicted };
  };

  const api = {
    replaceCatalog(toolMap: any = {}, discoveries: any[] = []) {
      catalog = normalizeCatalog(toolMap, discoveries);
      catalogByName = new Map(catalog.map((entry) => [entry.name, entry]));
      unavailableServers = (Array.isArray(discoveries) ? discoveries : [])
        .filter((discovery) => discovery?.server?.id && discovery.available !== true)
        .map((discovery) => ({
          id: String(discovery.server.id),
          title: String(discovery.server.title || discovery.server.id),
          error: String(discovery.error || 'mcp_unavailable')
        }));
      for (const name of [...revealed]) {
        if (!catalogByName.has(name)) revealed.delete(name);
      }
      return catalog.length;
    },
    getCapabilitySummary(query = '', allowedToolNames: string[] = []) {
      const allowed = new Set(allowedToolNames);
      const entries = catalog.filter(entry => allowed.has(entry.name));
      const scores = bm25Scores(entries, capabilityTokens(query));
      const ranked = entries.slice().sort((a, b) => (scores.get(b.name) || 0) - (scores.get(a.name) || 0) || a.name.localeCompare(b.name));
      const groups = new Map<string, any>();
      for (const entry of ranked) {
        if (!groups.has(entry.serverId)) groups.set(entry.serverId, {
          serverId: entry.serverId,
          title: compactText(entry.serverTitle, 80),
          toolCount: 0,
          examples: []
        });
        const group = groups.get(entry.serverId);
        group.toolCount++;
        if (group.examples.length < 3) group.examples.push({ name: entry.name, description: compactText(entry.description, 120) });
      }
      const summary = { servers: [], omittedServers: groups.size };
      for (const group of groups.values()) {
        if (summary.servers.length >= 6) break;
        const next = { servers: [...summary.servers, group], omittedServers: summary.omittedServers - 1 };
        if (JSON.stringify(next).replaceAll('<', '\\u003c').length > 3000) continue;
        summary.servers = next.servers;
        summary.omittedServers = next.omittedServers;
      }
      return summary;
    },
    search(input: any = {}) {
      const query = String(input.query || '').trim().slice(0, 2000);
      const selections = asArray(input.select || input.names || input.tools)
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .slice(0, MAX_SEARCH_LIMIT);
      const serverId = String(input.server || input.serverId || input.server_id || '').trim();
      const limit = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(Number(input.limit || DEFAULT_SEARCH_LIMIT) || DEFAULT_SEARCH_LIMIT)));
      if (!query && !selections.length) throw new Error('tool_search_query_required');
      const domain = capabilityDomain(query);
      const candidates = serverId ? catalog.filter((entry) => entry.serverId === serverId)
        : selections.length || !domain ? catalog.slice()
          : catalog.filter((entry) => !entry.domain || entry.domain === domain);
      let ranked = [];
      const notFound = [];
      if (selections.length) {
        const selected = new Map();
        for (const selection of selections) {
          const key = selection.toLowerCase();
          const matches = candidates.filter((entry) => exactKeys(entry).includes(key));
          if (!matches.length) notFound.push(selection);
          for (const entry of matches) selected.set(entry.name, { entry, score: 1000 });
        }
        ranked = [...selected.values()].slice(0, limit);
      } else {
        const normalizedQuery = query.toLowerCase();
        const scores = bm25Scores(candidates, capabilityTokens(query));
        ranked = candidates
          .map((entry) => {
            let score = Number(scores.get(entry.name) || 0);
            const keys = exactKeys(entry);
            if (keys.includes(normalizedQuery)) score += 1000;
            else if (keys.some((key) => key.includes(normalizedQuery) || normalizedQuery.includes(key))) score += 20;
            return { entry, score };
          })
          .filter((row) => row.score > 0)
          .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
        const minScore = Number(ranked[0]?.score || 0) * 0.4;
        ranked = ranked.filter((row) => row.score >= minScore).slice(0, limit);
      }
      const activation = activate(ranked.map((row) => row.entry));
      return {
        ok: true,
        query,
        serverId,
        matches: ranked.map((row) => publicMatch(row.entry, row.score)),
        ...activation,
        schemaTokens: revealedTokens(),
        schemaTokenBudget: maxSchemaTokens,
        ...(notFound.length ? { notFound } : {}),
        ...(unavailableServers.length ? { unavailableServers: unavailableServers.slice(0, 20) } : {}),
        hint: activation.loaded.length
          ? 'Loaded schemas are available next step. Previously loaded tools may be evicted to fit the budget; use select to reload an exact tool when needed.'
          : activation.skipped.length ? 'Matching schemas exceed the configured MCP schema budget. Narrow the selection or adjust maxSchemaTokens in MCP settings.'
          : 'No matching MCP tools were found. Refine the query or select an exact tool name.'
      };
    },
    revealExact(serverId, toolName) {
      const server = String(serverId || '').trim();
      const original = String(toolName || '').trim();
      const entry = catalog.find((row) => row.serverId === server && row.toolName === original);
      if (!entry) return '';
      return activate([entry]).loaded[0] || '';
    },
    isDeferred(name) {
      return catalogByName.has(String(name || '').trim());
    },
    isRevealed(name) {
      return revealed.has(String(name || '').trim());
    },
    touch(name) {
      if (!revealed.has(name)) return;
      revealed.delete(name);
      revealed.add(name);
    },
    clear() {
      const count = revealed.size;
      revealed.clear();
      return count;
    },
    syncScope(nextScopeId) {
      const next = String(nextScopeId || '').trim();
      if (!next || next === scopeId) return false;
      if (!scopeId) {
        scopeId = next;
        return false;
      }
      if (scopeId.startsWith('todo:') && next.startsWith('turn:')) {
        // Completing a todo temporarily falls back to the enclosing turn before
        // another pending todo becomes active. Keep the previous todo scope so
        // its revealed tools remain available during that handoff and a later
        // todo-to-todo transition can still clear them.
        return false;
      }
      if (scopeId.startsWith('turn:') && next.startsWith('todo:')) {
        scopeId = next;
        return false;
      }
      scopeId = next;
      api.clear();
      return true;
    },
    getRevealedNames() {
      return [...revealed].sort();
    },
    getCatalogSize() {
      return catalog.length;
    }
  };
  return api;
}

function createMcpToolSearchTool(controller, checkFn) {
  return {
    toolset: 'mcp',
    readOnly: true,
    checkFn,
    spec: toolSpec('tool_search', 'Search configured MCP capabilities and load matched native tool schemas for the next step. Use relevant specialized capabilities for code navigation, documentation, browsing, or connected data even when generic file/terminal tools are visible; the user need not mention MCP. Search by capability keywords or select an exact known tool name. Skip unrelated capabilities and tasks answerable from supplied content alone.', {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Natural-language capability query.' },
        select: {
          type: 'array',
          items: { type: 'string' },
          maxItems: MAX_SEARCH_LIMIT,
          description: 'Exact provider-safe name, original tool name, or server:tool name to load.'
        },
        server: { type: 'string', description: 'Optional MCP server id filter.' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_LIMIT }
      },
      additionalProperties: false
    }),
    async execute(input: any = {}) {
      return controller.search(input);
    }
  };
}

module.exports = {
  createMcpToolSearchController,
  createMcpToolSearchTool,
  normalizeCatalog,
  tokenize
};
