/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const search = require('../src/wikiSearchStore');
const { searchWikiDocs } = require('../src/wikiStore');
const { prepareRag } = require('../src/ragPreparationService');
const { buildWikiSearchChunkRows, buildWikiSearchHeadRow } = require('../src/wikiSearchProjection');
const { hasLiteralWikiSearchTerm, prepareWikiLexicalQuery } = require('../src/wikiSearchQuery');

function checkQueryBoundaries() {
  const literalQueries = ['"renewal window"', '`setTimeout`', 'ArtifactHandle.reset', 'C++17', 'std::vector',
    'CVE-2026-12345 완화 절차', 'ＣＶＥ－２０２６－１２３４５ 완화 절차', 'C:\\service\\config'];
  for (const query of literalQueries) {
    assert(hasLiteralWikiSearchTerm(query), `literal search term missed: ${query}`);
  }
  for (const query of ['How do I replace an expiring certificate?', '노드를 어떻게 재시작하나요?']) {
    assert(!hasLiteralWikiSearchTerm(query), `ordinary question treated as a literal search: ${query}`);
  }
  for (const query of ['연차 신청', '어린이', 'ArtifactHandle.reset', 'C++17 std::vector::reserve', 'CVE-2026-12345']) {
    assert.equal(prepareWikiLexicalQuery(query).expanded, false, `literal query changed: ${query}`);
  }
  for (const query of ['"연차는" 알려줘', '`ArtifactHandle.reset`을 알려줘', '어떻게 알려줘']) {
    assert.equal(prepareWikiLexicalQuery(query).expanded, false, 'quoted queries and subjectless questions stay literal');
  }
  const noun = prepareWikiLexicalQuery('어린이에 대해 알려줘');
  assert(noun.termGroups.some((group) => group.includes('어린이')));
  assert(!noun.termGroups.flat().includes('어린'), 'particles must not be removed recursively');
  const negative = prepareWikiLexicalQuery('백업을 삭제하지 않는 방법을 알려줘');
  assert(negative.text.includes('삭제하지 않는'), 'negation must not be removed');
}

async function main() {
  checkQueryBoundaries();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-korean-'));
  // Exercise the fallback used when local embeddings cannot finish in time.
  // No model, network, or changes to the user's index are needed.
  const config = { wiki: { embeddingProvider: 'disabled', annEnabled: false, graphEnabled: false } };
  const docs = [
    ['leave', '연차 신청 안내', '연차 신청 절차: 인사 포털에서 신청서를 제출한다.'],
    ['refund', '환불 처리 절차', '환불 처리 기한은 접수 후 7일이다.'],
    ['backup', '백업 복원 방법', '백업 복원: 설정에서 복원 파일을 선택한다.'],
    ['account', '계정 보안 정책', '계정 보안 정책은 다중 인증을 요구한다.'],
    ['body', '운영 가이드', '재시도 간격 설정 값은 30초이다.'],
    ['api', 'ArtifactHandle.reset reference', 'ArtifactHandle.reset releases the current handle.'],
    ['noise', '일반 안내', '어떻게 하나요? 알려주세요. 무엇인가요? 안내 문서입니다.'],
    ['noun', '가이드', '어린이 놀이공간을 안내한다.'],
    ['compound', '보안정책 운영', '접근 제어 담당자가 승인한다.'],
    ['filtered', '연차 신청 비공개', '제외된 문서는 검색에 나타나지 않아야 한다.']
  ].map(([id, title, body]) => ({
    id, revision: 1, path: `wiki/${id}.md`, title, body, summary: '', layer: 'wiki', type: 'guide',
    status: id === 'filtered' ? 'archived' : 'active', freshness_status: 'current', tags: []
  }));
  try {
    const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
    const rows = docs.flatMap((doc) => buildWikiSearchChunkRows(doc, [{
      chunk_id: `${doc.id}:1:0`, chunk_index: 0, heading: doc.title, chunk_text: doc.body,
      char_start: 0, char_end: doc.body.length, start_line: 1, end_line: 1
    }], 1, config));
    await search.upsertWikiSearchChunks(dataRoot, rows, { tableName: generation.names.chunks });
    await search.commitWikiSearchHeads(dataRoot, docs.map((doc) => buildWikiSearchHeadRow(doc, 1)), { tableName: generation.names.heads });
    await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
    await search.writeActiveWikiSearchManifest(dataRoot, 1, config);

    const cases = [
      ['연차 신청', 'leave'],
      ['연차는 어떻게 신청하나요?', 'leave'],
      ['환불은 어떻게 처리하나요?', 'refund'],
      ['백업을 복원하는 방법을 알려줘', 'backup'],
      ['계정의 보안 정책은 무엇인가요?', 'account'],
      ['재시도 간격은 어떻게 설정하나요?', 'body'],
      ['어린이', 'noun'],
      ['어린이에 대해 알려줘', 'noun'],
      ['ArtifactHandle.reset', 'api'],
      ['ArtifactHandle.reset을 알려줘', 'api'],
      ['보안 정책', 'compound'],
      ['없는정보키워드', null],
      ['없는정보키워드를 알려주세요', null]
    ];
    const results = [];
    for (const [query, expected] of cases) {
      const result = await searchWikiDocs(dataRoot, { query, limit: 5, debug: true }, config);
      assert.deepEqual(result.debug.sourceWarnings, [], 'lexical search must finish without partial results');
      assert(!result.hits.some((hit) => hit.id === 'filtered'), 'query preparation must preserve document filters');
      results.push({
        query, expected, found: expected ? result.hits.some((hit) => hit.id === expected) : !result.hits.length,
        ids: result.hits.map((hit) => hit.id), ms: Math.round(result.debug.timings.total_ms * 100) / 100
      });
    }
    console.log(JSON.stringify({ cases: results }, null, 2));
    assert(results.every((row) => row.found), 'Korean question/identifier evidence missing');
    assert(results.every((row) => !row.ids.includes('noise')), 'question filler must not retrieve unrelated evidence');

    const rag = await prepareRag({
      dataRoot, queryForRetrieval: '연차는 어떻게 신청하나요?', safeDocTopK: 5,
      wikiConfig: config.wiki, ragConfig: { mcpSearchEnabled: false },
      messages: [{ role: 'user', content: '연차는 어떻게 신청하나요?' }]
    });
    assert(rag.retrievedDocHits.some((hit) => hit.text.includes('인사 포털')), 'evidence missing from shared RAG retrieval');
    assert(JSON.stringify(rag.messages).includes('인사 포털'), 'evidence missing from final chat context');
    assert.equal(rag.ragTrace.retrieval_partial, false);
    console.log('SMOKE PASS: Korean lexical questions, identifiers, filters, no-match, and RAG context');
  } finally {
    await search.closeWikiSearchDbs(dataRoot);
    const relative = path.relative(os.tmpdir(), dataRoot);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe smoke cleanup target');
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      // LanceDB can retain native handles until Electron exits on Windows.
      if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error;
    }
  }
}

main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
