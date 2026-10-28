function isIntermediateAckOnly(content) {
  const text = String(content || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 900) return false;
  const lower = text.toLowerCase();
  const ackPatterns = [
    /확인해\s*보겠습니다/,
    /확인하겠습니다/,
    /살펴\s*보겠습니다/,
    /살펴보겠습니다/,
    /진행하겠습니다/,
    /먼저\s*보겠습니다/,
    /검토하겠습니다/,
    /분석하겠습니다/,
    /찾아\s*보겠습니다/,
    /읽어\s*보겠습니다/,
    /\bi\s*(?:will|'ll|’ll)\b/,
    /\blet me\b/,
    /\bi can (?:do|help)\b/,
    /\bi(?:'|’)ll take a look\b/
  ];
  if (!ackPatterns.some((pattern) => pattern.test(lower))) return false;
  const completionPatterns = [
    /완료(?:했습니다|했어요|됨)?/,
    /수정(?:했습니다|했어요|됨)?/,
    /구현(?:했습니다|했어요|됨)?/,
    /검증(?:했습니다|했어요|됨)?/,
    /\bdone\b/,
    /\bcompleted\b/,
    /\bfixed\b/,
    /\bimplemented\b/
  ];
  if (completionPatterns.some((pattern) => pattern.test(lower))) return false;
  return true;
}

function classifyAgenticResponseFailure(input: any = {}) {
  const finishReason = String(input.finishReason || input.finish_reason || '').trim();
  const content = String(input.content || '');
  const toolCalls = Array.isArray(input.toolCalls) ? input.toolCalls : [];
  const reasoning = String(input.reasoning || input.reasoningContent || input.reasoning_content || input.streamedReasoning || input.streamed_reasoning || '').trim();
  if (finishReason === 'length') return { recoverable: true, reason: 'truncation', reasoningOnly: !content.trim() && Boolean(reasoning) };
  if (input.invalidTool) return { recoverable: true, reason: 'invalid_tool' };
  if (input.invalidJson) return { recoverable: true, reason: 'invalid_json' };
  if (!content.trim() && toolCalls.length === 0) {
    return {
      recoverable: true,
      reason: 'empty_response',
      reasoningOnly: Boolean(reasoning),
      details: reasoning
        ? ['The model returned reasoning only, with no assistant content and no tool calls.']
        : ['The model returned no assistant content and no tool calls.']
    };
  }
  if (toolCalls.length === 0 && isIntermediateAckOnly(content)) return { recoverable: true, reason: 'intermediate_ack' };
  return { recoverable: false, reason: '' };
}

function normalizeRecoveryReason(reason) {
  return String(reason || '').trim() || 'unknown';
}

function repeatedRecoveryLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.max(2, Math.min(10, Math.floor(n)));
}

function repeatedRecoveryMessage(reason, count, max) {
  const safeReason = normalizeRecoveryReason(reason);
  const safeCount = Math.max(1, Math.floor(Number(count) || 1));
  const safeMax = repeatedRecoveryLimit(max);
  return `모델이 ${safeReason} recovery를 ${safeCount}회 반복했습니다. 같은 오류가 계속 발생해 Agentic 실행을 중단합니다.`;
}

function recordRepeatedRecovery(counts, reason, limitValue) {
  const key = normalizeRecoveryReason(reason);
  const max = repeatedRecoveryLimit(limitValue);
  const current = counts && typeof counts.get === 'function'
    ? Math.max(0, Number(counts.get(key) || 0))
    : 0;
  const count = current + 1;
  if (counts && typeof counts.set === 'function') counts.set(key, count);
  return {
    reason: key,
    count,
    max,
    limited: count >= max,
    message: repeatedRecoveryMessage(key, count, max)
  };
}

function createRepeatedRecoveryError(reason, count, max) {
  const err: any = new Error(repeatedRecoveryMessage(reason, count, max));
  err.code = 'agentic_recovery_repeated';
  err.recoveryReason = normalizeRecoveryReason(reason);
  err.recoveryCount = Math.max(1, Math.floor(Number(count) || 1));
  err.recoveryLimit = repeatedRecoveryLimit(max);
  // A transport retry must not restart a spent protocol/response recovery loop.
  err.retryable = false;
  return err;
}

function recoveryInstruction(reason) {
  const value = String(reason || '').trim();
  if (value === 'truncation') return '출력이 잘렸습니다. 확인된 마지막 도구 결과 다음의 작은 작업 단위 하나만 수행하세요. 파일 쓰기는 확인되지 않은 chunk만 현재 제한 이하로 보내고, 이미 저장된 chunk를 반복하지 마세요. 긴 본문은 파일 도구로 나누어 저장하세요. 필요한 원문이 압축으로 빠졌으면 read_source로 해당 구간을 복원하고, 누락 내용을 추측하지 마세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
  if (value === 'empty_response') return '이전 응답은 assistant content와 tool call 없이 종료되었습니다. reasoning만 출력하지 말고, 유효한 tool call을 반환하거나 도구 호출이 필요 없으면 한국어 최종 답변을 assistant content에 반환하세요. 추가 정보가 필요하면 한국어 질문을 하세요.';
  if (value === 'intermediate_ack') return 'The previous assistant message is only an interim acknowledgement, not a final answer. Continue now in the same agentic run. Execute the required tool calls or provide a verified final answer only after the requested work is actually complete.';
  if (value === 'invalid_tool') return '이 응답의 도구 호출은 규격 검증에 실패하여 실행되지 않았습니다. 아래 검증 오류를 수정해 호출 전체를 다시 제출하세요. available tool schema의 정확한 이름, 필수 필드, 타입, 허용 값만 사용하고 인자는 JSON 객체로 작성하세요. 문자열·null을 객체 대신 쓰거나 규격에 없는 필드를 추가하지 마세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
  if (value === 'invalid_json') return '요청된 tool call format에 맞는 valid JSON을 반환하세요. final을 반환해야 한다면 한국어 최종 답변 또는 한국어 질문을 담으세요.';
  return '작업을 복구하고 계속 진행하세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
}

module.exports = {
  classifyAgenticResponseFailure,
  isIntermediateAckOnly,
  recoveryInstruction,
  recordRepeatedRecovery,
  createRepeatedRecoveryError,
  repeatedRecoveryMessage
};
