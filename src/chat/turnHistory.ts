const { compactLogField } = require('./ragDiagnostics');
const { auditCitations } = require('../citationAudit');
const { extractSseDataLines } = require('../sse');
const { parseJsonSafe } = require('../jsonParsing');
const { reasoningTextFromDelta, visibleDeltaText } = require('./responseOutput');

function citationPathFromSourceUri(sourceUri, fallback = '') {
  const text = String(sourceUri || '').trim();
  if (text.startsWith('wiki:')) return text.slice('wiki:'.length);
  return String(fallback || text || '').trim();
}

function citationsFromRagTrace(trace: any = {}) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  return rows.map((row, index) => ({
    citationId: String(row?.citation_id || `D${index + 1}`),
    path: citationPathFromSourceUri(row?.source_uri, row?.section_path || row?.matched_child_id || ''),
    sourceUri: String(row?.source_uri || ''),
    title: String(row?.title || ''),
    sectionPath: String(row?.section_path || ''),
    startLine: Number(row?.start_line || 0),
    endLine: Number(row?.end_line || 0),
    score: Number(row?.score || 0)
  })).filter((row) => row.path || row.sourceUri || row.title);
}

function reasoningMetadata(text) {
  const value = String(text || '').trim();
  return value ? { reasoning_content: value } : {};
}

function createTurnHistory(turn, historyStore, log) {
  const { reqId, body, threadId, clientRequestId, selectedKbId, persistChatHistory, ragEnabled, userText } = turn;
  const buildHistoryMetadata = (extra = {}) => ({
    req_id: reqId,
    ...(body.metadata?.chat_context?.version === 1 ? { chat_context: body.metadata.chat_context } : {}),
    ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
    ...extra
  });
  const appendMessage = (role, content, metadata) => historyStore?.appendMessage({
    threadId, role, content, model: body.model, ragEnabled, kbId: selectedKbId, metadata
  });
  let historyUserRecorded = false;
  const appendSubmittedHistoryUser = (extra = {}) => {
    if (!persistChatHistory) return false;
    if (!userText || typeof historyStore?.appendMessage !== 'function') return false;
    try {
      appendMessage('user', userText, buildHistoryMetadata({ status: 'submitted', ...extra }));
      historyUserRecorded = true;
      return true;
    } catch (err) {
      log(`req_id=${reqId} history_submit_error=${compactLogField(err?.message || err, 240)}`);
      return false;
    }
  };
  const appendCompletedHistoryTurn = (assistantText, extra = {}) => {
    if (!persistChatHistory) return;
    const metadata: any = buildHistoryMetadata(extra);
    const rawAnswer = String(assistantText ?? '');
    const answerText = metadata.source === 'agentic' ? rawAnswer : rawAnswer.trim();
    const hasReasoning = Boolean(String(metadata.reasoning_content || metadata.thinking_content || '').trim());
    if (!userText || (!answerText.trim() && !hasReasoning)) return;
    if (answerText && metadata.rag_trace && !metadata.citation_audit) {
      metadata.citation_audit = auditCitations(answerText, {
        ragTrace: metadata.rag_trace,
        citations: citationsFromRagTrace(metadata.rag_trace)
      });
    }
    try {
      if (historyUserRecorded && typeof historyStore?.appendMessage === 'function') {
        appendMessage('assistant', answerText, metadata);
        return;
      }
      if (typeof historyStore?.appendTurn === 'function') {
        historyStore.appendTurn({
          threadId,
          userContent: userText,
          assistantContent: answerText,
          model: body.model,
          ragEnabled,
          kbId: selectedKbId,
          metadata
        });
        return;
      }
      appendMessage('user', userText, metadata);
      appendMessage('assistant', answerText, metadata);
    } catch (err) {
      log(`req_id=${reqId} history_complete_error=${compactLogField(err?.message || err, 240)}`);
    }
  };
  const streamHistoryPartial = { assistantText: '', reasoningText: '' };
  const rememberStreamHistoryPartial = (raw) => {
    if (!body?.stream) return;
    const frames = String(raw || '')
      .split(/\n\n+/)
      .map((frame) => frame.trim())
      .filter(Boolean);
    for (const frame of frames) {
      const dataLines = extractSseDataLines(frame);
      if (!dataLines.length) continue;
      const data = dataLines.join('\n');
      if (data === '[DONE]') continue;
      const parsed = parseJsonSafe(data);
      const delta = parsed?.choices?.[0]?.delta;
      if (!delta || typeof delta !== 'object') continue;
      const visible = visibleDeltaText(delta);
      if (typeof visible === 'string') {
        streamHistoryPartial.assistantText += visible;
      }
      const reasoning = reasoningTextFromDelta(delta);
      if (reasoning) {
        streamHistoryPartial.reasoningText += reasoning;
      }
    }
  };
  return { appendSubmittedHistoryUser, appendCompletedHistoryTurn, rememberStreamHistoryPartial, streamHistoryPartial };
}

module.exports = { createTurnHistory, reasoningMetadata };
