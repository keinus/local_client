/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {
  initWiki,
  addRawSource,
  replaceRawSource,
  createWikiDoc,
  updateWikiDoc,
  getWikiDoc,
  exportKbZip,
  importKbZip
} = require('../src/wikiStore');
const { assert, tempDataRoot, tempExportDir, sampleRawMarkdown } = require('./wiki-smoke-utils');

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function createTestZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(String(entry.name || ''), 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const declaredSize = Number.isFinite(Number(entry.declaredSize)) ? Number(entry.declaredSize) : data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(declaredSize, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(declaredSize, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralOffset = offset;
  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([...localParts, centralBuffer, end]);
}

function readZipEntryNames(zipPath) {
  const buffer = fs.readFileSync(zipPath);
  const names = [];
  for (let offset = 0; offset <= buffer.length - 4;) {
    const sig = buffer.readUInt32LE(offset);
    if (sig === 0x04034B50) {
      const compressedSize = buffer.readUInt32LE(offset + 18);
      const nameLength = buffer.readUInt16LE(offset + 26);
      const extraLength = buffer.readUInt16LE(offset + 28);
      names.push(buffer.slice(offset + 30, offset + 30 + nameLength).toString('utf8'));
      offset += 30 + nameLength + extraLength + compressedSize;
      continue;
    }
    break;
  }
  return names;
}

function expectImportError(zipPath, expected, input = {}, config = {}) {
  try {
    importKbZip(tempDataRoot('local-rag-kb-zip-invalid-target'), { zipPath, ...input }, config);
  } catch (err) {
    const text = String(err?.code || err?.message || err || '');
    assert(text.includes(expected), `expected ${expected}, got ${text}`);
    return;
  }
  throw new Error(`expected import error ${expected}`);
}

function main() {
  const sourceRoot = tempDataRoot('local-rag-kb-zip-source');
  const exportDir = tempExportDir('local-rag-kb-zip');
  const zipPath = path.join(exportDir, 'kb.zip');
  initWiki(sourceRoot);

  const largeDocConfig = { maxRawSourceChars: 1024 * 1024, maxWikiPageChars: 1024 * 1024 };
  const largeText = '큰 문서 본문을 줄이지 않고 복원합니다.\n'.repeat(12000);
  const rawBody = `${sampleRawMarkdown('Export Source')}\n${largeText}`;
  const wikiBody = `# Export Source Wiki\n\nExport source summary.\n\n${largeText}`;
  const schema = getWikiDoc(sourceRoot, 'schema.md');
  const schemaBody = `${schema.body_markdown}\n${largeText}`;
  updateWikiDoc(sourceRoot, schema.id, { bodyMarkdown: schemaBody }, largeDocConfig);

  const raw = addRawSource(sourceRoot, {
    title: 'Export Source',
    path: 'raw/export-source.md',
    sourceUri: 'file:///source/export-source.md',
    summary: 'Raw export source',
    tags: ['raw-export'],
    bodyMarkdown: rawBody
  }, largeDocConfig);
  createWikiDoc(sourceRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: 'wiki/sources/export-source.md',
    title: 'Export Source Wiki',
    summary: 'Export source summary',
    tags: ['source-summary'],
    sourcePath: raw.path,
    sourceRevision: raw.source_revision,
    sourceHash: raw.content_hash,
    bodyMarkdown: wikiBody,
    claims: [{ claimId: 'c1', claimText: 'Raw sources are immutable.', claimType: 'assertion' }],
    evidence: [{
      claimId: 'c1',
      evidenceId: 'e1',
      sourcePath: raw.path,
      sourceRevision: raw.source_revision,
      sourceHash: raw.content_hash,
      quote: 'LLM wiki systems should keep raw sources immutable.'
    }]
  }, largeDocConfig);

  const expectedBodies = new Map([
    ['schema.md', schemaBody],
    ['raw/export-source.md', rawBody],
    ['wiki/sources/export-source.md', wikiBody]
  ]);
  for (const [docPath, body] of expectedBodies) {
    assert(body.length > 40000, `${docPath} should exceed the default authoring limit`);
    assert(getWikiDoc(sourceRoot, docPath)?.body_markdown === body, `${docPath} fixture should be stored in full`);
  }

  const exported = exportKbZip(sourceRoot, { zipPath });
  assert(exported.ok, 'KB ZIP export should succeed');
  assert(fs.existsSync(zipPath), 'KB ZIP file should be written');
  const names = readZipEntryNames(zipPath);
  assert(names.includes('kb-export.json'), 'KB ZIP should include manifest');
  assert(names.includes('schema.md'), 'KB ZIP should include schema.md and its revision history');
  assert(names.includes('raw/export-source.md'), 'KB ZIP should include raw markdown');
  assert(names.includes('wiki/sources/export-source.md'), 'KB ZIP should include wiki markdown');

  const restoreRoot = tempDataRoot('local-rag-kb-zip-restore');
  initWiki(restoreRoot);
  const imported = importKbZip(restoreRoot, { zipPath });
  assert(imported.ok, 'KB ZIP import should succeed');
  assert(imported.stats.rawImported === 1, 'KB ZIP import should restore one raw source');
  assert(imported.stats.wikiImported === 1, 'KB ZIP import should restore one wiki doc');
  for (const [docPath, body] of expectedBodies) {
    assert(getWikiDoc(restoreRoot, docPath)?.body_markdown === body, `KB ZIP should restore large ${docPath} without truncation`);
  }
  const restoredRaw = getWikiDoc(restoreRoot, 'raw/export-source.md');
  const restoredWiki = getWikiDoc(restoreRoot, 'wiki/sources/export-source.md');
  assert(restoredRaw?.layer === 'raw', 'restored raw source should stay raw');
  assert(restoredWiki?.layer === 'wiki', 'restored wiki doc should stay wiki');
  assert(restoredWiki.source_links?.[0]?.raw_path === restoredRaw.path, 'restored wiki should link to raw source');
  assert(restoredWiki.source_links?.[0]?.raw_hash === restoredRaw.content_hash, 'source link hash should match restored raw hash');
  assert(restoredWiki.evidence?.[0]?.source_hash === restoredRaw.content_hash, 'evidence hash should match restored raw hash');

  const metadataBody = '# Metadata Only\n\nBody remains identical.';
  addRawSource(sourceRoot, {
    path: 'raw/metadata-only.md',
    title: 'Archive Metadata Title',
    summary: 'Archive metadata summary',
    tags: ['archive-metadata'],
    sourceUri: 'file:///archive/metadata-only.md',
    bodyMarkdown: metadataBody
  });
  addRawSource(restoreRoot, {
    path: 'raw/metadata-only.md',
    title: 'Local Metadata Title',
    summary: 'Local metadata summary',
    tags: ['local-metadata'],
    sourceUri: 'file:///local/metadata-only.md',
    bodyMarkdown: metadataBody
  });
  const metadataZipPath = path.join(exportDir, 'kb-metadata-only.zip');
  exportKbZip(sourceRoot, { zipPath: metadataZipPath });
  const metadataOverwrite = importKbZip(restoreRoot, { zipPath: metadataZipPath });
  assert(metadataOverwrite.stats.rawUpdated === 1, 'metadata-only overwrite should update the existing raw source');
  const metadataRestored = getWikiDoc(restoreRoot, 'raw/metadata-only.md');
  assert(metadataRestored.title === 'Archive Metadata Title', 'metadata-only overwrite should restore title');
  assert(metadataRestored.summary === 'Archive metadata summary', 'metadata-only overwrite should restore summary');
  assert(metadataRestored.tags.includes('archive-metadata'), 'metadata-only overwrite should restore tags');
  assert(metadataRestored.source_uri === 'file:///archive/metadata-only.md', 'metadata-only overwrite should restore source URI');

  const previousRevision = Number(restoredRaw.source_revision || 0);
  replaceRawSource(sourceRoot, {
    path: raw.path,
    title: 'Export Source',
    bodyMarkdown: `${rawBody}\n\nUpdated for overwrite import.`
  }, largeDocConfig);
  const overwriteZipPath = path.join(exportDir, 'kb-overwrite.zip');
  exportKbZip(sourceRoot, { zipPath: overwriteZipPath });
  const overwritten = importKbZip(restoreRoot, { zipPath: overwriteZipPath });
  assert(overwritten.stats.rawUpdated === 1, 'overwrite import should update existing raw source');
  assert(overwritten.stats.wikiUpdated === 1, `overwrite import should update existing wiki doc: ${JSON.stringify(overwritten.stats)}`);
  const updatedRaw = getWikiDoc(restoreRoot, 'raw/export-source.md');
  const updatedWiki = getWikiDoc(restoreRoot, 'wiki/sources/export-source.md');
  assert(updatedRaw.body_markdown === `${rawBody}\n\nUpdated for overwrite import.`, 'overwrite should preserve the entire large raw body');
  assert(updatedWiki.body_markdown === wikiBody, 'overwrite should preserve the entire large wiki body');
  assert(Number(updatedRaw.source_revision || 0) > previousRevision, 'raw overwrite should create a new revision');
  assert(
    updatedWiki.source_links?.[0]?.raw_hash === raw.content_hash,
    `stale Wiki source link should preserve the exported provenance instead of being rebound: ${JSON.stringify({
      link: updatedWiki.source_links?.[0] || null,
      rawRevision: updatedRaw.source_revision,
      rawHash: updatedRaw.content_hash,
      evidence: updatedWiki.evidence || []
    })}`
  );
  assert(updatedWiki.source_links?.[0]?.raw_hash !== updatedRaw.content_hash, 'stale source link should remain older than the imported current raw');
  assert(updatedWiki.evidence?.[0]?.source_hash === raw.content_hash, 'stale evidence hash should preserve the exported raw revision');
  assert(updatedWiki.freshness_status === 'needs_refresh', 'stale export/import should remain visibly needs_refresh');

  const locallyCurated = updateWikiDoc(restoreRoot, updatedWiki.id, {
    bodyMarkdown: '# Locally Curated Wiki\n\nDo not overwrite on skip.\n',
    summary: 'Local skip policy content.',
    claims: [{ claimId: 'local-claim', claimText: 'Local claim.', claimType: 'assertion' }],
    evidence: [{
      claimId: 'local-claim',
      evidenceId: 'local-evidence',
      sourcePath: updatedRaw.path,
      sourceRevision: updatedRaw.source_revision,
      sourceHash: updatedRaw.content_hash,
      locator: 'body',
      quote: 'Updated for overwrite import.'
    }],
    sourceLinks: [{
      sourcePath: updatedRaw.path,
      sourceRevision: updatedRaw.source_revision,
      sourceHash: updatedRaw.content_hash
    }],
    changeSummary: 'local skip-policy guard'
  });
  const beforeSkip = getWikiDoc(restoreRoot, locallyCurated.id);
  const skipped = importKbZip(restoreRoot, { zipPath: overwriteZipPath, conflictPolicy: 'skip' });
  const afterSkip = getWikiDoc(restoreRoot, locallyCurated.id);
  assert(skipped.stats.skipped >= 3, 'skip import should skip schema, raw, and Wiki conflicts');
  assert(afterSkip.body_markdown === beforeSkip.body_markdown, 'skip import must preserve the local body');
  assert(JSON.stringify(afterSkip.claims) === JSON.stringify(beforeSkip.claims), 'skip import must preserve local claims');
  assert(JSON.stringify(afterSkip.evidence) === JSON.stringify(beforeSkip.evidence), 'skip import must preserve local evidence');
  assert(JSON.stringify(afterSkip.source_links) === JSON.stringify(beforeSkip.source_links), 'skip import must preserve local source links');
  assert(afterSkip.revision === beforeSkip.revision, 'skip import must preserve current revision metadata');

  const unlinkSourceRoot = tempDataRoot('local-rag-kb-zip-unlink-source');
  const unlinkRestoreRoot = tempDataRoot('local-rag-kb-zip-unlink-restore');
  initWiki(unlinkSourceRoot);
  initWiki(unlinkRestoreRoot);
  createWikiDoc(unlinkSourceRoot, {
    layer: 'wiki', type: 'concept', path: 'wiki/concepts/unlinked-overwrite.md',
    title: 'Unlinked Overwrite', bodyMarkdown: '# Unlinked Overwrite\n\nArchive has no Source link.\n'
  });
  const localLinkedRaw = addRawSource(unlinkRestoreRoot, {
    path: 'raw/local-linked.md', title: 'Local Linked', bodyMarkdown: '# Local Linked\n\nLocal provenance.\n'
  });
  createWikiDoc(unlinkRestoreRoot, {
    layer: 'wiki', type: 'concept', path: 'wiki/concepts/unlinked-overwrite.md',
    title: 'Locally Linked', bodyMarkdown: '# Locally Linked\n',
    sourcePath: localLinkedRaw.path,
    sourceRevision: localLinkedRaw.source_revision,
    sourceHash: localLinkedRaw.content_hash
  });
  const unlinkZipPath = path.join(exportDir, 'kb-unlinked-overwrite.zip');
  exportKbZip(unlinkSourceRoot, { zipPath: unlinkZipPath });
  importKbZip(unlinkRestoreRoot, { zipPath: unlinkZipPath });
  const unlinkedOverwrite = getWikiDoc(unlinkRestoreRoot, 'wiki/concepts/unlinked-overwrite.md');
  assert(unlinkedOverwrite.source_links.length === 0, 'overwrite import with no Source links must clear stale local links');

  const missingManifestZip = path.join(exportDir, 'missing-manifest.zip');
  fs.writeFileSync(missingManifestZip, createTestZip([{ name: 'raw/only.md', data: '# Only\n' }]));
  expectImportError(missingManifestZip, 'kb_zip_manifest_missing');

  const wrongSchemaZip = path.join(exportDir, 'wrong-schema.zip');
  fs.writeFileSync(wrongSchemaZip, createTestZip([{
    name: 'kb-export.json',
    data: JSON.stringify({ schemaVersion: 999, docs: [] })
  }]));
  expectImportError(wrongSchemaZip, 'kb_zip_schema_unsupported');

  const traversalZip = path.join(exportDir, 'traversal.zip');
  fs.writeFileSync(traversalZip, createTestZip([
    { name: 'kb-export.json', data: JSON.stringify({ schemaVersion: 1, docs: [] }) },
    { name: '../evil.md', data: '# Evil\n' }
  ]));
  expectImportError(traversalZip, 'kb_zip_entry_unsafe');

  const cappedRestoreRoot = tempDataRoot('local-rag-kb-zip-capped-restore');
  const cappedImport = importKbZip(cappedRestoreRoot, { zipPath }, {
    maxRawSourceChars: 32,
    maxWikiPageChars: 32
  });
  assert(cappedImport.ok, 'KB ZIP restore should be independent of the current authoring limits');
  for (const [docPath, body] of expectedBodies) {
    assert(getWikiDoc(cappedRestoreRoot, docPath)?.body_markdown === body, `lower authoring limits must not truncate restored ${docPath}`);
  }

  const largeEntryZip = path.join(exportDir, 'large-entry.zip');
  const largeEntryBody = `# Large Entry\n\n${'x'.repeat(16 * 1024 * 1024)}`;
  fs.writeFileSync(largeEntryZip, createTestZip([
    {
      name: 'kb-export.json',
      data: JSON.stringify({
        schemaVersion: 2,
        docs: [{ path: 'raw/large-entry.md', layer: 'raw', title: 'Large Entry' }]
      })
    },
    { name: 'raw/large-entry.md', data: largeEntryBody }
  ]));
  const largeEntryRoot = tempDataRoot('local-rag-kb-zip-large-entry');
  const largeEntryImport = importKbZip(largeEntryRoot, { zipPath: largeEntryZip });
  assert(largeEntryImport.stats.rawImported === 1, 'KB ZIP should import entries larger than 16 MiB');
  assert(getWikiDoc(largeEntryRoot, 'raw/large-entry.md')?.body_markdown === largeEntryBody, 'large ZIP entries must retain their entire body');

  const invalidSizeZip = path.join(exportDir, 'invalid-size.zip');
  fs.writeFileSync(invalidSizeZip, createTestZip([{
    name: 'kb-export.json',
    data: JSON.stringify({ schemaVersion: 2, docs: [] }),
    declaredSize: (16 * 1024 * 1024) + 1
  }]));
  expectImportError(invalidSizeZip, 'kb_zip_invalid');

  expectImportError(zipPath, 'job_canceled', { shouldCancel: () => true });

  console.log(JSON.stringify({ ok: true, exported: exported.fileCount, imported: imported.stats }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
