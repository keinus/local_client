const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { compactWhitespace } = require('./textNormalization');

function clipText(text, maxChars = 240) {
  const value = compactWhitespace(text);
  if (!value) return '';
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 3))}...`;
}

function splitSentences(text) {
  return String(text || '')
    .split(/[\n\r]+|(?<=[.!?。！？])\s+/)
    .map((line) => compactWhitespace(line))
    .filter(Boolean);
}

function parseArticleLabel(label) {
  const match = /^(제\s*\d+\s*조(?:의\s*\d+)?)(?:\s*\(([^)\n]+)\))?/u.exec(String(label || '').trim());
  return {
    article: String(match?.[1] || '').replace(/\s+/g, ''),
    title: String(match?.[2] || '').trim()
  };
}

function citationForUnit(unit) {
  const sourceUri = String(unit?.source_uri || '');
  const start = Number(unit?.start_line || 0);
  const end = Number(unit?.end_line || start || 0);
  return sourceUri && start > 0 ? `${sourceUri}#L${start}-${Math.max(start, end)}` : sourceUri;
}

function heuristicRows(unit, plan) {
  const extractorKind = String(plan?.extractor?.kind || 'generic_table');
  const sentences = splitSentences(unit?.body_text || '');
  const summary = clipText(sentences.slice(0, 2).join(' '), 260) || clipText(unit?.excerpt || unit?.body_text || '', 260);
  const citation = citationForUnit(unit);

  if (extractorKind === 'article_table') {
    const parsed = parseArticleLabel(unit?.label || unit?.article_key || '');
    return [
      {
        조문: parsed.article || String(unit?.article_key || unit?.label || ''),
        제목: parsed.title || String(unit?.article_title || ''),
        요약: summary,
        근거: citation
      }
    ];
  }

  return [
    {
      항목: String(unit?.label || unit?.section_path || '항목'),
      요약: summary,
      근거: citation
    }
  ];
}

function normalizeModelRows(rows, plan, unit) {
  const extractorKind = String(plan?.extractor?.kind || 'generic_table');
  const citation = citationForUnit(unit);
  const safeRows = Array.isArray(rows) ? rows : [];
  if (extractorKind === 'article_table') {
    return safeRows
      .map((row) => ({
        조문: String(row?.조문 || row?.article || unit?.article_key || '').trim(),
        제목: String(row?.제목 || row?.title || unit?.article_title || '').trim(),
        요약: clipText(String(row?.요약 || row?.summary || ''), 260),
        근거: String(row?.근거 || row?.citation || citation).trim() || citation
      }))
      .filter((row) => row.조문 || row.요약);
  }
  return safeRows
    .map((row) => ({
      항목: String(row?.항목 || row?.label || unit?.label || '').trim(),
      요약: clipText(String(row?.요약 || row?.summary || ''), 260),
      근거: String(row?.근거 || row?.citation || citation).trim() || citation
    }))
    .filter((row) => row.항목 || row.요약);
}

async function tryModelRead(unit, plan, runtime) {
  const extractorKind = String(plan?.extractor?.kind || 'generic_table');
  const schemaLine =
    extractorKind === 'article_table'
      ? '{"accepted":true,"confidence":0.0,"rows":[{"article":"제1조","title":"목적","summary":"...","citation":"..."}]}'
      : '{"accepted":true,"confidence":0.0,"rows":[{"label":"...","summary":"...","citation":"..."}]}';

  const raw = await modelJsonChat({
    runtime,
    timeoutCode: 'bulk_query_read_timeout',
    systemPrompt:
      'You extract concise structured rows from one document unit for a bulk knowledge query. Return JSON only.',
    userPrompt: [
      'Return strict JSON only.',
      `Extractor kind: ${extractorKind}`,
      `User query: ${String(plan?.query || '')}`,
      `JSON schema: ${schemaLine}`,
      `Unit label: ${String(unit?.label || '')}`,
      `Section path: ${String(unit?.section_path || '')}`,
      `Line range: ${String(unit?.start_line || 0)}-${String(unit?.end_line || 0)}`,
      `Content:\n${String(unit?.body_text || '').slice(0, 5000)}`
    ].join('\n')
  });

  const rows = normalizeModelRows(raw?.rows, plan, unit);
  return {
    accepted: Boolean(raw?.accepted ?? rows.length > 0),
    confidence: Math.max(0, Math.min(1, Number(raw?.confidence || 0.75) || 0.75)),
    rows
  };
}

async function readBulkUnit({ unit, plan, ragConfig, upstreamConfig }) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const fallbackRows = heuristicRows(unit, plan);
  const fallback = {
    accepted: plan?.read_all_units ? true : Number(unit?.retrieval_confidence || 0) >= Number(plan?.threshold || 0),
    confidence: plan?.read_all_units ? 0.95 : Math.max(0.3, Number(unit?.retrieval_confidence || 0)),
    rows: fallbackRows
  };

  let extracted = fallback;
  if (canUseModelRuntime(runtime)) {
    try {
      const modelResult = await tryModelRead(unit, plan, runtime);
      if (Array.isArray(modelResult.rows) && modelResult.rows.length > 0) {
        extracted = modelResult;
      }
    } catch {
      extracted = fallback;
    }
  }

  const enrichedRows = (Array.isArray(extracted.rows) ? extracted.rows : []).map((row) => ({
    ...row,
    source_uri: String(unit?.source_uri || ''),
    source_title: String(unit?.source_title || ''),
    section_path: String(unit?.section_path || ''),
    article_key: String(unit?.article_key || ''),
    start_line: Number(unit?.start_line || 0),
    end_line: Number(unit?.end_line || 0),
    confidence: Math.max(0, Math.min(1, Number(extracted.confidence || fallback.confidence) || fallback.confidence))
  }));

  return {
    unit_id: String(unit?.unit_id || ''),
    source_uri: String(unit?.source_uri || ''),
    section_path: String(unit?.section_path || ''),
    label: String(unit?.label || ''),
    article_key: String(unit?.article_key || ''),
    start_line: Number(unit?.start_line || 0),
    end_line: Number(unit?.end_line || 0),
    retrieval_score: Number(unit?.retrieval_score || 0),
    retrieval_confidence: Number(unit?.retrieval_confidence || 0),
    accepted: Boolean(extracted.accepted && enrichedRows.length > 0),
    confidence: Math.max(0, Math.min(1, Number(extracted.confidence || fallback.confidence) || fallback.confidence)),
    raw_excerpt: clipText(unit?.body_text || unit?.excerpt || '', 600),
    structured_rows: enrichedRows
  };
}

module.exports = {
  readBulkUnit
};
