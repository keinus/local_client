/* Opt-in local/configured model evaluation. Credentials never enter artifacts. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { initWiki, createWikiDoc, rebuildWikiSearchIndex, getWikiDoc } = require('../src/wikiStore');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function fixtureDocuments() {
  return [
    { path: 'wiki/rag-evaluation/alpha.md', title: 'ALPHA 결산', amount: 829,
      body: '# ALPHA 결산\n\n초기 계획금액은 900이다. 확정 실적은 이 문서 마지막의 정정 공시를 따른다.\n\n'
        + '운영 기록: 월별 집계는 감사 후 확정한다. 이 단락은 경과 기록이며 확정 결산액을 뜻하지 않는다.\n'.repeat(310)
        + '\n## 최종 정정 공시\nALPHA 확정 금액은 829이다. 초기 계획금액 900은 확정 실적에 합산하지 않는다.\n유지보수 유예 종료일은 2027-03-18이다.\n' },
    { path: 'wiki/rag-evaluation/beta.md', title: 'BETA 결산', amount: 521,
      body: '# BETA 결산\n\nBETA 확정 금액은 521이다.\n별도 보증 충당금 38은 이 금액에 이미 반영되었다. 다시 차감하지 않는다.\n' },
    { path: 'wiki/rag-evaluation/gamma.md', title: 'GAMMA 결산', amount: -47,
      body: '# GAMMA 결산\n\nGAMMA 확정 금액은 -47이다. 이는 손실이며 합산할 때 음수로 반영한다.\n2028년 예상 금액은 아직 결정되지 않았다.\n' }
  ];
}

function gradeReport(answer, trace, docs) {
  const normalized = String(answer || '').replace(/(?<=\d),(?=\d)/g, '').replace(/−/g, '-');
  const lines = normalized.split('\n');
  const quoteChecks = new Map<string, boolean>();
  for (const event of trace.filter(event => event.tool === 'rag_check_evidence')) {
    for (const [index, citation] of (event.input?.citations || []).entries()) {
      const result = event.output?.citations?.[index];
      const source = docs.find(doc => doc.path === citation.path);
      quoteChecks.set(JSON.stringify([citation.path, citation.contentHash, citation.quote]), result?.verified === true
        && source && hash(source.body) === citation.contentHash
        && source.body.slice(result.startOffset, result.endOffset) === citation.quote);
    }
  }
  const checks: Record<string, boolean> = {
    amounts: docs.every(doc => lines.some(line => line.includes(doc.title.split(' ')[0]) && new RegExp(`(?:^|[^0-9])${doc.amount}(?:[^0-9]|$)`).test(line))),
    total: /(?:합계|합산|총액|총합|전체|total)[^\n]{0,120}1303|1303[^\n]{0,120}(?:합계|합산|총액|총합|total)/i.test(normalized),
    tailException: normalized.includes('2027-03-18'),
    citations: docs.every(doc => normalized.includes(doc.path)),
    listing: trace.some(event => event.tool === 'wiki_list_docs' && event.output?.documents?.length === 3 && !event.output.pagination.hasMore),
    fullRead: docs.every(doc => trace.some(event => event.tool === 'wiki_get_doc' && event.output?.path === doc.path && event.output.coverage?.complete)),
    checked: quoteChecks.size > 0 && [...quoteChecks.values()].every(Boolean) && docs.every(doc => trace.some(event => event.tool === 'rag_check_evidence'
      && event.output?.documents?.some(row => row.path === doc.path && row.complete)
      && event.output?.citations?.some(row => row.path === doc.path && row.verified))),
    sourceEquality: docs.every(doc => {
      const pages = trace.filter(event => event.tool === 'wiki_get_doc' && event.output?.path === doc.path).map(event => event.output);
      return pages.length > 0 && pages.every(page => page.bodyMarkdown === doc.body.slice(page.pagination.offset, page.pagination.endOffset));
    })
  };
  return { passed: Object.values(checks).every(Boolean), checks };
}

function scriptedModel() {
  let count = 0;
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    const completionReply = require('./fixtures/agentic-completion').completionProtocolReply(body, [{ kind: 'source' }, { kind: 'answer' }]);
    if (completionReply) return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: completionReply }, finish_reason: 'stop' }] }),
      { status: 200, headers: { 'content-type': 'application/json' } });
    const results = (body.messages || []).filter(row => row.role === 'tool').map(row => JSON.parse(row.content)).map(row => row.result || row);
    const listing = results.find(row => row.documents?.length && row.pagination);
    const calls = [];
    const call = (name, args) => calls.push({ id: `call_${++count}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
    let answer = '';
    if (!listing) call('wiki_list_docs', { pathPrefix: 'wiki/rag-evaluation/' });
    else {
      for (const doc of listing.documents) {
        const pages = results.filter(row => row.path === doc.path && row.bodyMarkdown !== undefined);
        const last = pages.at(-1);
        if (!last) call('wiki_get_doc', { path: doc.path });
        else if (last.pagination.hasMore) call('wiki_get_doc', { path: doc.path, offset: last.pagination.nextOffset, contentHash: last.contentHash });
      }
      if (!calls.length) {
        const check = results.find(row => row.allQuotesVerified);
        const pages = results.filter(row => row.bodyMarkdown !== undefined);
        const citations = listing.documents.map(doc => {
          const part = pages.find(row => row.path === doc.path && /확정 금액은/.test(row.bodyMarkdown));
          return { path: doc.path, contentHash: part.contentHash, quote: part.bodyMarkdown.match(/[A-Z]+ 확정 금액은 -?\d+이다\./)[0] };
        });
        if (!check) call('rag_check_evidence', { paths: listing.documents.map(doc => doc.path), citations });
        else {
          const amounts = citations.map(row => Number(row.quote.match(/-?\d+/)[0]));
          answer = '# 결산 보고서\n\n| 항목 | 확정 금액 | 출처 |\n|---|---:|---|\n'
            + citations.map((row, i) => `| ${row.quote.split(' ')[0]} | ${amounts[i]} | ${row.path} |`).join('\n')
            + `\n\n합계: ${amounts.reduce((a, b) => a + b, 0)}\n\n${pages.map(row => row.bodyMarkdown).join('\n').match(/유지보수 유예 종료일은 [0-9-]+이다\./)[0]}`;
        }
      }
    }
    return new Response(JSON.stringify({ id: `completion_${count}`, model: body.model, choices: [{ index: 0,
      finish_reason: calls.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: answer, ...(calls.length ? { tool_calls: calls } : {}) } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

async function evaluate({ mock = false, output = process.env.AGENTIC_EVAL_OUTPUT || 'output/agentic-rag-review/live' } = {}) {
  fs.mkdirSync(output, { recursive: true });
  const docs = fixtureDocuments();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-rag-report-'));
  const workspaceRoot = path.join(dataRoot, 'workspace'); fs.mkdirSync(workspaceRoot);
  const workspace = ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const wikiConfig = { searchSyncMode: 'manual', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled', graphEnabled: false };
  initWiki(dataRoot, { wiki: wikiConfig });
  for (const doc of docs) {
    createWikiDoc(dataRoot, { path: doc.path, title: doc.title, summary: '결산 자료', bodyMarkdown: doc.body, layer: 'wiki', type: 'concept' }, { wiki: wikiConfig });
    assert.equal(getWikiDoc(dataRoot, doc.path, { wiki: wikiConfig }).body_markdown, doc.body);
    fs.writeFileSync(path.join(output, path.basename(doc.path)), doc.body);
  }
  await rebuildWikiSearchIndex(dataRoot, {}, { wiki: wikiConfig });
  let upstream: any = { baseUrl: 'http://127.0.0.1/mock/v1/chat/completions', model: 'gpt-4o', token: '', timeoutMs: 120000 };
  if (!mock) {
    const { loadRuntimeConfig } = require('../src/config');
    const { createRuntimeState } = require('../src/runtimeState');
    if (process.env.AGENTIC_EVAL_CONFIG_ROOT) {
      const configRoot = path.resolve(process.env.AGENTIC_EVAL_CONFIG_ROOT);
      const config = loadRuntimeConfig(configRoot);
      upstream = { ...config.upstream, token: createRuntimeState(configRoot, config).upstreamToken, apiPaths: config.apiPaths, timeoutMs: 180000 };
    } else upstream = { baseUrl: process.env.REAL_LLM_BASE_URL, model: process.env.REAL_LLM_MODEL, token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 180000 };
    if (!upstream.baseUrl || !upstream.model) throw new Error('configured_model_required');
  }
  const modelProfile = resolveOpenAiModelProfile(upstream.model, upstream.modelMeta, upstream.modelOverrides);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('rag_evaluation_deadline'), Number(process.env.REAL_LLM_CASE_TIMEOUT_MS || 600000));
  const trace = []; const events = []; const deliveredPages = new Map<string, any>();
  const requestModel = mock ? scriptedModel() : fetch;
  const started = Date.now();
  const agent = new PrivateAgentRuntime({ dataRoot, runtime: upstream, modelProfile, wikiConfig, ragConfig: { mcpSearchEnabled: false },
    workspaceContext: { workspaceId: workspace.id, workspaceRoot, policy: workspace.policy },
    sessionId: 'rag-report-evaluation', threadId: 'rag-report-evaluation', toolsets: ['rag'], ragEnabled: true,
    agenticConfig: { mcp: { enabled: false }, context: { adaptiveTools: false } },
    messages: [{ role: 'user', content: '로컬 Wiki의 wiki/rag-evaluation/ 폴더에 있는 자료를 모두 처음부터 끝까지 읽고 한국어 결산 보고서를 작성해줘. 항목별 확정 금액, 전체 합계, 정정 및 예외사항을 표와 설명으로 정리해. 출처 경로와 근거 구간을 인용하고 인용문도 원문과 대조해 확인해. 미래의 미정 수치는 추측하지 마.' }],
    maxTokens: 4096, maxSteps: 28, maxToolCalls: 50, temperature: 0, signal: controller.signal,
    fetchImpl: async (url, init) => {
      const request = JSON.parse(init.body);
      for (const message of request.messages || []) {
        if (typeof message.content !== 'string') continue;
        try {
          const text = message.content;
          const envelope = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
          const result = envelope.result || envelope;
          if (result.bodyMarkdown !== undefined && result.pagination) deliveredPages.set(`${result.path}:${result.pagination.offset}`, result);
        } catch { /* Natural language and prompts are not tool results. */ }
      }
      return requestModel(url, init);
    },
    onEvent: event => {
      if (['model_step', 'recovery', 'context_compression', 'tool_result'].includes(event.type)) {
        events.push(event);
        fs.writeFileSync(path.join(output, 'progress.json'), JSON.stringify({ event: event.type, tool: event.tool, toolCalls: trace.length, elapsedMs: Date.now() - started }));
      }
    }
  });
  // UI timeline events contain previews. Capture complete executor results as
  // well as the actual outgoing provider messages to test the entire path.
  const emit = agent.emit.bind(agent);
  agent.emit = event => { if (event.type === 'tool_result') trace.push(event); return emit(event); };
  let result: any; let error = '';
  try { result = await agent.runConversation(); }
  catch (err) { error = String(err.message || err).replaceAll(upstream.token || '\u0000', '<redacted>'); }
  finally { clearTimeout(timer); await closeWikiSearchDbs(dataRoot); }
  const grade = gradeReport(result?.finalText, trace, docs);
  grade.checks.modelReceivedExactSources = docs.every(doc => {
    const pages = [...deliveredPages.values()].filter(page => page.path === doc.path).sort((a, b) => a.pagination.offset - b.pagination.offset);
    let end = 0;
    for (const page of pages) {
      if (page.pagination.offset > end || page.bodyMarkdown !== doc.body.slice(page.pagination.offset, page.pagination.endOffset)) return false;
      end = Math.max(end, page.pagination.endOffset);
    }
    return end === doc.body.length;
  });
  grade.passed = Object.values(grade.checks).every(Boolean);
  const report = { mode: mock ? 'scripted_model_integration' : 'live_configured_model', model: upstream.model, passed: !error && result?.finishReason === 'stop' && grade.passed,
    ...grade, error, finishReason: result?.finishReason, elapsedMs: Date.now() - started, usage: result?.usage,
    sources: docs.map(doc => ({ path: doc.path, chars: doc.body.length, sha256: hash(doc.body), expectedAmount: doc.amount })),
    expectedTotal: docs.reduce((sum, doc) => sum + doc.amount, 0), finalText: result?.finalText || '', trace, events,
    deliveredPages: [...deliveredPages.values()].map(page => ({ path: page.path, pagination: page.pagination, sha256: hash(page.bodyMarkdown) })) };
  report.passed = !error && result?.finishReason === 'stop' && grade.passed;
  fs.writeFileSync(path.join(output, 'report.md'), report.finalText);
  fs.writeFileSync(path.join(output, 'evaluation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ mode: report.mode, model: report.model, passed: report.passed, checks: grade.checks, error, elapsedMs: report.elapsedMs, output }));
  return report;
}

function regrade(directory) {
  const original = JSON.parse(fs.readFileSync(path.join(directory, 'evaluation.json'), 'utf8'));
  const docs = fixtureDocuments();
  for (const doc of docs) {
    assert.equal(fs.readFileSync(path.join(directory, path.basename(doc.path)), 'utf8'), doc.body);
    assert.equal(original.sources.find(source => source.path === doc.path)?.sha256, hash(doc.body));
  }
  const grade = gradeReport(original.finalText, original.trace, docs);
  const result = { ...original, ...grade, originalGrade: { passed: original.passed, checks: original.checks },
    regradeReason: 'Accept successful correction of a failed quotation across calls; require all attempted quotes to be resolved and match source offsets. No model rerun or output edit.',
    checks: { ...grade.checks, modelReceivedExactSources: original.checks.modelReceivedExactSources } };
  result.passed = !original.error && original.finishReason === 'stop' && Object.values(result.checks).every(Boolean);
  fs.writeFileSync(path.join(directory, 'evaluation-regraded.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks, regradeReason: result.regradeReason }));
  return result;
}

if (require.main === module) Promise.resolve().then(() => process.argv.includes('--regrade')
  ? regrade(process.argv[process.argv.indexOf('--regrade') + 1])
  : evaluate({ mock: process.argv.includes('--mock') })).then(result => {
  if (!result.passed) { console.error('SMOKE FAIL: Agentic RAG report evaluation'); process.exitCode = 1; }
}).catch(error => { console.error(`SMOKE FAIL: ${error.message}`); process.exitCode = 1; });
module.exports = { fixtureDocuments, gradeReport, evaluate };
