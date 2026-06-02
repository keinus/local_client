function normalizeProviderMessage(message: any = {}) {
  const role = String(message.role || '').trim();
  return {
    role,
    content: typeof message.content === 'string' ? message.content : '',
    tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    reasoning: String(message.reasoning || message.reasoning_content || '')
  };
}

function normalizeProviderResponse(response: any = {}) {
  const choice = Array.isArray(response.choices) ? response.choices[0] : null;
  const message = normalizeProviderMessage(choice?.message || {});
  return {
    message,
    finishReason: String(choice?.finish_reason || ''),
    usage: response.usage && typeof response.usage === 'object' ? response.usage : {}
  };
}

module.exports = {
  normalizeProviderMessage,
  normalizeProviderResponse
};
