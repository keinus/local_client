/* eslint-disable no-console */
const {
  initWiki,
  addRawSource,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function materializeBlockIdsFromBody(body) {
  const promptText = JSON.stringify(body?.messages || []);
  return [...new Set(promptText.match(/source-block-[a-z0-9_-]+/gi) || [])]
    .filter((blockId) => blockId.length > 'source-block-'.length + 6);
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-materialize-continuation');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'Continuation Source',
    path: 'raw/continuation-source.md',
    bodyMarkdown: '# Continuation Source\n\nThe continuation keeps the complete materialized document.\n'
  });
  let requestCount = 0;
  let responseText = '';
  let splitAt = 0;
  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl: 'http://materialize-continuation.local/v1/chat/completions',
    model: 'materialize-continuation-model',
    fetchImpl: async (_url, options) => {
      requestCount += 1;
      const body = JSON.parse(String(options?.body || '{}'));
      if (requestCount === 1) {
        const blockIds = materializeBlockIdsFromBody(body);
        assert(blockIds.length === 2, 'continuation fixture should receive both stable source block IDs');
        const bodyMarkdown = '# Continuation Source\n\nThe continuation keeps the complete materialized document.\n';
        responseText = JSON.stringify({
          title: 'Continuation Source',
          summary: 'The continuation keeps one complete reviewable document.',
          tags: ['materialize', 'continuation'],
          bodyMarkdown,
          claims: blockIds.map((blockId, index) => ({
            claimId: `continuation-claim-${index + 1}`,
            text: index === 0 ? 'Continuation Source' : 'The continuation keeps the complete materialized document.',
            sourceUnitIds: [blockId],
            bodyExcerpt: index === 0 ? 'Continuation Source' : 'The continuation keeps the complete materialized document.'
          })),
          omissions: []
        });
        splitAt = Math.floor(responseText.length * 0.58);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              finish_reason: 'length',
              message: { content: responseText.slice(0, splitAt) }
            }]
          }),
          text: async () => ''
        };
      }

      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const lastUser = messages.filter((message) => String(message?.role || '') === 'user').at(-1);
      assert(String(lastUser?.content || '').includes('Continue exactly'), 'materialize continuation must request the exact remaining response');
      assert(
        String(messages.at(-2)?.content || '') === responseText.slice(0, splitAt),
        'materialize continuation must carry the exact accumulated prefix'
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: { content: responseText.slice(splitAt) }
          }]
        }),
        text: async () => ''
      };
    }
  });

  assert(requestCount === 2, 'length-limited direct materialize should use one continuation request');
  assert(materialized.provider === 'llm', 'continued materialize should report the live LLM provider');
  assert(materialized.documents.length === 1, 'continued materialize must still produce one reviewable document');
  assert(materialized.document.bodyMarkdown.includes('complete materialized document'), 'continued materialize must retain the assembled Markdown');
  assert(materialized.coverage?.status === 'complete', 'continued materialize must preserve source coverage');
  console.log(JSON.stringify({ ok: true, requests: requestCount }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
