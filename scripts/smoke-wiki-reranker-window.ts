/* eslint-disable no-console */
const { compactForRerank } = require('../src/wikiReranker');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const marker = 'SEMANTIC_TAIL_MATCH';
  const prefix = 'irrelevant prefix '.repeat(500);
  const suffix = ' useful semantic context'.repeat(80);
  const body = `${prefix}${marker}${suffix}`;
  const markerStart = body.indexOf(marker);
  const withOffsets = compactForRerank({
    title: 'Long candidate',
    path: 'wiki/long-candidate.md',
    body_markdown: body,
    semantic_start_offset: markerStart,
    semantic_end_offset: markerStart + marker.length
  }, 900);
  assert(withOffsets.length <= 900, 'reranker input should respect the character cap');
  assert(withOffsets.includes(marker), 'semantic-offset window should retain a tail match');

  const withMatchOffsets = compactForRerank({
    title: 'Long candidate',
    body_markdown: body,
    match_offsets: { start: markerStart, end: markerStart + marker.length }
  }, 900);
  assert(withMatchOffsets.includes(marker), 'match_offsets window should retain a tail match');

  const withoutOffsets = compactForRerank({
    title: 'Long candidate',
    body_markdown: body
  }, 900);
  assert(!withoutOffsets.includes(marker), 'documents without offsets should retain the prefix fallback');

  console.log(JSON.stringify({ ok: true, markerStart, length: withOffsets.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
