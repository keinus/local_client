function classifyAgenticResponseFailure(input: any = {}) {
  const finishReason = String(input.finishReason || input.finish_reason || '').trim();
  const content = String(input.content || '');
  if (finishReason === 'length') return { recoverable: true, reason: 'truncation' };
  if (!content.trim() && (!Array.isArray(input.toolCalls) || input.toolCalls.length === 0)) return { recoverable: true, reason: 'empty_response' };
  if (input.invalidTool) return { recoverable: true, reason: 'invalid_tool' };
  if (input.invalidJson) return { recoverable: true, reason: 'invalid_json' };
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
  return err;
}

function recoveryInstruction(reason) {
  const value = String(reason || '').trim();
  if (value === 'truncation') return '마지막으로 완성된 단계 다음부터 이어서 누락된 결과를 작성하세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
  if (value === 'empty_response') return '유효한 tool call을 반환하거나, 도구 호출이 필요 없으면 한국어 최종 답변을 반환하세요. 추가 정보가 필요하면 한국어 질문을 하세요.';
  if (value === 'invalid_tool') return 'available tool schema에 나열된 도구만 사용하세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
  if (value === 'invalid_json') return '요청된 tool call format에 맞는 valid JSON을 반환하세요. final을 반환해야 한다면 한국어 최종 답변 또는 한국어 질문을 담으세요.';
  return '작업을 복구하고 계속 진행하세요. 사용자-facing 질문, 설명, 최종 답변은 한국어로 작성하세요.';
}

module.exports = {
  classifyAgenticResponseFailure,
  recoveryInstruction,
  recordRepeatedRecovery,
  createRepeatedRecoveryError,
  repeatedRecoveryMessage
};
