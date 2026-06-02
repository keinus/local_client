/* eslint-disable no-console */
const { Readable } = require('node:stream');
const { __test } = require('../src/providerServer');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function expectError(body, code) {
  const out = __test.validateRequestBody(body);
  assert(!out.ok, `expected invalid body for code=${code}`);
  assert(out.code === code, `expected code=${code} got ${out.code}`);
}

function expectOk(body) {
  const out = __test.validateRequestBody(body);
  assert(out.ok, `expected valid body got code=${out.code}`);
}

function runValidationSuite() {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgo=';
  expectError(null, 'invalid_json');
  expectError({}, 'invalid_model');
  expectError({ model: 'm', messages: [] }, 'invalid_messages');
  expectError({ model: 'm', messages: [{ role: 'x', content: 'a' }] }, 'invalid_role');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], stream: 'yes' }, 'invalid_stream');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], n: 2 }, 'unsupported_n');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], n: 0 }, 'invalid_messages');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], temperature: 3 }, 'invalid_messages');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], top_p: 0 }, 'invalid_messages');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], max_tokens: 0 }, 'invalid_messages');
  expectError({ model: 'm', messages: [{ role: 'user', content: 'a' }], stop: 123 }, 'invalid_messages');
  expectError(
    { model: 'm', messages: [{ role: 'user', content: 'a' }], metadata: { rag: { doc_top_k: 0 } } },
    'invalid_messages'
  );
  expectError(
    {
      model: 'm',
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] }]
    },
    'invalid_messages'
  );
  expectError(
    {
      model: 'm',
      messages: [
        {
          role: 'user',
          content: Array.from({ length: 5 }, () => ({ type: 'image_url', image_url: { url: tinyPng } }))
        }
      ]
    },
    'invalid_messages'
  );
  expectOk({
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'ok' }] }],
    stream: true,
    n: 1,
    temperature: 0.5,
    top_p: 0.8,
    max_tokens: 128,
    stop: ['\n\n'],
    metadata: { rag: { doc_top_k: 8 } }
  });
  expectOk({
    model: 'm',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'describe this image' },
          { type: 'image_url', image_url: { url: tinyPng } }
        ]
      }
    ]
  });
}

function runForwardSuite() {
  const body = {
    model: 'm',
    messages: [{ role: 'user', content: 'hello' }],
    stream: false,
    temperature: 0.3,
    top_p: 0.9,
    max_tokens: 64,
    stop: ['\n'],
    metadata: { rag: { enabled: true }, kb_id: 'k1' }
  };
  const forwarded = __test.buildUpstreamBody(body, false, {});
  assert(forwarded.model === 'm', 'forwarded model mismatch');
  assert(forwarded.stream === false, 'forwarded stream mismatch');
  assert(Array.isArray(forwarded.messages), 'forwarded messages missing');
  assert(forwarded.temperature === 0.3, 'temperature should be forwarded');
  assert(forwarded.top_p === 0.9, 'top_p should be forwarded');
  assert(forwarded.max_tokens === 64, 'max_tokens should be forwarded');
  assert(Array.isArray(forwarded.stop), 'stop should be forwarded');
  assert(!Object.prototype.hasOwnProperty.call(forwarded, 'metadata'), 'metadata must not be forwarded');

  const withRag = __test.buildUpstreamBody(
    {
      model: 'm',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'ask' }
      ],
      stream: true
    },
    true,
    {
      docHits: [
        { source_uri: 'a', title: 't', text: 'doc text', score: 1 },
        { source_uri: 'drop-doc', title: 'drop', text: 'drop me', score: 0.001 }
      ],
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000
    }
  );
  assert(withRag.messages.length === 3, 'rag message should be injected');
  assert(withRag.messages[1].role === 'system', 'context must be inserted after first system');
  assert(String(withRag.messages[1].content).includes('[REFERENCE NOTES]'), 'reference notes section missing');
  assert(!String(withRag.messages[1].content).includes('provided context'), 'context prompt should avoid provided-context phrasing');
  assert(String(withRag.messages[1].content).includes('must include at least one bracketed source id'), 'context prompt should require citations');
  assert(String(withRag.messages[1].content).includes('[D1]'), 'doc citation missing');
  assert(!String(withRag.messages[1].content).includes('drop-doc'), 'low-score doc hit should be filtered');

  const noSystem = __test.buildUpstreamBody(
    {
      model: 'm',
      messages: [{ role: 'user', content: 'ask' }],
      stream: false
    },
    true,
    {
      docHits: [],
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000
    }
  );
  assert(noSystem.messages.length === 1, 'messages should remain unchanged when no relevant hits exist');
  assert(noSystem.messages[0].role === 'user', 'user message should remain first when context is omitted');
}

function runSelectionSuite() {
  const selected1 = __test.resolveKbSelection(
    { 'x-kb-id': 'hdr-doc' },
    { kb_id: 'body-doc' },
    { defaultKbId: 'def-doc' }
  );
  assert(selected1.selectedKbId === 'wiki', 'provider must always select wiki kb');
  assert(selected1.explicitDocKb === true, 'explicitDocKb expected true');
  assert(selected1.ignoredLegacyKbId === 'hdr-doc', 'header kb should be recorded as ignored legacy metadata');

  const selected2 = __test.resolveKbSelection(
    {},
    { kb_id: 'body-doc' },
    { defaultKbId: 'def-doc' }
  );
  assert(selected2.selectedKbId === 'wiki', 'body kb must be ignored');
  assert(selected2.ignoredLegacyKbId === 'body-doc', 'body kb should be recorded as ignored legacy metadata');

  const selected3 = __test.resolveKbSelection({}, {}, { defaultKbId: 'def-doc' });
  assert(selected3.selectedKbId === 'wiki', 'default kb must be wiki');
  assert(selected3.explicitDocKb === false, 'explicitDocKb expected false');

  const top1 = __test.resolveTopK({ doc_top_k: 999 }, { docTopKDefault: 8 });
  assert(top1.safeDocTopK === 100, 'doc_top_k should be clamped to 100');

  const top2 = __test.resolveTopK({}, { docTopKDefault: 5 });
  assert(top2.safeDocTopK === 5, 'doc topk default mismatch');
}

function runRateLimitSuite() {
  const limiter = __test.createRateLimiter(2);
  assert(limiter.allow('k1') === true, 'first request should pass');
  assert(limiter.allow('k1') === true, 'second request should pass');
  assert(limiter.allow('k1') === false, 'third request should be limited');
  assert(limiter.allow('k2') === true, 'different key should pass');
}

function runRagKeepAliveSuite() {
  assert(__test.isRagWorkerKeepAliveEnabled() === true, 'RAG worker keep-alive should be enabled');
  const preload = __test.preloadRagModules();
  assert(Array.isArray(preload.loaded) && preload.loaded.length >= 6, 'RAG modules should preload into memory');
  assert(Array.isArray(preload.errors) && preload.errors.length === 0, `RAG module preload errors: ${preload.errors.join(' | ')}`);
}

async function runReadBodySuite() {
  const parsed = await __test.readBody(Readable.from([Buffer.from('{"ok":'), Buffer.from('true}')]), 1024);
  assert(parsed.ok === true, 'readBody should parse valid JSON');

  try {
    await __test.readBody(Readable.from([Buffer.from('{"oversized":"'), Buffer.alloc(64, 65), Buffer.from('"}')]), 16);
    throw new Error('expected request_too_large');
  } catch (err) {
    assert(err.status === 413, `expected 413 got ${err.status}`);
    assert(err.code === 'request_too_large', `expected request_too_large got ${err.code}`);
  }
}

async function main() {
  runValidationSuite();
  runForwardSuite();
  runSelectionSuite();
  runRateLimitSuite();
  runRagKeepAliveSuite();
  await runReadBodySuite();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
