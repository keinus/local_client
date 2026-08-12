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

function cssRuleBodies(source, selector) {
  const bodies = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  const normalizedSource = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let match;
  while ((match = rulePattern.exec(normalizedSource))) {
    const selectors = match[1]
      .split(',')
      .map((value) => value.trim().replace(/^@media[^\n]*\s+/, ''));
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  return bodies;
}

function assertRuleUsesToken(source, selector, property, allowedTokens, label) {
  const bodies = cssRuleBodies(source, selector);
  assert(bodies.length > 0, `${label} rule missing: ${selector}`);
  const declaration = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i');
  const values = bodies
    .map((body) => body.match(declaration)?.[1]?.trim())
    .filter(Boolean);
  assert(values.length > 0, `${label} ${property} declaration missing: ${selector}`);
  assert(
    values.some((value) => allowedTokens.includes(value)),
    `${label} ${property} must use an approved dark slate token; got ${values.join(', ')}`
  );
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
  const tokens = read('renderer/styles-v3/00-tokens.css');
  const knowledgeStyles = read('renderer/styles-v3/60-knowledge.css');
  const markdownStyles = read('renderer/styles-v3/80-markdown.css');
  const responsiveStyles = read('renderer/styles-v3/90-responsive.css');
  const view = read('renderer/features/knowledge/view.ts');
  const knowledge = [knowledgeStyles, markdownStyles, responsiveStyles].join('\n');
  assertIncludes(knowledge, '#view-knowledge {', 'Knowledge theme scope missing');
  assertIncludes(knowledge, '.knowledge-detail-host', 'Knowledge detail host selector missing');
  assertIncludes(knowledge, '.wiki-explorer', 'Knowledge explorer selector missing');
  assertIncludes(knowledge, '.knowledge-editor-panel', 'Knowledge editor selector missing');
  assertIncludes(knowledge, '.wiki-change-set-review', 'Knowledge review selector missing');
  assert(knowledge.includes('.wiki-document-info-drawer'), 'Knowledge document-info surface missing');
  assert(knowledge.includes('.knowledge-add-data-workspace'), 'Knowledge data-add surface missing');
  for (const [alias, sharedToken] of [
    ['--surface', '--v3-surface'],
    ['--surface-muted', '--v3-surface-soft'],
    ['--surface-dark-soft', '--v3-nav-soft'],
    ['--text', '--v3-text'],
    ['--text-main', '--v3-text'],
    ['--line', '--v3-line']
  ]) {
    assertIncludes(tokens, `${alias}: var(${sharedToken});`, `Knowledge slate alias changed: ${alias}`);
  }
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-page-markdown-section .markdown-viewer th',
    'background',
    ['var(--surface-dark-soft)', 'var(--v3-nav-soft)', 'var(--v3-surface-soft)'],
    'Knowledge table header'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-page-markdown-section .markdown-viewer th',
    'color',
    ['var(--text-main)', 'var(--v3-text)'],
    'Knowledge table header'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-page-markdown-section .markdown-viewer td',
    'background',
    ['var(--surface-muted)', 'var(--v3-surface-soft)'],
    'Knowledge table body'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-page-markdown-section .markdown-viewer td',
    'color',
    ['var(--text)', 'var(--v3-text)'],
    'Knowledge table body'
  );
  assertRuleUsesToken(
    markdownStyles,
    '.markdown-table-wrap',
    'background',
    ['var(--v3-surface)'],
    'shared Markdown table wrapper'
  );
  assertIncludes(
    view,
    'class="wiki-context-drawer wiki-document-info-drawer"',
    'Document Info must retain its dark context-drawer style owner'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-context-drawer',
    'background',
    ['var(--v3-surface)'],
    'Knowledge Document Info drawer'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .wiki-context-drawer',
    'color',
    ['var(--v3-text)'],
    'Knowledge Document Info drawer'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .knowledge-add-data-workspace',
    'background',
    ['var(--surface)', 'var(--v3-surface)'],
    'Knowledge data-add workspace'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge',
    'color',
    ['var(--v3-text)'],
    'Knowledge data-add inherited text'
  );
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
  assertIncludes(smoke, 'cross-surface-fixture-', 'cross-surface Knowledge fixture must be collision-proof');
  assertIncludes(smoke, 'wikiCreateDoc', 'cross-surface Knowledge fixture creation is missing');
  assertIncludes(smoke, 'wikiDeleteDoc', 'cross-surface Knowledge fixture cleanup is missing');
  assertIncludes(smoke, '.markdown-viewer table', 'cross-surface rendered Markdown table gate is missing');
  assertIncludes(smoke, 'data-wiki-toggle-document-info', 'cross-surface Document Info exercise is missing');
  assertIncludes(smoke, 'data-knowledge-add-data', 'cross-surface data-add exercise is missing');
  assertIncludes(smoke, "data-explorer-drawer='open'", 'cross-surface 1024px explorer overlay gate is missing');
  assertIncludes(smoke, 'requiredGuardSelectors', 'cross-surface required guard non-vacuity is missing');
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
