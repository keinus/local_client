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
const {
  rendererDeclaration,
  rendererDeclarationSource,
  rendererFunctionSource,
  commonJsExportNames,
  rendererFactoryMemberNames
} = require('./renderer-ast');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertThrows(operation, expectedMessage) {
  let caught = null;
  try {
    operation();
  } catch (err) {
    caught = err;
  }
  assert(caught, `expected error containing ${expectedMessage}`);
  assert(
    String(caught?.message || caught).includes(expectedMessage),
    `expected error containing ${expectedMessage}, got ${caught?.message || caught}`
  );
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-source-index-'));
  try {
    const nestedDir = path.join(fixtureRoot, 'renderer', 'features', 'chat');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureRoot, 'renderer', 'app.ts'), 'const entryMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'view.ts'), 'const nestedMarker = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'index.ts'), [
      'function createChatFeature() {',
      '  function mount() {}',
      '  const render = () => {};',
      '  return { mount, render };',
      '}',
      'module.exports = { createChatFeature };',
      ''
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'types.d.ts'), 'declare const ignoredMarker: true;\n', 'utf8');

    const files = rendererSourceFiles(fixtureRoot);
    const sources = readRendererSources(fixtureRoot);
    assert(files.length === 3, `expected 3 renderer sources, got ${files.length}`);
    assert(
      [...sources.keys()].join(',') === 'renderer/app.ts,renderer/features/chat/index.ts,renderer/features/chat/view.ts',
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

    const createDeclaration = rendererDeclaration(sources, 'createChatFeature');
    assert(
      createDeclaration.relativePath === 'renderer/features/chat/index.ts',
      'factory path mismatch'
    );
    assert(createDeclaration.startLine === 1, 'factory line mismatch');
    assert(rendererFunctionSource(sources, 'mount').includes('function mount()'), 'nested function lookup failed');
    assert(rendererDeclarationSource(sources, 'render').includes('const render'), 'variable lookup failed');
    assert(
      commonJsExportNames(sources, 'renderer/features/chat/index.ts').join(',') === 'createChatFeature',
      'CommonJS export mismatch'
    );
    assert(
      rendererFactoryMemberNames(sources, 'renderer/features/chat/index.ts', 'createChatFeature').join(',') === 'mount,render',
      'factory API mismatch'
    );
    assertThrows(
      () => rendererFunctionSource(sources, 'missingDeclaration'),
      'renderer_declaration_missing:missingDeclaration'
    );

    const duplicateDir = path.join(fixtureRoot, 'renderer', 'features', 'admin');
    fs.mkdirSync(duplicateDir, { recursive: true });
    fs.writeFileSync(path.join(duplicateDir, 'view.ts'), 'function mount() {}\n', 'utf8');
    const duplicateSources = readRendererSources(fixtureRoot);
    assertThrows(
      () => rendererFunctionSource(duplicateSources, 'mount'),
      'renderer_declaration_duplicate:mount:2'
    );
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }

  const repoRoot = path.resolve(__dirname, '..', '..');
  const rendererSources = readRendererSources(repoRoot);
  assert(
    rendererFunctionSource(rendererSources, 'bootstrap').includes('Promise.allSettled'),
    'real bootstrap lookup failed'
  );
  assert(
    rendererDeclaration(rendererSources, 'state').relativePath === 'renderer/app.ts',
    'real state lookup failed'
  );
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
