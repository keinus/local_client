/* eslint-disable no-console */
const {
  initWiki,
  addRawSource,
  createWikiDoc,
  lintWiki,
  replaceRawSource
} = require('../src/wikiStore');
const { assert, tempDataRoot, sampleRawMarkdown } = require('./wiki-smoke-utils');

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-lint');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'Lint Source',
    path: 'raw/lint-source.md',
    bodyMarkdown: sampleRawMarkdown('Lint Source')
  });

  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/lint-target.md',
    title: 'Lint Target',
    summary: 'Lint target',
    bodyMarkdown: [
      '# Lint Target',
      '',
      '- [[wiki/missing-page.md]]',
      '- [claim:claim-001] This supported claim will become stale.',
      `- [evidence:ev-001] supports claim-001: [[${raw.path}]], locator="body", quote_offset=0, quote_length=32.`,
      '- [claim:claim-002] This claim intentionally lacks evidence.'
    ].join('\n')
  });

  replaceRawSource(dataRoot, {
    path: raw.path,
    title: 'Lint Source',
    bodyMarkdown: `${sampleRawMarkdown('Lint Source')}\nReplacement changes source hash.\n`
  });

  const report = lintWiki(dataRoot);
  const types = new Set(report.findings.map((finding) => finding.finding_type));
  assert(types.has('broken_link'), 'lint should detect broken links');
  assert(types.has('stale_evidence'), 'lint should detect stale evidence');
  assert(types.has('unsupported_claim'), 'lint should detect unsupported claims');
  console.log(JSON.stringify({ ok: true, findings: report.findings.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
