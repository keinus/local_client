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

const LEGACY_ADMIN_ACCENTS = Object.freeze([
  '#39b88f', '#52cfa5', 'rgba(57, 184, 143', 'rgba(82, 207, 165',
  'linear-gradient(90deg, rgba(57, 184, 143'
]);

const LEGACY_CHAT_ACCENTS = Object.freeze([
  '#3f837b', '#2f6f68', 'rgba(63, 131, 123', '#fbfcfc', '#edf7f5'
]);

const LEGACY_AGENTIC_ACCENTS = Object.freeze([
  '#1f806f', '#3b8c7c', 'rgba(31, 128, 111', '#eaf5f2', '#dcf3eb', '#edf7f4'
]);

const LEGACY_KNOWLEDGE_ACCENTS = Object.freeze([
  '#3f837b', 'rgba(63, 131, 123', '#eef5f4', '#edf7f5', '#fbfcfc'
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

function checkAdminTheme() {
  const admin = read('renderer/styles-v3/70-admin.css');
  assertIncludes(admin, '--admin-bg: var(--v3-bg);', 'Admin background should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent: var(--v3-accent);', 'Admin accent should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent-strong: var(--v3-accent-strong);', 'Admin strong accent changed');
  assertIncludes(admin, '--admin-accent-soft: var(--v3-accent-soft);', 'Admin selected tint changed');
  assertExcludesAny(admin, LEGACY_ADMIN_ACCENTS, 'Admin');
}

function checkChatTheme() {
  const chat = read('renderer/styles-v3/40-chat.css');
  const markdown = read('renderer/styles-v3/80-markdown.css');
  assertIncludes(chat, '#view-workspace {', 'Chat theme scope missing');
  assertIncludes(chat, 'background: var(--v3-bg);', 'Chat root should use slate background');
  assertIncludes(chat, '.conversation-stage-head', 'Chat command bar selector missing');
  assertIncludes(chat, '.workspace-message-stage', 'Chat message canvas selector missing');
  assertIncludes(markdown, 'color: var(--v3-text);', 'Markdown text should use slate text');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|edf7f5)/i.test(`${chat}\n${markdown}`), 'Chat retained a light work surface');
  assertExcludesAny(`${chat}\n${markdown}`, LEGACY_CHAT_ACCENTS, 'Chat');
}

function checkAgenticTheme() {
  const agentic = read('renderer/styles-v3/50-agentic.css');
  assertIncludes(agentic, '#view-agentic {', 'Agentic theme scope missing');
  assertIncludes(agentic, '.agentic-run-canvas', 'Agentic run canvas selector missing');
  assertIncludes(agentic, '.agentic-work-inspector', 'Agentic inspector selector missing');
  assertIncludes(agentic, '[data-agentic-run-status=', 'Agentic semantic status selector missing');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|f8faf9|f3f7f5)/i.test(agentic), 'Agentic retained a light work surface');
  assertExcludesAny(agentic, LEGACY_AGENTIC_ACCENTS, 'Agentic');
}

function checkKnowledgeTheme() {
  const knowledge = [
    read('renderer/styles-v3/60-knowledge.css'),
    read('renderer/styles-v3/90-responsive.css')
  ].join('\n');
  assertIncludes(knowledge, '#view-knowledge {', 'Knowledge theme scope missing');
  assertIncludes(knowledge, '.knowledge-detail-host', 'Knowledge detail host selector missing');
  assertIncludes(knowledge, '.wiki-explorer', 'Knowledge explorer selector missing');
  assertIncludes(knowledge, '.knowledge-editor-panel', 'Knowledge editor selector missing');
  assertIncludes(knowledge, '.wiki-change-set-review', 'Knowledge review selector missing');
  assert(knowledge.includes('.wiki-document-info-drawer'), 'Knowledge document-info surface missing');
  assert(knowledge.includes('.knowledge-add-data-workspace'), 'Knowledge data-add surface missing');
  assert(!/\.wiki-page-markdown-section[^}]*background:\s*(?:#fff|white)/i.test(knowledge), 'Wiki reader returned to a white surface');
  assert(!/background:\s*#(?:fff|ffffff|fbfcfc|eef5f4|edf7f5)/i.test(knowledge), 'Knowledge retained a light work surface');
  assertExcludesAny(knowledge, LEGACY_KNOWLEDGE_ACCENTS, 'Knowledge');
}

function checkCrossSurfaceSmokeContract() {
  const packageJson = JSON.parse(read('package.json'));
  const smokePath = path.join(repoRoot, 'scripts', 'smoke-cross-surface-ui.ts');
  assert(fs.existsSync(smokePath), 'cross-surface CDP smoke is missing');
  assertIncludes(
    String(packageJson.scripts?.['smoke:cross-surface-ui'] || ''),
    'smoke-cross-surface-ui.js',
    'cross-surface package script is missing'
  );
  const smoke = fs.readFileSync(smokePath, 'utf8');
  for (const view of ['workspace', 'agentic', 'knowledge', 'admin']) {
    assertIncludes(smoke, `'${view}'`, `cross-surface smoke is missing ${view}`);
  }
  for (const width of ['1440', '1024', '760']) {
    assertIncludes(smoke, width, `cross-surface smoke is missing ${width}px coverage`);
  }
  assertIncludes(smoke, 'SLATE_UI_CAPTURE_DIR', 'cross-surface capture opt-in is missing');
  assertIncludes(smoke, 'Page.captureScreenshot', 'cross-surface screenshot capture is missing');
}

function main() {
  checkSharedTheme();
  checkAdminTheme();
  checkChatTheme();
  checkAgenticTheme();
  checkKnowledgeTheme();
  checkCrossSurfaceSmokeContract();
  console.log(JSON.stringify({ ok: true, theme: 'slate', surfaces: ['shared', 'shell', 'admin', 'chat', 'agentic', 'knowledge'] }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
