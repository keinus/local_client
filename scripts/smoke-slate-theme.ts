/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, expected, message) {
  assert(source.includes(expected), message);
}

function assertExcludesAny(source, values, label) {
  for (const value of values) {
    assert(!source.toLowerCase().includes(String(value).toLowerCase()), `${label} retained ${value}`);
  }
}

const LEGACY_SHELL_ACCENTS = Object.freeze([
  '#3f837b', '#2f6f68', '#4d968d', '#34766f',
  'rgba(63, 131, 123', 'rgba(105, 181, 171'
]);

function checkSharedTheme() {
  const html = read('renderer/index.html');
  const tokens = read('renderer/styles-v3/00-tokens.css');
  const shell = read('renderer/styles-v3/30-shell.css');
  const expectedTokens = {
    '--v3-bg': '#0c1118',
    '--v3-surface': '#131b26',
    '--v3-surface-soft': '#1a2533',
    '--v3-surface-strong': '#202d3d',
    '--v3-nav': '#0f1621',
    '--v3-line': '#304054',
    '--v3-line-strong': '#41556d',
    '--v3-text': '#eef2f7',
    '--v3-text-soft': '#9ba8b8',
    '--v3-text-faint': '#748297',
    '--v3-accent': '#6f8fb7',
    '--v3-accent-strong': '#94afd0',
    '--v3-warning': '#c59a5a',
    '--v3-danger': '#d4777b'
  };
  for (const [name, value] of Object.entries(expectedTokens)) {
    assertIncludes(tokens, `${name}: ${value};`, `shared token changed: ${name}`);
  }
  assertIncludes(tokens, '--v3-accent-soft: rgba(111, 143, 183, 0.16);', 'selected tint changed');
  assertIncludes(tokens, '--v3-success: var(--v3-accent);', 'success should reuse slate accent');
  assertIncludes(html, '<meta name="color-scheme" content="dark" />', 'Chromium dark color scheme missing');
  assertExcludesAny(`${tokens}\n${shell}`, LEGACY_SHELL_ACCENTS, 'shared shell');
}

function main() {
  checkSharedTheme();
  console.log(JSON.stringify({ ok: true, theme: 'slate', surfaces: ['shared', 'shell'] }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
