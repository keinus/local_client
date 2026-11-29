const GENERIC_SEARCH_TOOL_NAMES = [
  'search_rules',
  'search_docs',
  'docs_search',
  'knowledge_search',
  'search_knowledge',
  'query_knowledge',
  'retrieve_docs',
  'lookup_docs'
];
const DATA_SEARCH_TOOL_NAMES = new Set([
  'list_libraries',
  'query_docs',
  ...GENERIC_SEARCH_TOOL_NAMES
]);
const DATA_SERVER_NAME_PATTERN = /(?:docs?|documents?|knowledge|reference|rules?|sast|catalog|library|libraries|corpus|data)/i;
const DUCKDUCKGO_SERVER_ID = 'duckduckgo';
const MAX_AIRGAP_SELECTED_ROWS_INSPECTED = 16;
const PRIVATE_AIRGAP_DOCS_SERVER_ID = 'private_airgap_docs';
const { searchDeadline, SEARCH_BUDGET_MS } = require('./searchBudget');
const PRIVATE_DOCS_TIMEOUT_MS = SEARCH_BUDGET_MS;
const TEST_TIMING_MIN_MS = 10;
const TEST_TIMING_MAX_MS = 500;
const LOCAL_PRIVATE_DOCS_TIMEOUT = Symbol('local_private_docs_timeout');
const PUBLIC_AIRGAP_LIBRARY_CATEGORIES = new Set([
  'languages',
  'stdlib',
  'dotnet',
  'frameworks',
  'markup',
  'diagrams',
  'standards',
  'databases',
  'tools'
]);

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function nonEmptyObject(value) {
  const row = asObject(value);
  return Object.keys(row).length ? row : null;
}

function parseJsonObject(value) {
  try {
    const parsed = JSON.parse(String(value || ''));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function payloadFromToolResult(result) {
  const structured = nonEmptyObject(result?.structuredContent);
  if (structured) return structured;
  const texts = asArray(result?.content)
    .filter((part) => String(part?.type || '') === 'text' && typeof part?.text === 'string')
    .map((part) => String(part.text || '').trim())
    .filter(Boolean);
  for (const text of texts) {
    const parsed = parseJsonObject(text);
    if (parsed) return parsed;
  }
  return texts.length ? { results: texts.map((text) => ({ content: text })) } : {};
}

function resultRows(payload) {
  if (Array.isArray(payload)) return payload;
  const row = asObject(payload);
  const resultKeys = ['results', 'hits', 'rules', 'documents', 'items', 'matches', 'data'];
  for (const key of resultKeys) {
    if (Array.isArray(row[key])) return row[key];
  }
  const nested = asObject(row.result);
  for (const key of resultKeys) {
    if (Array.isArray(nested[key])) return nested[key];
  }
  return [];
}

function queryTerms(value) {
  return [...new Set(
    String(value || '')
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}_#+.:-]{2,}/gu) || []
  )].slice(0, 24);
}

function libraryScore(library, terms) {
  const row = asObject(library);
  const id = String(row.id || row.library_id || '').trim();
  const haystack = [id, row.name, row.title, row.kind, ...asArray(row.aliases)]
    .map((value) => String(value || '').toLocaleLowerCase())
    .join(' ');
  let score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
  if (id.toLocaleLowerCase() === '/local') score += 100;
  return score;
}

function selectAirgapLibraries(payload, query, maxLibraries) {
  const libraries = asArray(asObject(payload).libraries)
    .map((library) => asObject(library))
    .filter((library) => String(library.id || library.library_id || '').trim());
  if (!libraries.length) return [];
  const terms = queryTerms(query);
  const scored = libraries
    .map((library) => ({ library, score: libraryScore(library, terms) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || String(a.library.id).localeCompare(String(b.library.id)));
  if (!scored.length && libraries.length === 1) return libraries;
  return scored.slice(0, maxLibraries).map((row) => row.library);
}

function toolSchema(tool) {
  const schema = asObject(tool?.inputSchema || tool?.input_schema);
  return {
    properties: asObject(schema.properties),
    required: asArray(schema.required).map(String)
  };
}

function isReadOnlySearchTool(server, tool) {
  if (server?.autoApproveReadOnly !== true) return false;
  const annotations = asObject(tool?.annotations);
  return annotations.readOnlyHint === true && annotations.destructiveHint !== true;
}

function directTestTiming(options, name, productionValue) {
  const value = Number(asObject(options)[name]);
  if (!Number.isFinite(value)) return productionValue;
  return clampInt(value, productionValue, TEST_TIMING_MIN_MS, TEST_TIMING_MAX_MS);
}

function privateDocsTimeoutError() {
  const error: any = new Error('private_airgap_docs_timeout');
  error[LOCAL_PRIVATE_DOCS_TIMEOUT] = true;
  return error;
}

function linkedPrivateDeadline(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let deadlineSettled = false;
  let rejectDeadline = (_error) => {};
  const deadline = new Promise((_resolve, reject) => {
    rejectDeadline = reject;
  });
  const rejectOnce = (error) => {
    if (deadlineSettled) return;
    deadlineSettled = true;
    rejectDeadline(error);
  };
  const abortFromParent = () => {
    const reason = parentSignal?.reason || 'mcp_rag_aborted';
    controller.abort(reason);
    rejectOnce(new Error(String(reason)));
  };
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener?.('abort', abortFromParent, { once: true });
  const timer = setTimeout(() => {
    const error = privateDocsTimeoutError();
    rejectOnce(error);
    controller.abort('private_airgap_docs_timeout');
  }, timeoutMs);
  return {
    signal: controller.signal,
    timeoutMs,
    async race(operation): Promise<any> {
      const operationPromise = Promise.resolve().then(operation);
      operationPromise.catch(() => {});
      return Promise.race([operationPromise, deadline]);
    },
    close() {
      clearTimeout(timer);
      parentSignal?.removeEventListener?.('abort', abortFromParent);
    }
  };
}

function findReadOnlyTool(discovery, name) {
  const matches = asArray(discovery?.tools)
    .filter((candidate) => String(candidate?.name || '') === String(name || ''));
  if (matches.length !== 1) return null;
  return isReadOnlySearchTool(discovery?.server, matches[0]) ? matches[0] : null;
}

function nonnegativeNumber(value, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return integer ? Math.floor(value) : value;
}

function publicAirgapLibraryId(value) {
  if (typeof value !== 'string') return '';
  if (value === '/local') return value;
  if (value.length > 160 || !value.startsWith('/')) return '';
  const segments = value.slice(1).split('/');
  if (segments.length < 2 || !PUBLIC_AIRGAP_LIBRARY_CATEGORIES.has(segments[0])) return '';
  if (segments.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === '.' || segment === '..')) return '';
  return value;
}

function publicAirgapScopeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(value)
    ? value
    : '';
}

function sanitizeAirgapDiagnostics(payload, mode) {
  const source = asObject(payload);
  const routing = asObject(source.routing);
  const sourceSelected = asArray(routing.selected);
  const selected = [];
  const inspectedCount = Math.min(sourceSelected.length, MAX_AIRGAP_SELECTED_ROWS_INSPECTED);
  for (let index = 0; index < inspectedCount && selected.length < 2; index += 1) {
    const row = asObject(sourceSelected[index]);
    const libraryId = publicAirgapLibraryId(row.library_id);
    const scopeId = publicAirgapScopeId(row.scope_id);
    if (!libraryId || !scopeId) continue;
    selected.push({
      library_id: libraryId,
      scope_id: scopeId,
      estimated_document_count: nonnegativeNumber(row.estimated_document_count, true)
    });
  }
  const timing = asObject(source.timing_ms);
  return {
    mode: mode === 'legacy' ? 'legacy' : 'fast',
    partial: source.partial === true,
    timed_out: source.timed_out === true,
    fallback_used: source.fallback_used === true,
    recovery_scheduled: source.recovery_scheduled === true,
    result_count: nonnegativeNumber(source.result_count, true),
    candidate_count: nonnegativeNumber(source.candidate_count, true),
    documents_read: nonnegativeNumber(source.documents_read, true),
    considered_postings: nonnegativeNumber(routing.considered_postings, true),
    target_count: nonnegativeNumber(routing.target_count, true),
    estimated_document_count: nonnegativeNumber(
      selected.reduce((total, row) => total + row.estimated_document_count, 0),
      true
    ),
    selected: selected.map((row) => ({
      library_id: row.library_id,
      scope_id: row.scope_id
    })),
    timing_ms: {
      route: nonnegativeNumber(timing.route),
      ripgrep: nonnegativeNumber(timing.ripgrep),
      hydrate: nonnegativeNumber(timing.hydrate),
      rank: nonnegativeNumber(timing.rank),
      total: nonnegativeNumber(timing.total)
    }
  };
}

function emptyAirgapDiagnostics(mode) {
  return sanitizeAirgapDiagnostics({}, mode);
}

function allowsDuckDuckGoSearch(server) {
  return server?.id === DUCKDUCKGO_SERVER_ID
    && asArray(server.allowTools || server.allow_tools).includes('search');
}

function genericSearchTool(discovery) {
  const names = allowsDuckDuckGoSearch(discovery.server)
    ? [...GENERIC_SEARCH_TOOL_NAMES, 'search']
    : GENERIC_SEARCH_TOOL_NAMES;
  for (const name of names) {
    const tool = findReadOnlyTool(discovery, name);
    if (!tool) continue;
    const schema = toolSchema(tool);
    const queryArg = ['query', 'q', 'text', 'term'].find((key) => schema.properties[key]);
    if (!queryArg) continue;
    if (schema.required.some((key) => key !== queryArg)) continue;
    return { tool, queryArg, schema };
  }
  return null;
}

function serverMayProvideRagData(server) {
  if (server?.ragSearchEnabled === false || server?.rag_search_enabled === false) return false;
  if (allowsDuckDuckGoSearch(server)) return true;
  const allowTools = asArray(server?.allowTools || server?.allow_tools).map(String).filter(Boolean);
  if (allowTools.length) return allowTools.some((name) => DATA_SEARCH_TOOL_NAMES.has(name));
  return DATA_SERVER_NAME_PATTERN.test(`${String(server?.id || '')} ${String(server?.title || '')}`);
}

function stableRowId(row, index) {
  const value = asObject(row);
  return String(
    value.chunk_id || value.chunkId || value.document_id || value.documentId || value.id || value.ruleId || value.rule_id || `result-${index + 1}`
  ).trim() || `result-${index + 1}`;
}

function rowTitle(row, serverTitle, rowId) {
  const value = asObject(row);
  const title = String(value.title || value.name || value.heading_path || value.headingPath || value.ruleId || value.rule_id || rowId).trim();
  return `${String(serverTitle || 'MCP').trim()} · ${title || rowId}`;
}

function rowText(row) {
  if (typeof row === 'string') return row.trim();
  const value = asObject(row);
  for (const key of ['content', 'text', 'markdown', 'body', 'snippet', 'excerpt']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
}

function mcpResultToHits({ server, toolName, payload, maxCharsPerHit }) {
  const rows = resultRows(payload);
  const queryTerms = asArray(asObject(payload).query_terms)
    .filter(term => typeof term === 'string' && /^[\p{L}\p{N}_.:-]{2,80}$/u.test(term)).slice(0, 16);
  return rows.map((row, index) => {
    const value = asObject(row);
    const rowId = stableRowId(row, index);
    const version = String(value.library_version || '').replace(/[\r\n]/g, ' ').slice(0, 120);
    const versionPrefix = version ? `[Documentation version: ${version}]\n` : '';
    const text = (versionPrefix + rowText(row)).slice(0, maxCharsPerHit).trim();
    const sectionPath = String(value.heading_path || value.headingPath || value.section_path || value.sectionPath || '').trim();
    return {
      kind: 'doc',
      source_uri: `mcp://${encodeURIComponent(String(server.id || 'server'))}/${encodeURIComponent(toolName)}/${encodeURIComponent(rowId)}`,
      title: rowTitle(row, server.title || server.id, rowId),
      section_path: sectionPath,
      excerpt: text.slice(0, 500),
      text,
      matched_child_id: rowId,
      matched_child_text: text,
      matched_child_excerpt: text,
      preserve_line_breaks: true,
      retrieval_query_terms: queryTerms,
      score: Math.max(0.1, 1 - index * 0.035),
      retrieval_rationale: `mcp_read_only_search:${server.id}:${toolName}`,
      context_unit: 'document',
      source_type: 'mcp',
      mcp_server_id: String(server.id || ''),
      mcp_server_title: String(server.title || server.id || ''),
      mcp_tool_name: toolName
    };
  }).filter((hit) => hit.text);
}

function interleaveServerHits(searched, maxHits) {
  const rows = asArray(searched).map((entry) => asArray(entry?.hits));
  const deduped = new Map();
  const largest = rows.reduce((max, hits) => Math.max(max, hits.length), 0);
  for (let index = 0; index < largest && deduped.size < maxHits; index += 1) {
    for (const hits of rows) {
      const hit = hits[index];
      if (!hit) continue;
      const key = `${hit.source_uri}\n${hit.text}`;
      if (!deduped.has(key)) deduped.set(key, hit);
      if (deduped.size >= maxHits) break;
    }
  }
  return [...deduped.values()];
}

async function searchAirgapDocsLegacy(manager, discovery, query, settings, recordTrace = (_serverId, _result) => {}, callOptions = {}) {
  const tools = asArray(discovery.tools);
  const queryTool = tools.find((tool) => String(tool?.name || '') === 'query_docs');
  const listTool = tools.find((tool) => String(tool?.name || '') === 'list_libraries');
  if (!queryTool || !listTool) return null;
  if (!isReadOnlySearchTool(discovery.server, queryTool) || !isReadOnlySearchTool(discovery.server, listTool)) return null;

  const listed = await manager.callTool(discovery.server.id, 'list_libraries', {}, callOptions);
  recordTrace(discovery.server.id, listed);
  if (listed?.ok !== true) {
    return {
      hits: [],
      toolName: 'query_docs',
      error: 'mcp_list_libraries_failed',
      diagnostics: sanitizeAirgapDiagnostics({}, 'legacy')
    };
  }
  const libraries = selectAirgapLibraries(
    payloadFromToolResult(listed),
    query,
    settings.maxLibrariesPerServer
  );
  if (!libraries.length) {
    return {
      hits: [],
      toolName: 'query_docs',
      error: '',
      diagnostics: sanitizeAirgapDiagnostics({}, 'legacy')
    };
  }

  const tokens = clampInt(
    Math.floor((settings.maxHits * settings.maxCharsPerHit) / Math.max(1, libraries.length) / 4),
    2000,
    500,
    4000
  );
  const results = await Promise.all(libraries.map(async (library) => {
    const libraryId = String(library.id || library.library_id || '').trim();
    const result = await manager.callTool(discovery.server.id, 'query_docs', {
      libraryId,
      query,
      tokens
    }, callOptions);
    recordTrace(discovery.server.id, result);
    return { libraryId, result };
  }));
  const hits = [];
  const errors = [];
  for (const row of results) {
    if (row.result?.ok !== true) {
      errors.push('mcp_query_docs_failed');
      continue;
    }
    hits.push(...mcpResultToHits({
      server: discovery.server,
      toolName: 'query_docs',
      payload: payloadFromToolResult(row.result),
      maxCharsPerHit: settings.maxCharsPerHit
    }));
  }
  return {
    hits,
    toolName: 'query_docs',
    error: errors.length ? 'mcp_query_docs_failed' : '',
    diagnostics: sanitizeAirgapDiagnostics({ result_count: hits.length }, 'legacy')
  };
}

async function executeAirgapDocsSearch(manager, discovery, query, settings, recordTrace, fastTool, callOptions) {
  if (fastTool) {
    const result = await manager.callTool(discovery.server.id, 'search_docs', {
      query,
      mode: 'fast',
      max_results: Math.min(settings.maxHits, 20)
    }, callOptions);
    recordTrace(discovery.server.id, result);
    const payload = payloadFromToolResult(result);
    return {
      hits: result?.ok === true ? mcpResultToHits({
        server: discovery.server,
        toolName: 'search_docs',
        payload,
        maxCharsPerHit: settings.maxCharsPerHit
      }) : [],
      toolName: 'search_docs',
      error: result?.ok === true ? '' : 'mcp_search_docs_failed',
      diagnostics: sanitizeAirgapDiagnostics(payload, 'fast')
    };
  }
  return searchAirgapDocsLegacy(manager, discovery, query, settings, recordTrace, callOptions);
}

async function searchAirgapDocs(manager, discovery, query, settings, recordTrace = (_serverId, _result) => {}, deadlineOptions: any = {}) {
  const fastTool = findReadOnlyTool(discovery, 'search_docs');
  if (String(discovery.server?.id || '') !== PRIVATE_AIRGAP_DOCS_SERVER_ID) {
    try {
      return await executeAirgapDocsSearch(manager, discovery, query, settings, recordTrace, fastTool, {});
    } catch (err) {
      if (!fastTool) throw err;
      return {
        hits: [],
        toolName: 'search_docs',
        error: 'mcp_search_docs_failed',
        diagnostics: emptyAirgapDiagnostics('fast')
      };
    }
  }

  const timeoutMs = Number(deadlineOptions.timeoutMs || PRIVATE_DOCS_TIMEOUT_MS);
  const deadline = linkedPrivateDeadline(deadlineOptions.signal, timeoutMs);
  const callOptions = { signal: deadline.signal, timeoutMs };
  try {
    return await deadline.race(() => executeAirgapDocsSearch(
      manager,
      discovery,
      query,
      settings,
      recordTrace,
      fastTool,
      callOptions
    ));
  } catch (err) {
    if ((err as any)?.[LOCAL_PRIVATE_DOCS_TIMEOUT] === true) {
      const mode = fastTool ? 'fast' : 'legacy';
      const diagnostics: any = {
        ...emptyAirgapDiagnostics(mode),
        partial: true,
        timed_out: true,
        recovery_scheduled: false
      };
      if (!fastTool) {
        try {
          const scheduled = await manager.scheduleServerRecovery(discovery.server.id, {
            graceMs: deadlineOptions.legacyRecoveryGraceMs,
            probeTimeoutMs: deadlineOptions.legacyRecoveryProbeMs,
            warm: true
          });
          diagnostics.recovery_scheduled = scheduled?.scheduled === true;
        } catch {
          diagnostics.recovery_scheduled = false;
        }
      }
      return {
        hits: [],
        toolName: fastTool ? 'search_docs' : 'query_docs',
        error: 'private_airgap_docs_timeout',
        diagnostics
      };
    }
    if (!fastTool) throw err;
    return {
      hits: [],
      toolName: 'search_docs',
      error: 'mcp_search_docs_failed',
      diagnostics: emptyAirgapDiagnostics('fast')
    };
  } finally {
    deadline.close();
  }
}

function duckDuckGoSearchPayload(result, maxHits) {
  const structured = result.structuredContent?.result;
  const plainText = asArray(result.content).find(part => part?.type === 'text')?.text;
  const text = typeof structured === 'string' ? structured : String(plainText || '');
  const results = [];
  if (!/^Found \d+ search results:/.test(text)) return { results };
  const resultLine = /^\d+\. ([^\r\n]+)\r?\n[ \t]+URL: (\S+)\r?\n[ \t]+Summary:[ \t]*([^\r\n]*)/gm;
  for (const [, title, link, snippet] of text.matchAll(resultLine)) {
    let url;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) continue;
    results.push({
      id: url.href,
      title: title.trim(),
      section_path: url.href,
      content: `URL: ${url.href}\n${snippet.trim()}`.trim()
    });
    if (results.length >= maxHits) break;
  }
  return { results };
}

async function searchGenericDataTool(manager, discovery, query, settings, recordTrace = (_serverId, _result) => {}) {
  const selected = genericSearchTool(discovery);
  if (!selected) return null;
  const isDuckDuckGo = selected.tool.name === 'search';
  const args = { [selected.queryArg]: query };
  if (selected.schema.properties.limit) args.limit = Math.min(settings.maxHits, 20);
  if (isDuckDuckGo && selected.schema.properties.max_results) args.max_results = Math.min(settings.maxHits, 20);
  const result = await manager.callTool(discovery.server.id, selected.tool.name, args);
  recordTrace(discovery.server.id, result);
  if (result?.ok !== true) {
    return { hits: [], toolName: selected.tool.name, error: 'mcp_search_tool_failed' };
  }
  return {
    hits: mcpResultToHits({
      server: discovery.server,
      toolName: selected.tool.name,
      payload: isDuckDuckGo ? duckDuckGoSearchPayload(result, settings.maxHits) : payloadFromToolResult(result),
      maxCharsPerHit: settings.maxCharsPerHit
    }),
    toolName: selected.tool.name,
    error: ''
  };
}

function normalizedSettings(ragConfig: any = {}) {
  return {
    enabled: ragConfig.mcpSearchEnabled !== false,
    maxServers: clampInt(ragConfig.mcpSearchMaxServers, 4, 1, 10),
    maxHits: clampInt(ragConfig.mcpSearchMaxHits, 8, 1, 30),
    maxLibrariesPerServer: clampInt(ragConfig.mcpSearchMaxLibrariesPerServer, 3, 1, 8),
    timeoutMs: clampInt(ragConfig.mcpSearchTimeoutMs, SEARCH_BUDGET_MS, 100, SEARCH_BUDGET_MS),
    maxCharsPerHit: clampInt(ragConfig.mcpSearchMaxCharsPerHit, 6000, 500, 20000)
  };
}

function emptyTrace(enabled, reason = '') {
  return {
    enabled,
    skipped: Boolean(reason),
    skip_reason: reason,
    attempted_server_count: 0,
    searched_server_count: 0,
    retrieved_count: 0,
    error_count: 0,
    servers: [],
    errors: [],
    duration_ms: 0
  };
}

async function searchMcpRagHits(options: any = {}) {
  const startedAt = Date.now();
  const query = String(options.query || '').trim();
  const ragConfig = asObject(options.ragConfig);
  const settings = normalizedSettings(ragConfig);
  settings.timeoutMs = Math.max(1, Math.min(settings.timeoutMs, searchDeadline(options.deadlineMs) - Date.now()));
  const privateDocsTimeoutMs = directTestTiming(options, 'privateDocsTimeoutMs', PRIVATE_DOCS_TIMEOUT_MS);
  const legacyRecoveryGraceMs = directTestTiming(options, 'legacyRecoveryGraceMs', 100);
  const legacyRecoveryProbeMs = directTestTiming(options, 'legacyRecoveryProbeMs', 100);
  const agenticConfig = asObject(options.agenticConfig);
  const mcpConfig = asObject(agenticConfig.mcp);
  if (!settings.enabled) return { hits: [], trace: emptyTrace(false, 'mcp_rag_disabled') };
  if (!query) return { hits: [], trace: emptyTrace(true, 'query_empty') };
  if (mcpConfig.enabled !== true) return { hits: [], trace: emptyTrace(true, 'mcp_disabled') };

  const eligibleServers = asArray(mcpConfig.servers)
    .filter((server) => (
      server?.enabled === true
      && server?.autoApproveReadOnly === true
      && serverMayProvideRagData(server)
    ))
    .slice(0, settings.maxServers);
  if (!eligibleServers.length) return { hits: [], trace: emptyTrace(true, 'no_read_only_mcp_servers') };

  const controller = new AbortController();
  const externalSignal = options.signal;
  const abortFromExternal = () => controller.abort(externalSignal?.reason || 'mcp_rag_aborted');
  if (externalSignal?.aborted) abortFromExternal();
  else externalSignal?.addEventListener?.('abort', abortFromExternal, { once: true });
  let globalTimeoutFired = false;
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return;
    globalTimeoutFired = true;
    controller.abort('mcp_rag_timeout');
  }, settings.timeoutMs);
  const managerConfig = {
    ...agenticConfig,
    mcp: {
      ...mcpConfig,
      discoveryTimeoutMs: Math.min(settings.timeoutMs, Number(mcpConfig.discoveryTimeoutMs || settings.timeoutMs)),
      callTimeoutMs: Math.min(settings.timeoutMs, Number(mcpConfig.callTimeoutMs || settings.timeoutMs)),
      servers: eligibleServers
    }
  };
  const trace = emptyTrace(true);
  trace.attempted_server_count = eligibleServers.length;
  const finalizeTrace = () => {
    if (globalTimeoutFired && !trace.errors.includes('mcp_rag_timeout')) {
      trace.errors.push('mcp_rag_timeout');
    }
    trace.error_count = trace.errors.length;
    trace.duration_ms = Date.now() - startedAt;
  };
  const processTraces = new Map();
  const recordProcessTrace = (serverId, result) => {
    const next = asObject(result?._mcpProcessTrace);
    if (!Object.keys(next).length) return;
    const id = String(serverId || '').trim();
    const current = processTraces.get(id);
    processTraces.set(id, {
      connection_reused: current
        ? current.connection_reused === true && next.connection_reused === true
        : next.connection_reused === true,
      wait_ms: Math.max(0, Number(current?.wait_ms || 0)) + Math.max(0, Number(next.wait_ms || 0)),
      discovery_ms: Math.max(Math.max(0, Number(current?.discovery_ms || 0)), Math.max(0, Number(next.discovery_ms || 0))),
      tool_ms: Math.max(0, Number(current?.tool_ms || 0)) + Math.max(0, Number(next.tool_ms || 0)),
      restart_count: Math.max(Math.max(0, Number(current?.restart_count || 0)), Math.max(0, Number(next.restart_count || 0)))
    });
  };
  let manager;
  try {
    if (typeof options.createMcpClient === 'function') {
      manager = options.createMcpClient({
        signal: controller.signal,
        purpose: 'chat_rag'
      });
    } else if (typeof options.createManager === 'function') {
      manager = options.createManager({ agenticConfig: managerConfig, signal: controller.signal });
    } else {
      throw new Error('mcp_process_client_unavailable');
    }
  } catch (err) {
    clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort', abortFromExternal);
    trace.errors.push(String((err as any)?.message || '') === 'mcp_process_client_unavailable'
      ? 'mcp_process_client_unavailable'
      : 'mcp_process_client_initialization_failed');
    finalizeTrace();
    return { hits: [], trace };
  }

  try {
    const searched = await Promise.all(eligibleServers.map(async (server) => {
      let discovery;
      try {
        discovery = await manager.discoverServer(server.id, { probeAll: false });
        recordProcessTrace(server.id, discovery);
      } catch {
        return { server, toolName: '', hits: [], error: 'mcp_discovery_failed' };
      }
      if (discovery?.available !== true) {
        return {
          server: discovery?.server || server,
          toolName: '',
          hits: [],
          error: 'mcp_discovery_unavailable'
        };
      }
      try {
        const airgap = await searchAirgapDocs(manager, discovery, query, settings, recordProcessTrace, {
          signal: controller.signal,
          timeoutMs: privateDocsTimeoutMs,
          legacyRecoveryGraceMs,
          legacyRecoveryProbeMs
        });
        const result = airgap || await searchGenericDataTool(manager, discovery, query, settings, recordProcessTrace);
        if (!result) return { server: discovery.server, toolName: '', hits: [], error: '', skipped: 'no_supported_read_only_search_tool' };
        return { server: discovery.server, ...result };
      } catch (err) {
        return { server: discovery.server, toolName: '', hits: [], error: 'mcp_search_tool_failed' };
      }
    }));

    for (const row of searched) {
      const diagnostics = (row as any).diagnostics;
      trace.servers.push({
        id: String(row.server?.id || ''),
        title: String(row.server?.title || row.server?.id || ''),
        tool: String(row.toolName || ''),
        retrieved_count: asArray(row.hits).length,
        ...(processTraces.get(String(row.server?.id || '')) || {}),
        ...(diagnostics ? { airgap: diagnostics } : {}),
        ...(row.skipped ? { skipped: row.skipped } : {}),
        ...(row.error ? { error: row.error } : {})
      });
      if (row.toolName) trace.searched_server_count += 1;
      if (row.error) {
        const error = row.error === 'mcp_discovery_failed'
          ? row.error
          : `${row.server?.id || 'mcp'}:${row.error}`.slice(0, 420);
        if (!trace.errors.includes(error)) trace.errors.push(error);
      }
    }
    const hits = interleaveServerHits(searched, settings.maxHits);
    trace.retrieved_count = hits.length;
    finalizeTrace();
    return { hits, trace };
  } catch (err) {
    trace.errors.push('mcp_discovery_failed');
    finalizeTrace();
    return { hits: [], trace };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort', abortFromExternal);
    try {
      await manager.close();
    } catch {
      // MCP RAG cleanup must not fail the Wiki RAG request.
    }
  }
}

async function prepareMcpRagPayload(payload: any = {}, options: any = {}) {
  if (Array.isArray(payload.externalDocHits) || payload.mcpSearchTrace) return payload;
  const result = await searchMcpRagHits({
    query: payload.queryForRetrieval,
    ragConfig: payload.ragConfig,
    agenticConfig: payload.agenticConfig,
    signal: options.signal,
    deadlineMs: options.deadlineMs,
    createMcpClient: options.createMcpClient,
    createManager: options.createManager
  });
  return {
    ...payload,
    externalDocHits: result.hits,
    mcpSearchTrace: result.trace
  };
}

module.exports = {
  GENERIC_SEARCH_TOOL_NAMES,
  payloadFromToolResult,
  resultRows,
  selectAirgapLibraries,
  serverMayProvideRagData,
  mcpResultToHits,
  interleaveServerHits,
  searchMcpRagHits,
  prepareMcpRagPayload
};
