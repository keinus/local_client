const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { defaultConfig } = require('../src/config');
const wiki = require('../src/wikiStore');
const db = require('../src/wikiSearchStore');
const host = require('../src/embeddingHost');
const projection = require('../src/wikiSearchProjectionHost');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { rerankWikiEvidence } = require('../src/wikiEvidenceRanking');
const { prepareRag } = require('../src/ragPreparationService');

async function run() {
  const tmp = fs.realpathSync(os.tmpdir());
  const dataRoot = fs.mkdtempSync(path.join(tmp, 'pa-rag-sqlite-'));
  const cfg = defaultConfig();
  cfg.wiki.searchSyncMode = 'manual';
  cfg.wiki.queryEmbeddingCacheEnabled = false;
  try {
    assert.equal(cfg.rag.mcpSearchEnabled, true);
    cfg.rag.mcpSearchEnabled = false;
    const mcp = require('../src/mcpProcessHost').createMcpProcessHost({
      startProcess: () => assert.fail('local RAG must not start MCP')
    });
    await mcp.configure({ mcp: { enabled: false, servers: [{ id: 'local', enabled: false }] } }, { deferStart: true });
    const admin = mcp.createClient({ purpose: 'admin_status' });
    const status = await admin.status();
    assert.equal(status.enabled, false);
    assert.equal(status.servers[0].state, 'disabled');
    assert.equal(mcp.getStatus().processRunning, false);
    await admin.close();
    await mcp.close();
    const first = { title: '정책', matched_chunks: [{ text: '휴가 정책은 인사팀에서 관리합니다.' }] };
    const dated = { title: '시행일', matched_chunks: [{ text: '휴가 정책은 2025년 시행됩니다.' }] };
    assert.equal(rerankWikiEvidence('휴가 정책은 언제 시행되나요?', [first, dated])[0].title, dated.title, 'date evidence');
    assert.equal(rerankWikiEvidence('AB-123 정책', [first, dated])[0], first);
    host.installEmbeddingHost();
    projection.installWikiSearchProjectionHost();
    wiki.initWiki(dataRoot, cfg);
    const doc = wiki.createWikiDoc(dataRoot, {
      title: '한영 휴가 안내', path: 'wiki/leave.md',
      bodyMarkdown: '# 한영 휴가 안내\n\n연차 신청은 인사 포털에서 접수합니다. Request leave through the HR portal.'
    }, cfg);
    const warm = await host.prewarmEmbeddingHost(cfg.wiki);
    assert(warm.warmed);
    const result = await projection.runWikiSearchProjectionProcess(dataRoot, { mode: 'drain', limit: 100 }, cfg, { keepAlive: true });
    assert(result.ok && result.remaining === 0, JSON.stringify(result.errors));
    const state = projection.getWikiSearchProjectionHostStatus();
    assert.equal(state.pid, process.pid);
    assert(state.threadId > 0 && state.threadId === host.getEmbeddingHostLifecycleState().threadId);
    const diag = await db.getWikiSearchDiagnostics(dataRoot, cfg);
    assert(diag.ready && diag.tables.vectors >= 1);
    assert(fs.existsSync(path.join(dataRoot, 'wiki_search.sqlite')));
    assert(!fs.existsSync(path.join(dataRoot, 'lancedb')));
    for (const query of ['연차 신청 방법을 알려줘', 'How do I request leave?']) {
      const start = performance.now();
      const rag = await prepareRag({
        dataRoot, queryForRetrieval: query, safeDocTopK: 5, wikiConfig: cfg.wiki,
        ragConfig: cfg.rag, messages: [{ role: 'user', content: query }]
      });
      const elapsed = performance.now() - start;
      assert(!rag.error && !rag.ragTrace.retrieval_partial);
      assert(rag.docHits.some(hit => hit.source_uri === 'wiki:' + doc.path));
      assert(elapsed <= 1000, 'RAG exceeded 1 second');
    }
    console.log(JSON.stringify({ ok: true, threadId: state.threadId, model: cfg.wiki.embeddingModel, tables: diag.tables }));
  } finally {
    await projection.closeWikiSearchProjectionHost();
    await host.closeEmbeddingHost();
    await db.closeWikiSearchDbs();
    closeAllAppDbs();
    assert(path.dirname(dataRoot) === tmp && path.basename(dataRoot).startsWith('pa-rag-sqlite-'));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}
run().catch(err => { console.error('SMOKE FAIL:', err); process.exitCode = 1; });
