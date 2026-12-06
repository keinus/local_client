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
    assert(text.includes('workspace'), `${name} should document the workspace`);
    assert(text.includes('data/agentic'), `${name} should document agentic home`);
    assert(text.includes('policy.json'), `${name} should document workspace policy`);
  }
  assert(readme.includes('Agentic 실행 전에는 반드시 workspace 폴더를 선택해야'), 'README should document required workspace selection');
  assert(manual.includes('프로젝트 폴더 선택') && manual.includes('프로젝트 변경'), 'manual should document how to select and switch projects');
  for (const label of ['대화 목록', '대화', '요청·계획', '변경', '검증', '실행 기록', '작업 검토']) {
    assert(manual.includes(`\`${label}\``), `manual should document Agentic focused workspace label:${label}`);
  }
  assert(readme.includes('`작업 검토`'), 'README should describe the Agentic review panel');
  assert(!manual.includes('계획 → 실행 → 검증 → 검토'), 'manual should not describe a fixed Agentic stepper');
  assert(prd.includes('approval-gated'), 'PRD should document approval-gated tools');
  console.log(JSON.stringify({ ok: true, docs: 3 }));
}

main();
