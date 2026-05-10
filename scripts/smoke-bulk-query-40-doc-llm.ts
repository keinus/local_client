/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { runBulkQueryResult } = require('../src/bulkQuery');
const { initWiki, addRawSource } = require('../src/wikiStore');
const { offlineRagConfig } = require('./testRagConfig');

const DOC_COUNT = 40;

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function completionJson(payload) {
  return {
    id: `chatcmpl-bulk-40-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'bulk-40-llm-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: JSON.stringify(payload)
        },
        finish_reason: 'stop'
      }
    ],
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0
    }
  };
}

function contentFromMessages(body) {
  return (Array.isArray(body?.messages) ? body.messages : [])
    .map((msg) => String(msg?.content || ''))
    .join('\n');
}

function field(text, label) {
  const match = String(text || '').match(new RegExp(`^\\s*-\\s*${label}:\\s*(.+?)\\s*$`, 'mi'));
  return match?.[1]?.trim() || '';
}

function intField(text, label) {
  return Number(field(text, label).replace(/[^\d-]/g, ''));
}

function parseReadUnit(body) {
  const content = contentFromMessages(body);
  const siteId = field(content, 'Site ID');
  const docNo = Number(field(content, 'Document No'));
  const region = field(content, 'Region');
  const phase = field(content, 'Phase');
  const risk = field(content, 'Risk Level');
  const budget = intField(content, 'Budget KRW Million');
  const incidents = intField(content, 'Incident Count');
  const recommendation = field(content, 'Recommendation');
  if (!siteId || !docNo || !region || !phase || !risk || !budget || Number.isNaN(incidents) || !recommendation) {
    throw new Error(`read_unit_parse_failed:${JSON.stringify({ siteId, docNo, region, phase, risk, budget, incidents, recommendation })}`);
  }
  return { siteId, docNo, region, phase, risk, budget, incidents, recommendation };
}

function evidenceClaim(row) {
  return [
    `SITE ${row.siteId}:`,
    `doc=${row.docNo};`,
    `region=${row.region};`,
    `phase=${row.phase};`,
    `risk=${row.risk};`,
    `budget=${row.budget};`,
    `incidents=${row.incidents};`,
    `recommendation=${row.recommendation}`
  ].join(' ');
}

function evidenceText(row) {
  return [
    `Corpus document ${row.docNo} reports site ${row.siteId}`,
    `in ${row.region}, phase ${row.phase}, risk ${row.risk},`,
    `budget ${row.budget} KRW million, incidents ${row.incidents},`,
    `and recommendation "${row.recommendation}".`
  ].join(' ');
}

function parseEvidenceRows(prompt) {
  const rows = [];
  const re = /SITE (S40-\d{2}): doc=(\d+); region=([^;]+); phase=([^;]+); risk=([^;]+); budget=(\d+); incidents=(\d+); recommendation=([^\n]+)/g;
  for (const match of String(prompt || '').matchAll(re)) {
    rows.push({
      siteId: match[1],
      docNo: Number(match[2]),
      region: match[3].trim(),
      phase: match[4].trim(),
      risk: match[5].trim(),
      budget: Number(match[6]),
      incidents: Number(match[7]),
      recommendation: match[8].trim().replace(/[.。]\s*$/, '')
    });
  }
  return rows;
}

function expectedSummary(rows) {
  const totalBudget = rows.reduce((sum, row) => sum + Number(row.budget || 0), 0);
  const highRisk = rows.filter((row) => row.risk === 'HIGH').length;
  const incidentTotal = rows.reduce((sum, row) => sum + Number(row.incidents || 0), 0);
  return {
    totalBudget,
    highRisk,
    incidentTotal,
    count: rows.length
  };
}

function synthesizeMarkdown(rows) {
  const summary = expectedSummary(rows);
  const highRiskSites = rows.filter((row) => row.risk === 'HIGH').map((row) => row.siteId).join(', ');
  const docLines = rows.map((row, index) =>
    `- ${row.siteId}: ${row.region} / ${row.phase} / ${row.risk} / budget ${row.budget} / incidents ${row.incidents} [D${index + 1}]`
  );
  return [
    '## Answer',
    '',
    `전체 ${summary.count}개 문서를 모두 검토한 결과, 총 예산은 ${summary.totalBudget} KRW million이고 HIGH 위험 지점은 ${summary.highRisk}개이며 전체 incident 합계는 ${summary.incidentTotal}건입니다. [D1]`,
    `공통 권고는 HIGH 지점(${highRiskSites})을 우선 격상하고, MEDIUM 지점은 30일 내 보완 계획을 검증하며, LOW 지점은 현행 통제를 유지하는 것입니다. [D1]`,
    '',
    '## Document Coverage',
    '',
    ...docLines,
    '',
    '## Evidence',
    '',
    ...rows.map((row, index) => `- [D${index + 1}] ${row.siteId} ${row.recommendation}`)
  ].join('\n');
}

function failJson(res, message, state) {
  state.failures.push(message);
  res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: { message, code: 'bulk_40_mock_failed' } }));
}

async function startBulkLlmUpstream(expectedRows) {
  const state = {
    readCalls: 0,
    synthesisCalls: 0,
    failures: [],
    readSiteIds: []
  };
  const bySite = new Map(expectedRows.map((row) => [row.siteId, row]));
  const server = http.createServer(async (req, res) => {
    try {
      const body: any = await readJson(req);
      const text = contentFromMessages(body);

      if (text.includes('You identify evidence from one document unit')) {
        state.readCalls += 1;
        const row = parseReadUnit(body);
        const expected = bySite.get(row.siteId);
        if (!expected || JSON.stringify(row) !== JSON.stringify(expected)) {
          failJson(res, `read_unit_mismatch:${JSON.stringify(row)}`, state);
          return;
        }
        state.readSiteIds.push(row.siteId);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completionJson({
          accepted: true,
          confidence: 0.99,
          evidence: [
            {
              claim: evidenceClaim(row),
              evidence: evidenceText(row),
              citation: row.siteId,
              relevance: 0.99
            }
          ]
        })));
        return;
      }

      if (text.includes('You synthesize one Markdown wiki answer page')) {
        state.synthesisCalls += 1;
        const rows = parseEvidenceRows(text).sort((a, b) => a.docNo - b.docNo);
        const gotSites = rows.map((row) => row.siteId).join(',');
        const expectedSites = expectedRows.map((row) => row.siteId).join(',');
        if (rows.length !== DOC_COUNT || gotSites !== expectedSites) {
          failJson(res, `synthesis_evidence_mismatch:${rows.length}:${gotSites}`, state);
          return;
        }
        const got = expectedSummary(rows);
        const expected = expectedSummary(expectedRows);
        if (JSON.stringify(got) !== JSON.stringify(expected)) {
          failJson(res, `synthesis_summary_mismatch:${JSON.stringify({ got, expected })}`, state);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(completionJson({
          summary: `40 docs, budget ${expected.totalBudget}, high risk ${expected.highRisk}`,
          answerMarkdown: synthesizeMarkdown(rows),
          citations: rows.map((_, index) => `D${index + 1}`),
          done: true,
          nextCursor: ''
        })));
        return;
      }

      failJson(res, 'unknown_llm_prompt', state);
    } catch (err) {
      failJson(res, err?.message || 'mock_llm_failed', state);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    state,
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`
  };
}

function buildRows() {
  const regions = ['Seoul', 'Busan', 'Daegu', 'Incheon', 'Gwangju', 'Daejeon', 'Ulsan', 'Jeju'];
  const phases = ['pilot', 'scale', 'steady', 'remediation'];
  return Array.from({ length: DOC_COUNT }, (_, index) => {
    const docNo = index + 1;
    const risk = docNo % 5 === 0 || docNo % 7 === 0 ? 'HIGH' : docNo % 3 === 0 ? 'MEDIUM' : 'LOW';
    return {
      siteId: `S40-${String(docNo).padStart(2, '0')}`,
      docNo,
      region: regions[index % regions.length],
      phase: phases[index % phases.length],
      risk,
      budget: 120 + (docNo * 7),
      incidents: (docNo % 4) + (risk === 'HIGH' ? 3 : risk === 'MEDIUM' ? 1 : 0),
      recommendation: risk === 'HIGH'
        ? 'escalate within 7 days'
        : risk === 'MEDIUM'
          ? 'verify remediation within 30 days'
          : 'maintain current controls'
    };
  });
}

function docMarkdown(row) {
  return [
    `# Site Assessment ${row.siteId}`,
    '',
    `- Site ID: ${row.siteId}`,
    `- Document No: ${row.docNo}`,
    `- Region: ${row.region}`,
    `- Phase: ${row.phase}`,
    `- Risk Level: ${row.risk}`,
    `- Budget KRW Million: ${row.budget}`,
    `- Incident Count: ${row.incidents}`,
    `- Recommendation: ${row.recommendation}`,
    '',
    `This generated assessment document is part of the 40 document corpus for whole-corpus LLM synthesis.`
  ].join('\n');
}

async function main() {
  const expectedRows = buildRows();
  const expected = expectedSummary(expectedRows);
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-bulk-40-'));
  initWiki(dataRoot);

  const sourceUris = [];
  for (const row of expectedRows) {
    const doc = addRawSource(dataRoot, {
      sourceUri: `paste://bulk-40/${row.siteId}`,
      title: `Site Assessment ${row.siteId}`,
      path: `raw/bulk-40/${row.siteId}.md`,
      bodyMarkdown: docMarkdown(row)
    });
    sourceUris.push(`wiki:${doc.path}`);
  }

  const upstream = await startBulkLlmUpstream(expectedRows);
  try {
    const result = await runBulkQueryResult({
      dataRoot,
      kbId: 'wiki',
      sourceLayer: 'raw',
      query: [
        '생성된 40개 지점 운영 진단 문서 전체를 모두 사용해서',
        '총 예산, HIGH 위험 지점 수, incident 합계, 공통 권고, 문서별 핵심 수치를 종합한 Wiki 답변을 만들어줘.'
      ].join(' '),
      scope: 'selected_sources',
      sourceUris,
      scanUnit: 'section',
      saveMode: 'preview_only',
      ragConfig: offlineRagConfig({
        agenticAnalysisEnabled: true,
        agenticAnalysisMode: 'manual_only',
        agenticAnalysisModel: 'bulk-40-llm-model'
      }),
      upstreamConfig: {
        baseUrl: upstream.baseUrl,
        model: 'bulk-40-llm-model',
        timeoutMs: 10000
      },
      jobId: 'bulk-query-40-doc-llm'
    });

    assert(upstream.state.failures.length === 0, `mock LLM failures: ${upstream.state.failures.join(' | ')}`);
    assert(upstream.state.readCalls === DOC_COUNT, `LLM read calls mismatch: ${upstream.state.readCalls}`);
    assert(upstream.state.synthesisCalls === 1, `LLM synthesis calls mismatch: ${upstream.state.synthesisCalls}`);
    assert(new Set(upstream.state.readSiteIds).size === DOC_COUNT, 'LLM should read each generated document exactly once');
    assert(result.stats.source_count === DOC_COUNT, `source count mismatch: ${result.stats.source_count}`);
    assert(result.stats.unit_count === DOC_COUNT, `unit count mismatch: ${result.stats.unit_count}`);
    assert(result.stats.accepted_rows === DOC_COUNT, `accepted evidence mismatch: ${result.stats.accepted_rows}`);
    assert(result.stats.coverage_sources === DOC_COUNT, `coverage source mismatch: ${result.stats.coverage_sources}`);

    const markdown = String(result.formatted?.markdown || result.answer_markdown || '');
    assert(markdown.includes(`전체 ${DOC_COUNT}개 문서를 모두 검토`), 'answer should state whole-corpus coverage');
    assert(markdown.includes(`총 예산은 ${expected.totalBudget} KRW million`), 'answer total budget mismatch');
    assert(markdown.includes(`HIGH 위험 지점은 ${expected.highRisk}개`), 'answer high risk count mismatch');
    assert(markdown.includes(`incident 합계는 ${expected.incidentTotal}건`), 'answer incident total mismatch');
    for (const row of expectedRows) {
      assert(markdown.includes(row.siteId), `answer missing site ${row.siteId}`);
      assert(markdown.includes(`budget ${row.budget}`), `answer missing budget for ${row.siteId}`);
    }
    assert(!markdown.includes('S40-41'), 'answer should not invent a non-existent document');

    console.log(JSON.stringify({
      ok: true,
      docs: DOC_COUNT,
      llmReadCalls: upstream.state.readCalls,
      llmSynthesisCalls: upstream.state.synthesisCalls,
      totalBudget: expected.totalBudget,
      highRisk: expected.highRisk,
      incidentTotal: expected.incidentTotal,
      evidenceRows: result.stats.accepted_rows
    }));
  } finally {
    upstream.server.close();
    await once(upstream.server, 'close');
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
