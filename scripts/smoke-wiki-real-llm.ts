/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  initWiki,
  addRawSource,
  getWikiDoc,
  applyWikiChangeSet,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const baseUrl = String(process.env.REAL_LLM_BASE_URL || '').trim();
  const model = String(process.env.REAL_LLM_MODEL || '').trim();
  const apiKey = String(process.env.REAL_LLM_API_KEY || '').trim();
  assert(baseUrl, 'REAL_LLM_BASE_URL is required');
  assert(model, 'REAL_LLM_MODEL is required');
  assert(apiKey, 'REAL_LLM_API_KEY is required');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-real-llm-'));
  const marker = `WIKI_REMOTE_${crypto.randomBytes(8).toString('hex')}`;
  const rawBody = [
    '# Remote Wiki Evidence',
    '',
    `- Service marker: ${marker}`,
    '- Release version: v7.3.11',
    '- Request timeout: 4500ms',
    '- 운영 팀: Atlas',
    '',
    'The service preserves the marker, release version, timeout, and owning team as exact operational facts.'
  ].join('\n');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'Remote Wiki Evidence',
    path: 'raw/remote-wiki-evidence.md',
    summary: 'Exact operational evidence for the real LLM Wiki smoke.',
    bodyMarkdown: rawBody,
    tags: ['real-llm', 'wiki-materialize']
  });

  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path
  }, {}, {
    baseUrl,
    model,
    token: apiKey,
    timeoutMs: 300000,
    upstreamMaxBytes: 256 * 1024
  });

  assert(materialized.provider === 'llm', `materialize provider ${materialized.provider || ''}`);
  assert(materialized.changeSet?.status === 'draft', `change set status ${materialized.changeSet?.status || ''}`);
  assert(Array.isArray(materialized.documents) && materialized.documents.length === 1, 'materialize should produce one review document');
  const draftBody = String(materialized.document?.bodyMarkdown || '');
  for (const literal of [marker, 'v7.3.11', '4500ms', 'Atlas']) {
    assert(draftBody.includes(literal), `materialized draft missing ${literal}: ${draftBody.slice(0, 1800)}`);
  }
  assert(!getWikiDoc(dataRoot, materialized.document.targetPath), 'draft materialize must not mutate Wiki before apply');
  const rawBeforeApply = getWikiDoc(dataRoot, raw.path);
  assert(rawBeforeApply?.body_markdown === rawBody, 'materialize must not mutate the Raw Source');

  const applied = applyWikiChangeSet(dataRoot, {
    changeSetId: materialized.changeSet.id,
    includedItemIds: materialized.changeSet.items.map((item) => item.itemId)
  });
  assert(applied.status === 'applied', `apply status ${applied.status || ''}`);
  const wikiDoc = getWikiDoc(dataRoot, materialized.document.targetPath);
  assert(wikiDoc, 'applied Wiki document missing');
  for (const literal of [marker, 'v7.3.11', '4500ms', 'Atlas']) {
    assert(String(wikiDoc.body_markdown || '').includes(literal), `applied Wiki missing ${literal}`);
  }
  const rawAfterApply = getWikiDoc(dataRoot, raw.path);
  assert(rawAfterApply?.body_markdown === rawBody, 'apply must preserve the Raw Source body');
  assert(rawAfterApply?.content_hash === raw.content_hash, 'apply must preserve the Raw Source hash');
  assert(rawAfterApply?.source_revision === raw.source_revision, 'apply must preserve the Raw Source revision');

  console.log(JSON.stringify({
    ok: true,
    backend: baseUrl.replace(/\/\/.*@/, '//<redacted>@'),
    model,
    targetPath: wikiDoc.path,
    coverage: materialized.coverage?.status || '',
    repairAttempts: Number(materialized.repair?.llmAttempts || 0),
    applied: true
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
