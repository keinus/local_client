/* eslint-disable no-console */
const path = require('node:path');
const { readRendererSources, rendererFilesContaining } = require('./renderer-source-index');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const root = path.resolve(__dirname, '..', '..');
  const rendererSources = readRendererSources(root);
  const replacementCharacterFiles = rendererFilesContaining(rendererSources, '�');
  assert(
    replacementCharacterFiles.length === 0,
    `renderer should not contain replacement characters: ${replacementCharacterFiles.join(', ')}`
  );
  assert(
    rendererFilesContaining(rendererSources, '승인이 필요합니다').length > 0,
    'agentic approval banner text should be present'
  );
  assert(
    rendererFilesContaining(rendererSources, 'Agentic 작업을 계속하려면').length > 0,
    'agentic waiting text should be present'
  );
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
