const crypto = require('node:crypto');
const { formatPrompt } = require('./promptResources');
const { injectAfterFirstSystem } = require('./contextAssembler');

function createContinuationSentinel(reqId) {
  const safeReqId = String(reqId || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48);
  const nonce = crypto.randomBytes(8).toString('hex');
  return `<<<LOCAL_RAG_CONTINUE:${safeReqId || 'req'}:${nonce}>>>`;
}

function continuationProtocolMessage(sentinel) {
  return {
    role: 'system',
    content: formatPrompt('provider/continuation-protocol.system.md', { sentinel })
  };
}

function shouldUseContinuationProtocol(body, agenticEnabled) {
  if (agenticEnabled) return false;
  const metadata = body?.metadata?.continuation_protocol || body?.metadata?.continuationProtocol || {};
  if (metadata?.enabled === false) return false;
  if (body?.tool_choice != null || body?.toolChoice != null) return false;
  if (Array.isArray(body?.tools) && body.tools.length > 0) return false;
  const formatType = String(body?.response_format?.type || body?.responseFormat?.type || '').trim();
  if (formatType && formatType !== 'text') return false;
  return true;
}

function withContinuationProtocolMessages(messages, continuationSpec: any = null) {
  const baseMessages = Array.isArray(messages) ? messages : [];
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  if (!sentinel) return [...baseMessages];
  if (baseMessages.some((msg) => msg?.role === 'system' && String(msg?.content || '').includes(sentinel))) {
    return [...baseMessages];
  }
  return injectAfterFirstSystem(baseMessages, continuationProtocolMessage(sentinel));
}

// IPC preparation precedes the provider request id. Reserve the same protocol
// with a maximum-length sentinel; do not put this placeholder in user messages.
function continuationReserveMessages(body) {
  if (!shouldUseContinuationProtocol(body, false)) return [];
  return [continuationProtocolMessage(`<<<LOCAL_RAG_CONTINUE:${'x'.repeat(48)}:${'0'.repeat(16)}>>>`)];
}

module.exports = {
  createContinuationSentinel,
  continuationProtocolMessage,
  shouldUseContinuationProtocol,
  withContinuationProtocolMessages,
  continuationReserveMessages
};
