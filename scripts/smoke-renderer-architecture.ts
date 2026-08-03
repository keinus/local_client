/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRendererSources } = require('./renderer-source-index');
const {
  unresolvedRendererIdentifiers,
  rendererDependencyViolations,
  assertSoleRendererEntry,
  assertRendererModuleApi
} = require('./renderer-architecture');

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

function withFixture(files, operation) {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-architecture-'));
  try {
    for (const [relativePath, source] of Object.entries(files)) {
      const absolutePath = path.join(fixtureRoot, relativePath);
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, source, 'utf8');
    }
    return operation(fixtureRoot);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

function assertDependencyViolation(files, kind) {
  withFixture(files, (fixtureRoot) => {
    const violations = rendererDependencyViolations(fixtureRoot);
    assert(violations.length === 1, `expected one ${kind} violation, got ${JSON.stringify(violations)}`);
    assert(violations[0].kind === kind, `expected ${kind}, got ${violations[0].kind}`);
  });
}

function checkDependencyRules() {
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../knowledge/view');\n",
    'renderer/features/knowledge/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../state');\n",
    'renderer/state.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../app');\n",
    'renderer/app.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/shared/dom.ts': "require('../features/chat/view');\n",
    'renderer/features/chat/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/shared/dom.ts': "require('../state');\n",
    'renderer/state.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/state.ts': "require('./features/chat/view');\n",
    'renderer/features/chat/view.ts': 'module.exports = {};\n'
  }, 'forbidden-renderer-layer');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('./missing');\n"
  }, 'unresolved-relative-require');
  assertDependencyViolation({
    'renderer/features/chat/view.ts': "require('../../../src/ipc');\n",
    'src/ipc.ts': 'module.exports = {};\n'
  }, 'external-renderer-require');

  withFixture({
    'renderer/app.ts': [
      "require('./state');",
      "require('./shared/dom');",
      "require('./features/chat/view');",
      ''
    ].join('\n'),
    'renderer/state.ts': "require('./shared/dom');\n",
    'renderer/shared/dom.ts': "require('./format');\n",
    'renderer/shared/format.ts': 'module.exports = {};\n',
    'renderer/features/chat/view.ts': "require('./controller');\nrequire('../../shared/dom');\n",
    'renderer/features/chat/controller.ts': 'module.exports = {};\n'
  }, (fixtureRoot) => {
    const violations = rendererDependencyViolations(fixtureRoot);
    assert(violations.length === 0, `allowed dependency graph failed: ${JSON.stringify(violations)}`);
  });
}

function checkModuleApiContract() {
  withFixture({
    'renderer/features/chat/index.ts': [
      'function createChatFeature() {',
      '  function mount() {}',
      '  function render() {}',
      '  function bindEvents() {}',
      '  return { mount, render, bindEvents };',
      '}',
      'module.exports = { createChatFeature };',
      ''
    ].join('\n')
  }, (fixtureRoot) => {
    const sources = readRendererSources(fixtureRoot);
    assertRendererModuleApi(sources, {
      relativePath: 'renderer/features/chat/index.ts',
      factoryName: 'createChatFeature',
      members: ['mount', 'render', 'bindEvents']
    });
    assertThrows(
      () => assertRendererModuleApi(sources, {
        relativePath: 'renderer/features/chat/index.ts',
        factoryName: 'createKnowledgeFeature',
        members: []
      }),
      'renderer_factory_not_exported:renderer/features/chat/index.ts:createKnowledgeFeature'
    );
    assertThrows(
      () => assertRendererModuleApi(sources, {
        relativePath: 'renderer/features/chat/index.ts',
        factoryName: 'createChatFeature',
        members: ['missingMember']
      }),
      'renderer_factory_member_missing:renderer/features/chat/index.ts:createChatFeature:missingMember'
    );
  });
}

function checkSoleEntryContract() {
  withFixture({
    'scripts/build-renderer.ts': [
      'async function buildRendererApp(rootDir) {',
      '  return esbuild.build({',
      "    entryPoints: [path.join(rootDir, 'renderer', 'app.ts'), path.join(rootDir, 'renderer', 'other.ts')],",
      '    bundle: true,',
      "    format: 'iife',",
      "    platform: 'browser'",
      '  });',
      '}',
      ''
    ].join('\n')
  }, (fixtureRoot) => {
    assertThrows(() => assertSoleRendererEntry(fixtureRoot), 'renderer_entry_points_invalid');
  });
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-architecture-'));
  try {
    const rendererDir = path.join(fixtureRoot, 'renderer');
    fs.mkdirSync(rendererDir, { recursive: true });
    fs.writeFileSync(path.join(rendererDir, 'app.ts'), [
      "const row = { label: 'ready' };",
      'function run() {',
      '  console.log(window.location.href, row.label);',
      '  missingRendererName();',
      '}',
      'run();',
      ''
    ].join('\n'), 'utf8');

    const issues = unresolvedRendererIdentifiers(fixtureRoot);
    assert(issues.length === 1, `expected 1 unresolved identifier, got ${JSON.stringify(issues)}`);
    assert(issues[0].relativePath === 'renderer/app.ts', 'unresolved identifier path mismatch');
    assert(issues[0].line === 4, `unresolved identifier line mismatch: ${issues[0].line}`);
    assert(issues[0].column === 3, `unresolved identifier column mismatch: ${issues[0].column}`);
    assert(issues[0].name === 'missingRendererName', `unresolved identifier name mismatch: ${issues[0].name}`);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }

  const repoRoot = path.resolve(__dirname, '..', '..');
  const realIssues = unresolvedRendererIdentifiers(repoRoot);
  assert(
    realIssues.length === 0,
    `unresolved renderer identifiers:\n${JSON.stringify(realIssues, null, 2)}`
  );
  checkDependencyRules();
  checkModuleApiContract();
  checkSoleEntryContract();
  const realViolations = rendererDependencyViolations(repoRoot);
  assert(
    realViolations.length === 0,
    `renderer dependency violations:\n${JSON.stringify(realViolations, null, 2)}`
  );
  assertSoleRendererEntry(repoRoot);
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
