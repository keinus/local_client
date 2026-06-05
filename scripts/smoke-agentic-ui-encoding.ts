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
  assert(renderer.includes('승인이 필요합니다'), 'agentic approval banner text should be present');
  assert(renderer.includes('Agentic 작업을 계속하려면'), 'agentic waiting text should be present');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
