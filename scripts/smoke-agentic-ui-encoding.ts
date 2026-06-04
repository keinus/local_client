/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const root = path.resolve(__dirname, '..', '..');
  const renderer = fs.readFileSync(path.join(root, 'renderer', 'app.ts'), 'utf8');
  assert(!renderer.includes('�'), 'renderer should not contain replacement characters');
  assert(renderer.includes('Needs approval'), 'agentic approval banner text should be present');
  assert(renderer.includes('Approval required'), 'agentic waiting text should be present');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
