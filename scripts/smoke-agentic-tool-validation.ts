/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { initWiki, createWikiDoc } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function expectReject(promise, code) {
  try {
    await promise;
  } catch (err) {
    assert(String(err.message || '').includes(code), `expected ${code}, got ${err.message}`);
    return;
  }
  throw new Error(`expected rejection ${code}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-validation-'));
  initWiki(dataRoot);
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/validation-target.md',
    title: 'Validation Target',
    summary: 'Validation target summary.',
    bodyMarkdown: '# Validation Target\n\nValidation target body.'
  });
  const registry = createAgenticToolRegistry({ dataRoot, wikiConfig: {}, threadId: 'default' });
  assert(registry.toolSpecs().some((tool) => tool.function?.name === 'wiki_get_doc'), 'wiki_get_doc spec missing');
  await expectReject(registry.execute('wiki_get_doc', { path: '../secret.md' }), 'invalid_wiki_path');
  await expectReject(registry.execute('unknown_tool', {}), 'unknown_tool');
  const doc = await registry.execute('wiki_get_doc', { path: 'wiki/concepts/validation-target.md' });
  assert(doc.title === 'Validation Target', 'wiki_get_doc should read safe Wiki path');
  const search = await registry.execute('wiki_search', { query: 'validation target', limit: 2 });
  assert(Array.isArray(search.results) && search.results.length > 0, 'wiki_search should return results');
  console.log(JSON.stringify({ ok: true, results: search.results.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});

