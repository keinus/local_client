/* eslint-disable no-console */
const { validateRuntimeConfig } = require('../src/config');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function baseConfig() {
  return {
    provider: { port: 17373, requestBodyMaxBytes: 1024, upstreamTimeoutMs: 1000, rateLimitRpm: 0 },
    rag: {
      contextMaxCharsTotal: 24000,
      contextDocsMaxChars: 14000,
      contextCodeMaxChars: 10000,
      docTopKDefault: 8,
      codeTopKDefault: 8
    },
    upstream: { profileId: 'default' },
    docIngest: {
      docStoreMode: 'lancedb_prefer',
      urlMaxBytes: 1024,
      redirectLimit: 5,
      connectTimeoutMs: 1000,
      readTimeoutMs: 1000
    },
    logging: { level: 'INFO', rotateMaxBytes: 1024, rotateMaxFiles: 5 }
  };
}

function expectInvalid(mutator, expectedText) {
  const cfg = baseConfig();
  mutator(cfg);
  let ok = false;
  try {
    validateRuntimeConfig(cfg);
  } catch (err) {
    ok = String(err.message || '').includes(expectedText);
  }
  assert(ok, `expected invalid config containing "${expectedText}"`);
}

function main() {
  validateRuntimeConfig(baseConfig());
  expectInvalid((c) => { c.provider.port = 0; }, 'provider.port');
  expectInvalid((c) => { c.provider.rateLimitRpm = -1; }, 'provider.rateLimitRpm');
  expectInvalid((c) => { c.logging.level = 'TRACE'; }, 'logging.level');
  expectInvalid((c) => { c.docIngest.docStoreMode = 'lancedb'; }, 'docIngest.docStoreMode');
  expectInvalid((c) => { c.rag.contextDocsMaxChars = 20000; }, 'budgets exceed total');
  expectInvalid((c) => { c.upstream.profileId = ''; }, 'upstream.profileId');
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
