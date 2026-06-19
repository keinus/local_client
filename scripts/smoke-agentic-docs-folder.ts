/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const {
  clearAgenticDocsFolder,
  getAgenticDocsFolder,
  setAgenticDocsFolder
} = require('../src/agentic/docsFolderStore');

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function writeText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
}

async function expectReject(fn, expected) {
  try {
    await fn();
  } catch (err) {
    const text = String(err?.message || err || '');
    assert(text.includes(expected), `expected ${expected}, got ${text}`);
    return;
  }
  throw new Error(`expected rejection ${expected}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-docs-data-'));
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-docs-root-'));
  writeText(path.join(docsRoot, 'guide.md'), [
    '# Airgap Docs Guide',
    '',
    'Agentic can search this file based offline documentation folder.',
    'Use docs_search and docs_read for airgap evidence.'
  ].join('\n'));
  writeText(path.join(docsRoot, 'nested', 'api.txt'), [
    'API Reference',
    '',
    'The docs_read tool returns paged content from a relative file path.'
  ].join('\n'));
  writeText(path.join(docsRoot, 'node_modules', 'ignored.md'), '# Ignored\n\nairgap should not match this ignored folder.');

  let registry = createAgenticToolRegistry({ dataRoot, toolsets: ['docs'] });
  assert(registry.toolSpecs({ toolsets: ['docs'] }).length === 0, 'docs tools should be hidden before folder is configured');
  await expectReject(() => registry.execute('docs_search', { query: 'airgap' }), 'tool_unavailable:docs_search');

  const saved = setAgenticDocsFolder(dataRoot, docsRoot);
  assert(saved.configured === true && saved.exists === true, 'docs folder should be configured');
  assert(getAgenticDocsFolder(dataRoot).stats.fileCount === 2, 'docs scan should include supported files and skip excluded folders');

  registry = createAgenticToolRegistry({ dataRoot, toolsets: ['docs'] });
  const names = registry.toolSpecs({ toolsets: ['docs'] }).map((tool) => tool.function?.name).sort();
  assert(names.includes('docs_search') && names.includes('docs_read') && names.includes('docs_list'), 'docs tools should be exposed when folder exists');

  const listed = await registry.execute('docs_list', { limit: 10 });
  assert(listed.files.length === 2, 'docs_list should return two docs files');
  assert(!listed.files.some((file) => String(file.path || '').includes('node_modules')), 'docs_list should skip excluded dirs');

  const searched = await registry.execute('docs_search', { query: 'airgap evidence', limit: 5 });
  assert(searched.results.length >= 1, 'docs_search should return matching docs');
  assert(searched.results[0].path === 'guide.md', `guide.md should rank first: ${JSON.stringify(searched.results)}`);

  const read = await registry.execute('docs_read', { path: 'guide.md', limit: 1000 });
  assert(read.doc.content.includes('docs_search'), 'docs_read should return file content');
  assert(read.truncated === false, 'short docs_read should not be truncated');

  await expectReject(() => registry.execute('docs_read', { path: '../guide.md' }), 'invalid_docs_path');

  clearAgenticDocsFolder(dataRoot);
  registry = createAgenticToolRegistry({ dataRoot, toolsets: ['docs'] });
  assert(registry.toolSpecs({ toolsets: ['docs'] }).length === 0, 'docs tools should hide after clearing folder');

  console.log(JSON.stringify({ ok: true, files: listed.files.length, results: searched.results.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
