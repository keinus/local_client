/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { readKnowledgeStyles } = require('./renderer-style-sources');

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

function assertInheritsSharedPalette(source, label) {
  const override = source.match(/^\s*(--v3-(?:bg|nav(?:-soft)?|surface[\w-]*|line[\w-]*|text(?:-soft|-faint)?|accent[\w-]*|(?:success|warning|danger)(?:-soft)?)|--primary-foreground)\s*:/m);
  assert(!override, `${label} must inherit ${override?.[1]} from the shared palette`);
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
  const conversations = read('renderer/styles-v3/95-conversations.css');
  const theme = read('renderer/features/shell/theme.ts');
  const expectedTokens = {
    '--background': '#000000',
    '--foreground': '#e8ebf2',
    '--card': '#1e1e1e',
    '--primary': '#91b5ff',
    '--primary-foreground': '#112244',
    '--border': '#3c3c3c',
    '--input': '#555555',
    '--sidebar': '#181818',
    '--sidebar-foreground': 'var(--foreground)',
    '--v3-bg': 'var(--background)',
    '--v3-surface': 'var(--card)',
    '--v3-nav': 'var(--sidebar)',
    '--v3-line': 'var(--border)',
    '--v3-text': 'var(--foreground)',
    '--v3-accent': 'var(--primary)',
    '--v3-danger': 'var(--destructive)'
  };
  for (const [name, value] of Object.entries(expectedTokens)) {
    assertIncludes(tokens, `${name}: ${value};`, `shared token changed: ${name}`);
  }
  assertIncludes(tokens, " :root[data-theme='light']".trim(), 'light theme override missing');
  assertIncludes(tokens, '--v3-accent-soft: rgba(var(--accent-soft-rgb), 0.16);', 'selected tint changed');
  assertIncludes(tokens, '--v3-success: var(--success);', 'success semantic token changed');
  assertIncludes(tokens, '--v3-nav-height: 48px;', 'desktop navigation height changed');
  assertRuleUsesToken(shell, '.app-shell', 'grid-template-rows', ['var(--v3-nav-height) minmax(0, 1fr)'], 'shared header height');
  assert(!conversations.includes('data-active-view'), 'shared shell and palette must not be scoped to conversation views');
  assertIncludes(html, '<html lang="ko" data-theme="light">', 'light theme must be the initial document theme');
  assertIncludes(html, '<meta name="color-scheme" content="dark light" />', 'Chromium dual color scheme missing');
  assertIncludes(html, '<p class="brand-title">개인 기록</p>', 'Korean product name missing');
  assertIncludes(html, '<p class="brand-sub">Private Archive</p>', 'English product name missing');
  assertIncludes(html, 'data-theme-choice="dark"', 'dark theme choice missing');
  assertIncludes(html, 'data-theme-choice="light"', 'light theme choice missing');
  assertIncludes(theme, "const THEME_STORAGE_KEY = 'private-archive-theme';", 'theme storage key missing');
  assertIncludes(theme, "const DEFAULT_THEME = 'light';", 'light default theme missing');
  assertIncludes(theme, 'window.localStorage?.setItem(THEME_STORAGE_KEY, theme);', 'theme persistence missing');
  assertRuleUsesToken(shell, '.nav-overview', 'display', ['none'], 'sidebar summary');
  assertRuleUsesToken(shell, '.menu-item-detail', 'display', ['none'], 'primary navigation detail');
  assertExcludesAny(`${tokens}\n${shell}`, LEGACY_SHELL_ACCENTS, 'shared shell');
}

function checkAdminTheme() {
  const admin = read('renderer/styles-v3/70-admin.css');
  assertInheritsSharedPalette(admin, 'Admin');
  assertIncludes(admin, '--admin-bg: var(--v3-bg);', 'Admin background should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent: var(--v3-accent);', 'Admin accent should delegate to shared tokens');
  assertIncludes(admin, '--admin-accent-strong: var(--v3-accent-strong);', 'Admin strong accent changed');
  assertIncludes(admin, '--admin-accent-soft: var(--v3-accent-soft);', 'Admin selected tint changed');
  assertIncludes(admin, 'color-scheme: inherit;', 'Admin shared color scheme missing');
  assertIncludes(admin, 'background: var(--admin-surface);', 'Admin shared surface missing');
  assertExcludesAny(admin, LEGACY_ADMIN_ACCENTS, 'Admin');
}

function checkChatTheme() {
  const chat = read('renderer/styles-v3/40-chat.css');
  const markdown = read('renderer/styles-v3/80-markdown.css');
  assertIncludes(chat, '#view-workspace {', 'Chat theme scope missing');
  assertIncludes(chat, 'background: var(--v3-bg);', 'Chat root should use the shared background');
  assertIncludes(chat, '.conversation-stage-head', 'Chat command bar selector missing');
  assertIncludes(chat, '.workspace-message-stage', 'Chat message canvas selector missing');
  assertIncludes(markdown, 'color: var(--v3-text);', 'Markdown text should use semantic text');
  assertExcludesAny(`${chat}\n${markdown}`, LEGACY_CHAT_ACCENTS, 'Chat');
}

function checkAgenticTheme() {
  const agentic = read('renderer/styles-v3/50-agentic.css');
  const workbench = read('renderer/styles-v3/96-agentic-prototype.css');
  assertInheritsSharedPalette(`${agentic}\n${workbench}`, 'Agentic');
  assert(!/^\s*--conversation-(?:history|input|selected|send(?:-text)?)\s*:/m.test(workbench),
    'Agentic workbench must inherit the Chat conversation colors');
  assert(!workbench.includes('color-scheme: dark;'), 'Agentic history must follow the selected theme');
  assertIncludes(agentic, '#view-agentic {', 'Agentic theme scope missing');
  assertIncludes(agentic, '.agentic-run-canvas', 'Agentic run canvas selector missing');
  assertIncludes(agentic, '.agentic-work-inspector', 'Agentic inspector selector missing');
  assertIncludes(agentic, '[data-agentic-run-status=', 'Agentic semantic status selector missing');
  assertExcludesAny(agentic, LEGACY_AGENTIC_ACCENTS, 'Agentic');
}

function checkKnowledgeTheme() {
  const tokens = read('renderer/styles-v3/00-tokens.css');
  const knowledgeStyles = readKnowledgeStyles(repoRoot);
  const markdownStyles = read('renderer/styles-v3/80-markdown.css');
  const responsiveStyles = read('renderer/styles-v3/90-responsive.css');
  const view = read('renderer/features/knowledge/view.ts');
  const knowledge = [knowledgeStyles, markdownStyles, responsiveStyles].join('\n');
  assertIncludes(knowledge, '#view-knowledge {', 'Knowledge theme scope missing');
  assertIncludes(knowledgeStyles, '--knowledge-canvas: var(--v3-bg);', 'Knowledge canvas must inherit the shared baseline');
  assertIncludes(knowledgeStyles, '--knowledge-reader: var(--v3-surface);', 'Knowledge reader must inherit the shared surface');
  assertIncludes(knowledge, '.knowledge-detail-host', 'Knowledge detail host selector missing');
  assertIncludes(knowledge, '.wiki-explorer', 'Knowledge explorer selector missing');
  assertIncludes(knowledge, '.knowledge-editor-panel', 'Knowledge editor selector missing');
  assertIncludes(knowledge, '.wiki-change-set-review', 'Knowledge review selector missing');
  assert(knowledge.includes('.knowledge-utility-rail'), 'Knowledge utility rail surface missing');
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
    markdownStyles,
    '.markdown-viewer th',
    'background',
    ['var(--v3-surface-soft)'],
    'Knowledge table header'
  );
  assertRuleUsesToken(
    markdownStyles,
    '.markdown-viewer',
    'color',
    ['var(--v3-text)'],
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
    'id="knowledgeUtilityRail" class="knowledge-utility-rail"',
    'Knowledge context must retain its utility-rail style owner'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge .knowledge-utility-rail',
    'background',
    ['var(--knowledge-explorer)'],
    'Knowledge utility rail'
  );
  assertRuleUsesToken(
    knowledgeStyles,
    '#view-knowledge',
    'color',
    ['var(--v3-text)'],
    'Knowledge utility rail inherited text'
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
  assertIncludes(smoke, 'data-knowledge-context-tab', 'cross-surface Knowledge context exercise is missing');
  assertIncludes(smoke, 'data-knowledge-add-data', 'cross-surface data-add exercise is missing');
  assertIncludes(smoke, 'snapshot.documentInfoRect.width === 0 || snapshot.documentInfoRect.left >= viewport.width', 'cross-surface 1024px context drawer gate is missing');
  assertIncludes(smoke, 'requiredGuardSelectors', 'cross-surface required guard non-vacuity is missing');
}

function main() {
  checkSharedTheme();
  checkAdminTheme();
  checkChatTheme();
  checkAgenticTheme();
  checkKnowledgeTheme();
  checkCrossSurfaceSmokeContract();
  console.log(JSON.stringify({ ok: true, theme: 'private-archive-quiet-ledger', surfaces: ['shared', 'shell', 'admin', 'chat', 'agentic', 'knowledge'] }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
