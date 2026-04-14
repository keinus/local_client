/* eslint-disable no-console */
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
    { model: 'm', messages: [{ role: 'user', content: 'a' }], metadata: { rag: { code_top_k: 'bad' } } },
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
    metadata: { rag: { doc_top_k: 8, code_top_k: 6 } }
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
      codeHits: [
        { path: '/x/a.js', start_line: 1, end_line: 1, language: 'javascript', snippet: 'const a=1;', score: 1 },
        { path: '/x/drop.js', start_line: 1, end_line: 1, language: 'javascript', snippet: 'const drop=1;', score: 0.001 }
      ],
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000,
      contextCodeMaxChars: 10000
    }
  );
  assert(withRag.messages.length === 3, 'rag message should be injected');
  assert(withRag.messages[1].role === 'system', 'context must be inserted after first system');
  assert(String(withRag.messages[1].content).includes('[CONTEXT]'), 'context section missing');
  assert(String(withRag.messages[1].content).includes('[D1]'), 'doc citation missing');
  assert(String(withRag.messages[1].content).includes('[C1]'), 'code citation missing');
  assert(!String(withRag.messages[1].content).includes('drop-doc'), 'low-score doc hit should be filtered');
  assert(!String(withRag.messages[1].content).includes('/x/drop.js'), 'low-score code hit should be filtered');

  const noSystem = __test.buildUpstreamBody(
    {
      model: 'm',
      messages: [{ role: 'user', content: 'ask' }],
      stream: false
    },
    true,
    {
      docHits: [],
      codeHits: [],
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000,
      contextCodeMaxChars: 10000
    }
  );
  assert(noSystem.messages.length === 1, 'messages should remain unchanged when no relevant hits exist');
  assert(noSystem.messages[0].role === 'user', 'user message should remain first when context is omitted');
}

function runSelectionSuite() {
  const selected1 = __test.resolveKbSelection(
    { 'x-kb-id': 'hdr-doc', 'x-code-kb-id': 'hdr-code' },
    { kb_id: 'body-doc', code_kb_id: 'body-code' },
    { defaultKbId: 'def-doc', defaultCodeKbId: 'def-code' }
  );
  assert(selected1.selectedKbId === 'hdr-doc', 'header kb should win');
  assert(selected1.selectedCodeKbId === 'hdr-code', 'header code kb should win');
  assert(selected1.explicitDocKb === true, 'explicitDocKb expected true');
  assert(selected1.explicitCodeKb === true, 'explicitCodeKb expected true');

  const selected2 = __test.resolveKbSelection(
    {},
    { kb_id: 'body-doc', code_kb_id: 'body-code' },
    { defaultKbId: 'def-doc', defaultCodeKbId: 'def-code' }
  );
  assert(selected2.selectedKbId === 'body-doc', 'body kb should win when header missing');
  assert(selected2.selectedCodeKbId === 'body-code', 'body code kb should win when header missing');

  const selected3 = __test.resolveKbSelection({}, {}, { defaultKbId: 'def-doc', defaultCodeKbId: 'def-code' });
  assert(selected3.selectedKbId === 'def-doc', 'default kb should be selected');
  assert(selected3.selectedCodeKbId === 'def-code', 'default code kb should be selected');
  assert(selected3.explicitDocKb === false, 'explicitDocKb expected false');
  assert(selected3.explicitCodeKb === false, 'explicitCodeKb expected false');

  const top1 = __test.resolveTopK({ doc_top_k: 999, code_top_k: 0 }, { docTopKDefault: 8, codeTopKDefault: 7 });
  assert(top1.safeDocTopK === 20, 'doc_top_k should be clamped to 20');
  assert(top1.safeCodeTopK === 7, 'invalid code_top_k should fallback to default');

  const top2 = __test.resolveTopK({}, { docTopKDefault: 5, codeTopKDefault: 6 });
  assert(top2.safeDocTopK === 5, 'doc topk default mismatch');
  assert(top2.safeCodeTopK === 6, 'code topk default mismatch');
}

function runRateLimitSuite() {
  const limiter = __test.createRateLimiter(2);
  assert(limiter.allow('k1') === true, 'first request should pass');
  assert(limiter.allow('k1') === true, 'second request should pass');
  assert(limiter.allow('k1') === false, 'third request should be limited');
  assert(limiter.allow('k2') === true, 'different key should pass');
}

function main() {
  runValidationSuite();
  runForwardSuite();
  runSelectionSuite();
  runRateLimitSuite();
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
