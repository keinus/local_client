const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readingRegions, formattingEvidence, visualPageContext, createPdfEvidence } = require('./lib/document-pdf-evidence');
const { hash } = require('../src/agentic/documentOrganizationStore');
const { validatePdfVerdict } = require('./lib/document-pdf-verdict');
const sharp = require('sharp');
const { advertisedGenerationMetadata, isPdfRuntimeUnavailable } = require('./lib/document-pdf-runtime');
const { resolveOpenAiModelProfile } = require('../src/openAiModelProfile');

async function main() {
  assert(isPdfRuntimeUnavailable(new Error('Engine protocol predict request failed: fetch failed')));
  assert(isPdfRuntimeUnavailable(new Error('Model is unloaded.')));
  assert(isPdfRuntimeUnavailable(new Error('terminated (provider_stream_error)')));
  assert(!isPdfRuntimeUnavailable(new Error('document_review_invalid')));
  assert(!isPdfRuntimeUnavailable(new Error('Context size has been exceeded.')));
  const quotePayload = { source: 'Figure 1', before: '', after: '', savedWiki: '**주기**를 가리킨다.', documentTitle: '통제 구조',
    sourceContext: { visualPageContext: [{ regions: [{ text: 'Organization-defined frequency' }] }] } };
  const quoteVerdict = { status: 'fail', issues: [{ sourceQuote: 'Organization-defined frequency', wikiQuote: '**주기**를', detail: 'Observed fixture finding', repair: 'Fixture correction' }] };
  assert.equal(validatePdfVerdict(quoteVerdict, quotePayload), quoteVerdict, 'a graphic label in exact full-page context is valid source evidence');
  assert.throws(() => validatePdfVerdict({ ...quoteVerdict, issues: [{ ...quoteVerdict.issues[0], wikiQuote: '**주기**을' }] }, quotePayload), /unobserved_wiki_quote/);
  assert.throws(() => validatePdfVerdict({ ...quoteVerdict, issues: [{ ...quoteVerdict.issues[0], sourceQuote: 'invented label' }] }, quotePayload), /unobserved_source_quote/);
  const toggleMetadata = advertisedGenerationMetadata({ capabilities: { reasoning: { allowed_options: ['off', 'on'] } } });
  assert.deepEqual(toggleMetadata, { reasoningEfforts: ['none'], thinkingMandatory: false });
  const toggleProfile = resolveOpenAiModelProfile('unsloth/qwen3.8-27b@q4_k_m', { ...toggleMetadata, baseUrl: 'http://localhost:1234' });
  assert.deepEqual(toggleProfile.generationCapabilities.efforts, ['none'], 'a server-advertised boolean toggle must not be treated as low effort');
  assert.deepEqual(advertisedGenerationMetadata({ capabilities: { reasoning: { allowed_options: ['off', 'low', 'high', 'on'] } } }).reasoningEfforts, ['none', 'low', 'high']);
  assert.deepEqual(advertisedGenerationMetadata({}), {}, 'missing metadata is not evidence of supported options');
  const fontRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-font-evidence-'));
  const fontSource = 'same same';
  fs.writeFileSync(path.join(fontRoot, 'source-font-evidence.json'), JSON.stringify({ sourceHash: 'fixture-hash', basis: 'fixture native font runs',
    blocks: [{ page: 1, start: 0, end: 9, runs: [
      { start: 0, end: 5, text: 'same ', italic: false, bold: false }, { start: 5, end: 9, text: 'same', italic: true, bold: false }
    ] }], unmatchedBlocks: [] }));
  const fonts = formattingEvidence(fontRoot, { sourceHash: 'fixture-hash' }, fontSource, 0, 9);
  assert.deepEqual(fonts.blocks[0].runs.map(row => row.italic), [false, true], 'identical strings can encode a substantive formatting change');
  const croppedFonts = formattingEvidence(fontRoot, { sourceHash: 'fixture-hash' }, fontSource, 6, 8);
  assert.equal(croppedFonts.blocks[0].runs[0].text, 'am', 'font metadata must preserve exact in-scope source characters');
  let source = '';
  const blocks = [];
  const add = (text, bbox, upright = true) => {
    const start = source.length;
    source += text + '\n';
    blocks.push({ page: 1, start, end: source.length, text, bbox, upright });
  };
  add('Directory', [0, 0, 210, 10]);
  add('Alpha unit', [0, 30, 70, 40]); add('Beta unit', [120, 30, 200, 40]);
  add('Alex', [0, 50, 70, 60]); add('Jordan', [120, 50, 200, 60]);
  add('Role one', [0, 62, 70, 72]); add('Role two', [120, 62, 200, 72]);
  add('Alex', [0, 84, 70, 94]); add('Jordan', [120, 84, 200, 94]);
  add('Role three', [0, 96, 70, 106]); add('Role four', [120, 96, 200, 106]);
  add('Shared heading', [60, 140, 160, 150]);
  for (let column = 0; column < 4; column += 1) add(`Person ${column}`, [column * 60, 155, column * 60 + 35, 165]);
  for (let column = 0; column < 4; column += 1) add(`Team ${column}`, [column * 60, 168, column * 60 + 35, 178]);
  add('Rotated furniture', [230, 0, 240, 200], false);
  const original = source;
  assert(source.includes('Alex\nJordan\nRole one\nRole two'), 'fixture must reproduce interleaved physical rows');
  const regions = readingRegions({ blocks }, source, 0, source.length);
  assert(regions.some(region => region.text.includes('Alex\nRole one\nAlex\nRole three\n')));
  assert(regions.some(region => region.text.includes('Jordan\nRole two\nJordan\nRole four\n')));
  for (let column = 0; column < 4; column += 1) assert(regions.some(region => region.text === `Person ${column}\nTeam ${column}\n`));
  const lineNumbers = regions.flatMap(region => region.sourceLines).sort((a, b) => a - b);
  assert.deepEqual(lineNumbers, Array.from({ length: blocks.length - 1 }, (_, i) => i + 1));
  assert.equal(source, original, 'reading views must never rewrite the accounting source');
  const partial = readingRegions({ blocks }, source, 2, blocks[0].end);
  assert.equal(partial.map(region => region.text).join(''), source.slice(2, blocks[0].end));
  assert.deepEqual(readingRegions({ blocks }, source, blocks.at(-1).start, source.length), []);
  const visualSource = source + '[visual evidence slot]\n';
  const visualBlocks = [...blocks, { page: 1, start: source.length, end: visualSource.length, visualSlot: true, bbox: null }];
  const visualRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-visual-evidence-'));
  fs.mkdirSync(path.join(visualRoot, 'pages')); fs.mkdirSync(path.join(visualRoot, 'sources'));
  const pdf = Buffer.from('Read-only source fixture'), pdfPath = path.join(visualRoot, 'input.pdf');
  fs.writeFileSync(pdfPath, pdf); fs.writeFileSync(path.join(visualRoot, 'source.original.pdf'), pdf);
  fs.writeFileSync(path.join(visualRoot, 'source.extracted.txt'), visualSource);
  fs.writeFileSync(path.join(visualRoot, 'sources/0001.txt'), visualSource);
  const visualManifest = { source: pdfPath, sourceHash: hash(pdf), totalChars: visualSource.length, blocks: visualBlocks,
    pages: [{ page: 1, width: 300, height: 300 }], sections: [{ index: 1, title: 'Fixture', filename: '0001.txt', start: 0, end: visualSource.length, sourceHash: hash(visualSource) }] };
  fs.writeFileSync(path.join(visualRoot, 'source-manifest.json'), JSON.stringify(visualManifest));
  const pageBytes = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#b72222' } }).jpeg().toBuffer();
  fs.writeFileSync(path.join(visualRoot, 'pages/0001.jpg'), pageBytes);
  const visualEvidence = createPdfEvidence(visualRoot);
  const visualContext = visualEvidence.contextFor(visualManifest.sections[0], source.length, visualSource.length);
  assert.deepEqual(visualContext.visualPageContext[0].regions, regions, 'figure labels outside the text fragment must remain available as context');
  assert.deepEqual(visualPageContext(visualManifest, visualSource, 0, blocks[0].end), [], 'ordinary text ranges must not acquire another range\'s visual slot');
  assert.deepEqual(await visualEvidence.imageFor(1, visualContext), pageBytes, 'an assigned visual slot must receive the whole unmasked original page image');
  const textContext = visualEvidence.contextFor(visualManifest.sections[0], 0, blocks[0].end);
  assert.notEqual(hash(await visualEvidence.imageFor(1, textContext)), hash(pageBytes), 'ordinary text evidence retains its scoped masking');
  visualEvidence.verify();
  console.log(JSON.stringify({ ok: true, regions: regions.length, blocksPreserved: lineNumbers.length,
    checks: 'columns, exact ranges, font flags, runtime capabilities, unmasked visual labels, scoped text images, unchanged source' }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack}`); process.exitCode = 1; });
