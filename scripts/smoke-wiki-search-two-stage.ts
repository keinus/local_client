/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  rebuildWikiSearchIndex,
  retrySearchIndexQueue,
  searchWikiDocs,
  wikiStats
} = require('../src/wikiStore');
const { getAppDb, closeAllAppDbs } = require('../src/sqliteDb');
const { readSearchIndexQueueBatch } = require('../src/wiki/searchQueue');
const {
  getWikiSearchDiagnostics,
  readWikiEmbeddingCache,
  closeWikiSearchDbs
} = require('../src/wikiSearchStore');
const {
  setLocalEmbeddingRunner,
  clearLocalEmbeddingRunner,
  buildWikiVectorChunks,
  getEmbeddingBatchRuntimeStatus,
  closeLocalEmbeddingRuntimes
} = require('../src/wikiVectorStore');
const { assert, tempDataRoot, smokeEmbeddingVector } = require('./wiki-smoke-utils');

function bundledE5Root() {
  const root = path.join(process.cwd(), 'resources', 'models', 'transformers');
  const tokenizerPath = path.join(root, 'exp-models', 'dragonkue-KoEn-E5-Tiny-ONNX', 'tokenizer.json');
  assert(fs.existsSync(tokenizerPath), `bundled E5 tokenizer missing: ${tokenizerPath}`);
  return root;
}

function twoStageConfig() {
  return {
    wiki: {
      databaseFile: 'wiki.sqlite',
      databaseMode: 'file',
      searchSyncMode: 'manual',
      semanticSearchEnabled: true,
      annEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX',
      embeddingDimensions: 384,
      embeddingDevice: 'cpu',
      embeddingDtype: 'q8',
      embeddingBatchMode: 'auto',
      embeddingBatchSize: 8,
      embeddingMaxBatchSize: 8,
      embeddingMaxBatchTokens: 4096,
      embeddingCacheEnabled: true,
      embeddingCacheMaxEntries: 1000,
      embeddingChunkPolicyVersion: 2,
      searchLexicalFirst: true,
      searchProjectionPipelineDepth: 2,
      embeddingTimeoutMs: 10000
    }
  };
}

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = bundledE5Root();
  const dataRoot = tempDataRoot('wiki-search-two-stage');
  const config = twoStageConfig();
  const embeddingRequests = [];
  setLocalEmbeddingRunner(async (texts) => {
    embeddingRequests.push(texts.slice());
    if (texts.length > 4) throw new Error('out of memory: smoke adaptive batch pressure');
    await new Promise((resolve) => setImmediate(resolve));
    return texts.map((text) => smokeEmbeddingVector(text, 384));
  });

  try {
    initWiki(dataRoot, config);
    const docs = [];
    for (let index = 0; index < 12; index += 1) {
      docs.push(createWikiDoc(dataRoot, {
        layer: 'wiki',
        type: 'concept',
        path: `wiki/concepts/two-stage-${index + 1}.md`,
        title: `Two Stage Search ${index + 1}`,
        summary: `lexical-first fixture ${index + 1}`,
        bodyMarkdown: `# Two Stage Search ${index + 1}\n\nlexical-first-visible-${index + 1} bounded pipeline embedding cache fixture`,
        tags: ['two-stage', 'search']
      }, config));
    }
    const chunkFixture = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/fast-token-chunking.md',
      title: 'Fast Token Chunking',
      summary: 'adaptive token budget and estimated overlap fixture',
      bodyMarkdown: Array.from({ length: 140 }, (_, index) => [
        `## 청킹 구간 ${index + 1}`,
        '',
        `빠른 토큰 청킹은 문단 경계를 보존하면서 반복 검증을 줄입니다 ${index + 1}.`
      ].join('\n')).join('\n\n'),
      tags: ['two-stage', 'chunking']
    }, config);
    docs.push(chunkFixture);

    let chunkMetrics: any = null;
    const verifiedChunks = await buildWikiVectorChunks(chunkFixture, config.wiki, {
      onMetrics: (metrics) => { chunkMetrics = metrics; }
    });
    assert(verifiedChunks.length > 1, `long fixture should create multiple chunks: ${verifiedChunks.length}`);
    assert(verifiedChunks[0].start_offset === 0, 'fast chunking should start at source offset zero');
    assert(verifiedChunks[verifiedChunks.length - 1].end_offset === chunkFixture.body_markdown.length,
      'fast chunking should cover the complete source body');
    assert(chunkMetrics?.overlapMode === 'estimated', `overlap should avoid tokenizer search: ${JSON.stringify(chunkMetrics)}`);
    assert(Number(chunkMetrics?.budgetChecks || 0) <= verifiedChunks.length * 2 + Number(chunkMetrics?.fallbackSearches || 0) * 16,
      `normal chunk fitting should use at most two checks before fallback: ${JSON.stringify(chunkMetrics)}`);
    const { AutoTokenizer } = require('@huggingface/transformers');
    const tokenizer = await AutoTokenizer.from_pretrained('exp-models/dragonkue-KoEn-E5-Tiny-ONNX');
    const tokenCount = async (text, addSpecialTokens) => {
      const encoded = await tokenizer(String(text || ''), {
        add_special_tokens: addSpecialTokens === true,
        padding: false,
        truncation: false,
        return_tensor: false
      });
      const ids = encoded?.input_ids || [];
      return Array.isArray(ids[0]) ? ids[0].length : ids.length;
    };
    for (let index = 0; index < verifiedChunks.length; index += 1) {
      const chunk = verifiedChunks[index];
      assert(await tokenCount(`passage: ${chunk.text}`, true) <= 512,
        `verified passage exceeds E5 input budget at chunk ${index}`);
      if (index === 0) continue;
      const previous = verifiedChunks[index - 1];
      assert(chunk.start_offset > previous.start_offset && chunk.end_offset > previous.end_offset,
        `fast chunk offsets must make forward progress at chunk ${index}`);
      assert(chunk.start_offset <= previous.end_offset, `fast chunks must not leave a source gap at chunk ${index}`);
      const overlap = chunkFixture.body_markdown.slice(chunk.start_offset, previous.end_offset);
      assert(await tokenCount(overlap, false) <= 64, `estimated overlap is unexpectedly large at chunk ${index}`);
    }

    embeddingRequests.length = 0;
    const rebuildProgress = [];
    const rebuilt = await rebuildWikiSearchIndex(dataRoot, {
      batchSize: 2,
      writeBatchSize: 8,
      pipelineDepth: 2,
      onProgress: (progress) => rebuildProgress.push(progress)
    }, config);
    assert(rebuilt.ok && rebuilt.verification?.ok, `lexical-first rebuild failed: ${JSON.stringify(rebuilt)}`);
    assert(embeddingRequests.length === 0, `lexical rebuild must not embed, got ${embeddingRequests.length} requests`);
    assert(Number(rebuilt.remaining || 0) > 0, 'lexical rebuild should leave vector-only queue rows');
    const graphProgress = rebuildProgress.filter((progress) => progress.phase === 'writing_graph');
    assert(graphProgress.some((progress) => Number(progress.stageTotal || 0) > 0),
      `graph stage should report a bounded total: ${JSON.stringify(graphProgress)}`);
    assert(graphProgress.some((progress) =>
      Number(progress.stageCurrent || 0) === Number(progress.stageTotal || -1)),
    `graph stage should report completion: ${JSON.stringify(graphProgress)}`);
    const rebuildChunkProgress = rebuildProgress.filter((progress) => progress.phase === 'chunking');
    assert(rebuildChunkProgress.some((progress) => progress.chunkSource === 'tokenizer' && Number(progress.chunkCount || 0) > 1),
      `token chunking should report per-document metrics: ${JSON.stringify(rebuildChunkProgress)}`);
    assert(rebuildChunkProgress.some((progress) =>
      Number(progress.stageCurrent || 0) === Number(progress.stageTotal || -1)),
    `chunking stage should report document completion: ${JSON.stringify(rebuildChunkProgress)}`);

    const lexical = await searchWikiDocs(dataRoot, {
      query: 'lexical-first-visible-4',
      semantic: false,
      limit: 10
    }, config);
    assert(lexical.some((row) => row.id === docs[3].id), 'document must be searchable before vector projection');
    const afterLexical = wikiStats(dataRoot, config);
    assert(Number(afterLexical.searchSearchable || 0) >= docs.length, `searchable count missing: ${JSON.stringify(afterLexical)}`);
    assert(Number(afterLexical.searchVectorPending || 0) >= docs.length, `vector pending count missing: ${JSON.stringify(afterLexical)}`);

    const queueDb = getAppDb(dataRoot, config);
    const docsByPath = docs.slice().sort((left, right) => left.path < right.path ? -1 : 1);
    const replaceQueueId = queueDb.prepare('UPDATE search_index_sync_queue SET id = ? WHERE doc_id = ?');
    queueDb.transaction(() => {
      docsByPath.forEach((doc, index) => replaceQueueId.run(`fixture-${String(docsByPath.length - index).padStart(3, '0')}`, doc.id));
    })();
    const queued = readSearchIndexQueueBatch(queueDb, 100);
    const batchPaths = queued.map((row) => row.queue.target_path);
    assert(JSON.stringify(batchPaths) === JSON.stringify(docsByPath.map((doc) => doc.path)),
      `equal-time vector tasks must follow document paths regardless of the generated queue IDs: ${JSON.stringify(batchPaths)}`);
    const preferred = docsByPath.at(-1);
    assert(readSearchIndexQueueBatch(queueDb, 1, preferred.id)[0]?.queue.doc_id === preferred.id,
      'rebuild batch order must preserve explicit document priority');

    const vectorDrainProgress = [];
    const vectorDrain = await retrySearchIndexQueue(dataRoot, {
      limit: 1000,
      batchSize: 8,
      embeddingBatchSize: 8,
      writeBatchSize: 8,
      pipelineDepth: 2,
      onProgress: (progress) => vectorDrainProgress.push(progress)
    }, config);
    assert(vectorDrain.ok && Number(vectorDrain.remaining || 0) === 0,
      `vector drain failed: ${JSON.stringify(vectorDrain)}`);
    assert(embeddingRequests.some((texts) => texts.length > 4),
      `adaptive batch pressure was not exercised: ${JSON.stringify(embeddingRequests.map((row) => row.length))}`);
    assert(embeddingRequests.some((texts) => texts.length > 0 && texts.length <= 4),
      `adaptive retry did not use a smaller batch: ${JSON.stringify(embeddingRequests.map((row) => row.length))}`);
    const runtime = getEmbeddingBatchRuntimeStatus(config.wiki);
    assert(Number(runtime?.fallbackCount || 0) >= 1 && Number(runtime?.size || 0) <= 4,
      `adaptive runtime state missing fallback: ${JSON.stringify(runtime)}`);
    const afterVector = wikiStats(dataRoot, config);
    assert(Number(afterVector.searchVectorPending || 0) === 0, `vector queue remains pending: ${JSON.stringify(afterVector)}`);
    assert(Number(afterVector.searchVectorSynced || 0) >= docs.length, `vector synced count missing: ${JSON.stringify(afterVector)}`);
    const reusedChunkProgress = vectorDrainProgress.filter((progress) =>
      progress.phase === 'chunking' && progress.chunkSource === 'sqlite' && Number(progress.chunkCount || 0) > 0
    );
    assert(reusedChunkProgress.length >= docs.length,
      `vector-only drain should reuse every current lexical chunk set: ${JSON.stringify(reusedChunkProgress)}`);
    assert(!vectorDrainProgress.some((progress) => progress.phase === 'chunking' && progress.chunkSource === 'tokenizer'),
      `vector-only drain unexpectedly repeated tokenizer chunking: ${JSON.stringify(vectorDrainProgress)}`);
    assert(reusedChunkProgress.some((progress) =>
      Number(progress.stageCurrent || 0) === Number(progress.stageTotal || -1)),
    `vector chunk reuse should report document completion: ${JSON.stringify(reusedChunkProgress)}`);
    const semantic = await searchWikiDocs(dataRoot, {
      query: '빠른 토큰 청킹 반복 검증',
      semantic: true,
      semanticScoreThreshold: 0,
      limit: 10,
      debug: true
    }, config);
    assert(Number(semantic.debug?.candidateCounts?.ann || 0) > 0,
      `vector search should read projected ANN rows: ${JSON.stringify(semantic.debug)}`);
    assert(semantic.hits?.some((row) => row.id === chunkFixture.id),
      'hybrid search should return the multi-chunk fixture after vector reuse');
    const adaptiveRequestCount = embeddingRequests.length;
    const initiallyEmbeddedTexts = new Set(embeddingRequests.flat());
    const firstEmbeddedText = Array.from(initiallyEmbeddedTexts)[0];
    const initialCache = await readWikiEmbeddingCache(dataRoot, [firstEmbeddedText], config.wiki);
    assert(initialCache.size === 1,
      `initial embedding was not cached: ${JSON.stringify(vectorDrain.warnings || [])}`);

    const unchanged = docs[0];
    updateWikiDoc(dataRoot, unchanged.id, {
      title: unchanged.title,
      summary: unchanged.summary,
      bodyMarkdown: unchanged.body_markdown
    }, config);
    const primaryQueueCount = Number(getAppDb(dataRoot, config)
      .prepare('SELECT COUNT(*) AS n FROM search_index_sync_queue').get().n || 0);
    const primaryRefresh = await retrySearchIndexQueue(dataRoot, {
      limit: primaryQueueCount,
      batchSize: 1,
      pipelineDepth: 2
    }, config);
    assert(primaryRefresh.ok && Number(primaryRefresh.remaining || 0) === 1,
      `same-content lexical refresh should leave one vector row: ${JSON.stringify(primaryRefresh)}`);

    embeddingRequests.length = 0;
    const cachedVectorRefresh = await retrySearchIndexQueue(dataRoot, {
      limit: 1,
      batchSize: 1,
      embeddingBatchSize: 8,
      pipelineDepth: 2
    }, config);
    assert(cachedVectorRefresh.ok && Number(cachedVectorRefresh.remaining || 0) === 0,
      `cached vector refresh failed: ${JSON.stringify(cachedVectorRefresh)}`);
    assert(embeddingRequests.length === 0,
      `same embedding text should be served entirely from cache: ${JSON.stringify({
        requests: embeddingRequests.map((row) => row.length),
        sameText: embeddingRequests.flat().map((text) => initiallyEmbeddedTexts.has(text)),
        text: embeddingRequests.flat().map((text) => String(text).slice(0, 200))
      })}`);

    const db = getAppDb(dataRoot, config);
    const state = db.prepare('SELECT * FROM wiki_search_doc_state WHERE doc_id = ?').get(unchanged.id);
    assert(state?.lexical_status === 'synced' && state?.vector_status === 'synced',
      `two-stage state did not converge: ${JSON.stringify(state)}`);
    const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
    assert(diagnostics.ready, `search diagnostics not ready: ${JSON.stringify(diagnostics)}`);
    console.log(JSON.stringify({
      ok: true,
      generation: diagnostics.generation,
      initialEmbeddingRequests: adaptiveRequestCount,
      adaptiveFallbacks: runtime.fallbackCount,
      finalBatchSize: runtime.size,
      searchable: afterVector.searchSearchable,
      vectors: afterVector.searchVectorSynced,
      verifiedChunks: verifiedChunks.length,
      chunkMetrics
    }));
  } finally {
    clearLocalEmbeddingRunner();
    await closeLocalEmbeddingRuntimes().catch(() => {});
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
    if (previousModelPath == null) delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    else process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    } catch {
      // Native handles can release just after process shutdown on Windows.
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: Wiki search two-stage: ${err?.message || err}`);
  process.exit(1);
});
