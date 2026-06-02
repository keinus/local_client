/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..', '..');

function read(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function assert(condition, message) {
  if (!condition) {
    console.error(`SMOKE FAIL: ${message}`);
    process.exit(1);
  }
}

function main() {
  const readme = read('README.md');
  const manual = read('manual.md');
  const prd = read('prd.md');
  for (const [name, text] of [
    ['README.md', readme],
    ['manual.md', manual],
    ['prd.md', prd]
  ]) {
    assert(text.includes('Agentic'), `${name} should document Agentic`);
    assert(text.includes('workspace_id'), `${name} should document workspace_id`);
    assert(text.includes('data/agentic'), `${name} should document agentic home`);
    assert(text.includes('policy.json'), `${name} should document workspace policy`);
  }
  assert(readme.includes('agentic_workspace_required'), 'README should document required workspace error');
  assert(manual.includes('workspace 선택'), 'manual should document workspace selection');
  assert(prd.includes('approval-gated'), 'PRD should document approval-gated tools');
  console.log(JSON.stringify({ ok: true, docs: 3 }));
}

main();
