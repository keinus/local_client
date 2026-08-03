/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  rendererSourceFiles,
  readRendererSources,
  rendererSourceText,
  rendererFilesContaining,
  rendererContains
} = require('./renderer-source-index');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-source-index-'));
  try {
    const nestedDir = path.join(fixtureRoot, 'renderer', 'features', 'chat');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureRoot, 'renderer', 'app.ts'), 'const entryMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'view.ts'), 'const nestedMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'types.d.ts'), 'declare const ignoredMarker: true;\n', 'utf8');

    const files = rendererSourceFiles(fixtureRoot);
    const sources = readRendererSources(fixtureRoot);
    assert(files.length === 2, `expected 2 renderer sources, got ${files.length}`);
    assert(
      [...sources.keys()].join(',') === 'renderer/app.ts,renderer/features/chat/view.ts',
      'renderer source order mismatch'
    );
    assert(
      rendererSourceText(sources, 'renderer/app.ts').includes('entryMarker'),
      'exact source lookup failed'
    );
    assert(
      rendererFilesContaining(sources, /nestedMarker/g).join(',') === 'renderer/features/chat/view.ts',
      'regex search failed'
    );
    assert(rendererContains(sources, 'entryMarker'), 'string search failed');
    assert(!rendererContains(sources, 'ignoredMarker'), '.d.ts files must be excluded');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
