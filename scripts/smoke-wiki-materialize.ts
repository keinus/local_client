/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  createWikiDoc,
  getWikiDoc,
  listWikiDocs,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-materialize');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'LLM Source',
    path: 'raw/llm-source.md',
    summary: 'Raw source for direct materialize smoke.',
    bodyMarkdown: '# LLM Source\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
    tags: ['materialize']
  });
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tableNames = () => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));

  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path,
    fixtureResponse: {
      path: 'wiki/sources/llm-source.md',
      title: 'LLM Source Wiki',
      summary: 'Direct materialize returns an editable Wiki document.',
      tags: ['materialize', 'direct'],
      bodyMarkdown: '# LLM Source Wiki\n\nDirect materialize returns an editable Wiki document before user save.\n',
      claims: [{
        claimId: 'claim-direct-materialize',
        text: 'Direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }],
      evidence: [{
        claimId: 'claim-direct-materialize',
        evidenceId: 'ev-direct-materialize',
        sourcePath: raw.path,
        sourceRevision: raw.source_revision,
        sourceHash: raw.content_hash,
        locator: 'body',
        quoteOffset: 0,
        quoteLength: 96,
        quote: 'This source explains that direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }]
    }
  });

  assert(materialized.provider === 'fixture', 'fixture provider should be reported');
  assert(materialized.document.targetPath === 'wiki/sources/llm-source.md', 'target path mismatch');
  assert(materialized.document.bodyMarkdown.includes('editable Wiki document'), 'materialized body missing');
  assert(!getWikiDoc(dataRoot, materialized.document.targetPath), 'materialize must not save wiki doc automatically');

  const koreanRaw = addRawSource(dataRoot, {
    title: '한글 원본',
    path: 'raw/korean-source.md',
    summary: '한글 경로 재현용 원본.',
    bodyMarkdown: '# 한글 원본\n\n한글 제목일 때 모델이 unknown 경로를 반환해도 로컬 경로명을 사용해야 합니다.\n'
  });
  const koreanMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: koreanRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/unknown.md',
      title: '한글 정리 문서',
      summary: '한글 제목 기반 경로 확인.',
      bodyMarkdown: '# 한글 정리 문서\n\n한글 제목 기반 경로를 사용합니다.\n'
    }
  });
  assert(
    koreanMaterialized.document.targetPath === 'wiki/sources/한글-정리-문서.md',
    'generic materialize path should be replaced with Hangul title path'
  );

  let capturedMaterializeBody: any = null;
  const llmMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-smoke.local/v1',
    model: 'materialize-smoke-model',
    fetchImpl: async (_url, options) => {
      capturedMaterializeBody = JSON.parse(String(options?.body || '{}'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                path: 'wiki/sources/no-rag-materialize.md',
                title: 'No RAG Materialize',
                summary: 'Materialize LLM calls should bypass RAG.',
                tags: ['materialize'],
                bodyMarkdown: '# No RAG Materialize\n\nMaterialize LLM calls should bypass RAG.',
                claims: [{
                  claimId: 'claim-no-rag-materialize',
                  text: 'Materialize LLM calls should bypass RAG.',
                  confidence: 0.9
                }],
                evidence: [{
                  claimId: 'claim-no-rag-materialize',
                  evidenceId: 'ev-no-rag-materialize',
                  sourcePath: raw.path,
                  sourceRevision: raw.source_revision,
                  sourceHash: raw.content_hash,
                  locator: 'body',
                  quoteOffset: 0,
                  quoteLength: 96,
                  quote: 'This source explains that direct materialize returns an editable Wiki document before user save.',
                  confidence: 0.9
                }]
              })
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(llmMaterialized.provider === 'llm', 'materialize should report llm provider for live calls');
  assert(capturedMaterializeBody?.metadata?.rag?.enabled === false, 'materialize LLM request must disable RAG metadata');
  assert(capturedMaterializeBody?.metadata?.source === 'wiki_materialize', 'materialize LLM request should identify the caller');

  assert(!tableNames().has('wiki_draft_sets'), 'materialize must not create backend draft table');
  assert(!tableNames().has('wiki_draft_changes'), 'materialize must not create backend draft changes table');
  db.close();

  const saved = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: materialized.document.targetPath,
    title: `${materialized.document.title} Edited`,
    summary: materialized.document.summary,
    tags: materialized.document.tags,
    bodyMarkdown: `${materialized.document.bodyMarkdown}\n\nUser reviewed and saved this page.\n`,
    claims: materialized.document.claims,
    evidence: materialized.document.evidence
  });
  const loaded = getWikiDoc(dataRoot, saved.path);
  assert(loaded && loaded.title.includes('Edited'), 'saved wiki title should reflect user-reviewed payload');
  assert(loaded.body_markdown.includes('User reviewed and saved'), 'saved wiki body should reflect user edits');
  assert(loaded.evidence.some((row) => row.source_path === raw.path), 'saved wiki evidence should point to raw source');
  const rawRows = listWikiDocs(dataRoot, { layer: 'raw', limit: 20 });
  const linkedRaw = rawRows.find((row) => row.path === raw.path);
  assert(Number(linkedRaw?.wiki_link_count || 0) === 1, 'materialized wiki save should mark raw source as added');

  console.log(JSON.stringify({ ok: true, path: loaded.path }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
