const { canUseModelRuntime, modelJsonChat } = require('./analysisModel');
const { resolveAgenticAnalysisRuntime } = require('./ragOptions');
const { compactWhitespace } = require('./textNormalization');

function clipText(text, maxChars = 320) {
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

function citationForUnit(unit) {
  const sourceUri = String(unit?.source_uri || '');
  const start = Number(unit?.start_line || 0);
  const end = Number(unit?.end_line || start || 0);
  return sourceUri && start > 0 ? `${sourceUri}#L${start}-${Math.max(start, end)}` : sourceUri;
}

function fallbackEvidenceRows(unit) {
  const sentences = splitSentences(unit?.body_text || '');
  const evidence = clipText(sentences.slice(0, 3).join(' ') || unit?.excerpt || unit?.body_text || '', 520);
  const label = String(unit?.label || unit?.section_path || unit?.source_title || '문서 단위').trim();
  const title = String(unit?.source_title || unit?.source_uri || '문서').trim();
  if (!evidence) return [];
  return [
    {
      claim: clipText(`${title}의 ${label}에서 질의와 관련된 근거를 확인했습니다.`, 240),
      evidence,
      citation: citationForUnit(unit),
      relevance: 0.55
    }
  ];
}

function normalizeEvidenceRows(rows, unit) {
  const citation = citationForUnit(unit);
  const safeRows = Array.isArray(rows)
    ? rows
    : rows && typeof rows === 'object'
      ? [rows]
      : [];

  return safeRows
    .map((row) => {
      const claim = clipText(row?.claim || row?.주장 || row?.summary || row?.요약 || row?.label || '', 320);
      const evidence = clipText(
        row?.evidence || row?.근거 || row?.support || row?.quote || row?.excerpt || row?.summary || row?.요약 || '',
        560
      );
      return {
        claim,
        evidence,
        citation: String(row?.citation || row?.근거문서 || row?.source || citation).trim() || citation,
        relevance: Math.max(0, Math.min(1, Number(row?.relevance || row?.confidence || 0.75) || 0.75))
      };
    })
    .filter((row) => row.claim || row.evidence);
}

async function tryModelRead(unit, plan, runtime) {
  const raw = await modelJsonChat({
    runtime,
    timeoutCode: 'bulk_query_read_timeout',
    systemPrompt:
      'You identify evidence from one document unit for answering a knowledge-base question. Return JSON only.',
    userPrompt: [
      'Return strict JSON only.',
      'If the unit is not useful for answering the question, return {"accepted":false,"confidence":0,"evidence":[]}.',
      'JSON schema: {"accepted":true,"confidence":0.0,"evidence":[{"claim":"...","evidence":"...","citation":"...","relevance":0.0}]}',
      `User question: ${String(plan?.query || '')}`,
      `Unit label: ${String(unit?.label || '')}`,
      `Section path: ${String(unit?.section_path || '')}`,
      `Line range: ${String(unit?.start_line || 0)}-${String(unit?.end_line || 0)}`,
      `Content:\n${String(unit?.body_text || '').slice(0, 6000)}`
    ].join('\n')
  });

  const rows = normalizeEvidenceRows(raw?.evidence || raw?.rows || raw?.claims, unit);
  return {
    accepted: Boolean(raw?.accepted ?? rows.length > 0),
    confidence: Math.max(0, Math.min(1, Number(raw?.confidence || 0.75) || 0.75)),
    rows
  };
}

async function readBulkUnit({ unit, plan, ragConfig, upstreamConfig }) {
  const runtime = resolveAgenticAnalysisRuntime(ragConfig, upstreamConfig);
  const fallbackRows = fallbackEvidenceRows(unit);
  const fallbackConfidence = plan?.read_all_units ? 0.7 : Math.max(0.3, Number(unit?.retrieval_confidence || 0));
  const fallback = {
    accepted: plan?.read_all_units ? fallbackRows.length > 0 : Number(unit?.retrieval_confidence || 0) >= Number(plan?.threshold || 0),
    confidence: fallbackConfidence,
    rows: fallbackRows
  };

  let extracted = fallback;
  if (canUseModelRuntime(runtime)) {
    try {
      const modelResult = await tryModelRead(unit, plan, runtime);
      if (modelResult.accepted === false || (Array.isArray(modelResult.rows) && modelResult.rows.length > 0)) {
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
    evidence_rows: enrichedRows,
    structured_rows: enrichedRows
  };
}

module.exports = {
  readBulkUnit
};
