/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function tempDataRoot(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
}

function tempExportDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-export-`));
}

function sampleRawMarkdown(title = 'Sample Source') {
  return `# ${title}

This source says LLM wiki systems should keep raw sources immutable.
It also says claims need stable evidence identifiers and locators.

## Details

Draft changes should be reviewed through diff and approve steps before they become wiki pages.
`;
}

module.exports = {
  assert,
  tempDataRoot,
  tempExportDir,
  sampleRawMarkdown
};
