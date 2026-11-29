const { messageReasoningText } = require('../thinkingContent');

function jsonError(res, status, message, code, type = 'invalid_request_error') {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify({
      error: {
        message,
        type,
        param: null,
        code
      }
    })
  );
}

function writeJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function writeSseHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
}

function startSseHeartbeat(res, options: any = {}) {
  const intervalMs = Math.max(10, Math.floor(Number(options.intervalMs || 15_000)));
  const comment = options.kind === 'rag' ? ': rag-heartbeat\n\n' : ': agentic-heartbeat\n\n';
  let timer: any = null;
  let stopped = false;
  const onClose = () => stop();
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    timer = null;
    res.removeListener?.('close', onClose);
  };
  const writeHeartbeat = () => {
    if (stopped || res.writableEnded || res.destroyed) {
      stop();
      return;
    }
    try {
      if (!res.headersSent) writeSseHeaders(res);
      res.write(comment);
    } catch {
      stop();
    }
  };
  res.once?.('close', onClose);
  writeHeartbeat();
  if (!stopped) {
    timer = setInterval(writeHeartbeat, intervalMs);
    timer.unref?.();
  }
  return stop;
}

function createChunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-${cryptoRandomId()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  };
}

function cryptoRandomId() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function completionPayloadWithText(payload, text, finishReason = 'stop') {
  const out = payload && typeof payload === 'object' ? { ...payload } : {};
  const choices = Array.isArray(out.choices) && out.choices.length ? [...out.choices] : [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'stop' }];
  const first = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
  const message = first.message && typeof first.message === 'object' ? { ...first.message } : { role: 'assistant' };
  message.role = message.role || 'assistant';
  message.content = String(text || '');
  first.message = message;
  first.finish_reason = finishReason || first.finish_reason || 'stop';
  choices[0] = first;
  out.choices = choices;
  return out;
}

function reasoningTextFromDelta(delta) {
  return messageReasoningText(delta, { preserveWhitespace: true });
}

function visibleDeltaText(delta) {
  if (typeof delta?.content === 'string') {
    const reasoning = reasoningTextFromDelta(delta);
    return reasoning && delta.content === reasoning
      ? undefined
      : delta.content;
  }
  return undefined;
}

module.exports = {
  jsonError,
  writeJson,
  writeSseHeaders,
  startSseHeartbeat,
  createChunk,
  cryptoRandomId,
  completionPayloadWithText,
  reasoningTextFromDelta,
  visibleDeltaText
};
