/* eslint-disable no-console */
async function post(url, key, body, extraHeaders: any = {}) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
  return resp;
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function testNonStream(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: '안녕' }],
    stream: false,
    metadata: { rag: { enabled: true }, kb_id: 'default' }
  });
  assert(resp.status === 200, `non-stream status expected 200 got ${resp.status}`);
  const json = await resp.json();
  assert(json.object === 'chat.completion', 'non-stream object mismatch');
  assert(Array.isArray(json.choices) && json.choices.length > 0, 'non-stream choices missing');
  console.log('PASS non-stream');
}

async function testStream(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: '스트림 테스트' }],
    stream: true,
    metadata: { rag: { enabled: true }, kb_id: 'default' }
  });
  assert(resp.status === 200, `stream status expected 200 got ${resp.status}`);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let sse = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sse += decoder.decode(value, { stream: true });
  }

  assert(sse.includes('chat.completion.chunk'), 'stream chunk not found');
  assert(sse.includes('data: [DONE]'), 'stream done not found');
  console.log('PASS stream');
}

async function testInvalidKey(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, `${key}-bad`, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'key test' }]
  });
  assert(resp.status === 401, `invalid key expected 401 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_api_key', 'invalid_api_key code mismatch');
  console.log('PASS invalid-key');
}

async function testUnsupportedN(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'n test' }],
    n: 2
  });
  assert(resp.status === 400, `unsupported n expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'unsupported_n', 'unsupported_n code mismatch');
  console.log('PASS unsupported-n');
}

async function testContentPartArray(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: 'content-part array 테스트' }]
      }
    ],
    stream: false
  });
  assert(resp.status === 200, `content-part array expected 200 got ${resp.status}`);
  const json = await resp.json();
  assert(json.object === 'chat.completion', 'content-part array object mismatch');
  console.log('PASS content-part-array');
}

async function testLegacyKbHeaderIgnored(baseUrl, key) {
  const resp = await post(
    `${baseUrl}/v1/chat/completions`,
    key,
    {
      model: 'local-mvp-model',
      messages: [{ role: 'user', content: 'kb header test' }],
      stream: false
    },
    { 'X-KB-ID': 'non-existent-kb' }
  );
  assert(resp.status === 200, `legacy kb header should be ignored, expected 200 got ${resp.status}`);
  const json = await resp.json();
  assert(json.object === 'chat.completion', 'legacy kb header response object mismatch');
  console.log('PASS legacy-kb-header-ignored');
}

async function testInvalidContentPart(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [
      {
        role: 'user',
        content: [{ type: 'input_text', text: 'invalid part type' }]
      }
    ],
    stream: false
  });
  assert(resp.status === 400, `invalid content-part expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_messages', 'invalid_messages code mismatch');
  console.log('PASS invalid-content-part');
}

async function testInvalidStopType(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'invalid stop type' }],
    stop: 123
  });
  assert(resp.status === 400, `invalid stop expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_messages', 'invalid stop code mismatch');
  console.log('PASS invalid-stop-type');
}

async function testInvalidMaxTokens(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'invalid max tokens' }],
    max_tokens: 0
  });
  assert(resp.status === 400, `invalid max_tokens expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_messages', 'invalid max_tokens code mismatch');
  console.log('PASS invalid-max-tokens');
}

async function testInvalidTemperatureRange(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'invalid temperature' }],
    temperature: 3
  });
  assert(resp.status === 400, `invalid temperature expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_messages', 'invalid temperature code mismatch');
  console.log('PASS invalid-temperature-range');
}

async function testInvalidTopPRange(baseUrl, key) {
  const resp = await post(`${baseUrl}/v1/chat/completions`, key, {
    model: 'local-mvp-model',
    messages: [{ role: 'user', content: 'invalid top_p' }],
    top_p: 0
  });
  assert(resp.status === 400, `invalid top_p expected 400 got ${resp.status}`);
  const json = await resp.json();
  assert(json?.error?.code === 'invalid_messages', 'invalid top_p code mismatch');
  console.log('PASS invalid-top-p-range');
}

async function main() {
  const baseUrl = process.env.PROVIDER_URL || 'http://127.0.0.1:17373';
  const key = process.env.PROVIDER_KEY;
  if (!key) {
    throw new Error('PROVIDER_KEY env is required');
  }

  await testNonStream(baseUrl, key);
  await testStream(baseUrl, key);
  await testInvalidKey(baseUrl, key);
  await testUnsupportedN(baseUrl, key);
  await testContentPartArray(baseUrl, key);
  await testLegacyKbHeaderIgnored(baseUrl, key);
  await testInvalidContentPart(baseUrl, key);
  await testInvalidStopType(baseUrl, key);
  await testInvalidMaxTokens(baseUrl, key);
  await testInvalidTemperatureRange(baseUrl, key);
  await testInvalidTopPRange(baseUrl, key);
  console.log('ALL PASS');
}

main().catch((err) => {
  console.error('SMOKE FAIL:', err.message);
  process.exit(1);
});
