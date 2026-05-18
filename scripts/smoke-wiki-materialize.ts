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
  assert(capturedMaterializeBody?.stream === true, 'materialize LLM request should use streaming completions');
  assert(capturedMaterializeBody?.metadata?.rag?.enabled === false, 'materialize LLM request must disable RAG metadata');
  assert(capturedMaterializeBody?.metadata?.source === 'wiki_materialize', 'materialize LLM request should identify the caller');

  const directV1Attempts: string[] = [];
  const directV1Materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-direct-v1.local/api/v1/chat/completions',
    model: 'materialize-direct-v1-model',
    fetchImpl: async (url) => {
      const pathname = new URL(String(url)).pathname;
      directV1Attempts.push(pathname);
      if (pathname === '/api/chat/completions') {
        return {
          ok: false,
          status: 400,
          text: async () => 'materialize should not call the Open WebUI API endpoint first',
          json: async () => ({ detail: 'materialize should not call the Open WebUI API endpoint first' })
        };
      }
      if (pathname === '/v1/chat/completions') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  path: 'wiki/sources/direct-v1-materialize.md',
                  title: 'Direct V1 Materialize',
                  summary: 'Materialize sends raw markdown through the OpenAI-compatible endpoint first.',
                  tags: ['materialize', 'direct-v1'],
                  bodyMarkdown: '# Direct V1 Materialize\n\nMaterialize sends raw markdown through the OpenAI-compatible endpoint first.'
                })
              }
            }]
          }),
          text: async () => ''
        };
      }
      return {
        ok: false,
        status: 500,
        text: async () => 'unexpected endpoint',
        json: async () => ({})
      };
    }
  });
  assert(directV1Materialized.document.targetPath === 'wiki/sources/direct-v1-materialize.md', 'materialize should use /v1 for direct raw source materialize');
  assert(directV1Attempts[0] === '/v1/chat/completions', 'materialize should try the OpenAI-compatible endpoint first');
  assert(!directV1Attempts.includes('/api/chat/completions'), 'materialize should not call the Open WebUI API endpoint before /v1');

  const responseFormatBodies: any[] = [];
  const responseFormatFallback = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-response-format.local/v1',
    model: 'gemma4:26b',
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      responseFormatBodies.push(body);
      if (body.response_format) {
        return {
          ok: false,
          status: 400,
          text: async () => 'response_format json_object is not supported by this model',
          json: async () => ({ detail: 'response_format json_object is not supported by this model' })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                path: 'wiki/sources/plain-json-materialize.md',
                title: 'Plain JSON Materialize',
                summary: 'Materialize retries without response_format when a local model rejects JSON mode.',
                tags: ['materialize', 'fallback'],
                bodyMarkdown: '# Plain JSON Materialize\n\nMaterialize retries without response_format when a local model rejects JSON mode.'
              })
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(responseFormatFallback.document.targetPath === 'wiki/sources/plain-json-materialize.md', 'materialize should retry without response_format');
  assert(responseFormatBodies.length === 2, 'materialize should make one response_format retry');
  assert(responseFormatBodies[0]?.stream === true, 'materialize JSON request should stream Open WebUI responses');
  assert(responseFormatBodies[0]?.think === false, 'materialize should disable thinking for local thinking model ids');
  assert(responseFormatBodies[0]?.response_format?.type === 'json_object', 'first materialize JSON request should use response_format');
  assert(!responseFormatBodies[1]?.response_format, 'second materialize JSON request should omit response_format');
  assert(responseFormatBodies[1]?.think === false, 'response_format fallback should preserve thinking disablement');
  assert(responseFormatBodies[1]?.metadata?.rag?.enabled === false, 'response_format fallback should preserve RAG bypass metadata');

  const knownUnsupportedBodies: any[] = [];
  const knownUnsupported = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-known-unsupported.local/v1',
    model: 'known-no-json-mode',
    modelMeta: {
      id: 'known-no-json-mode',
      supportedParameters: ['temperature']
    },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      knownUnsupportedBodies.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                path: 'wiki/sources/known-plain-json-materialize.md',
                title: 'Known Plain JSON Materialize',
                summary: 'Materialize omits response_format when the model catalog says JSON mode is unsupported.',
                tags: ['materialize', 'compatibility'],
                bodyMarkdown: '# Known Plain JSON Materialize\n\nMaterialize omits response_format when the model catalog says JSON mode is unsupported.'
              })
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(knownUnsupported.document.targetPath === 'wiki/sources/known-plain-json-materialize.md', 'known unsupported JSON mode should still materialize');
  assert(knownUnsupportedBodies.length === 1, 'known unsupported JSON mode should not need a retry');
  assert(!knownUnsupportedBodies[0]?.response_format, 'known unsupported JSON mode should omit response_format on the first request');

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
