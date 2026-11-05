const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { codingFixture } = require('./fixtures/agentic-coding');

async function evaluationRegression(dataRoot, replacement, { label, caseTimeoutMs = undefined, cancel = false, expectedError = '' }) {
  const { evaluate } = require('./eval-agentic-coding');
  const { completionReply, optimisticReview } = require('./fixtures/completion-runtime');
  const requirements = ['change', 'check'].map((kind, index) => ({ id: `r${index}`, kind,
    description: kind === 'change' ? 'Fix quantity and add regression tests.' : 'Run regression tests.', sourceField: 'actualUserRequest' }));
  const command = 'node quantity.test.cjs';
  const actions = [
    ['write_file', { path: 'defaults.cjs', content: replacement['defaults.cjs'] }],
    ['write_file', { path: 'quantity.test.cjs', content: "const assert=require('node:assert/strict');const d=require('./defaults.cjs');assert.equal(d.quantity(0),0);assert.equal(d.quantity(null),1);assert.equal(d.legacy(0),1);require('./smoke-test.cjs');\n" }],
    ['verification_plan', { action: 'register', items: [{ id: 'regression', title: 'Quantity regression',
      requirementIds: ['r0', 'r1'], procedure: 'Run the regression assertions and existing smoke tests.',
      passCriteria: 'All assertions pass and the process exits with status 0.', basis: 'The requested behavior and fixture smoke-test.cjs.',
      command, cwd: '.', outputIncludes: [] }] }],
    ['terminal', { command }]
  ];
  let step = 0;
  let verificationAvailable = false;
  const controller = new AbortController();
  const record = await evaluate('targeted', 'baseline', {
    runtime: { baseUrl: 'http://fixture.invalid/v1/chat/completions', model: 'fixture' }, maxTokens: 4096,
    caseTimeoutMs, signal: cancel ? controller.signal : undefined,
    fetchImpl: async (_url, init) => {
      if (cancel) controller.abort('evaluation_cancelled');
      await new Promise(resolve => setTimeout(resolve, 20));
      init.signal.throwIfAborted();
      const body = JSON.parse(init.body);
      if (body.messages[0].content.startsWith('Define task')) return completionReply({ requirements, documentReview: null });
      if (!body.tools?.some(row => row.function.name === 'write_file')) return completionReply(optimisticReview(JSON.parse(body.messages[1].content)));
      verificationAvailable = body.tools.some(row => row.function.name === 'verification_plan');
      const action = actions[step++];
      return action ? completionReply('', [{ id: `eval-${step}`, type: 'function', function: { name: action[0], arguments: JSON.stringify(action[1]) } }])
        : completionReply('quantity의 0 보존을 수정하고 회귀 테스트 및 기존 검사를 실행했습니다.');
    }
  }, path.join(dataRoot, `evaluation-${label}.json`));
  try {
    assert.equal(record.error, expectedError, `${label}: unexpected evaluation error`);
    if (expectedError) {
      assert.equal(record.passed, false);
      return;
    }
    assert(verificationAvailable, 'the actual evaluator must expose verification_plan');
    assert(record.passed, `the evaluator must accept correct, registered and executed verification: ${JSON.stringify(record.completionEvidence)}`);
    assert.equal(record.completionEvidence.verified, true);
  } finally {
    const fixtureRoot = path.dirname(record.fixture);
    assert.equal(path.dirname(fixtureRoot), os.tmpdir());
    assert(path.basename(fixtureRoot).startsWith('agentic-coding-targeted-'));
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

async function main() {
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
  const mutants = {
    cart: { 'quantity.cjs': correct.cart['quantity.cjs'].replace('number < 0', "typeof value === 'number' && number < 0") },
    retry: { 'retry.cjs': `exports.retry = async (operation, attempts = 3) => {
      if (!Number.isInteger(attempts) || attempts < 1) throw new TypeError();
      let last; for (let i=0;i<attempts;i++) {
        let value; try { value=operation(); } catch(error) { last=error; continue; }
        try { return await value; } catch(error) { last=new Error(error.message); }
      } throw last;
    };\n` }
  };
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-grader-'));
  const failures = [];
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
      if (mutants[name]) {
        for (const [file, content] of Object.entries(mutants[name])) fs.writeFileSync(path.join(root, file), content);
        if (run().status !== 1) failures.push(`${name}: grader accepted a regression violating the explicit request`);
      }
    }
    const nativeSetTimeout = global.setTimeout;
    // Exercise the old eight-minute case deadline while the model response is pending.
    global.setTimeout = ((callback, ms, ...args) => nativeSetTimeout(callback, ms === 480_000 ? 1 : ms, ...args)) as any;
    try {
      for (const scenario of [
        { label: 'default' },
        { label: 'zero', caseTimeoutMs: 0 },
        { label: 'explicit-deadline', caseTimeoutMs: 1, expectedError: 'evaluation_deadline' },
        { label: 'external-abort', caseTimeoutMs: 10_000, cancel: true, expectedError: 'evaluation_cancelled' }
      ]) {
        try { await evaluationRegression(dataRoot, correct.targeted, scenario); } catch (error) { failures.push(error.message); }
      }
    } finally { global.setTimeout = nativeSetTimeout; }
    assert.equal(failures.length, 0, failures.join('\n'));
    console.log('SMOKE PASS: coding graders, registered verification, and evaluation deadlines');
  } finally { fs.rmSync(dataRoot, { recursive: true, force: true }); }
}
main().catch(error => { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; });
