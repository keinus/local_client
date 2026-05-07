const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');
const { runPagedJson } = require('./llmClient');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');

function compactWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function clipText(text, maxChars = 420) {
  const value = compactWhitespace(text);
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function sourcePathFromUri(sourceUri) {
  const value = String(sourceUri || '').trim();
  const withoutAnchor = value.split('#')[0];
  if (withoutAnchor.startsWith('wiki:')) return withoutAnchor.slice(5);
  return withoutAnchor;
}

function wikiLinkForEvidence(row) {
  const path = sourcePathFromUri(row?.source_uri || row?.citation || '');
  const title = String(row?.source_title || path || 'source').trim();
  if (!path || !path.endsWith('.md')) return title;
  return `[[${path}|${title}]]`;
}

function normalizeEvidenceRows(evidenceRows) {
  return (Array.isArray(evidenceRows) ? evidenceRows : [])
    .map((entry, index) => {
      const row = entry?.row && typeof entry.row === 'object' ? entry.row : entry || {};
      return {
        id: `D${index + 1}`,
        source_uri: String(entry?.source_uri || row?.source_uri || ''),
        source_title: String(entry?.source_title || row?.source_title || ''),
        section_path: String(entry?.section_path || row?.section_path || ''),
        article_key: String(entry?.article_key || row?.article_key || ''),
        start_line: Number(entry?.start_line || row?.start_line || 0),
        end_line: Number(entry?.end_line || row?.end_line || 0),
        claim: clipText(row?.claim || row?.summary || row?.요약 || '', 280),
        evidence: clipText(row?.evidence || row?.근거 || row?.excerpt || row?.summary || row?.요약 || '', 360),
        citation: String(row?.citation || row?.근거문서 || entry?.source_uri || '').trim(),
        confidence: Math.max(0, Math.min(1, Number(entry?.confidence || row?.confidence || row?.relevance || 0) || 0))
      };
    })
    .filter((row) => row.claim || row.evidence);
}

function sourceCoverage(sourceRows, evidenceRows) {
  const sources = Array.isArray(sourceRows) ? sourceRows : [];
  const used = new Set((Array.isArray(evidenceRows) ? evidenceRows : []).map((row) => String(row?.source_uri || '')).filter(Boolean));
  return {
    total: sources.length,
    used: used.size,
    unused: Math.max(0, sources.length - used.size)
  };
}

function evidencePromptRows(rows, maxChars = 30000) {
  const out = [];
  let used = 0;
  for (const row of rows) {
    const text = [
      `[${row.id}] ${row.source_title || row.source_uri}`,
      row.section_path ? `Section: ${row.section_path}` : '',
      row.claim ? `Claim: ${row.claim}` : '',
      row.evidence ? `Evidence: ${row.evidence}` : '',
      row.citation ? `Citation: ${row.citation}` : ''
    ].filter(Boolean).join('\n');
    if (used + text.length > maxChars) break;
    out.push(text);
    used += text.length;
  }
  return out.join('\n\n');
}

function normalizeModelSynthesis(raw, query, rows, coverage) {
  const answer = String(raw?.answerMarkdown || raw?.answer_markdown || raw?.markdown || raw?.answer || '').trim();
  if (!answer) throw new Error('bulk_query_synthesis_answer_required');
  const citations = Array.isArray(raw?.citations)
    ? raw.citations.map((row) => String(row?.id || row?.citation_id || row).trim()).filter(Boolean)
    : rows.slice(0, 24).map((row) => row.id);
  return {
    markdown: answer,
    summary: clipText(raw?.summary || query, 420),
    citations,
    continuationCount: Number(raw?.continuationCount || raw?.continuation_count || 0),
    coverage
  };
}

function mergeSynthesisPages(pages, meta: any = {}) {
  const safePages = (Array.isArray(pages) ? pages : []).filter((page) => page && typeof page === 'object');
  if (!safePages.length) return {};
  const answerMarkdown = safePages
    .map((page) => String(page?.answerMarkdown || page?.answer_markdown || page?.markdown || page?.answer || '').trim())
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  const citations = [...new Set(
    safePages.flatMap((page) => (
      Array.isArray(page?.citations)
        ? page.citations.map((row) => String(row?.id || row?.citation_id || row).trim()).filter(Boolean)
        : []
    ))
  )];
  const firstSummary = safePages.map((page) => String(page?.summary || '').trim()).find(Boolean);
  return {
    ...safePages[safePages.length - 1],
    summary: firstSummary,
    answerMarkdown,
    citations,
    continuationCount: Number(meta.continuationCount || 0)
  };
}

async function tryModelSynthesis({ plan, evidenceRows, sourceRows, ragConfig, upstreamConfig }) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  if (!canUseModelRuntime(runtime)) throw new Error('bulk_query_synthesis_model_unavailable');
  const coverage = sourceCoverage(sourceRows, evidenceRows);
  const systemPrompt =
    'You synthesize one Markdown wiki answer page from evidence gathered across a local knowledge base. Return JSON only.';
  const evidenceText = evidencePromptRows(evidenceRows);
  const userPrompt = [
    'Return strict JSON only.',
    'JSON schema: {"summary":"...","answerMarkdown":"## Answer\\n...\\n\\n## Evidence\\n- [D1] ...","citations":["D1"],"done":true,"nextCursor":""}',
    'If the answer is too long for one response, return a complete next part in answerMarkdown, set done=false, and set nextCursor to a short cursor.',
    'Write one cohesive Markdown answer, not a table/list extraction artifact.',
    'Use citation IDs like [D1] where claims depend on evidence.',
    `Question: ${String(plan?.query || '')}`,
    `Coverage: sources=${coverage.used}/${coverage.total}, evidence=${evidenceRows.length}`,
    'Evidence:',
    evidenceText
  ].join('\n');
  const continuationUserPrompt = ({ cursor, pages }) => {
    const previousTail = pages
      .map((page) => String(page?.answerMarkdown || page?.answer_markdown || page?.markdown || page?.answer || '').trim())
      .filter(Boolean)
      .join('\n\n')
      .slice(-1600);
    return [
      'Return strict JSON only.',
      'Continue the same Markdown wiki answer from the previous part.',
      'Do not repeat previous Markdown.',
      'JSON schema: {"summary":"...","answerMarkdown":"next markdown part only","citations":["D1"],"done":true,"nextCursor":""}',
      `Cursor: ${cursor || pages.length + 1}`,
      `Previous tail:\n${previousTail}`,
      `Question: ${String(plan?.query || '')}`,
      'Evidence:',
      evidenceText
    ].join('\n');
  };

  let raw;
  try {
    raw = await runPagedJson({
      runtime,
      timeoutCode: 'bulk_query_synthesis_timeout',
      systemPrompt,
      userPrompt,
      continuationUserPrompt,
      maxPages: 4,
      maxContinuations: 1,
      mergePages: mergeSynthesisPages
    });
  } catch {
    raw = await modelJsonChat({
      runtime,
      timeoutCode: 'bulk_query_synthesis_timeout',
      systemPrompt,
      userPrompt
    });
  }
  return normalizeModelSynthesis(raw, String(plan?.query || ''), evidenceRows, coverage);
}

function fallbackSynthesis({ plan, evidenceRows, sourceRows }) {
  const rows = normalizeEvidenceRows(evidenceRows);
  const coverage = sourceCoverage(sourceRows, rows);
  const question = String(plan?.query || '').trim() || 'KB 질의';
  if (!rows.length) {
    return {
      markdown: [
        '## Answer',
        '',
        'KB에서 이 질문에 답할 수 있는 근거를 찾지 못했습니다.',
        '',
        '## Evidence',
        '',
        '- 근거 없음'
      ].join('\n'),
      summary: question,
      citations: [],
      evidenceRows: rows,
      coverage
    };
  }

  const answerLimit = 36;
  const evidenceLimit = 60;
  const answerRows = rows.slice(0, answerLimit).map((row) => {
    const claim = row.claim || row.evidence;
    const evidence = row.evidence && row.evidence !== claim ? ` ${row.evidence}` : '';
    return `- ${claim}${evidence ? ` ${evidence}` : ''} [${row.id}]`;
  });
  const omitted = Math.max(0, rows.length - answerLimit);
  if (omitted) {
    answerRows.push(`- 추가 근거 ${omitted}개는 이 실행의 result JSON에 저장되어 있습니다.`);
  }
  const evidenceLines = rows.slice(0, evidenceLimit).map((row) => {
    const lineRange = row.start_line ? `L${row.start_line}-${Math.max(row.start_line, row.end_line || row.start_line)}` : '';
    const section = row.section_path ? ` · ${row.section_path}` : '';
    return `- [${row.id}] ${wikiLinkForEvidence(row)}${section}${lineRange ? ` · ${lineRange}` : ''}`;
  });
  if (rows.length > evidenceLimit) {
    evidenceLines.push(`- 추가 근거 ${rows.length - evidenceLimit}개 생략`);
  }

  return {
    markdown: [
      '## Answer',
      '',
      `질문 "${question}"에 대해 KB에서 확인한 근거는 다음과 같습니다.`,
      '',
      ...answerRows,
      '',
      '## Evidence',
      '',
      ...evidenceLines
    ].join('\n'),
    summary: clipText(rows[0]?.claim || question, 420),
    citations: rows.map((row) => row.id),
    evidenceRows: rows,
    coverage
  };
}

async function synthesizeBulkQueryAnswer({ plan, evidenceRows, sourceRows, ragConfig, upstreamConfig }) {
  const normalizedRows = normalizeEvidenceRows(evidenceRows);
  let synthesized = null;
  try {
    synthesized = await tryModelSynthesis({
      plan,
      evidenceRows: normalizedRows,
      sourceRows,
      ragConfig,
      upstreamConfig
    });
  } catch {
    synthesized = fallbackSynthesis({ plan, evidenceRows: normalizedRows, sourceRows });
  }

  const evidenceJson = JSON.stringify(normalizedRows, null, 2);
  return {
    output_format: 'markdown',
    markdown: String(synthesized.markdown || '').trim(),
    json: evidenceJson,
    row_count: normalizedRows.length,
    evidence_count: normalizedRows.length,
    summary: String(synthesized.summary || '').trim(),
    citations: Array.isArray(synthesized.citations) ? synthesized.citations : [],
    continuation_count: Number(synthesized.continuationCount || 0),
    coverage: synthesized.coverage || sourceCoverage(sourceRows, normalizedRows),
    evidence_rows: normalizedRows
  };
}

module.exports = {
  synthesizeBulkQueryAnswer,
  normalizeEvidenceRows
};
