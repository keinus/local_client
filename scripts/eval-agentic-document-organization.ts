const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { runDocumentOrganization } = require('../src/agentic/documentOrganization');
const { getWikiDoc } = require('../src/wikiStore');

async function main() {
  const baseUrl = process.env.REAL_LLM_BASE_URL;
  const model = process.env.REAL_LLM_MODEL;
  const input = process.env.DOCUMENT_EVAL_SOURCE;
  assert(baseUrl && model && input, 'REAL_LLM_BASE_URL, REAL_LLM_MODEL and DOCUMENT_EVAL_SOURCE are required');
  const root = process.env.DOCUMENT_EVAL_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'document-organization-real-'));
  fs.mkdirSync(root, { recursive: true });
  const raw = fs.readFileSync(input, 'utf8');
  const start = raw.indexOf('AC-1 POLICY AND PROCEDURES');
  const next = raw.indexOf('AC-2 ACCOUNT MANAGEMENT', start);
  assert(start >= 0 && next > start, 'NIST AC-1/AC-2 evaluation sections must exist');
  // The actual copied text, including page furniture and physical wraps. The
  // source sample is deliberately bounded; this is not a full-document quality score.
  // Quick mode contains the first clauses of two sections in their original order.
  const quick = process.env.DOCUMENT_EVAL_QUICK === '1';
  const end = raw.indexOf('\n', next + 1000) + 1;
  const sample = quick ? raw.slice(start, raw.indexOf('\nb.', start)) + '\n' + raw.slice(next, raw.indexOf('\nb.', next)) + '\n' : raw.slice(start, end);
  const sourcePath = path.join(root, 'nist-ac-sample.txt');
  if (!fs.existsSync(sourcePath)) fs.writeFileSync(sourcePath, sample);
  console.log(JSON.stringify({ phase: 'start', root, sampleChars: fs.readFileSync(sourcePath, 'utf8').length, quick, model }));
  const result = await runDocumentOrganization({ dataRoot: path.join(root, 'data'), threadId: 'real-nist', sessionId: 'real-nist',
    runtime: { baseUrl, model, token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 300000, contextWindowProvider: 'lmstudio',
      contextWindowTokens: Number(process.env.REAL_LLM_CONTEXT || 32768) },
    workspaceContext: { workspaceId: 'real-nist', workspaceRoot: root, policy: { readRoots: [root] } },
    wikiConfig: { semanticSearchEnabled: false, embeddingProvider: 'disabled' },
    request: `"${sourcePath}"를 한국어로 번역해서 최상위 통제 식별자(AC-1, AC-2)별 Wiki 문서로 작성해. 기존 작업이 있으면 그대로 재개해. AC-1(1) 같은 하위 항목은 같은 문서에 둬. 모든 문장, 수치, 예외, 참조, 머리말 및 기호를 생략하지 말고 순서를 유지해. 요약이나 설명 추가는 금지하고 원문과 대응표는 별도 보관해.`,
    onUsage: (response, phase) => {
      const record = { phase, finishReason: response.finishReason, usage: response.usage,
        contentChars: response.content?.length || 0, reasoningChars: response.reasoning?.length || 0,
        warnings: response.requestBodyWarnings };
      console.log(JSON.stringify(record));
      fs.appendFileSync(path.join(root, 'responses.jsonl'), JSON.stringify({ ...record, content: response.content }) + '\n');
    },
    onProgress: row => console.log(JSON.stringify(row)) });
  assert.equal(result.status, 'complete');
  assert.equal(result.documents.length, 2);
  const documents = result.documents.map(doc => getWikiDoc(path.join(root, 'data'), doc.path, { semanticSearchEnabled: false, embeddingProvider: 'disabled' }));
  assert(documents[0].body_markdown.includes('AC-1') && documents[1].body_markdown.includes('AC-2'));
  if (!quick) for (const identifier of ['IA-1', 'PM-9', 'PM-24', 'PS-8', 'SI-12', '800-100', '7874']) assert(documents[0].body_markdown.includes(identifier), `Reference missing: ${identifier}`);
  assert(documents.every(doc => /[가-힣]/.test(doc.body_markdown)), 'Korean translation is required');
  fs.writeFileSync(path.join(root, 'evaluation.json'), JSON.stringify({ result, documents }, null, 2));
  console.log(JSON.stringify({ ok: true, root, coverage: result.coverage, documents: result.documents }));
}
main().catch(error => { console.error(`EVAL FAIL: ${error.stack}`); process.exitCode = 1; });
