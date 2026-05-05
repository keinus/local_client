/* eslint-disable no-console */
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  createWikiDoc,
  getWikiDoc,
  listWikiDocs,
  materializeRawSourceWithLlm
} = require('../src/wikiStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-materialize');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'LLM Source',
    path: 'raw/llm-source.md',
    summary: 'Raw source for direct materialize smoke.',
    bodyMarkdown: '# LLM Source\n\nThis source explains that direct materialize returns an editable Wiki document before user save.\n',
    tags: ['materialize']
  });
  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const tableNames = () => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));

  const materialized = await materializeRawSourceWithLlm(dataRoot, {
    path: raw.path,
    fixtureResponse: {
      path: 'wiki/sources/llm-source.md',
      title: 'LLM Source Wiki',
      summary: 'Direct materialize returns an editable Wiki document.',
      tags: ['materialize', 'direct'],
      bodyMarkdown: '# LLM Source Wiki\n\nDirect materialize returns an editable Wiki document before user save.\n',
      claims: [{
        claimId: 'claim-direct-materialize',
        text: 'Direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }],
      evidence: [{
        claimId: 'claim-direct-materialize',
        evidenceId: 'ev-direct-materialize',
        sourcePath: raw.path,
        sourceRevision: raw.source_revision,
        sourceHash: raw.content_hash,
        locator: 'body',
        quoteOffset: 0,
        quoteLength: 96,
        quote: 'This source explains that direct materialize returns an editable Wiki document before user save.',
        confidence: 0.9
      }]
    }
  });

  assert(materialized.provider === 'fixture', 'fixture provider should be reported');
  assert(materialized.document.targetPath === 'wiki/sources/llm-source.md', 'target path mismatch');
  assert(materialized.document.bodyMarkdown.includes('editable Wiki document'), 'materialized body missing');
  assert(!getWikiDoc(dataRoot, materialized.document.targetPath), 'materialize must not save wiki doc automatically');
  assert(!tableNames().has('wiki_draft_sets'), 'materialize must not create backend draft table');
  assert(!tableNames().has('wiki_draft_changes'), 'materialize must not create backend draft changes table');
  db.close();

  const saved = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: materialized.document.targetPath,
    title: `${materialized.document.title} Edited`,
    summary: materialized.document.summary,
    tags: materialized.document.tags,
    bodyMarkdown: `${materialized.document.bodyMarkdown}\n\nUser reviewed and saved this page.\n`,
    claims: materialized.document.claims,
    evidence: materialized.document.evidence
  });
  const loaded = getWikiDoc(dataRoot, saved.path);
  assert(loaded && loaded.title.includes('Edited'), 'saved wiki title should reflect user-reviewed payload');
  assert(loaded.body_markdown.includes('User reviewed and saved'), 'saved wiki body should reflect user edits');
  assert(loaded.evidence.some((row) => row.source_path === raw.path), 'saved wiki evidence should point to raw source');
  const rawRows = listWikiDocs(dataRoot, { layer: 'raw', limit: 20 });
  const linkedRaw = rawRows.find((row) => row.path === raw.path);
  assert(Number(linkedRaw?.wiki_link_count || 0) === 1, 'materialized wiki save should mark raw source as added');

  console.log(JSON.stringify({ ok: true, path: loaded.path }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
