const { longLivedFetch } = require('../src/longLivedFetch');
const { shiftSseFrames, extractSseDataLines } = require('../src/sse');

async function readAgenticSseResponse(response) {
  const reader = response.body?.getReader?.();
  if (!reader) throw new Error('agentic_sse_response_body_missing');
  const decoder = new TextDecoder();
  let raw = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();

  const shifted = shiftSseFrames(raw);
  const frames = shifted.remaining ? [...shifted.frames, shifted.remaining] : shifted.frames;
  const payloads = [];
  const events = [];
  let finalText = '';
  let reasoningText = '';
  let doneSeen = false;
  for (const frame of frames) {
    for (const data of extractSseDataLines(frame)) {
      if (data === '[DONE]') {
        doneSeen = true;
        continue;
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      payloads.push(payload);
      const delta = payload?.choices?.[0]?.delta || {};
      finalText += String(delta.content || '');
      reasoningText += String(delta.reasoning || delta.reasoning_content || '');
      const event = payload.agentic_event || delta.agentic_event;
      if (event) events.push(event);
    }
  }
  return {
    response,
    status: response.status,
    headers: response.headers,
    raw,
    finalText,
    reasoningText,
    events,
    payloads,
    doneSeen
  };
}

async function postAgenticSse(url, options: any = {}) {
  const requestOptions = { method: 'POST', ...options };
  const timeoutMs = Math.max(0, Number(requestOptions.timeoutMs || 0));
  delete requestOptions.timeoutMs;
  if (requestOptions.body && typeof requestOptions.body === 'object') {
    requestOptions.body = JSON.stringify(requestOptions.body);
    requestOptions.headers = {
      'Content-Type': 'application/json',
      ...(requestOptions.headers || {})
    };
  }
  if (timeoutMs && !requestOptions.signal) {
    requestOptions.signal = AbortSignal.timeout(timeoutMs);
  }
  const response = await longLivedFetch(url, requestOptions);
  return await readAgenticSseResponse(response);
}

module.exports = {
  postAgenticSse,
  readAgenticSseResponse
};
