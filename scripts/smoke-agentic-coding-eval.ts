const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { codingFixture } = require('./fixtures/agentic-coding');

function main() {
  const correct = {
    cart: { 'quantity.cjs': `exports.quantity = value => {
      if (value === undefined) return 1;
      if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) throw new TypeError();
      const number = Number(value); if (!Number.isInteger(number) || number < 0) throw new TypeError(); return number;
    };\n` },
    retry: { 'retry.cjs': `exports.retry = async (operation, attempts = 3) => {
      if (!Number.isInteger(attempts) || attempts < 1) throw new TypeError();
      let last; for (let i=0;i<attempts;i++) { try { return await operation(); } catch(error) { last=error; } } throw last;
    };\n` },
    targeted: { 'defaults.cjs': 'exports.legacy = function(value) {\n  return value || 1;\n};\nexports.quantity = function(value) {\n  return value ?? 1;\n};\nexports.label = "cost: $&";\n' }
  };
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-grader-'));
  try {
    for (const [name, replacements] of Object.entries(correct)) {
      const fixture = codingFixture(name);
      const root = path.join(dataRoot, name);
      fs.mkdirSync(root);
      for (const [file, content] of Object.entries(fixture.files)) fs.writeFileSync(path.join(root, file), content);
      const grader = path.join(dataRoot, `${name}-grader.cjs`);
      fs.writeFileSync(grader, `const assert=require('node:assert/strict'),fs=require('node:fs'),root=${JSON.stringify(root)};\n(async()=>{${fixture.grade}})().catch(error=>{console.error(error);process.exitCode=1;});`);
      const run = () => spawnSync(process.execPath, [grader], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      assert.equal(run().status, 1, `${name}: broken fixture must fail`);
      for (const [file, content] of Object.entries(replacements)) fs.writeFileSync(path.join(root, file), content);
      const passed = run();
      assert.equal(passed.status, 0, `${name}: reference solution must pass: ${passed.stderr}`);
    }
    console.log('SMOKE PASS: coding graders reject broken fixtures and accept independent reference solutions');
  } finally { fs.rmSync(dataRoot, { recursive: true, force: true }); }
}
try { main(); } catch (error) { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; }
