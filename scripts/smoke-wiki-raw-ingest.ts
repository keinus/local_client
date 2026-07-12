/* eslint-disable no-console */
const {
  initWiki,
  addRawSource,
  replaceRawSource,
  getWikiDoc,
  suggestSplit
} = require('../src/wikiStore');
const { assert, tempDataRoot, sampleRawMarkdown } = require('./wiki-smoke-utils');

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-raw');
  initWiki(dataRoot);

  const raw = addRawSource(dataRoot, {
    title: 'Karpathy Notes',
    path: 'raw/karpathy-notes.md',
    sourceUri: 'https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f',
    bodyMarkdown: sampleRawMarkdown('Karpathy Notes'),
    tags: ['karpathy', 'llm']
  });
  assert(raw.layer === 'raw', 'raw layer mismatch');
  assert(raw.immutable === 1, 'raw source should be immutable');
  assert(raw.source_revision === 1, 'initial source_revision should be 1');

  const loaded = getWikiDoc(dataRoot, 'raw/karpathy-notes.md');
  assert(loaded.id === raw.id, 'raw lookup mismatch');

  const replaced = replaceRawSource(dataRoot, {
    path: 'raw/karpathy-notes.md',
    title: 'Karpathy Notes',
    bodyMarkdown: `${sampleRawMarkdown('Karpathy Notes')}\nAdditional edited source text.\n`
  });
  assert(replaced.path === raw.path, 'replace should keep path');
  assert(replaced.id === raw.id, 'replace should preserve the stable raw source id');
  assert(Number(replaced.source_revision) === 2, 'replace should increment source_revision');

  const split = suggestSplit({ bodyMarkdown: '# A\n\nbody\n\n## B\n\nbody' });
  assert(split.length === 2, 'split suggestion should use headings without automatic chunking');
  const tooLarge = addRawSource(dataRoot, {
    title: 'Too Large',
    path: 'raw/too-large.md',
    bodyMarkdown: `${'# Too Large\n\n'}${'x'.repeat(100)}`
  }, { maxRawSourceChars: 32 });
  assert(tooLarge.status === 'split_required', 'large raw source should request split approval');
  assert(!getWikiDoc(dataRoot, 'raw/too-large.md'), 'split_required raw source should not be stored automatically');
  console.log(JSON.stringify({ ok: true, source_revision: replaced.source_revision }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
