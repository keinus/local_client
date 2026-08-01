const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeRagSettings } = require('../src/ragOptions');
const { searchMcpRagHits } = require('../src/mcpRagSearch');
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
    return {
      async discoverServer(serverId) {
        const target = servers.find((server) => server.id === serverId);
        if (!managed.discoveryCache.has(serverId)) {
          discoveries.push(serverId);
          managed.discoveryCache.set(serverId, discovery(target));
        }
        return managed.discoveryCache.get(serverId);
      },
      async callTool(serverId, toolName, args) {
        calls.push({ serverId, toolName, args });
        if (serverId === 'private_airgap_docs' && toolName === 'list_libraries') {
          return textResult({
            success: true,
            libraries: [
              { id: '/local', name: 'Local operator docs', aliases: ['private docs'] },
              { id: '/standards/misra', name: 'MISRA rulebook', aliases: ['MISRA C'] },
              { id: '/framework/react', name: 'React reference', aliases: ['React'] }
            ]
          });
        }
        if (serverId === 'private_airgap_docs' && toolName === 'query_docs') {
          return textResult({
            success: true,
            library_id: args.libraryId,
            results: [{
              chunk_id: `${args.libraryId}:rule-21#1`,
              title: `${args.libraryId} strcpy guidance`,
              heading_path: 'Unsafe string copy',
              content: `The ${args.libraryId} guidance requires bounds-aware handling for strcpy-like operations.`
            }]
          });
        }
        if (serverId === 'airgap_llm_sast' && toolName === 'search_rules') {
          return textResult({
            ok: true,
            rules: [{
              id: 'C.MEM.001',
              title: 'Unsafe memory copy',
              languages: ['c', 'cpp'],
              severity: 'high',
              summary: 'Validate destination capacity before copying untrusted data.',
              cwe: ['CWE-120']
            }]
          });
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

  const searched = await searchMcpRagHits({
    query: 'MISRA strcpy buffer overflow rule',
    ragConfig,
    agenticConfig: { mcp: { enabled: true, servers } },
    createMcpClient
  });
  assert(managed.serverStarts === 1, 'first MCP RAG search should start one shared connection manager');
  assert(managed.connectionCloses === 0, 'MCP RAG scope close must not stop shared connections');
  assert(managed.scopeCloses === 1, 'first MCP RAG search should release its request scope');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://private_airgap_docs/query_docs/')), 'Airgap Docs query results should become MCP RAG hits');
  assert(searched.hits.some((hit) => hit.source_uri.startsWith('mcp://airgap_llm_sast/search_rules/')), 'SAST rule search results should become MCP RAG hits');
  assert(searched.hits.every((hit) => hit.source_type === 'mcp' && hit.mcp_server_id && hit.mcp_tool_name), 'MCP hits should retain provider provenance');
  assert(calls.some((call) => call.toolName === 'query_docs' && call.args.libraryId === '/local'), 'Airgap local library should be queried');
  assert(calls.some((call) => call.toolName === 'query_docs' && call.args.libraryId === '/standards/misra'), 'Airgap query should route to the matching MISRA library');
  assert(calls.some((call) => call.toolName === 'search_rules' && call.args.query.includes('strcpy')), 'SAST search_rules should receive the Chat query');
  assert(!calls.some((call) => call.toolName === 'start_security_review'), 'Chat RAG must never invoke mutating MCP tools');
  assert(!discoveries.includes('browser_automation'), 'unrelated MCP servers should not be started by Chat RAG');
  assert(searched.trace.searched_server_count === 2, 'only supported read-only MCP search servers should count as searched');
  assert(searched.trace.error_count === 1, 'an unavailable MCP server should be isolated in trace');

  const balanced = await searchMcpRagHits({
    query: 'MISRA strcpy buffer overflow rule',
    ragConfig: { ...ragConfig, mcpSearchMaxHits: 2 },
    agenticConfig: { mcp: { enabled: true, servers } },
    createMcpClient
  });
  assert(managed.serverStarts === 1, 'second MCP RAG search should reuse the shared connection manager');
  assert(managed.connectionCloses === 0, 'second MCP RAG search must retain shared connections');
  assert(managed.scopeCloses === 2, 'each MCP RAG search should release only its request scope');
  assert(balanced.hits.some((hit) => hit.mcp_server_id === 'private_airgap_docs'), 'bounded MCP results should retain Airgap evidence');
  assert(balanced.hits.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'), 'bounded MCP results should not let one server starve SAST evidence');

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
    assert(result.ragTrace?.included_hits?.some((hit) => hit.source_type === 'mcp'), 'MCP hits should enter the standard citation trace');
    assert(
      result.ragTrace?.included_hits?.some((hit) => hit.mcp_server_id === 'airgap_llm_sast'),
      `citation trace should identify the MCP server: ${JSON.stringify({ included: result.ragTrace?.included_hits || [], retrieved: result.retrievedDocHits, omitted: result.ragTrace?.omitted_hits || [] })}`
    );
    assert(result.messages.some((message) => String(message.content || '').includes('mcp://')), 'MCP evidence should use the standard RAG context message');
    assert(result.messages.some((message) => String(message.content || '').includes('[D1]')), 'MCP evidence should receive standard D citations');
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
