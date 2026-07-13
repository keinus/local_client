/* eslint-disable no-console */
const { ReadableStream } = require('node:stream/web');
const { TextEncoder } = require('node:util');
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  replaceRawSource,
  createWikiDoc,
  getWikiDoc,
  listWikiDocs,
  listWikiChangeSets,
  applyWikiChangeSet,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function sseChunk(content = '', finishReason = null) {
  return `data: ${JSON.stringify({
    choices: [{
      delta: content ? { content } : {},
      finish_reason: finishReason
    }]
  })}\n\n`;
}

function reasoningSseChunk(content = '', finishReason = null) {
  return `data: ${JSON.stringify({
    choices: [{
      delta: content ? { reasoning_content: content } : {},
      finish_reason: finishReason
    }]
  })}\n\n`;
}

function streamCompletionResponse(chunks) {
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name) => String(name || '').toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : ''
    },
    body: new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      }
    }),
    json: async () => ({}),
    text: async () => ''
  };
}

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
  assert(Array.isArray(materialized.documents) && materialized.documents.length === 1, 'materialize should return a reviewable document list');
  assert(materialized.changeSet?.status === 'draft', 'materialize should persist a draft change set for review');
  assert(materialized.changeSet?.documents?.[0]?.targetPath === 'wiki/sources/llm-source.md', 'change set should retain the proposed target');
  assert(materialized.document.targetPath === 'wiki/sources/llm-source.md', 'target path mismatch');
  assert(materialized.document.bodyMarkdown.includes('editable Wiki document'), 'materialized body missing');
  assert(!getWikiDoc(dataRoot, materialized.document.targetPath), 'materialize must not save wiki doc automatically');

  const repairedEvidenceRaw = addRawSource(dataRoot, {
    title: 'System Evidence Source',
    path: 'raw/system-evidence-source.md',
    bodyMarkdown: '# System Evidence Source\n\nThe current Source revision is the authoritative evidence for materialized Wiki claims.\n'
  });
  const repairedEvidenceDraft = await materializeRawSourceWithLlm(dataRoot, {
    path: repairedEvidenceRaw.path,
    fixtureResponse: {
      path: 'wiki/sources/system-evidence-source.md',
      title: 'System Evidence Wiki',
      summary: 'The application binds Source evidence.',
      bodyMarkdown: '# System Evidence Wiki\n\nThe application binds Source evidence.\n',
      claims: [{
        claimId: 'claim-system-evidence',
        text: 'The application binds Source evidence.',
        confidence: 0.9
      }],
      evidence: [{
        claimId: 'claim-system-evidence',
        evidenceId: 'ev-model-authored',
        sourcePath: repairedEvidenceRaw.path,
        sourceRevision: 999,
        sourceHash: 'model-authored-hash',
        locator: 'model-authored-locator',
        quote: 'A paraphrase that does not occur in the Source.',
        confidence: 0.9
      }]
    }
  });
  const repairedEvidenceItem = repairedEvidenceDraft.changeSet.items[0];
  const repairedEvidence = repairedEvidenceItem.evidence[0];
  assert(repairedEvidence.sourceRevision === repairedEvidenceRaw.source_revision, 'materialize must bind the current Source revision');
  assert(repairedEvidence.sourceHash === repairedEvidenceRaw.content_hash, 'materialize must bind the current Source hash');
  assert(repairedEvidence.locator === 'body', 'materialize must use a system-owned Source locator');
  assert(repairedEvidence.quote !== 'A paraphrase that does not occur in the Source.', 'materialize must replace model-authored quotes');
  assert(repairedEvidenceRaw.body_text.includes(repairedEvidence.quote), 'materialize must derive the quote from the Source');
  const repairedEvidenceApplied = applyWikiChangeSet(dataRoot, {
    changeSetId: repairedEvidenceDraft.changeSet.id,
    includedItemIds: [repairedEvidenceItem.itemId]
  });
  assert(repairedEvidenceApplied.status === 'applied', 'system-bound Source evidence should apply successfully');
  assert(getWikiDoc(dataRoot, repairedEvidenceItem.targetPath)?.freshness_status === 'current', 'applied system-bound Wiki should be current');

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
  let streamedMaterializeText = '';
  let streamedMaterializeReasoning = '';
  const llmMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-smoke.local/v1/chat/completions',
    model: 'materialize-smoke-model',
    onDelta: (event) => {
      streamedMaterializeText += String(event?.delta || '');
      streamedMaterializeReasoning += String(event?.reasoning || '');
    },
    fetchImpl: async (_url, options) => {
      capturedMaterializeBody = JSON.parse(String(options?.body || '{}'));
      return streamCompletionResponse([
        reasoningSseChunk('thinking about source structure'),
        sseChunk('# No RAG '),
        sseChunk('Materialize\n\nMaterialize LLM calls should bypass RAG.', 'stop'),
        'data: [DONE]\n\n'
      ]);
    }
  });
  assert(llmMaterialized.provider === 'llm', 'materialize should report llm provider for live calls');
  assert(llmMaterialized.contentMode === 'markdown', 'materialize should use markdown refine mode');
  assert(streamedMaterializeText === '# No RAG Materialize\n\nMaterialize LLM calls should bypass RAG.', 'materialize should stream markdown deltas');
  assert(streamedMaterializeReasoning === 'thinking about source structure', 'materialize should stream reasoning deltas');
  assert(capturedMaterializeBody?.stream === true, 'materialize LLM request should use streaming chat completions');
  assert(!capturedMaterializeBody?.response_format, 'materialize markdown refine should not request JSON mode');
  assert(capturedMaterializeBody?.metadata?.rag?.enabled === false, 'materialize LLM request must disable RAG metadata');
  assert(capturedMaterializeBody?.metadata?.source === 'wiki_materialize', 'materialize LLM request should identify the caller');

  const directV1Attempts: string[] = [];
  const directV1Materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-direct-v1.local/v1/chat/completions',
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
                content: '# Direct V1 Materialize\n\nMaterialize sends raw markdown through the configured OpenAI-compatible endpoint.'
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
  assert(directV1Attempts.length === 1, 'materialize should call only the configured chat completions endpoint');
  assert(directV1Attempts[0] === '/v1/chat/completions', 'materialize should use the configured /v1 chat completions endpoint');

  const frontmatterRaw = addRawSource(dataRoot, {
    title: 'Frontmatter Source',
    path: 'raw/frontmatter-source.md',
    summary: 'Raw source for materialize frontmatter metadata.',
    bodyMarkdown: '# Frontmatter Source\n\nThis source checks that metadata is generated with the wiki body.\n',
    tags: ['metadata']
  });
  const frontmatterMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: frontmatterRaw.path
  }, {}, {
    baseUrl: 'http://materialize-frontmatter.local/v1/chat/completions',
    model: 'materialize-frontmatter-model',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          finish_reason: 'stop',
          message: {
            content: [
              '---',
              'title: Frontmatter Metadata Title',
              'summary: LLM generated summary for wiki registration.',
              'type: guide',
              'category: guides',
              'tags: [frontmatter, llm-meta, registration]',
              '---',
              '# Frontmatter Metadata Title',
              '',
              'This page body is generated in the same LLM materialize request.'
            ].join('\n')
          }
        }]
      }),
      text: async () => ''
    })
  });
  assert(frontmatterMaterialized.document.title === 'Frontmatter Metadata Title', 'frontmatter title should populate materialized title');
  assert(frontmatterMaterialized.document.summary === 'LLM generated summary for wiki registration.', 'frontmatter summary should populate materialized summary');
  assert(frontmatterMaterialized.document.type === 'guide', 'frontmatter type should populate materialized type');
  assert(frontmatterMaterialized.document.category === 'guides', 'frontmatter category should populate materialized category');
  assert(frontmatterMaterialized.document.tags.includes('frontmatter'), 'frontmatter tags should populate materialized tags');
  assert(!frontmatterMaterialized.document.bodyMarkdown.startsWith('---'), 'frontmatter should be stripped from materialized body');
  const frontmatterSaved = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: frontmatterMaterialized.document.type,
    category: frontmatterMaterialized.document.category,
    path: frontmatterMaterialized.document.targetPath,
    title: frontmatterMaterialized.document.title,
    summary: frontmatterMaterialized.document.summary,
    tags: frontmatterMaterialized.document.tags,
    bodyMarkdown: frontmatterMaterialized.document.bodyMarkdown,
    claims: frontmatterMaterialized.document.claims,
    evidence: frontmatterMaterialized.document.evidence
  });
  const frontmatterLoaded = getWikiDoc(dataRoot, frontmatterSaved.path);
  assert(frontmatterLoaded.type === 'guide', 'saved frontmatter type should persist');
  assert(frontmatterLoaded.category === 'guides', 'saved frontmatter category should persist');
  assert(frontmatterLoaded.summary === 'LLM generated summary for wiki registration.', 'saved frontmatter summary should persist');
  assert(frontmatterLoaded.tags.includes('llm-meta'), 'saved frontmatter tags should persist');

  const thinkingBodies: any[] = [];
  const thinkingMaterialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-thinking.local/v1/chat/completions',
    model: 'gemma4:26b',
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(String(options?.body || '{}'));
      thinkingBodies.push(body);
      if (body.response_format) {
        return {
          ok: false,
          status: 400,
          text: async () => 'markdown materialize should not request response_format',
          json: async () => ({ detail: 'markdown materialize should not request response_format' })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: '# Thinking Markdown Materialize\n\nMaterialize keeps thinking enabled for thinking model ids.'
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(thinkingMaterialized.document.targetPath === 'wiki/sources/thinking-markdown-materialize.md', 'thinking markdown materialize path mismatch');
  assert(thinkingBodies.length === 1, 'materialize should make one markdown refine request');
  assert(thinkingBodies[0]?.stream === true, 'materialize markdown request should stream');
  assert(thinkingBodies[0]?.think === true, 'materialize should keep thinking enabled for local thinking model ids');
  assert(!thinkingBodies[0]?.response_format, 'materialize markdown request should omit response_format');
  assert(thinkingBodies[0]?.metadata?.rag?.enabled === false, 'markdown materialize should preserve RAG bypass metadata');

  const knownUnsupportedBodies: any[] = [];
  const knownUnsupported = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-known-unsupported.local/v1/chat/completions',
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
              content: '# Known Plain Markdown Materialize\n\nMaterialize does not depend on JSON mode for known plain-text models.'
            }
          }]
        }),
        text: async () => ''
      };
    }
  });
  assert(knownUnsupported.document.targetPath === 'wiki/sources/known-plain-markdown-materialize.md', 'known plain-text model should still materialize');
  assert(knownUnsupportedBodies.length === 1, 'known plain-text model should not need a JSON retry');
  assert(!knownUnsupportedBodies[0]?.response_format, 'known plain-text model should omit response_format on the first request');

  const raceRawV1 = addRawSource(dataRoot, {
    title: 'Materialize Race Source',
    path: 'raw/materialize-race.md',
    bodyMarkdown: '# Materialize Race Source\n\nRevision one race evidence.\n'
  });
  let raceError = null;
  try {
    await materializeRawSourceWithLlm(dataRoot, { path: raceRawV1.path }, {}, {
      baseUrl: 'http://materialize-race.local/v1/chat/completions',
      model: 'materialize-race-model',
      fetchImpl: async () => {
        replaceRawSource(dataRoot, {
          path: raceRawV1.path,
          bodyMarkdown: '# Materialize Race Source\n\nRevision two changed during the LLM call.\n',
          expectedSourceRevision: raceRawV1.source_revision,
          baseContentHash: raceRawV1.content_hash
        });
        const response = JSON.stringify({
          changes: [{
            path: 'wiki/sources/materialize-race.md',
            title: 'Materialize Race Wiki',
            type: 'source_summary',
            category: 'sources',
            summary: 'Revision one response.',
            bodyMarkdown: '# Materialize Race Wiki\n\nRevision one response.\n'
          }]
        });
        return streamCompletionResponse([sseChunk(response, 'stop'), 'data: [DONE]\n\n']);
      }
    });
  } catch (err) {
    raceError = err;
  }
  assert(String(raceError?.message || '').includes('wiki_materialize_source_conflict'), 'materialize must revalidate raw revision/hash after the LLM call');
  assert(listWikiChangeSets(dataRoot, { sourcePath: raceRawV1.path }).length === 0, 'source race must not persist a misattributed draft');
  assert(!getWikiDoc(dataRoot, 'wiki/sources/materialize-race.md'), 'source race must not write the proposed Wiki page');

  const lateMarker = 'LATE_CHUNK_FACT_OMEGA_92731';
  const longBody = `# Long Budget Source\n\nEARLY_CHUNK_FACT_ALPHA_1042\n\n${'x'.repeat(38400)}\n\n${lateMarker}\n`;
  const longRaw = addRawSource(dataRoot, {
    title: 'Long Budget Source',
    path: 'raw/long-budget-source.md',
    bodyMarkdown: longBody
  });
  let chunkExtractCalls = 0;
  let chunkMergeCalls = 0;
  let maxRequestBytes = 0;
  const chunked = await materializeRawSourceWithLlm(dataRoot, { path: longRaw.path }, {}, {
    baseUrl: 'http://materialize-chunk.local/v1/chat/completions',
    model: 'materialize-chunk-model',
    upstreamMaxBytes: 32768,
    fetchImpl: async (_url, options) => {
      const requestText = String(options?.body || '');
      const requestBytes = Buffer.byteLength(requestText, 'utf8');
      maxRequestBytes = Math.max(maxRequestBytes, requestBytes);
      assert(requestBytes <= 32768, `chunk materialize request exceeded upstream cap: ${requestBytes}`);
      let response;
      if (requestText.includes('chunk_merge')) {
        chunkMergeCalls += 1;
        response = {
          summary: 'Merged early and late chunk facts.',
          changes: [{
            path: 'wiki/sources/long-budget-source.md',
            title: 'Long Budget Source Wiki',
            type: 'source_summary',
            category: 'sources',
            summary: 'Merged early and late facts.',
            bodyMarkdown: `# Long Budget Source Wiki\n\nEARLY_CHUNK_FACT_ALPHA_1042\n\n${lateMarker}\n`
          }]
        };
      } else {
        chunkExtractCalls += 1;
        response = {
          summary: `Chunk extraction ${chunkExtractCalls}`,
          changes: [{
            path: `wiki/concepts/chunk-${chunkExtractCalls}.md`,
            title: `Chunk ${chunkExtractCalls}`,
            type: 'concept',
            category: 'concepts',
            summary: `Chunk ${chunkExtractCalls} extracted.`,
            bodyMarkdown: `# Chunk ${chunkExtractCalls}\n`
          }]
        };
      }
      return streamCompletionResponse([
        sseChunk(JSON.stringify(response), 'stop'),
        'data: [DONE]\n\n'
      ]);
    }
  });
  assert(chunkExtractCalls > 1 && chunked.chunkCount === chunkExtractCalls, 'oversized raw source should use multiple chunk extraction calls');
  assert(chunkMergeCalls === 1, 'chunk extraction should finish with exactly one merge call');
  assert(chunked.document.bodyMarkdown.includes(lateMarker), 'chunk merge must preserve information from the end of the raw source');
  assert(maxRequestBytes <= 32768, 'all chunk and merge requests must stay within upstreamMaxBytes');

  assert(tableNames().has('wiki_change_sets'), 'materialize schema should persist reviewable change sets');
  assert(tableNames().has('wiki_change_set_items'), 'materialize schema should persist per-document change-set items');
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
