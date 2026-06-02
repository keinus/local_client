function classifyAgenticResponseFailure(input: any = {}) {
  const finishReason = String(input.finishReason || input.finish_reason || '').trim();
  const content = String(input.content || '');
  if (finishReason === 'length') return { recoverable: true, reason: 'truncation' };
  if (!content.trim() && (!Array.isArray(input.toolCalls) || input.toolCalls.length === 0)) return { recoverable: true, reason: 'empty_response' };
  if (input.invalidTool) return { recoverable: true, reason: 'invalid_tool' };
  if (input.invalidJson) return { recoverable: true, reason: 'invalid_json' };
  return { recoverable: false, reason: '' };
}

function recoveryInstruction(reason) {
  const value = String(reason || '').trim();
  if (value === 'truncation') return 'Continue from the last complete step and provide the missing result.';
  if (value === 'empty_response') return 'Return either a valid tool call or a final answer.';
  if (value === 'invalid_tool') return 'Use only tools listed in the available tool schema.';
  if (value === 'invalid_json') return 'Return valid JSON for the requested tool call format.';
  return 'Recover and continue the task.';
}

module.exports = {
  classifyAgenticResponseFailure,
  recoveryInstruction
};
