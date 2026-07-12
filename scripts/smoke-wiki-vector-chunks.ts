/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const lancedb = require('@lancedb/lancedb');
const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  retryVectorSyncQueue,
  searchWikiDocs,
  getWikiDoc
} = require('../src/wikiStore');
const {
  getWikiVectorSupportStatus,
  closeWikiVectorDbs,
  closeLocalEmbeddingRuntimes
} = require('../src/wikiVectorStore');
const { assert, tempDataRoot, wikiVectorDir, smokeEmbeddingVector } = require('./wiki-smoke-utils');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');

const originalLoad = Module._load;
let extractorInputs: string[][] = [];
let extractorOptions: any[] = [];
let tokenizerCalls: string[] = [];
let tokenizerCallOptions: any[] = [];

function createFakeE5Root() {
  const root = tempDataRoot('local-rag-e5-chunk-models');
  const modelDir = path.join(root, 'intfloat', 'multilingual-e5-small');
  fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'special_tokens_map.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model.onnx'), 'fake', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'fake', 'utf8');
  return root;
}

function rawTokenIdsFor(text) {
  const tokens = String(text || '').match(
    /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu
  ) || [];
  return Array.from({ length: tokens.length }, (_, index) => index + 1);
}

function tokenIdsFor(text, addSpecialTokens = false) {
  const tokenIds = rawTokenIdsFor(text);
  return addSpecialTokens ? [0, ...tokenIds, tokenIds.length + 1] : tokenIds;
}

function trackedContentTokenCount(text) {
  return tokenIdsFor(String(text || ''), false).length;
}

function trackedModelInputTokenCount(text) {
  return tokenIdsFor(String(text || ''), true).length;
}

function hasLoneSurrogate(value) {
  const text = String(value || '');
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      index += 1;
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

function installTransformersMock() {
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === '@huggingface/transformers') {
      return {
        env: {},
        AutoTokenizer: {
          from_pretrained: async (model) => {
            assert(model === 'intfloat/multilingual-e5-small', `unexpected tokenizer model ${model}`);
            return async (text, options: any = {}) => {
              const rows = (Array.isArray(text) ? text : [text]).map((row) => String(row || ''));
              tokenizerCalls.push(...rows);
              tokenizerCallOptions.push(...rows.map(() => ({ ...options })));
              const addSpecialTokens = options?.add_special_tokens === true;
              const inputIds = rows.map((row) => tokenIdsFor(row, addSpecialTokens));
              const jagged = new Set(inputIds.map((row) => row.length)).size > 1;
              const overBudget = inputIds.some((row) => row.length > 512);
              if (rows.length > 1 && jagged && overBudget && (
                options?.padding !== false ||
                options?.truncation !== false ||
                options?.return_tensor !== false
              )) {
                throw new Error('fake_tokenizer_jagged_tensor_creation_failed');
              }
              if (rows.length === 1) return { input_ids: inputIds[0] };
              return {
                input_ids: inputIds,
                attention_mask: inputIds.map((row) => row.map(() => 1))
              };
            };
          }
        },
        pipeline: async (task, model, options) => {
          assert(task === 'feature-extraction', `unexpected pipeline task ${task}`);
          assert(model === 'intfloat/multilingual-e5-small', `unexpected pipeline model ${model}`);
          assert(options?.device === 'cpu', `chunk smoke should load CPU E5, got ${options?.device}`);
          assert(options?.dtype === 'q8', `chunk smoke should load q8 E5, got ${options?.dtype}`);
          return async (inputs, callOptions) => {
            const rows = Array.isArray(inputs) ? inputs : [inputs];
            extractorInputs.push(rows.map((row) => String(row || '')));
            extractorOptions.push(callOptions || {});
            const data: number[] = [];
            for (const row of rows) {
              assert(!hasLoneSurrogate(row), 'extractor input should not contain a split Unicode surrogate pair');
              assert(trackedModelInputTokenCount(row) <= Number(callOptions?.max_length || 0),
                `extractor input should fit without truncation: ${trackedModelInputTokenCount(row)}/${callOptions?.max_length}`);
              data.push(...smokeEmbeddingVector(row, 384));
            }
            return { data: Float32Array.from(data), dims: [rows.length, 384] };
          };
        }
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
}

function e5Config() {
  return {
    wiki: {
      semanticSearchEnabled: true,
      semanticScoreThreshold: 0,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingDevice: 'cpu',
      embeddingDtype: 'q8',
      vectorSyncMode: 'manual'
    }
  };
}

async function lanceRows(dataRoot, config) {
  const support = getWikiVectorSupportStatus(config);
  assert(support.ok, `vector support required: ${(support.errors || []).join(' | ')}`);
  const db = await lancedb.connect(wikiVectorDir(dataRoot));
  const table = await db.openTable(support.tableName);
  return table.query().limit(1000).toArray();
}

async function runChunkQualitySmoke(config) {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-chunk-quality');
  const boundaryPrefix = `# Boundary Crossing\n\n${'ordinary filler tokens for verified chunk windows. '.repeat(38)}`;
  const boundaryBody = [
    boundaryPrefix,
    'boundary_left_anchor',
    '',
    '## Boundary Crossing Section',
    '',
    'boundary_right_anchor appears immediately after the selected Markdown boundary.',
    '',
    'The overlap must retain both unique anchors for retrieval.',
    '',
    'tail content '.repeat(220)
  ].join('\n');
  const fixtures = [
    {
      path: 'wiki/chunk-fixtures/multilingual.md',
      title: 'Multilingual boundary fixture',
      summary: '\uD55C\uAE00 English \u65E5\u672C\u8A9E verified chunk fixture.',
      bodyMarkdown: Array.from({ length: 55 }, (_, index) => [
        `## \uB2E4\uAD6D\uC5B4 \uC139\uC158 ${index}`,
        '',
        `\uD55C\uAE00\uBB38\uC7A5${index}\uC5D0\uB294 \uAC80\uC0C9 \uACBD\uACC4\uAC00 \uD3EC\uD568\uB429\uB2C8\uB2E4. English sentence ${index} keeps punctuation! \u65E5\u672C\u8A9E${index}\u3067\u3059.`,
        '',
        `- \uD56D\uBAA9 ${index}`,
        `- item:${index}/alpha?beta=gamma`
      ].join('\n')).join('\n\n')
    },
    {
      path: 'wiki/chunk-fixtures/punctuation.md',
      title: 'Punctuation boundary fixture',
      summary: 'Markdown punctuation and code-like token boundaries.',
      bodyMarkdown: Array.from({ length: 100 }, (_, index) => [
        `### API-${index}: /v1/items/${index}?alpha=beta&gamma=delta`,
        '',
        `call(foo_${index}, { value: "x:y/z", flags: [a,b,c] }); -> result::${index};`
      ].join('\n')).join('\n\n')
    },
    {
      path: 'wiki/chunk-fixtures/long-whitespace.md',
      title: 'Long whitespace boundary fixture',
      summary: 'Sparse tokens separated by long whitespace runs.',
      bodyMarkdown: `# Long whitespace\n\n${Array.from({ length: 1100 }, (_, index) =>
        `term_${String(index).padStart(4, '0')}${' '.repeat(24)}`).join('')}`
    },
    {
      path: 'wiki/chunk-fixtures/supplementary-unicode.md',
      title: 'Supplementary Unicode boundary fixture',
      summary: 'Emoji and supplementary Han must remain intact at every boundary.',
      bodyMarkdown: `# Supplementary Unicode\n\n${Array.from({ length: 700 }, (_, index) =>
        `😀𠮷token_${index}`).join(' ')}`
    },
    {
      path: 'wiki/chunk-fixtures/dense-cjk.md',
      title: 'Dense CJK over-budget fixture',
      summary: 'A single 1,800-character candidate intentionally exceeds the E5 token limit.',
      bodyMarkdown: `# Dense CJK\n\n${'漢字가나다라마바사아자차카타파하'.repeat(80)}`
    },
    {
      path: 'wiki/chunk-fixtures/boundary-retrieval.md',
      title: 'Boundary retrieval fixture',
      summary: 'Unique terms straddle a preferred Markdown boundary.',
      bodyMarkdown: boundaryBody
    },
    {
      path: 'wiki/chunk-fixtures/metadata-heavy.md',
      title: 'Metadata-heavy body fixture',
      summary: Array.from({ length: 900 }, (_, index) => `metadata_term_${index}`).join(' '),
      bodyMarkdown: `# Metadata-heavy body\n\n${Array.from({ length: 1200 }, (_, index) => `body_term_${index}`).join(' ')}`
    },
    {
      path: 'wiki/chunk-fixtures/metadata-only.md',
      title: 'Metadata-only fixture',
      summary: Array.from({ length: 900 }, (_, index) => `empty_body_metadata_${index}`).join(' '),
      bodyMarkdown: ''
    }
  ];
  const extractorStart = extractorInputs.length;
  const tokenizerStart = tokenizerCalls.length;
  try {
    initWiki(dataRoot, config);
    const docs = fixtures.map((fixture) => createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: fixture.path,
      title: fixture.title,
      summary: fixture.summary,
      bodyMarkdown: fixture.bodyMarkdown
    }, config));
    const denseCjkDoc = docs.find((doc) => doc?.path?.endsWith('/dense-cjk.md'));
    assert(denseCjkDoc && denseCjkDoc.body_markdown.length > 1000,
      `dense CJK fixture should be created intact: ${JSON.stringify(docs.map((doc) => doc?.path || doc?.status || 'missing'))}`);
    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retry.ok, `chunk quality vector sync failed: ${JSON.stringify(retry.errors || [])}`);
    const rows = await lanceRows(dataRoot, config);
    const offsetsByDoc = new Map();
    let minOverlapTokens = Number.MAX_SAFE_INTEGER;
    let maxOverlapTokens = 0;
    let markdownBoundaries = 0;
    for (const doc of docs) {
      const boundaries = rows
        .filter((row) => row.doc_id === doc.id)
        .sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0))
        .map((row) => ({ start: Number(row.start_offset || 0), end: Number(row.end_offset || 0) }));
      offsetsByDoc.set(doc.id, boundaries);
      assert(boundaries.length > 0, `chunk quality fixture should produce rows for ${doc.path}`);
      if (doc.body_markdown.length > 0) {
        assert(boundaries[0].start === 0, `chunk coverage should start at source offset zero for ${doc.path}`);
        assert(boundaries[boundaries.length - 1].end === doc.body_markdown.length,
          `chunk coverage should end at the source length for ${doc.path}`);
      }
      for (let index = 0; index < boundaries.length; index += 1) {
        const boundary = boundaries[index];
        if (doc.body_markdown.length > 0) {
          assert(boundary.start >= 0 && boundary.end > boundary.start && boundary.end <= doc.body_markdown.length,
            `chunk offsets should stay inside original source for ${doc.path}: ${boundary.start}-${boundary.end}`);
          const chunkSource = doc.body_markdown.slice(boundary.start, boundary.end);
          assert(!hasLoneSurrogate(chunkSource), `chunk boundary should not split a Unicode surrogate pair for ${doc.path}`);
          assert(trackedContentTokenCount(chunkSource) <= 384,
            `chunk body should stay within 384 content tokens for ${doc.path}`);
        } else {
          assert(boundary.start === 0 && boundary.end === 0,
            `metadata-only chunk offsets should remain zero: ${boundary.start}-${boundary.end}`);
        }
        if (index < boundaries.length - 1 && (
          doc.body_markdown.slice(0, boundary.end).endsWith('\n\n')
          || /^\n#{1,6}\s+/.test(doc.body_markdown.slice(boundary.end))
        )) markdownBoundaries += 1;
        if (index > 0) {
          const previous = boundaries[index - 1];
          assert(boundary.start > previous.start && boundary.end > previous.end,
            `chunk offsets should make strict forward progress for ${doc.path}`);
          assert(boundary.start <= previous.end, `chunk offsets should not leave a source gap for ${doc.path}`);
          const overlap = doc.body_markdown.slice(boundary.start, boundaries[index - 1].end);
          const overlapTokens = trackedContentTokenCount(overlap);
          const previousTokens = trackedContentTokenCount(doc.body_markdown.slice(boundaries[index - 1].start, boundaries[index - 1].end));
          assert(overlapTokens <= 64, `chunk overlap should stay within 64 tokens for ${doc.path}: ${overlapTokens}`);
          if (previousTokens > 64) assert(overlapTokens >= 48, `chunk overlap should retain at least 48 tokens for ${doc.path}: ${overlapTokens}`);
          minOverlapTokens = Math.min(minOverlapTokens, overlapTokens);
          maxOverlapTokens = Math.max(maxOverlapTokens, overlapTokens);
        }
      }
    }
    assert(markdownBoundaries > 0, 'verified chunking should retain Markdown paragraph boundary preference');

    const qualityTokenizerCalls = tokenizerCalls.slice(tokenizerStart);
    const qualityTokenizerOptions = tokenizerCallOptions.slice(tokenizerStart);
    const overBudgetBatchIndex = qualityTokenizerCalls.findIndex((text, index) => (
      trackedModelInputTokenCount(text) > 512 &&
      qualityTokenizerOptions[index]?.return_tensor === false
    ));
    assert(overBudgetBatchIndex >= 0, 'dense CJK fixture should exercise an over-budget jagged tokenizer batch');
    const overBudgetBatchOptions = qualityTokenizerOptions[overBudgetBatchIndex];
    assert(
      overBudgetBatchOptions?.padding === false &&
      overBudgetBatchOptions?.truncation === false &&
      overBudgetBatchOptions?.return_tensor === false,
      `over-budget token counting should disable tensor padding: ${JSON.stringify(overBudgetBatchOptions)}`
    );

    const passageInputs = extractorInputs.slice(extractorStart).flat().filter((text) => text.startsWith('passage: '));
    assert(passageInputs.length === rows.length, `each quality chunk should produce one passage input: ${passageInputs.length}/${rows.length}`);
    assert(passageInputs.every((text) => trackedModelInputTokenCount(text) <= 512),
      'final quality passage inputs should stay within 512 actual model tokens including specials');

    const metadataHeavyDoc = docs.find((doc) => doc.path.endsWith('/metadata-heavy.md'));
    const metadataHeavyRows = offsetsByDoc.get(metadataHeavyDoc.id) || [];
    assert(metadataHeavyRows.length > 1 && metadataHeavyRows.length < 20,
      `bounded metadata should preserve useful body chunk sizes, got ${metadataHeavyRows.length}`);
    assert(metadataHeavyRows[metadataHeavyRows.length - 1].end === metadataHeavyDoc.body_markdown.length,
      'metadata-heavy chunking should retain the complete body source range');
    const metadataOnlyDoc = docs.find((doc) => doc.path.endsWith('/metadata-only.md'));
    const metadataOnlyRows = offsetsByDoc.get(metadataOnlyDoc.id) || [];
    assert(metadataOnlyRows.length === 1 && metadataOnlyRows[0].start === 0 && metadataOnlyRows[0].end === 0,
      'metadata-only documents should produce one bounded zero-offset vector row');

    const boundaryDoc = docs.find((doc) => doc.path.endsWith('/boundary-retrieval.md'));
    const boundaryRows = offsetsByDoc.get(boundaryDoc.id) || [];
    assert(boundaryRows.some((boundary) => {
      const source = boundaryDoc.body_markdown.slice(boundary.start, boundary.end);
      return source.includes('boundary_left_anchor') && source.includes('boundary_right_anchor');
    }), 'verified overlap should preserve terms crossing a preferred Markdown boundary');
    const search = await searchWikiDocs(dataRoot, {
      query: 'boundary_left_anchor boundary_right_anchor',
      limit: 10,
      semanticScoreThreshold: 0,
      debug: true
    }, config);
    const boundaryHit = search.hits.find((row) => row.id === boundaryDoc.id);
    assert(boundaryHit, 'boundary-crossing semantic query should return the source document');
    const hitSource = boundaryDoc.body_markdown.slice(
      Number(boundaryHit.semantic_start_offset || 0),
      Number(boundaryHit.semantic_end_offset || 0)
    );
    assert(hitSource.includes('boundary_left_anchor') && hitSource.includes('boundary_right_anchor'),
      'boundary-crossing semantic hit should point to a chunk containing both anchors');

    updateWikiDoc(dataRoot, boundaryDoc.id, {
      bodyMarkdown: boundaryDoc.body_markdown,
      summary: boundaryDoc.summary
    }, config);
    const deterministicRetry = await retryVectorSyncQueue(dataRoot, { limit: 1 }, config);
    assert(deterministicRetry.ok, `deterministic chunk retry failed: ${JSON.stringify(deterministicRetry.errors || [])}`);
    const deterministicRows = (await lanceRows(dataRoot, config))
      .filter((row) => row.doc_id === boundaryDoc.id)
      .sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0))
      .map((row) => ({ start: Number(row.start_offset || 0), end: Number(row.end_offset || 0) }));
    assert(JSON.stringify(deterministicRows) === JSON.stringify(boundaryRows),
      'verified chunk offsets should remain deterministic across identical revisions');

    return {
      fixtures: docs.length,
      chunks: rows.length,
      minOverlapTokens: minOverlapTokens === Number.MAX_SAFE_INTEGER ? 0 : minOverlapTokens,
      maxOverlapTokens,
      markdownBoundaries,
      boundaryHit: true
    };
  } finally {
    await closeWikiVectorDbs(dataRoot);
  }
}

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeE5Root();
  installTransformersMock();
  const config = e5Config();
  const dataRoot = tempDataRoot('local-rag-wiki-vector-chunks');
  try {
    initWiki(dataRoot, config);
    const support = getWikiVectorSupportStatus(config);
    assert(support.ok, `E5 vector support required: ${(support.errors || []).join(' | ')}`);
    assert(support.embeddingModel === 'intfloat/multilingual-e5-small', `unexpected embedding model ${support.embeddingModel}`);
    assert(Number(support.embeddingDimensions) === 384, `unexpected E5 dimensions ${support.embeddingDimensions}`);

    const filler = Array.from({ length: 90 }, (_, index) => `General filler paragraph ${index} about unrelated project notes.`).join('\n\n');
    const lateNeedle = 'zeta capacitor retrieval appears only in the final chunk';
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/chunked-vector.md',
      title: 'Chunked Vector',
      summary: 'Chunked vector smoke page.',
      bodyMarkdown: `# Chunked Vector\n\n${filler}\n\n## Late Section\n\n${lateNeedle}.`
    }, config);
    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retry.ok, `vector sync failed: ${JSON.stringify(retry.errors || [])}`);

    let rows = await lanceRows(dataRoot, config);
    assert(rows.length > 1, `expected multiple chunk rows, got ${rows.length}`);
    for (const row of rows) {
      assert(row.doc_id === doc.id, 'chunk row should carry doc_id');
      assert(String(row.chunk_id || '').startsWith('wch_'), 'chunk row should carry chunk_id');
      assert(Number.isFinite(Number(row.start_offset)), 'chunk row should carry start_offset');
      assert(Number.isFinite(Number(row.end_offset)), 'chunk row should carry end_offset');
      assert(Number(row.indexed_revision || 0) === Number(doc.revision || 0), 'chunk row revision should match doc revision');
      assert(row.vector && Number(row.vector.length || 0) === 384, `chunk vector should have 384 dimensions, got ${row.vector?.length}`);
      for (const forbidden of ['text', 'chunk_text', 'text_preview', 'title', 'summary', 'body', 'path']) {
        assert(!(forbidden in row), `chunk row should not store text field ${forbidden}`);
      }
    }

    assert(extractorInputs.flat().every((text) => text.startsWith('passage: ')), 'all indexed chunks should use E5 passage prefix');
    assert(extractorOptions.every((options) => options?.max_length === 512), 'E5 extractor should use max_length 512');
    assert(tokenizerCalls.some((text) => text.startsWith('passage: ')), 'token-aware chunking should reserve passage prefix budget');
    assert(tokenizerCallOptions.some((options) => options?.add_special_tokens === true),
      'final E5 passage verification should count model special tokens');
    assert(tokenizerCallOptions.some((options) => options?.add_special_tokens === false),
      'body and overlap verification should count content tokens without specials');

    const search = await searchWikiDocs(dataRoot, {
      query: 'zeta capacitor final chunk',
      limit: 5,
      semanticScoreThreshold: 0,
      debug: true
    }, config);
    assert(extractorInputs.flat().some((text) => text.startsWith('query: ')), 'semantic query should use E5 query prefix');
    const hit = search.hits.find((row) => row.id === doc.id);
    assert(hit, 'semantic chunk search should return the source document');
    assert(String(hit.semantic_chunk_id || '').startsWith('wch_'), 'semantic hit should include chunk id');
    assert(Number(hit.semantic_start_offset || 0) > 0, 'semantic hit should include late chunk offset');
    const registry = createAgenticToolRegistry({
      dataRoot,
      wikiConfig: config.wiki,
      maxOutputChars: 60000,
      toolsets: 'rag'
    });
    const agentic = await registry.execute('rag_retrieve', { query: 'zeta capacitor final chunk', topK: 5 });
    const agenticHit = agentic.results.find((row) => row.path === doc.path);
    const expectedChunkBody = doc.body_markdown.slice(
      Number(hit.semantic_start_offset || 0),
      Number(hit.semantic_end_offset || 0)
    );
    assert(agenticHit?.body === expectedChunkBody, 'agentic rag_retrieve should return the exact vector-matched chunk body');
    assert(agenticHit?.matched_chunk?.chunk_id === hit.semantic_chunk_id, 'agentic rag_retrieve should preserve vector chunk id');
    assert(Number(agenticHit?.matched_chunk?.start_offset || -1) === Number(hit.semantic_start_offset || 0),
      'agentic rag_retrieve should preserve vector chunk start offset');
    assert(Number(agenticHit?.matched_chunk?.end_offset || -1) === Number(hit.semantic_end_offset || 0),
      'agentic rag_retrieve should preserve vector chunk end offset');

    updateWikiDoc(dataRoot, doc.id, {
      bodyMarkdown: `# Chunked Vector\n\n${lateNeedle} after revision.`,
      summary: 'Chunked vector smoke page revised.'
    }, config);
    const retryAfterUpdate = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retryAfterUpdate.ok, `vector update failed: ${JSON.stringify(retryAfterUpdate.errors || [])}`);
    const updated = getWikiDoc(dataRoot, doc.id, config);
    rows = await lanceRows(dataRoot, config);
    assert(rows.every((row) => Number(row.indexed_revision || 0) === Number(updated.revision || 0)), 'all chunk rows should be replaced with latest revision');

    const chunkQuality = await runChunkQualitySmoke(config);
    console.log(JSON.stringify({ ok: true, chunks: rows.length, extractorCalls: extractorInputs.length, chunkQuality }));
  } finally {
    await closeWikiVectorDbs(dataRoot);
    await closeLocalEmbeddingRuntimes();
    Module._load = originalLoad;
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
