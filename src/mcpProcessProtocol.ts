const { normalizeError } = require('./errors');
const { redactText } = require('./agentic/mcpManager');

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function boundedId(value, maxLength = 160) {
  return String(value || '').trim().slice(0, maxLength);
}

function requestMessage(raw: any = {}) {
  const message = asObject(raw);
  return {
    requestId: boundedId(message.requestId),
    scopeId: boundedId(message.scopeId),
    operation: boundedId(message.operation, 80),
    deadlineMs: Math.max(0, Math.floor(Number(message.deadlineMs || 0))),
    payload: asObject(message.payload)
  };
}

function rpcError(err, fallback = 'mcp_process_failed') {
  const normalized = normalizeError(err, fallback);
  return {
    code: boundedId(normalized.code || fallback, 120) || fallback,
    message: redactText(String(normalized.message || fallback)).replace(/\s+/g, ' ').slice(0, 500) || fallback
  };
}

function parentMessage(rawMessage) {
  return rawMessage?.data && typeof rawMessage.data === 'object'
    ? rawMessage.data
    : rawMessage;
}

module.exports = {
  boundedId,
  parentMessage,
  requestMessage,
  rpcError
};
