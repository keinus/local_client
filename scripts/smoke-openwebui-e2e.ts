/* eslint-disable no-console */
function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function request(url, options: any = {}) {
  const resp = await fetch(url, options);
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { resp, text, json };
}

async function testRoot(baseUrl) {
  const { resp, text } = await request(`${baseUrl}/`);
  assert(resp.status === 200, `root status expected 200 got ${resp.status}`);
  assert(text.toLowerCase().includes('<!doctype html') || text.toLowerCase().includes('<html'), 'root should return html');
  return { name: 'root', ok: true, status: resp.status };
}

async function testConfig(baseUrl, token) {
  const { resp, json } = await request(`${baseUrl}/api/config`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert(resp.status === 200, `config status expected 200 got ${resp.status}`);
  assert(json && typeof json === 'object', 'config should be json');
  assert(typeof json.name === 'string' && json.name.length > 0, 'config.name missing');
  return { name: 'config', ok: true, status: resp.status, app: json.name, version: json.version };
}

async function testModels(baseUrl, token) {
  const { resp, json } = await request(`${baseUrl}/api/v1/models`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert(resp.status === 200, `models status expected 200 got ${resp.status}`);
  assert(json && Array.isArray(json.data), 'models.data missing');
  assert(json.data.length > 0, 'models list is empty');
  const preferred = json.data.find((m) => {
    const id = String(m?.id || '').toLowerCase();
    return id && id !== 'arena-model' && !id.includes('arena');
  }) || json.data[0];
  const modelId = String(preferred.id || '').trim();
  assert(modelId, 'first model id missing');
  return { name: 'models', ok: true, status: resp.status, modelId, count: json.data.length };
}

async function testChatNonStream(baseUrl, token, modelId) {
  const payload = {
    model: modelId,
    messages: [{ role: 'user', content: 'Ping. 답은 pong 한 단어로.' }],
    stream: false
  };
  const { resp, json } = await request(`${baseUrl}/api/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  assert(resp.status === 200, `chat non-stream status expected 200 got ${resp.status}`);
  if (json && json.error) {
    throw new Error(`chat non-stream returned error payload: ${JSON.stringify(json.error)}`);
  }
  assert(json && Array.isArray(json.choices) && json.choices.length > 0, 'non-stream choices missing');
  const content = json?.choices?.[0]?.message?.content;
  assert(typeof content === 'string' && content.length > 0, 'assistant content missing');
  return { name: 'chat_non_stream', ok: true, status: resp.status, content_preview: content.slice(0, 60) };
}

async function testChatStream(baseUrl, token, modelId) {
  const payload = {
    model: modelId,
    messages: [{ role: 'user', content: '스트리밍 테스트. 매우 짧게.' }],
    stream: true
  };
  const resp = await fetch(`${baseUrl}/api/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  assert(resp.status === 200, `chat stream status expected 200 got ${resp.status}`);
  const ctype = String(resp.headers.get('content-type') || '');
  assert(ctype.toLowerCase().includes('text/event-stream'), `stream content-type invalid: ${ctype}`);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
  }
  assert(raw.includes('data:'), 'stream payload missing data frames');
  assert(raw.includes('[DONE]'), 'stream payload missing [DONE]');
  return { name: 'chat_stream', ok: true, status: resp.status, bytes: raw.length };
}

async function testInvalidToken(baseUrl, modelId) {
  const payload = {
    model: modelId,
    messages: [{ role: 'user', content: 'invalid token test' }],
    stream: false
  };
  const { resp } = await request(`${baseUrl}/api/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer invalid_token',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  assert(resp.status === 401, `invalid token status expected 401 got ${resp.status}`);
  return { name: 'invalid_token', ok: true, status: resp.status };
}

async function testInvalidPayload(baseUrl, token) {
  const payload = { messages: [{ role: 'user', content: 'missing model' }], stream: false };
  const { resp } = await request(`${baseUrl}/api/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  assert(resp.status >= 400, `invalid payload should fail, got ${resp.status}`);
  return { name: 'invalid_payload', ok: true, status: resp.status };
}

async function main() {
  const baseUrl = process.env.OPENWEBUI_BASE_URL || 'http://127.0.0.1:8080';
  const token = process.env.OPENWEBUI_TOKEN;
  if (!token) {
    throw new Error('OPENWEBUI_TOKEN env is required');
  }

  const results = [];
  results.push(await testRoot(baseUrl));
  results.push(await testConfig(baseUrl, token));
  const models = await testModels(baseUrl, token);
  results.push(models);
  results.push(await testChatNonStream(baseUrl, token, models.modelId));
  results.push(await testChatStream(baseUrl, token, models.modelId));
  results.push(await testInvalidToken(baseUrl, models.modelId));
  results.push(await testInvalidPayload(baseUrl, token));

  console.log(JSON.stringify({ ok: true, baseUrl, tested: results }, null, 2));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
