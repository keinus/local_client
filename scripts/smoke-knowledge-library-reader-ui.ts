/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const view = read('renderer/features/knowledge/view.ts');
  const styles = read('renderer/styles-v3/60-knowledge.css');
  assert(view.includes('data-knowledge-open-document-list'), 'document-list action missing');
  assert(view.includes('data-knowledge-add-data'), 'single data-add action missing');
  assert(!view.includes('data-wiki-import-markdown-folder>'), 'Markdown import must leave the permanent header');
  assert(view.includes('renderWikiExplorer'), 'compact Wiki explorer renderer missing');
  assert(view.includes('renderSourceExplorer'), 'secondary Sources explorer renderer missing');
  assert(view.includes('wiki-library-skeleton'), 'library loading skeleton missing');
  assert(view.includes('data-wiki-retry-document'), 'document retry action missing');
  assert(styles.includes('--wiki-explorer-width: 200px'), 'desktop explorer default must be 200px');
  assert(styles.includes('minmax(0, 1fr)'), 'reader track must remain fluid');
  console.log(JSON.stringify({ ok: true, suite: 'knowledge-library-reader-ui' }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
