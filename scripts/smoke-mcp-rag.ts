const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeRagSettings } = require('../src/ragOptions');
const { searchMcpRagHits, serverMayProvideRagData } = require('../src/mcpRagSearch');
const { __test: ipcTest } = require('../src/ipc');
const { __test: providerTest } = require('../src/chatService');
const { buildRagResult } = require('../src/workers/ragWorker');
const { buildContextPackage } = require('../src/contextAssembler');
const { initWiki } = require('../src/wikiStore');
const { closeAppDb } = require('../src/sqliteDb');

const READ_ONLY = { readOnlyHint: true, destructiveHint: false };

function textResult(value) {
  return {
    ok: true,
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: {}
  };
}

function trackedSelected(length, rowAt) {
  let rowAccessCount = 0;
  const target = new Array(length);
  const arrayIndex = (property) => {
    if (typeof property !== 'string' || !/^(?:0|[1-9]\d*)$/.test(property)) return -1;
    const index = Number(property);
    return Number.isSafeInteger(index) ? index : -1;
  };
  const selected = new Proxy(target, {
    has(source, property) {
      const index = arrayIndex(property);
      if (index >= 0 && index < length) return true;
      return Reflect.has(source, property);
    },
    get(source, property, receiver) {
      const index = arrayIndex(property);
      if (index >= 0 && index < length) {
        rowAccessCount += 1;
        return rowAt(index);
      }
      return Reflect.get(source, property, receiver);
    }
  });
  return {
    selected,
    rowAccessCount: () => rowAccessCount
  };
}

function discovery(server) {
  if (server.id === 'private_airgap_docs') {
    return {
      available: true,
      server,
      tools: [
        {
          name: 'search_docs',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string' },
              mode: { type: 'string', enum: ['fast'] },
              max_results: { type: 'integer' }
            },
            required: ['query']
          },
          annotations: READ_ONLY
        },
        {
          name: 'list_libraries',
          inputSchema: { type: 'object', properties: {} },
          annotations: READ_ONLY
        },
        {
          name: 'query_docs',
          inputSchema: {
            type: 'object',
            properties: { libraryId: { type: 'string' }, query: { type: 'string' }, tokens: { type: 'integer' } },
            required: ['libraryId', 'query']
          },
          annotations: READ_ONLY
        }
      ]
    };
  }
  if (server.id === 'airgap_llm_sast') {
    return {
      available: true,
      server,
      tools: [
        {
          name: 'search_rules',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' }, limit: { type: 'integer' } }
          },
          annotations: READ_ONLY
        },
        {
          name: 'start_security_review',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: false, destructiveHint: false }
        }
      ]
    };
  }
  return {
    available: false,
    server,
    tools: [],
    error: 'mcp_discovery_failed:fixture_unavailable'
  };
}

async function verifyDuckDuckGoRag() {
  const query = 'Python programming language official website';
  const server = {
    id: 'duckduckgo',
    title: 'DuckDuckGo Web Search',
    enabled: true,
    autoApproveReadOnly: true,
    ragSearchEnabled: true,
    allowTools: ['search', 'fetch_content']
  };
  const searchTool = {
    name: 'search',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, max_results: { type: 'integer' }, region: { type: 'string' } },
      required: ['query']
    },
    annotations: { ...READ_ONLY, idempotentHint: true, openWorldHint: true }
  };
  const formatted = [
    'Found 3 search results:', '',
    '1. Welcome to Python.org', '   URL: https://www.python.org/', '   Summary: The Python Software Foundation.', '',
    '2. Invalid source', '   URL: javascript:demo', '   Summary: Invalid result.', '',
    '3. Python documentation', '   URL: https://docs.python.org/', '   Summary: Language reference.'
  ].join('\n');
  const calls = [];
  const discoveries = [];
  const run = (servers, result, tool = searchTool) => searchMcpRagHits({
    query,
    agenticConfig: { mcp: { enabled: true, servers } },
    ragConfig: { mcpSearchMaxHits: 2 },
    createManager: () => ({
      async discoverServer(id) {
        discoveries.push(id);
        const server = servers.find(row => row.id === id);
        return { server, available: true, tools: [tool, { ...tool, name: 'fetch_content' }] };
      },
      async callTool(id, tool, args) {
        calls.push({ id, tool, args });
        return result;
      },
      close() {}
    })
  });
  const lookalike = { ...server, id: 'generic_web_search' };
  const structured = await run([server, lookalike], { ok: true, structuredContent: { result: formatted } });
  assert.deepStrictEqual(structured.hits.map(hit => hit.section_path),
    ['https://www.python.org/', 'https://docs.python.org/'], 'DuckDuckGo should provide one RAG source per valid result');
  assert.equal(structured.hits[0].title, 'DuckDuckGo Web Search · Welcome to Python.org');
  assert(structured.hits[0].text.includes('The Python Software Foundation.'), 'the live result snippet should be retained as evidence');
  assert(structured.hits.every(hit => hit.source_uri.startsWith('mcp://duckduckgo/search/') && hit.mcp_tool_name === 'search'));
  assert.deepStrictEqual(discoveries, ['duckduckgo'], 'a generic search label must not authorize another server');
  assert.deepStrictEqual(calls, [{ id: 'duckduckgo', tool: 'search', args: { query, max_results: 2 } }]);

  const plainText = await run([server], { ok: true, content: [{ type: 'text', text: formatted }] });
  assert.deepStrictEqual(plainText.hits, structured.hits, 'text-only MCP responses have the same sources');
  const empty = await run([server], { ok: true, structuredContent: { result: 'No results were found for your search query.' } });
  assert.equal(empty.hits.length, 0, 'provider notices are not evidence');
  calls.length = 0;
  for (const blocked of [
    { ...server, ragSearchEnabled: false },
    { ...server, allowTools: ['fetch_content'] },
    { ...server, autoApproveReadOnly: false }
  ]) {
    assert.equal((await run([blocked], {})).hits.length, 0);
  }
  const writable = { ...searchTool, annotations: { ...searchTool.annotations, readOnlyHint: false } };
  assert.equal((await run([server], {}, writable)).hits.length, 0);
  assert.deepStrictEqual(calls, [], 'automatic web search still requires RAG opt-in, allowlist, and read-only approval');

  const docs = { ...server, id: 'internal_docs', title: 'Internal Docs', allowTools: ['search_docs'] };
  for (const discoveryMode of ['rejected', 'slow']) {
    const combined = await searchMcpRagHits({
      query,
      agenticConfig: { mcp: { enabled: true, servers: [server, docs] } },
      ragConfig: { mcpSearchTimeoutMs: 100 },
      createMcpClient: ({ signal }) => ({
        async discoverServer(id) {
          if (id === docs.id) {
            return { server: docs, available: true, tools: [{ ...searchTool, name: 'search_docs' }] };
          }
          if (discoveryMode === 'slow') {
            await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
          }
          throw new Error('DuckDuckGo discovery unavailable');
        },
        async callTool(id) {
          assert.equal(id, docs.id);
          return textResult({ results: [{ id: 'guide', title: 'Python Guide', content: 'Local evidence.' }] });
        },
        close() {}
      })
    });
    assert.deepStrictEqual(combined.hits.map(hit => hit.mcp_server_id), [docs.id],
      `existing MCP sources must survive ${discoveryMode} DuckDuckGo discovery`);
    assert(combined.trace.errors.includes('mcp_discovery_failed'));
  }
}

async function main() {
  await verifyDuckDuckGoRag();
  const calls = [];
  const discoveries = [];
  const managed = {
    serverStarts: 0,
    scopeCloses: 0,
    connectionCloses: 0,
    started: false,
    discoveryCache: new Map()
  };
  const servers = [
    { id: 'private_airgap_docs', title: 'Private Airgap Docs MCP', enabled: true, autoApproveReadOnly: true },
    { id: 'airgap_llm_sast', title: 'Air-gap LLM Security Review', enabled: true, autoApproveReadOnly: true },
    { id: 'broken_docs', title: 'Broken Docs', enabled: true, autoApproveReadOnly: true },
    { id: 'browser_automation', title: 'Browser Automation', enabled: true, autoApproveReadOnly: true, allowTools: ['browser_navigate'] },
    { id: 'mutating_only', title: 'Mutating Only', enabled: true, autoApproveReadOnly: false }
  ];
  const createMcpClient = () => {
    if (!managed.started) {
      managed.started = true;
      managed.serverStarts += 1;
    }
    const connectionReused = managed.scopeCloses > 0;
    const processTrace = (toolMs = 0) => ({
      connection_reused: connectionReused,
      wait_ms: connectionReused ? 0 : 7,
      discovery_ms: connectionReused ? 0 : 20,
      tool_ms: toolMs,
      restart_count: 0
    });
    const traced = (result, toolMs = 0) => ({ ...result, _mcpProcessTrace: processTrace(toolMs) });
    return {
      async discoverServer(serverId) {
        const target = servers.find((server) => server.id === serverId);
        if (!managed.discoveryCache.has(serverId)) {
          discoveries.push(serverId);
          managed.discoveryCache.set(serverId, discovery(target));
        }
        return traced(managed.discoveryCache.get(serverId));
      },
      async callTool(serverId, toolName, args, callOptions) {
        calls.push({ serverId, toolName, args, callOptions });
        if (serverId === 'private_airgap_docs' && toolName === 'search_docs') {
          return traced({
            ok: true,
            content: [{
              type: 'text',
              text: JSON.stringify({
                results: [{ content: 'content fallback must not hide structured results' }],
                partial: false,
                timed_out: false
              })
            }],
            structuredContent: {
              success: true,
              backend: 'live-ripgrep',
              mode: 'fast',
              query_terms: ['GroupBy', 'grouping', 123, {}, 'x'.repeat(100), '.*'],
              results: [{
                chunk_id: '/languages/csharp:linq#1',
                title: 'C# LINQ GroupBy guidance',
                heading_path: 'LINQ / Grouping',
                content: 'Use GroupBy to partition C# sequences by a stable key.'
              }],
              result_count: 1.9,
              candidate_count: Number.POSITIVE_INFINITY,
              documents_read: false,
              partial: 'true',
              timed_out: true,
              fallback_used: 1,
              recovery_scheduled: 'true',
              routing: {
                selected: [
                  {
                    library_id: 123,
                    scope_id: null,
                    estimated_document_count: 999,
                    path: 'C:\\private\\SECRET_FIXTURE_VALUE\\invalid'
                  },
                  { library_id: 'C:\\private\\SECRET_FIXTURE_VALUE', scope_id: 'drive-path', estimated_document_count: 999 },
                  { library_id: '\\\\private-server\\share\\SECRET_FIXTURE_VALUE', scope_id: 'unc-path', estimated_document_count: 999 },
                  { library_id: '/languages/../SECRET_FIXTURE_VALUE', scope_id: 'traversal', estimated_document_count: 999 },
                  { library_id: '/etc/SECRET_FIXTURE_VALUE', scope_id: 'posix-path', estimated_document_count: 999 },
                  { library_id: '/languages/csharp\u0000', scope_id: 'control', estimated_document_count: 999 },
                  { library_id: '/languages/csharp', scope_id: 'query=SECRET_FIXTURE_VALUE', estimated_document_count: 999 },
                  { library_id: { path: 'C:\\private\\SECRET_FIXTURE_VALUE' }, scope_id: 'object', estimated_document_count: 999 },
                  { library_id: '/languages/csharp', scope_id: 'linq', estimated_document_count: 42.9 },
                  { library_id: '/tools/ripgrep/v1.2', scope_id: 'scope-two', estimated_document_count: 8 },
                  { library_id: '/standards/misra', scope_id: 'third', estimated_document_count: 1000 }
                ],
                considered_postings: 14.9,
                target_count: 3.9,
                warning: 'SECRET_FIXTURE_VALUE',
                root: 'C:\\private\\SECRET_FIXTURE_VALUE'
              },
              timing_ms: {
                route: '1.5',
                ripgrep: -2,
                hydrate: null,
                rank: [],
                total: 7.5,
                path: 'C:\\private\\SECRET_FIXTURE_VALUE'
              },
              query: 'SECRET_FIXTURE_VALUE',
              path: 'C:\\private\\SECRET_FIXTURE_VALUE',
              _meta: { secret: 'SECRET_FIXTURE_VALUE' },
              secret: 'SECRET_FIXTURE_VALUE'
            }
          }, 5);
        }
        if (serverId === 'private_airgap_docs' && toolName === 'list_libraries') {
          return traced(textResult({
            success: true,
            libraries: [
              { id: '/local', name: 'Local operator docs', aliases: ['private docs'] },
              { id: '/standards/misra', name: 'MISRA rulebook', aliases: ['MISRA C'] },
              { id: '/framework/react', name: 'React reference', aliases: ['React'] }
            ]
          }), 3);
        }
        if (serverId === 'private_airgap_docs' && toolName === 'query_docs') {
          return traced(textResult({
            success: true,
            library_id: args.libraryId,
            results: [{
              chunk_id: `${args.libraryId}:rule-21#1`,
              title: `${args.libraryId} strcpy guidance`,
              heading_path: 'Unsafe string copy',
              content: `The ${args.libraryId} guidance requires bounds-aware handling for strcpy-like operations.`
            }]
          }), 5);
        }
        if (serverId === 'airgap_llm_sast' && toolName === 'search_rules') {
          return traced(textResult({
            ok: true,
            rules: [{
              id: 'C.MEM.001',
              title: 'Unsafe memory copy',
              languages: ['c', 'cpp'],
              severity: 'high',
              summary: 'Validate destination capacity before copying untrusted data.',
              cwe: ['CWE-120']
            }]
          }), 4);
        }
        return { ok: false, error: 'unexpected_tool_call' };
      },
      async close() {
        managed.scopeCloses += 1;
      }
    };
  };

  const ragConfig = normalizeRagSettings({
    mcpSearchEnabled: true,
    mcpSearchMaxServers: 4,
    mcpSearchMaxHits: 6,
    mcpSearchMaxLibrariesPerServer: 2,
    mcpSearchTimeoutMs: 5000,
    mcpSearchMaxCharsPerHit: 4000,
    contextMaxCharsTotal: 12000,
    contextDocsMaxChars: 10000,
    finalContextChunkCount: 6
  });

  const compactErrorFirewall = providerTest.compactRagTraceForHeader({
    mcp_search: {
      servers: [{
        error: 'query=SECRET_FIXTURE_VALUE path=C:\\private\\SECRET_FIXTURE_VALUE'
      }],
      errors: [
        'mcp_rag_timeout',
        'private_airgap_docs:mcp_search_docs_failed',
        'query=SECRET_FIXTURE_VALUE',
        'private_airgap_docs:C:\\private\\SECRET_FIXTURE_VALUE'
      ]
    }
  }).mcp_search;
  assert(compactErrorFirewall.servers[0].error === '', 'compact Provider server errors must reject arbitrary query and path text');
  assert.deepStrictEqual(
    compactErrorFirewall.errors,
    ['mcp_rag_timeout', 'private_airgap_docs:mcp_search_docs_failed'],
    'compact Provider trace errors must retain only stable code or stable composite forms'
  );
  assert(!JSON.stringify(compactErrorFirewall).includes('SECRET_FIXTURE_VALUE') && !JSON.stringify(compactErrorFirewall).includes('C:\\private'), 'compact Provider errors must not leak raw query or path text');

  const privateServer = servers.find((server) => server.id === 'private_airgap_docs');
  const sastServer = servers.find((server) => server.id === 'airgap_llm_sast');
  const structuredRecoveries = [];
  const structuredCalls = [];
  const structuredTimeout = await searchMcpRagHits({
    query: 'structured Private Docs timeout',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [privateServer] } },
    privateDocsTimeoutMs: 60,
    legacyRecoveryGraceMs: 20,
    legacyRecoveryProbeMs: 20,
    createMcpClient: () => ({
      async discoverServer() {
        return { available: true, server: privateServer, tools: [discovery(privateServer).tools[0]] };
      },
      async callTool(serverId, toolName, args, callOptions) {
        structuredCalls.push({ serverId, toolName, args, callOptions });
        return textResult({
          results: [{ chunk_id: 'structured-timeout#1', content: 'Partial fast evidence.' }],
          partial: true,
          timed_out: true
        });
      },
      async scheduleServerRecovery(serverId, options) {
        structuredRecoveries.push({ serverId, options });
        return { scheduled: true };
      },
      async close() {}
    })
  });
  assert(structuredTimeout.hits.length === 1, 'structured fast partial timeout should retain returned evidence');
  assert(structuredTimeout.trace.servers[0].airgap.partial === true && structuredTimeout.trace.servers[0].airgap.timed_out === true, 'structured fast timeout should remain server diagnostics');
  assert(structuredRecoveries.length === 0, 'structured fast timeout must not schedule legacy recovery');

  const recoveries = [];
  const timedCalls = [];
  let timeoutWatchdog;
  const timedStartedAt = Date.now();
  let timed;
  try {
    timed = await Promise.race([
      searchMcpRagHits({
        query: 'legacy Private Docs timeout isolation',
        ragConfig: { ...ragConfig, mcpSearchTimeoutMs: 1000 },
        agenticConfig: { mcp: { enabled: true, servers: [privateServer, sastServer] } },
        privateDocsTimeoutMs: 60,
        legacyRecoveryGraceMs: 20,
        legacyRecoveryProbeMs: 20,
        createMcpClient: () => ({
          async discoverServer(serverId) {
            const target = serverId === privateServer.id ? privateServer : sastServer;
            const current = discovery(target);
            return serverId === privateServer.id
              ? { ...current, tools: current.tools.filter((tool) => tool.name !== 'search_docs') }
              : current;
          },
          async callTool(serverId, toolName, args, callOptions) {
            timedCalls.push({ serverId, toolName, args, callOptions });
            if (serverId === privateServer.id && toolName === 'list_libraries') {
              return textResult({ libraries: [{ id: '/local', name: 'Local operator docs', aliases: ['private docs'] }] });
            }
            if (serverId === privateServer.id && toolName === 'query_docs') {
              return new Promise(() => {});
            }
            if (serverId === sastServer.id && toolName === 'search_rules') {
              return textResult({ rules: [{ id: 'C.TIMEOUT.001', content: 'SAST evidence survives.' }] });
            }
            return { ok: false, error: 'unexpected_timeout_fixture_call' };
          },
          async scheduleServerRecovery(serverId, options) {
            recoveries.push({ serverId, options });
            return { scheduled: true };
          },
          async close() {}
        })
      }),
      new Promise((_resolve, reject) => {
        timeoutWatchdog = setTimeout(() => reject(new Error('legacy timeout fixture exceeded its test watchdog')), 350);
      })
    ]);
  } finally {
    clearTimeout(timeoutWatchdog);
  }
  assert(Date.now() - timedStartedAt < 200, 'test seam should bound the stalled Private Docs server');
  assert(timed.hits.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'), 'SAST evidence must survive Private Docs timeout');
  const timedPrivateTrace = timed.trace.servers.find((row) => row.id === 'private_airgap_docs');
  assert(timedPrivateTrace.airgap.timed_out === true, 'Private Docs timeout should be structured');
  assert(timedPrivateTrace.airgap.recovery_scheduled === true, 'legacy timeout should schedule isolated recovery');
  assert(recoveries.length === 1 && recoveries[0].serverId === 'private_airgap_docs', 'only Private Docs should recover');
  assert.deepStrictEqual(recoveries[0].options, { graceMs: 20, probeTimeoutMs: 20, warm: true }, 'legacy recovery should receive the direct bounded timing seams');
  const timedPrivateCalls = timedCalls.filter((row) => row.serverId === 'private_airgap_docs');
  assert.deepStrictEqual(timedPrivateCalls.map((row) => row.toolName), ['list_libraries', 'query_docs'], 'legacy timeout fixture should reach query_docs after listing once');
  assert(timedPrivateCalls.every((row) => row.callOptions.timeoutMs === 60 && row.callOptions.signal === timedPrivateCalls[0].callOptions.signal), 'the whole legacy sequence should share one private deadline and call options');
  assert(!timed.trace.errors.includes('mcp_rag_timeout'), 'local Private Docs timeout must not duplicate the global timeout error');
  assert(structuredCalls[0].callOptions.timeoutMs === 60 && structuredCalls[0].callOptions.signal, 'fast Private Docs should receive the direct bounded call options');

  const unscheduledTimeout = await searchMcpRagHits({
    query: 'legacy Private Docs timeout without recovery scheduling',
    ragConfig: { ...ragConfig, mcpSearchTimeoutMs: 1000 },
    agenticConfig: { mcp: { enabled: true, servers: [privateServer] } },
    privateDocsTimeoutMs: 60,
    legacyRecoveryGraceMs: 20,
    legacyRecoveryProbeMs: 20,
    createMcpClient: () => ({
      async discoverServer() {
        const current = discovery(privateServer);
        return { ...current, tools: current.tools.filter((tool) => tool.name !== 'search_docs') };
      },
      async callTool(_serverId, toolName) {
        if (toolName === 'list_libraries') return textResult({ libraries: [{ id: '/local', name: 'Local operator docs' }] });
        if (toolName === 'query_docs') return new Promise(() => {});
        return { ok: false, error: 'unexpected_unscheduled_timeout_call' };
      },
      async scheduleServerRecovery() {
        return { scheduled: false };
      },
      async close() {}
    })
  });
  const unscheduledAirgap = unscheduledTimeout.trace.servers[0].airgap;
  assert(unscheduledAirgap.timed_out === true && unscheduledAirgap.recovery_scheduled === false, 'legacy timeout must report recovery_scheduled=false when recovery is not scheduled');
  const compactUnscheduledAirgap = providerTest.compactRagTraceForHeader({ mcp_search: unscheduledTimeout.trace }).mcp_search.servers[0].airgap;
  assert(compactUnscheduledAirgap.timed_out === true && compactUnscheduledAirgap.recovery_scheduled === false, 'compact legacy timeout must preserve recovery_scheduled=false');
  const compactScheduledAirgap = providerTest.compactRagTraceForHeader({ mcp_search: timed.trace }).mcp_search.servers.find((row) => row.id === 'private_airgap_docs').airgap;
  assert(compactScheduledAirgap.timed_out === true && compactScheduledAirgap.recovery_scheduled === true, 'compact legacy timeout must preserve recovery_scheduled=true');

  const globalCatchTimeout = await searchMcpRagHits({
    query: 'global timeout outer catch attribution',
    ragConfig: { ...ragConfig, mcpSearchTimeoutMs: 1000 },
    agenticConfig: { mcp: { enabled: true, servers: [sastServer] } },
    createMcpClient: ({ signal }) => ({
      async discoverServer() {
        return new Promise((_resolve, reject) => {
          const rejectOnAbort = () => reject(new Error('fixture_discovery_aborted'));
          if (signal.aborted) rejectOnAbort();
          else signal.addEventListener('abort', rejectOnAbort, { once: true });
        });
      },
      async close() {}
    })
  });

  const lateExternalController = new AbortController();
  const lateExternalState = { globalTimerFiredBeforeExternal: false };
  let lateExternalTimer;
  let lateExternalTimeout;
  try {
    const searchPromise = searchMcpRagHits({
      query: 'global timeout before external cancellation',
      ragConfig: { ...ragConfig, mcpSearchTimeoutMs: 1000 },
      agenticConfig: { mcp: { enabled: true, servers: [sastServer] } },
      signal: lateExternalController.signal,
      createMcpClient: ({ signal }) => ({
        async discoverServer() {
          return discovery(sastServer);
        },
        async callTool() {
          return new Promise((resolve) => {
            lateExternalController.signal.addEventListener('abort', () => {
              lateExternalState.globalTimerFiredBeforeExternal = signal.aborted && signal.reason === 'mcp_rag_timeout';
              resolve(textResult({ rules: [{ id: 'C.GLOBAL.001', content: 'Global timeout attribution.' }] }));
            }, { once: true });
          });
        },
        async close() {}
      })
    });
    lateExternalTimer = setTimeout(() => lateExternalController.abort('fixture_external_abort'), 1050);
    lateExternalTimeout = await searchPromise;
  } finally {
    clearTimeout(lateExternalTimer);
  }
  const globalCatchMarkerCount = globalCatchTimeout.trace.errors.filter((error) => error === 'mcp_rag_timeout').length;
  const lateExternalMarkerCount = lateExternalTimeout.trace.errors.filter((error) => error === 'mcp_rag_timeout').length;
  assert(lateExternalState.globalTimerFiredBeforeExternal === true, 'global timer fixture should fire before the external abort');
  assert(lateExternalMarkerCount === 1, `later external abort must not erase or duplicate global timeout attribution: ${JSON.stringify(lateExternalTimeout.trace.errors)}`);
  assert(globalCatchMarkerCount === 1, `outer catch should finalize one canonical global timeout marker: ${JSON.stringify(globalCatchTimeout.trace.errors)}`);

  const externalFirstController = new AbortController();
  const externalFirstStartedAt = Date.now();
  let externalFirstAbortTimer;
  let externalFirstSettleTimer;
  let externalFirstTimeout;
  try {
    const searchPromise = searchMcpRagHits({
      query: 'external cancellation before global deadline',
      ragConfig: { ...ragConfig, mcpSearchTimeoutMs: 1000 },
      agenticConfig: { mcp: { enabled: true, servers: [sastServer] } },
      signal: externalFirstController.signal,
      createMcpClient: () => ({
        async discoverServer() {
          return discovery(sastServer);
        },
        async callTool() {
          return new Promise((resolve) => {
            externalFirstSettleTimer = setTimeout(() => {
              resolve(textResult({ rules: [{ id: 'C.EXTERNAL.001', content: 'External cancellation attribution.' }] }));
            }, 1100);
          });
        },
        async close() {}
      })
    });
    externalFirstAbortTimer = setTimeout(() => externalFirstController.abort('fixture_external_first_abort'), 20);
    externalFirstTimeout = await searchPromise;
  } finally {
    clearTimeout(externalFirstAbortTimer);
    clearTimeout(externalFirstSettleTimer);
  }
  const externalFirstElapsedMs = Date.now() - externalFirstStartedAt;
  const externalFirstMarkerCount = externalFirstTimeout.trace.errors.filter((error) => error === 'mcp_rag_timeout').length;
  assert(externalFirstElapsedMs >= 1000, `external-first fixture must remain pending beyond the global deadline: ${externalFirstElapsedMs}ms`);
  assert(externalFirstMarkerCount === 0, `external-first cancellation must not be misattributed as a global timeout: ${JSON.stringify(externalFirstTimeout.trace.errors)}`);

  assert(ragConfig.mcpSearchEnabled === true, 'MCP RAG should default to enabled');
  assert(ragConfig.mcpSearchMaxHits === 6, 'MCP RAG max hits should normalize');
  assert(
    serverMayProvideRagData({
      id: 'private_airgap_docs',
      title: 'Private Airgap Docs MCP',
      enabled: true,
      autoApproveReadOnly: true,
      ragSearchEnabled: false
    }) === false,
    'an MCP server explicitly excluded from Chat RAG must stay available only to Agentic tools'
  );

  const searched = await searchMcpRagHits({
    query: 'MISRA strcpy buffer overflow rule',
    ragConfig: { ...ragConfig, privateDocsTimeoutMs: 10 },
    agenticConfig: { mcp: { enabled: true, servers } },
    createMcpClient
  });
  assert(managed.serverStarts === 1, 'first MCP RAG search should start one shared connection manager');
  assert(managed.connectionCloses === 0, 'MCP RAG scope close must not stop shared connections');
  assert(managed.scopeCloses === 1, 'first MCP RAG search should release its request scope');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://private_airgap_docs/search_docs/')), 'Airgap Docs fast search results should become MCP RAG hits');
  assert.deepEqual(searched.hits.find(hit => hit.mcp_server_id === 'private_airgap_docs').retrieval_query_terms,
    ['GroupBy', 'grouping'], 'normalized query terms must be bounded strings, separate from evidence text');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://airgap_llm_sast/search_rules/')), 'SAST rule search results should become MCP RAG hits');
  assert(searched.hits.every((hit) => hit.source_type === 'mcp' && hit.mcp_server_id && hit.mcp_tool_name), 'MCP hits should retain provider provenance');
  const privateCalls = calls.filter((row) => row.serverId === 'private_airgap_docs');
  assert(privateCalls.length === 1, 'new Airgap MCP should receive one tool call');
  assert(privateCalls[0].toolName === 'search_docs', 'search_docs should win capability selection');
  assert(privateCalls[0].args.mode === 'fast', 'Chat should request fast mode');
  assert(privateCalls[0].args.max_results === 6, 'Chat hit budget should be sent as max_results');
  assert(privateCalls[0].callOptions.timeoutMs === 1900 && privateCalls[0].callOptions.signal, 'production fast Private Docs should use the shared 1900ms guard');
  assert(!privateCalls.some((row) => row.toolName === 'list_libraries' || row.toolName === 'query_docs'), 'new package must skip legacy tools');
  assert(calls.some((call) => call.toolName === 'search_rules' && call.args.query.includes('strcpy')), 'SAST search_rules should receive the Chat query');
  assert(!calls.some((call) => call.toolName === 'start_security_review'), 'Chat RAG must never invoke mutating MCP tools');
  assert(!discoveries.includes('browser_automation'), 'unrelated MCP servers should not be started by Chat RAG');
  assert(searched.trace.searched_server_count === 2, 'only supported read-only MCP search servers should count as searched');
  assert(searched.trace.error_count === 1, 'an unavailable MCP server should be isolated in trace');
  const privateTrace = searched.trace.servers.find((row) => row.id === 'private_airgap_docs');
  assert.deepStrictEqual(
    privateTrace.airgap.selected,
    [
      { library_id: '/languages/csharp', scope_id: 'linq' },
      { library_id: '/tools/ripgrep/v1.2', scope_id: 'scope-two' }
    ],
    'full MCP trace should retain only public routed scope IDs'
  );
  assert(privateTrace.airgap.mode === 'fast', 'full MCP trace should identify fast routing');
  assert(privateTrace.airgap.partial === false && privateTrace.airgap.timed_out === true && privateTrace.airgap.fallback_used === false, 'full MCP trace should accept strict booleans only');
  assert(privateTrace.airgap.result_count === 1 && privateTrace.airgap.candidate_count === 0 && privateTrace.airgap.documents_read === 0, 'full MCP trace should integer-normalize only finite nonnegative numeric counts');
  assert(privateTrace.airgap.recovery_scheduled === false, 'full MCP trace should strictly normalize recovery scheduling');
  assert(privateTrace.airgap.considered_postings === 14 && privateTrace.airgap.target_count === 3, 'full MCP trace should preserve exact routed count diagnostics');
  assert(privateTrace.airgap.estimated_document_count === 50, 'full MCP trace should sum the two retained document estimates');
  assert.deepStrictEqual(
    privateTrace.airgap.timing_ms,
    { route: 0, ripgrep: 0, hydrate: 0, rank: 0, total: 7.5 },
    'full MCP trace should retain only finite nonnegative numeric phase timings'
  );
  assert.deepStrictEqual(
    Object.keys(privateTrace.airgap).sort(),
    ['candidate_count', 'considered_postings', 'documents_read', 'estimated_document_count', 'fallback_used', 'mode', 'partial', 'recovery_scheduled', 'result_count', 'selected', 'target_count', 'timed_out', 'timing_ms'].sort(),
    'full MCP trace should expose the exact Airgap diagnostics allowlist'
  );
  assert.deepStrictEqual(Object.keys(privateTrace.airgap.timing_ms).sort(), ['hydrate', 'rank', 'ripgrep', 'route', 'total'], 'full MCP trace should expose only approved timing phases');
  assert(privateTrace.airgap.selected.length === 2 && privateTrace.airgap.selected.every((row) => Object.keys(row).sort().join(',') === 'library_id,scope_id'), 'full MCP trace should expose at most two exact public target rows');
  assert(!JSON.stringify(privateTrace).includes('C:\\private') && !JSON.stringify(privateTrace).includes('private-server') && !JSON.stringify(privateTrace).includes('../') && !JSON.stringify(privateTrace).includes('/etc/') && !JSON.stringify(privateTrace).includes('SECRET_FIXTURE_VALUE'), 'full MCP trace must reject path, traversal, query, and sentinel identifiers');

  const balanced = await searchMcpRagHits({
    query: 'MISRA strcpy buffer overflow rule',
    ragConfig: { ...ragConfig, mcpSearchMaxHits: 2 },
    agenticConfig: { mcp: { enabled: true, servers } },
    createMcpClient
  });
  assert(managed.serverStarts === 1, 'second MCP RAG search should reuse the shared connection manager');
  assert(managed.connectionCloses === 0, 'second MCP RAG search must retain shared connections');
  assert(managed.scopeCloses === 2, 'each MCP RAG search should release only its request scope');
  const warmTrace = balanced.trace.servers.find((row) => row.id === 'private_airgap_docs');
  assert(warmTrace.connection_reused === true, 'second MCP RAG search should report warm connection reuse');
  assert(warmTrace.discovery_ms === 0, 'warm MCP RAG search should not pay discovery time');
  assert(warmTrace.tool_ms >= 0, 'MCP RAG trace should include tool execution time');
  assert(!JSON.stringify(balanced.trace).includes('SECRET_FIXTURE_VALUE'), 'MCP RAG process trace must not expose secrets');
  assert(typeof providerTest.compactRagTraceForHeader === 'function', 'Provider should expose compact RAG trace normalization for smoke coverage');
  const compactTrace = providerTest.compactRagTraceForHeader({
    mcp_search: balanced.trace,
    timings: { mcp_search_ms: balanced.trace.duration_ms }
  });
  const compactWarm = compactTrace.mcp_search.servers.find((row) => row.id === 'private_airgap_docs');
  assert(compactWarm.connection_reused === true && compactWarm.discovery_ms === 0, 'compact Provider trace should preserve warm MCP timing');
  assert.deepStrictEqual(compactWarm.airgap, privateTrace.airgap, 'compact Provider trace should reconstruct the same approved Airgap diagnostics as the full trace');
  assert(!JSON.stringify(compactWarm).includes('C:\\private') && !JSON.stringify(compactWarm).includes('SECRET_FIXTURE_VALUE'), 'compact Provider trace must reconstruct diagnostics without private fields');
  const hostileCompact = providerTest.compactRagTraceForHeader({
    mcp_search: {
      servers: [{
        id: 'private_airgap_docs',
        airgap: {
          mode: 'fast',
          partial: 'true',
          timed_out: true,
          fallback_used: 1,
          recovery_scheduled: true,
          result_count: '9',
          candidate_count: Number.NaN,
          documents_read: false,
          estimated_document_count: 50.9,
          considered_postings: 14.9,
          target_count: 3.9,
          selected: [
             { library_id: 123, scope_id: null },
             { library_id: 'C:\\private\\SECRET_FIXTURE_VALUE', scope_id: 'drive-path' },
             { library_id: '\\\\private-server\\share\\SECRET_FIXTURE_VALUE', scope_id: 'unc-path' },
             { library_id: '/languages/../SECRET_FIXTURE_VALUE', scope_id: 'traversal' },
             { library_id: '/etc/SECRET_FIXTURE_VALUE', scope_id: 'posix-path' },
             { library_id: '/languages/csharp\u0000', scope_id: 'control' },
             { library_id: '/languages/csharp', scope_id: 'query=SECRET_FIXTURE_VALUE' },
             { library_id: { path: 'C:\\private\\SECRET_FIXTURE_VALUE' }, scope_id: 'object' },
             { library_id: '/languages/csharp', scope_id: 'linq' },
             { library_id: '/tools/ripgrep/v1.2', scope_id: 'scope-two' },
             { library_id: '/standards/misra', scope_id: 'third' }
           ],
          timing_ms: { route: '1', ripgrep: -1, hydrate: null, rank: [], total: 7.5, secret: 'SECRET_FIXTURE_VALUE' },
          root: 'C:\\private\\SECRET_FIXTURE_VALUE'
        }
      }]
    }
  }).mcp_search.servers[0].airgap;
  assert.deepStrictEqual(hostileCompact, {
    mode: 'fast',
    partial: false,
    timed_out: true,
    fallback_used: false,
    recovery_scheduled: true,
    result_count: 0,
    candidate_count: 0,
    documents_read: 0,
    estimated_document_count: 50,
    considered_postings: 14,
    target_count: 3,
    selected: [
      { library_id: '/languages/csharp', scope_id: 'linq' },
      { library_id: '/tools/ripgrep/v1.2', scope_id: 'scope-two' }
    ],
    timing_ms: { route: 0, ripgrep: 0, hydrate: 0, rank: 0, total: 7.5 }
  }, 'compact Provider trace should independently enforce the exact strict Airgap allowlist');
  assert(!JSON.stringify(hostileCompact).includes('SECRET_FIXTURE_VALUE') && !JSON.stringify(hostileCompact).includes('C:\\private') && !JSON.stringify(hostileCompact).includes('private-server') && !JSON.stringify(hostileCompact).includes('../') && !JSON.stringify(hostileCompact).includes('/etc/'), 'compact Provider trace should reject path, traversal, query, and sentinel identifiers');
  assert(balanced.hits.some((hit) => hit.mcp_server_id === 'private_airgap_docs'), 'bounded MCP results should retain Airgap evidence');
  assert(balanced.hits.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'), 'bounded MCP results should not let one server starve SAST evidence');

  const legacyCalls = [];
  let legacyRecoveries = 0;
  const legacyServer = servers.find((server) => server.id === 'private_airgap_docs');
  const legacyResult = await searchMcpRagHits({
    query: 'MISRA strcpy buffer overflow rule',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        const current = discovery(legacyServer);
        return { ...current, tools: current.tools.filter((tool) => tool.name !== 'search_docs') };
      },
      async callTool(serverId, toolName, args, callOptions) {
        legacyCalls.push({ serverId, toolName, args, callOptions });
        if (toolName === 'list_libraries') {
          return textResult({
            success: true,
            libraries: [
              { id: '/local', name: 'Local operator docs', aliases: ['private docs'] },
              { id: '/standards/misra', name: 'MISRA rulebook', aliases: ['MISRA C'] }
            ]
          });
        }
        if (toolName === 'query_docs') {
          return textResult({
            success: true,
            library_id: args.libraryId,
            results: [{
              chunk_id: `${args.libraryId}:legacy#1`,
              title: `${args.libraryId} legacy result`,
              content: 'Legacy Airgap result.'
            }]
          });
        }
        return { ok: false, error: 'unexpected_legacy_tool_call' };
      },
      async scheduleServerRecovery() {
        legacyRecoveries += 1;
      },
      async close() {}
    })
  });
  assert.deepStrictEqual(legacyCalls.filter((row) => row.toolName === 'list_libraries').map((row) => row.args), [{}], 'legacy package should list libraries with the unchanged empty arguments');
  assert.deepStrictEqual(
    legacyCalls.filter((row) => row.toolName === 'query_docs').map((row) => row.args),
    [
      { libraryId: '/local', query: 'MISRA strcpy buffer overflow rule', tokens: 3000 },
      { libraryId: '/standards/misra', query: 'MISRA strcpy buffer overflow rule', tokens: 3000 }
    ],
    'legacy package should preserve exact query_docs arguments and token budgeting'
  );
  assert(legacyCalls.every((row) => row.callOptions.timeoutMs === 1900 && row.callOptions.signal === legacyCalls[0].callOptions.signal), 'successful legacy calls should share the 1900ms guard');
  assert(legacyResult.hits.length === 2, 'legacy fallback should return non-empty evidence for both selected libraries');
  assert(legacyResult.hits.every((hit) => hit.source_uri.includes('/query_docs/')), 'legacy hits should preserve query_docs provenance');
  assert(legacyResult.trace.servers[0].airgap.mode === 'legacy', 'legacy trace should identify the fallback mode');
  assert(legacyRecoveries === 0, 'successful legacy search must not schedule server recovery');

  const searchTool = discovery(legacyServer).tools.find((tool) => tool.name === 'search_docs');
  const legacyTools = discovery(legacyServer).tools.filter((tool) => tool.name !== 'search_docs');
  const mutatingSearchTool = { ...searchTool, annotations: { readOnlyHint: false, destructiveHint: false } };
  const duplicateCases = [
    { name: 'read-only then mutating', tools: [searchTool, mutatingSearchTool, ...legacyTools] },
    { name: 'mutating then read-only', tools: [mutatingSearchTool, searchTool, ...legacyTools] },
    { name: 'repeated read-only', tools: [searchTool, { ...searchTool }, ...legacyTools] }
  ];
  for (const duplicateCase of duplicateCases) {
    const duplicateCalls = [];
    const duplicateResult = await searchMcpRagHits({
      query: 'MISRA duplicate capability',
      ragConfig,
      agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
      createMcpClient: () => ({
        async discoverServer() {
          return { available: true, server: legacyServer, tools: duplicateCase.tools };
        },
        async callTool(serverId, toolName, args) {
          duplicateCalls.push({ serverId, toolName, args });
          if (toolName === 'list_libraries') {
            return textResult({ libraries: [{ id: '/standards/misra', name: 'MISRA rulebook', aliases: ['MISRA'] }] });
          }
          if (toolName === 'query_docs') {
            return textResult({ results: [{ chunk_id: 'duplicate-legacy#1', content: 'Safe legacy evidence.' }] });
          }
          return { ok: false, error: 'ambiguous_search_docs_must_not_be_called' };
        },
        async close() {}
      })
    });
    assert(!duplicateCalls.some((row) => row.toolName === 'search_docs'), `${duplicateCase.name} duplicate search_docs must not authorize a fast call`);
    assert.deepStrictEqual(duplicateCalls.map((row) => row.toolName), ['list_libraries', 'query_docs'], `${duplicateCase.name} duplicate search_docs should use the safe legacy fallback`);
    assert(duplicateResult.hits.length === 1 && duplicateResult.hits[0].source_uri.includes('/query_docs/'), `${duplicateCase.name} duplicate search_docs should retain legacy evidence`);
  }

  const ambiguousOnlyCalls = [];
  const ambiguousOnly = await searchMcpRagHits({
    query: 'ambiguous capability without legacy',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        return { available: true, server: legacyServer, tools: [searchTool, { ...searchTool }] };
      },
      async callTool(serverId, toolName, args) {
        ambiguousOnlyCalls.push({ serverId, toolName, args });
        return { ok: false, error: 'ambiguous_capability_called' };
      },
      async close() {}
    })
  });
  assert(ambiguousOnlyCalls.length === 0, 'duplicate search_docs without legacy tools must not be re-authorized by generic capability search');
  assert(ambiguousOnly.hits.length === 0 && ambiguousOnly.trace.servers[0].skipped === 'no_supported_read_only_search_tool', 'duplicate-only capability should be safely skipped');

  const failureCalls = [];
  const fastFailure = await searchMcpRagHits({
    query: 'private query SECRET_FIXTURE_VALUE',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        return { available: true, server: legacyServer, tools: [searchTool] };
      },
      async callTool(serverId, toolName, args) {
        failureCalls.push({ serverId, toolName, args });
        return {
          ok: false,
          error: 'query=private path=C:\\private\\SECRET_FIXTURE_VALUE root=D:\\docs SECRET_FIXTURE_VALUE',
          structuredContent: {
            partial: true,
            timed_out: false,
            candidate_count: -7,
            routing: {
              selected: [{ library_id: '/languages/safe', scope_id: 'failure', estimated_document_count: 2 }],
              root: 'C:\\private\\SECRET_FIXTURE_VALUE'
            },
            timing_ms: { total: 2, secret: 'SECRET_FIXTURE_VALUE' },
            query: 'private query SECRET_FIXTURE_VALUE'
          }
        };
      },
      async close() {}
    })
  });
  assert.deepStrictEqual(failureCalls.map((row) => row.toolName), ['search_docs'], 'failed fast search should still make only one capability call');
  assert(fastFailure.hits.length === 0, 'failed fast search must not create evidence hits');
  assert(fastFailure.trace.servers[0].error === 'mcp_search_docs_failed', 'failed fast search should expose only a stable error code');
  assert.deepStrictEqual(fastFailure.trace.errors, ['private_airgap_docs:mcp_search_docs_failed'], 'global MCP trace errors should expose only stable fast-search failure codes');
  assert(fastFailure.trace.servers[0].airgap.partial === true && fastFailure.trace.servers[0].airgap.selected[0].scope_id === 'failure', 'failed fast search should retain sanitized structured diagnostics');
  const compactFailure = providerTest.compactRagTraceForHeader({ mcp_search: fastFailure.trace });
  assert(compactFailure.mcp_search.servers[0].error === 'mcp_search_docs_failed', 'compact failed-search trace should retain only the stable failure code');
  assert(!JSON.stringify(fastFailure.trace).includes('private query') && !JSON.stringify(fastFailure.trace).includes('C:\\private') && !JSON.stringify(fastFailure.trace).includes('SECRET_FIXTURE_VALUE'), 'full failed-search trace must not retain provider error or diagnostic secrets');
  assert(!JSON.stringify(compactFailure).includes('private query') && !JSON.stringify(compactFailure).includes('C:\\private') && !JSON.stringify(compactFailure).includes('SECRET_FIXTURE_VALUE'), 'compact failed-search trace must not retain provider error or diagnostic secrets');

  const thrownFailure = await searchMcpRagHits({
    query: 'throwing private query SECRET_FIXTURE_VALUE',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        return { available: true, server: legacyServer, tools: [searchTool] };
      },
      async callTool() {
        throw new Error('query=throwing path=C:\\private\\SECRET_FIXTURE_VALUE SECRET_FIXTURE_VALUE');
      },
      async close() {}
    })
  });
  assert(thrownFailure.trace.servers[0].tool === 'search_docs', 'thrown fast search should retain stable tool provenance');
  assert(thrownFailure.trace.servers[0].error === 'mcp_search_docs_failed', 'thrown fast search should expose only the stable failure code');
  assert(thrownFailure.trace.servers[0].airgap.mode === 'fast', 'thrown fast search should retain empty sanitized fast diagnostics');
  assert(!JSON.stringify(thrownFailure.trace).includes('throwing private') && !JSON.stringify(thrownFailure.trace).includes('C:\\private') && !JSON.stringify(thrownFailure.trace).includes('SECRET_FIXTURE_VALUE'), 'thrown fast-search trace must not retain provider error secrets');

  const rawError = 'query=SECRET_FIXTURE_VALUE path=C:\\private\\SECRET_FIXTURE_VALUE unc=\\\\private-server\\share posix=/etc/SECRET_FIXTURE_VALUE traversal=../SECRET_FIXTURE_VALUE';
  const runLegacyError = (stage) => searchMcpRagHits({
    query: 'legacy error SECRET_FIXTURE_VALUE',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        if (stage === 'discovery-unavailable') return { available: false, server: legacyServer, error: rawError };
        if (stage === 'discovery-throw') throw new Error(rawError);
        return { available: true, server: legacyServer, tools: legacyTools };
      },
      async callTool(_serverId, toolName) {
        if (toolName === 'list_libraries') {
          return stage === 'list'
            ? { ok: false, error: rawError }
            : textResult({ libraries: [{ id: '/local', name: 'Local operator docs' }] });
        }
        if (toolName === 'query_docs') return { ok: false, error: rawError };
        return { ok: false, error: rawError };
      },
      async close() {}
    })
  });
  const legacyListError = await runLegacyError('list');
  const legacyQueryError = await runLegacyError('query');
  const discoveryUnavailable = await runLegacyError('discovery-unavailable');
  const discoveryThrown = await runLegacyError('discovery-throw');
  const genericError = await searchMcpRagHits({
    query: 'generic error SECRET_FIXTURE_VALUE',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [sastServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        return discovery(sastServer);
      },
      async callTool() {
        return { ok: false, error: rawError };
      },
      async close() {}
    })
  });
  const managerInitializationError = await searchMcpRagHits({
    query: 'manager error SECRET_FIXTURE_VALUE',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => {
      throw new Error(rawError);
    }
  });
  assert.deepStrictEqual(legacyListError.trace.errors, ['private_airgap_docs:mcp_list_libraries_failed'], 'legacy list failure must use one stable public error code');
  assert.deepStrictEqual(legacyQueryError.trace.errors, ['private_airgap_docs:mcp_query_docs_failed'], 'legacy query failure must use one stable public error code');
  assert.deepStrictEqual(genericError.trace.errors, ['airgap_llm_sast:mcp_search_tool_failed'], 'generic search failure must use one stable public error code');
  assert.deepStrictEqual(discoveryUnavailable.trace.errors, ['private_airgap_docs:mcp_discovery_unavailable'], 'discovery-unavailable failure must use one stable public error code');
  assert.deepStrictEqual(discoveryThrown.trace.errors, ['mcp_discovery_failed'], 'outer discovery failure must use one stable public error code');
  assert.deepStrictEqual(managerInitializationError.trace.errors, ['mcp_process_client_initialization_failed'], 'manager initialization failure must use one stable public error code');
  for (const result of [legacyListError, legacyQueryError, genericError, discoveryUnavailable, discoveryThrown, managerInitializationError]) {
    const fullJson = JSON.stringify(result.trace);
    const compactJson = JSON.stringify(providerTest.compactRagTraceForHeader({ mcp_search: result.trace }));
    for (const sentinel of ['SECRET_FIXTURE_VALUE', 'C:\\private', 'private-server', '/etc/', '../']) {
      assert(!fullJson.includes(sentinel), `full MCP trace must not leak raw error sentinel ${sentinel}`);
      assert(!compactJson.includes(sentinel), `compact MCP trace must not leak raw error sentinel ${sentinel}`);
    }
  }

  const runTrackedFullDiagnostics = async (tracker) => searchMcpRagHits({
    query: 'bounded selected diagnostics',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers: [legacyServer] } },
    createMcpClient: () => ({
      async discoverServer() {
        return { available: true, server: legacyServer, tools: [searchTool] };
      },
      async callTool() {
        return {
          ok: true,
          structuredContent: {
            results: [],
            routing: { selected: tracker.selected },
            timing_ms: {}
          }
        };
      },
      async close() {}
    })
  });
  const invalidTrackedRow = { library_id: 123, scope_id: null, estimated_document_count: 999 };
  const fullAllInvalid = trackedSelected(100000, () => invalidTrackedRow);
  const fullAllInvalidResult = await runTrackedFullDiagnostics(fullAllInvalid);
  assert(fullAllInvalid.rowAccessCount() <= 16, `full sanitizer must inspect at most 16 rows from a hostile all-invalid selection: ${fullAllInvalid.rowAccessCount()}`);
  assert.deepStrictEqual(fullAllInvalidResult.trace.servers[0].airgap.selected, [], 'full sanitizer should return no targets for bounded all-invalid input');

  const fullInvalidThenValid = trackedSelected(100000, (index) => {
    if (index === 4) return { library_id: '/languages/first', scope_id: 'scope-one', estimated_document_count: 5 };
    if (index === 7) return { library_id: '/tools/second', scope_id: 'scope-two', estimated_document_count: 7 };
    if (index === 8) return { library_id: '/standards/third', scope_id: 'must-not-be-read', estimated_document_count: 1000 };
    return invalidTrackedRow;
  });
  const fullInvalidThenValidResult = await runTrackedFullDiagnostics(fullInvalidThenValid);
  assert(fullInvalidThenValid.rowAccessCount() === 8, `full sanitizer should stop immediately after the second valid target: ${fullInvalidThenValid.rowAccessCount()}`);
  assert.deepStrictEqual(fullInvalidThenValidResult.trace.servers[0].airgap.selected, [
    { library_id: '/languages/first', scope_id: 'scope-one' },
    { library_id: '/tools/second', scope_id: 'scope-two' }
  ], 'full sanitizer should preserve the first two valid targets in order');
  assert(fullInvalidThenValidResult.trace.servers[0].airgap.estimated_document_count === 12, 'full sanitizer should sum estimates from exactly the retained targets');

  const compactAllInvalid = trackedSelected(100000, () => invalidTrackedRow);
  const compactAllInvalidResult = providerTest.compactRagTraceForHeader({
    mcp_search: { servers: [{ airgap: { mode: 'fast', selected: compactAllInvalid.selected } }] }
  }).mcp_search.servers[0].airgap;
  assert(compactAllInvalid.rowAccessCount() <= 16, `compact sanitizer must inspect at most 16 rows from a hostile all-invalid selection: ${compactAllInvalid.rowAccessCount()}`);
  assert.deepStrictEqual(compactAllInvalidResult.selected, [], 'compact sanitizer should return no targets for bounded all-invalid input');

  const compactInvalidThenValid = trackedSelected(100000, (index) => {
    if (index === 4) return { library_id: '/languages/first', scope_id: 'scope-one' };
    if (index === 7) return { library_id: '/tools/second', scope_id: 'scope-two' };
    if (index === 8) return { library_id: '/standards/third', scope_id: 'must-not-be-read' };
    return invalidTrackedRow;
  });
  const compactInvalidThenValidResult = providerTest.compactRagTraceForHeader({
    mcp_search: {
      servers: [{
        airgap: {
          mode: 'fast',
          estimated_document_count: 12,
          selected: compactInvalidThenValid.selected
        }
      }]
    }
  }).mcp_search.servers[0].airgap;
  assert(compactInvalidThenValid.rowAccessCount() === 8, `compact sanitizer should stop immediately after the second valid target: ${compactInvalidThenValid.rowAccessCount()}`);
  assert.deepStrictEqual(compactInvalidThenValidResult.selected, [
    { library_id: '/languages/first', scope_id: 'scope-one' },
    { library_id: '/tools/second', scope_id: 'scope-two' }
  ], 'compact sanitizer should preserve the first two valid targets in order');
  assert(compactInvalidThenValidResult.estimated_document_count === 12, 'compact sanitizer should retain the bounded full-trace estimate sum');

  const directContext = buildContextPackage({
    docHits: searched.hits,
    budgets: { contextMaxCharsTotal: 12000, contextDocsMaxChars: 10000 },
    ragConfig: { ...ragConfig, finalContextChunkCount: 6 }
  });
  assert(
    directContext.trace?.included_hits?.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'),
    `context assembler should preserve MCP provenance: ${JSON.stringify(directContext.trace)}`
  );

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-rag-smoke-'));
  const wikiConfig = { semanticSearchEnabled: false, rerankProvider: 'disabled' };
  try {
    initWiki(dataRoot, wikiConfig);
    const result = await buildRagResult({
      dataRoot,
      queryForRetrieval: 'MISRA strcpy buffer overflow rule',
      safeDocTopK: 6,
      ragConfig,
      wikiConfig,
      externalDocHits: searched.hits,
      mcpSearchTrace: searched.trace,
      messages: [{ role: 'user', content: 'MISRA strcpy buffer overflow rule' }],
      budgets: { contextMaxCharsTotal: 12000, contextDocsMaxChars: 10000 }
    });
    assert(result.ragTrace?.mcp_search?.retrieved_count === searched.hits.length, 'RAG trace should preserve MCP retrieval diagnostics');
    assert(
      Object.prototype.hasOwnProperty.call(result.ragTrace?.timings || {}, 'search_graph_ms'),
      'RAG trace should expose graph search time separately'
    );
    assert(result.ragTrace?.included_hits?.some((hit) => hit.source_type === 'mcp'), 'MCP hits should enter the standard citation trace');
    assert(
      result.ragTrace?.included_hits?.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'),
      `citation trace should identify the MCP server: ${JSON.stringify({ included: result.ragTrace?.included_hits || [], retrieved: result.retrievedDocHits, omitted: result.ragTrace?.omitted_hits || [] })}`
    );
    assert(result.messages.some((message) => String(message.content || '').includes('mcp://')), 'MCP evidence should use the standard RAG context message');
    assert(result.messages.some((message) => String(message.content || '').includes('[D1]')), 'MCP evidence should receive standard D citations');

    const parallelPayload = {
      dataRoot,
      queryForRetrieval: 'parallel retrieval smoke',
      safeDocTopK: 6,
      ragConfig,
      wikiConfig,
      messages: [{ role: 'user', content: 'parallel retrieval smoke' }],
      budgets: { contextMaxCharsTotal: 12000, contextDocsMaxChars: 10000 }
    };
    const parallelStartedAt = Date.now();
    const parallelResult = await buildRagResult(parallelPayload, {
      searchWikiDocs: async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return {
          hits: [],
          debug: {
            candidateLimit: 0,
            candidateCounts: {},
            timings: { total_ms: 180, graph_ms: 7 }
          }
        };
      },
      externalPayloadPromise: new Promise((resolve) => {
        setTimeout(() => resolve({
          ...parallelPayload,
          externalDocHits: [searched.hits[0]],
          mcpSearchTrace: { duration_ms: 180, retrieved_count: 1, servers: [] }
        }), 180);
      })
    });
    const parallelElapsedMs = Date.now() - parallelStartedAt;
    assert(parallelResult.ragTrace?.mcp_search?.retrieved_count === 1, 'parallel RAG should await and merge MCP evidence');
    assert(parallelResult.ragTrace?.timings?.search_graph_ms === 7, 'parallel RAG should preserve Wiki graph timing');
    assert(
      parallelElapsedMs < 310,
      `Wiki and MCP retrieval should overlap instead of adding their latency: ${parallelElapsedMs}ms`
    );

    const delayedFastClient = () => {
      const client = createMcpClient();
      return {
        ...client,
        async callTool(serverId, toolName, args, callOptions) {
          await new Promise((resolve) => setTimeout(resolve, 180));
          return client.callTool(serverId, toolName, args, callOptions);
        }
      };
    };
    const delayedWikiSearch = async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
      return {
        hits: [],
        debug: {
          candidateLimit: 0,
          candidateCounts: {},
          timings: { total_ms: 180, graph_ms: 7 }
        }
      };
    };
    const desktopParallelPayload = {
      ...parallelPayload,
      agenticConfig: { mcp: { enabled: true, servers: [privateServer] } }
    };
    const desktopStartedAt = Date.now();
    const desktopResult = await ipcTest.runRagWorkerForPrepare(desktopParallelPayload, null, {
      createMcpClient: delayedFastClient,
      searchWikiDocs: delayedWikiSearch
    });
    const desktopElapsedMs = Date.now() - desktopStartedAt;
    assert(desktopElapsedMs < 310, `Desktop Wiki and MCP should overlap: ${desktopElapsedMs}ms`);
    assert(desktopResult.ragTrace?.mcp_search?.retrieved_count === 1, 'Desktop parallel path must merge MCP evidence');
    assert(desktopResult.ragTrace?.timings?.search_graph_ms === 7, 'Desktop parallel path must preserve Wiki timings');
  } finally {
    closeAppDb(dataRoot, wikiConfig);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }

  const disabled = await searchMcpRagHits({
    query: 'anything',
    ragConfig: { mcpSearchEnabled: false },
    agenticConfig: { mcp: { enabled: true, servers } },
    createManager: () => {
      throw new Error('disabled MCP RAG must not create a manager');
    }
  });
  assert(disabled.hits.length === 0 && disabled.trace.skip_reason === 'mcp_rag_disabled', 'MCP RAG opt-out should preserve Wiki-only behavior');

  const unavailable = await searchMcpRagHits({
    query: 'anything',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers } }
  });
  assert(unavailable.hits.length === 0, 'missing MCP process host should preserve Wiki-only search');
  assert(unavailable.trace.errors.includes('mcp_process_client_unavailable'), 'missing MCP process host should be visible in the MCP trace');

  console.log(JSON.stringify({ ok: true, hits: searched.hits.length, calls: calls.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
