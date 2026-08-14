const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeRagSettings } = require('../src/ragOptions');
const { searchMcpRagHits, serverMayProvideRagData } = require('../src/mcpRagSearch');
const { __test: providerTest } = require('../src/providerServer');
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

async function main() {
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
              results: [{
                chunk_id: '/languages/csharp:linq#1',
                title: 'C# LINQ GroupBy guidance',
                heading_path: 'LINQ / Grouping',
                content: 'Use GroupBy to partition C# sequences by a stable key.'
              }],
              result_count: 1,
              candidate_count: 7,
              documents_read: 3,
              partial: true,
              timed_out: true,
              fallback_used: false,
              routing: {
                selected: [{
                  library_id: '/languages/csharp',
                  scope_id: 'linq',
                  estimated_document_count: 42,
                  path: 'C:\\private\\SECRET_FIXTURE_VALUE\\linq'
                }],
                considered_postings: 4,
                target_count: 1,
                warning: 'SECRET_FIXTURE_VALUE',
                root: 'C:\\private\\SECRET_FIXTURE_VALUE'
              },
              timing_ms: {
                route: 1.5,
                ripgrep: 2,
                hydrate: 3.25,
                rank: 0.75,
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
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers } },
    createMcpClient
  });
  assert(managed.serverStarts === 1, 'first MCP RAG search should start one shared connection manager');
  assert(managed.connectionCloses === 0, 'MCP RAG scope close must not stop shared connections');
  assert(managed.scopeCloses === 1, 'first MCP RAG search should release its request scope');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://private_airgap_docs/search_docs/')), 'Airgap Docs fast search results should become MCP RAG hits');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://airgap_llm_sast/search_rules/')), 'SAST rule search results should become MCP RAG hits');
  assert(searched.hits.every((hit) => hit.source_type === 'mcp' && hit.mcp_server_id && hit.mcp_tool_name), 'MCP hits should retain provider provenance');
  const privateCalls = calls.filter((row) => row.serverId === 'private_airgap_docs');
  assert(privateCalls.length === 1, 'new Airgap MCP should receive one tool call');
  assert(privateCalls[0].toolName === 'search_docs', 'search_docs should win capability selection');
  assert(privateCalls[0].args.mode === 'fast', 'Chat should request fast mode');
  assert(privateCalls[0].args.max_results === 6, 'Chat hit budget should be sent as max_results');
  assert.deepStrictEqual(privateCalls[0].callOptions, {}, 'Task 2 should preserve the call options seam without adding a timeout guard');
  assert(!privateCalls.some((row) => row.toolName === 'list_libraries' || row.toolName === 'query_docs'), 'new package must skip legacy tools');
  assert(calls.some((call) => call.toolName === 'search_rules' && call.args.query.includes('strcpy')), 'SAST search_rules should receive the Chat query');
  assert(!calls.some((call) => call.toolName === 'start_security_review'), 'Chat RAG must never invoke mutating MCP tools');
  assert(!discoveries.includes('browser_automation'), 'unrelated MCP servers should not be started by Chat RAG');
  assert(searched.trace.searched_server_count === 2, 'only supported read-only MCP search servers should count as searched');
  assert(searched.trace.error_count === 1, 'an unavailable MCP server should be isolated in trace');
  const privateTrace = searched.trace.servers.find((row) => row.id === 'private_airgap_docs');
  assert.deepStrictEqual(
    privateTrace.airgap.selected,
    [{ library_id: '/languages/csharp', scope_id: 'linq' }],
    'full MCP trace should retain only public routed scope IDs'
  );
  assert(privateTrace.airgap.mode === 'fast', 'full MCP trace should identify fast routing');
  assert(privateTrace.airgap.partial === true && privateTrace.airgap.timed_out === true, 'full MCP trace should retain structured partial timeout state');
  assert(privateTrace.airgap.candidate_count === 7, 'full MCP trace should retain candidate count');
  assert(privateTrace.airgap.estimated_document_count === 42, 'full MCP trace should sum selected document estimates');
  assert.deepStrictEqual(
    privateTrace.airgap.timing_ms,
    { route: 1.5, ripgrep: 2, hydrate: 3.25, rank: 0.75, total: 7.5 },
    'full MCP trace should retain allowlisted phase timings'
  );
  assert(!JSON.stringify(privateTrace).includes('C:\\private') && !JSON.stringify(privateTrace).includes('SECRET_FIXTURE_VALUE'), 'full MCP trace must reconstruct diagnostics without private fields');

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
  assert.deepStrictEqual(compactWarm.airgap.selected, [{ library_id: '/languages/csharp', scope_id: 'linq' }], 'compact Provider trace should retain public routed scope IDs');
  assert(compactWarm.airgap.partial === true && compactWarm.airgap.timed_out === true, 'compact Provider trace should retain structured partial timeout state');
  assert(compactWarm.airgap.candidate_count === 7 && compactWarm.airgap.estimated_document_count === 42, 'compact Provider trace should retain safe search counts');
  assert.deepStrictEqual(compactWarm.airgap.timing_ms, { route: 1.5, ripgrep: 2, hydrate: 3.25, rank: 0.75, total: 7.5 }, 'compact Provider trace should retain allowlisted phase timings');
  assert(!JSON.stringify(compactWarm).includes('C:\\private') && !JSON.stringify(compactWarm).includes('SECRET_FIXTURE_VALUE'), 'compact Provider trace must reconstruct diagnostics without private fields');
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
  assert(legacyCalls.some((row) => row.toolName === 'list_libraries'), 'legacy package should list libraries');
  assert(legacyCalls.some((row) => row.toolName === 'query_docs' && row.args.libraryId === '/local'), 'legacy package should query the local library');
  assert(legacyCalls.some((row) => row.toolName === 'query_docs' && row.args.libraryId === '/standards/misra'), 'legacy package should query the matching MISRA library');
  assert(legacyCalls.every((row) => Object.keys(row.callOptions || {}).length === 0), 'legacy calls should preserve the empty call options seam');
  assert(legacyResult.hits.every((hit) => hit.source_uri.includes('/query_docs/')), 'legacy hits should preserve query_docs provenance');
  assert(legacyResult.trace.servers[0].airgap.mode === 'legacy', 'legacy trace should identify the fallback mode');
  assert(legacyRecoveries === 0, 'successful legacy search must not schedule server recovery');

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
