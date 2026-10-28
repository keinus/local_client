const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { hash } = require('../src/agentic/documentOrganizationStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'document-full-eval-'));
  const sourcePath = path.join(root, '원문.txt'), specPath = path.join(root, 'spec.json');
  const source = '# 재배\n씨앗은 37일 보관한다. 이미 싹이 났으면 제외한다. 🌱\n# 기록\n예시 “됬다”는 자동 교정하지 않는다.\n';
  fs.writeFileSync(sourcePath, source);
  fs.writeFileSync(specPath, JSON.stringify({ userRequest: '모든 내용을 한국어 Wiki로 제목별로 나누고 원문과 대응표는 따로 보관해.',
    sourceArtifacts: [{ path: sourcePath, hash: hash(Buffer.from(source)) }] }));
  let calls = 0;
  const server = http.createServer(async (request, response) => {
    try {
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/api/v1/models') {
        response.end(JSON.stringify({ models: [{ key: 'fixture-model', capabilities: { reasoning: { allowed_options: ['off', 'on'] } } }] })); return;
      }
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString()), payload = JSON.parse(body.messages[1].content);
      calls += 1;
      let result;
      if (payload.request) result = { action: payload.existingJob ? 'resume' : 'new', sourcePath,
        title: '재배와 기록', targetLanguage: 'Korean', splitInstruction: '제목별' };
      else if (payload.units) {
        const parts = [];
        for (const unit of payload.units) {
          if (unit.text.startsWith('# ') || !parts.length) parts.push({ first: unit.id, last: unit.id, newDocument: true,
            title: unit.text.trim().replace(/^# /, ''), section: '', markdown: '' });
          parts.at(-1).last = unit.id; parts.at(-1).markdown += unit.text;
        }
        result = { parts };
      } else result = { checks: (payload.parts || payload.pairs).map(pair => ({ first: pair.first, last: pair.last, status: 'pass', issues: [] })) };
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(result) }, finish_reason: 'stop' }] }));
    } catch (error) { response.statusCode = 500; response.end(JSON.stringify({ error: error.message })); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, REAL_LLM_BASE_URL: `http://127.0.0.1:${server.address().port}`, REAL_LLM_MODEL: 'fixture-model',
    REAL_LLM_API_KEY: '', REAL_LLM_PROVIDER: 'lmstudio', DOCUMENT_EVAL_SOURCE: sourcePath, DOCUMENT_EVAL_ROOT: root, DOCUMENT_EVAL_SPEC: specPath };
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const output = [];
      const code = await new Promise(resolve => {
        const child = spawn(process.execPath, [path.resolve('build/scripts/run-electron-node.js'), path.resolve('build/scripts/eval-agentic-document-full.js')],
          { env: { ...env, DOCUMENT_EVAL_SOURCE: attempt ? sourcePath.replaceAll('\\', '/') : sourcePath }, windowsHide: true });
        child.stdout.on('data', value => output.push(value)); child.stderr.on('data', value => output.push(value)); child.on('exit', resolve);
      });
      assert.equal(code, 0, Buffer.concat(output).toString());
    }
    const result = JSON.parse(fs.readFileSync(path.join(root, 'evaluation.json'), 'utf8'));
    assert.equal(result.ok, true); assert.equal(result.manifest.reviewInterruptionTested, true);
    assert.equal(result.checks.finalSavedContentReaudited, true);
    assert.equal(result.documents.length, 2);
    assert.equal(fs.readFileSync(sourcePath, 'utf8'), source);
    for (let i = 0; i < result.documents.length; i += 1) {
      const file = path.join(root, 'delivery/Wiki', `${String(i + 1).padStart(4, '0')}.md`);
      assert.equal(hash(fs.readFileSync(file)), result.documents[i].hash);
    }
    console.log(JSON.stringify({ ok: true, calls, documents: result.documents.length, root,
      scope: 'Mock HTTP integration, interruption/resume, final saved-content audit and delivery byte verification' }));
  } finally { await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
