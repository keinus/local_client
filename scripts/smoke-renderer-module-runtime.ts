/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

const knowledgeEventOrder = [
  ['view', 'scroll', { passive: true, capture: true }],
  ['view', 'toggle', true],
  ['view', 'input', null],
  ['view', 'change', null],
  ['view', 'change', null],
  ['view', 'change', null],
  ['view', 'change', null],
  ['view', 'change', null],
  ['view', 'keydown', null],
  ['view', 'focusout', null],
  ['view', 'click', null],
  ['window', 'resize', null]
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function checkKnowledgeEventBinding(repoRoot) {
  const registrations = [];
  const resizeHost = {
    addEventListener(type, _listener, options = null) {
      registrations.push(['window', type, options]);
    }
  };
  const host = {
    ownerDocument: { defaultView: resizeHost },
    addEventListener(type, _listener, options = null) {
      registrations.push(['view', type, options]);
    }
  };
  const { bindKnowledgeEvents } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/events.ts'
  );

  bindKnowledgeEvents({ host, state: {}, actions: {} });
  bindKnowledgeEvents({ host, state: {}, actions: {} });

  assert(
    JSON.stringify(registrations) === JSON.stringify(knowledgeEventOrder),
    `Knowledge event order or one-bind contract changed:${JSON.stringify(registrations)}`
  );
}

function main() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-module-runtime-'));
  try {
    fs.mkdirSync(path.join(fixtureRoot, 'renderer'), { recursive: true });
    fs.writeFileSync(
      path.join(fixtureRoot, 'renderer', 'dependency.ts'),
      "function suffix(value: string) { return `${value}-dependency`; }\nmodule.exports = { suffix };\n",
      'utf8'
    );
    fs.writeFileSync(
      path.join(fixtureRoot, 'renderer', 'entry.ts'),
      "const { suffix } = require('./dependency');\nfunction readMarker() { return suffix(window.marker); }\nmodule.exports = { readMarker };\n",
      'utf8'
    );
    const entry = loadRendererModule(fixtureRoot, 'renderer/entry.ts', {
      window: { marker: 'browser' }
    });
    assert(entry.readMarker() === 'browser-dependency', 'bundled renderer module contract mismatch');
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  checkKnowledgeEventBinding(repoRoot);
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
