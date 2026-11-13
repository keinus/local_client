const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { startChatTestServer } = require('./chat-test-server');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex } = require('../src/wikiStore');
const { createAgenticSessionStore } = require('../src/agentic/sessionStore');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const { postAgenticSse } = require('./agentic-smoke-http');
const { startCodexResponseServer } = require('./fixtures/codex-responses');
const { shutdownCodexRuns } = require('../src/agentic/codexRunService');

function startProvider({ upstream, dataRoot, wikiConfig, agenticConfig }) {
  const providerKey = 'provider-smoke-key';
  const provider = startChatTestServer({
    host: '127.0.0.1',
    port: 0,
    providerKey,
    dataRoot,
    onLog: () => {},
    getRuntimeState: () => ({
      upstreamToken: '',
      appliedConfig: {
        provider: {
          requestBodyMaxBytes: 1024 * 1024,
          upstreamTimeoutMs: 5000,
          rateLimitRpm: 0
        },
        upstream: {
          baseUrl: upstream.baseUrl,
          model: 'configured-model-should-not-win'
        },
        rag: {
          enabledDefault: false
        },
        wiki: wikiConfig,
        agentic: agenticConfig
      }
    })
  });
  return { provider, providerKey };
}


async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-rag-'));
  const workspaceRoot = path.join(dataRoot, 'workspace');
  fs.mkdirSync(workspaceRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const wikiConfig = { searchSyncMode: 'manual', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' };
  initWiki(dataRoot, { wiki: wikiConfig });
  createWikiDoc(dataRoot, { layer: 'wiki', type: 'concept', path: 'wiki/concepts/codex-evidence.md', title: 'Codex RAG Evidence',
    summary: 'Codex RAG evidence reference.', bodyMarkdown: '# Codex RAG Evidence\n\nUnique Evidence Body CODEx_RAG_7491', tags: ['codex'] }, { wiki: wikiConfig });
  const tailMarker = 'LONG_TAIL_RAG_MARKER_6b4d9f1c';
  createWikiDoc(dataRoot, { layer: 'wiki', type: 'concept', path: 'wiki/concepts/long-evidence.md', title: 'Long Evidence', summary: 'Long source',
    bodyMarkdown: '# Long Evidence\n' + 'front matter '.repeat(1400) + '\n' + tailMarker, tags: ['rag'] }, { wiki: wikiConfig });
  assert((await rebuildWikiSearchIndex(dataRoot, {}, { wiki: wikiConfig })).ok);
  const upstream = await startCodexResponseServer();
  const agenticConfig: any = { rag: { enabled: true } };
  const { provider, providerKey } = startProvider({ upstream, dataRoot, wikiConfig, agenticConfig });
  await once(provider, 'listening');
  const request = (prompt, threadId) => postAgenticSse('http://127.0.0.1:' + provider.address().port + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + providerKey },
    body: JSON.stringify({ model: 'oss-test', messages: [{ role: 'user', content: prompt }], stream: false,
      metadata: { rag: { enabled: true }, agentic: { enabled: true, workspace_id: workspace.id }, thread_id: threadId } })
  });
  try {
    const first = await request('Find Codex RAG Evidence CODEx_RAG_7491', 'rag-first');
    assert.equal(first.status, 200);
    assert(first.doneSeen && first.finalText.includes('Codex fixture answer'), first.raw);
    const input = JSON.stringify(upstream.requests[0].body.input);
    assert(input.includes('Unique Evidence Body CODEx_RAG_7491'), input);
    assert(input.includes('source_uri') && input.includes('Codex RAG Evidence'), 'RAG must retain source identity');
    const runs = createAgenticSessionStore(dataRoot).listRuns('rag-first', 1, { includeEvents: true });
    assert.equal(runs[0].events.filter((event) => event.type === 'rag_search_result').length, 1);
    const tail = await request(tailMarker, 'rag-tail');
    assert(tail.doneSeen);
    const tailInput = JSON.stringify(upstream.requests.at(-1).body.input);
    assert(tailInput.includes('reference_data') && tailInput.includes('long-evidence'), tailInput);
    agenticConfig.rag.enabled = false;
    const disabled = await request('Find Codex RAG Evidence', 'rag-disabled');
    assert(disabled.doneSeen);
    assert(!JSON.stringify(upstream.requests.at(-1).body.input).includes('reference_data'));
  } finally {
    await shutdownCodexRuns();
    provider.closeAllConnections?.();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await upstream.close();
    await require('../src/wikiSearchStore').closeWikiSearchDbs(dataRoot).catch(() => {});
    require('../src/sqliteDb').closeAllAppDbs();
    await fs.promises.rm(dataRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log('PASS: HTTP Agentic uses native Codex with existing Wiki retrieval, source identity, long-document matches and RAG disable');
}
void main().catch((error) => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
