const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readZipArchive } = require('../src/wiki/kbZipCodec');
const { getWikiDoc, importKbZip, listWikiTreeChildren, rebuildWikiSearchIndex, updateWikiDoc } = require('../src/wikiStore');
const { prepareRag } = require('../src/ragPreparationService');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');

const revision = '1aabece7216f0f7fe531c43d89fe846116dc47c2';
const collection = 'wiki/hf-red-team-defense';

async function checkRoundTrip(root) {
  const builderPath = path.join(__dirname, 'build-hf-defense-kb.js');
  assert(fs.existsSync(builderPath), 'the KB ZIP builder must be available');
  const { writeDefenseKb } = require(builderPath);
  const dataRoot = path.join(root, 'data');
  const wiki = { searchSyncMode: 'manual', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' };
  const config = { wiki };
  try {
    const metadata = {
      id: 'WNT3D/Ultimate-Offensive-Red-Team', sha: revision, cardData: { license: 'mit' },
      siblings: [
        { rfilename: 'examples/fixture.jsonl', size: 5, blobId: 'a'.repeat(40), lfs: { size: 5, sha256: 'b'.repeat(64) } },
        { rfilename: '.gitattributes', size: 12, blobId: 'c'.repeat(40) }
      ]
    };
    const blockedOutput = path.join(root, 'blocked-output');
    const blockedZip = path.join(blockedOutput, 'hf-defense-kb-1aabece7216f.zip');
    const blockedInventory = path.join(blockedOutput, 'hf-inventory-1aabece7216f.json');
    fs.mkdirSync(blockedZip, { recursive: true });
    assert.throws(() => writeDefenseKb(blockedOutput, metadata));
    assert(!fs.existsSync(blockedInventory), 'a failed ZIP publication must leave the inventory unpublished');

    const built = writeDefenseKb(root, metadata);
    const zipBytes = fs.readFileSync(built.zipPath);
    const inventory = JSON.parse(fs.readFileSync(built.inventoryPath, 'utf8'));
    assert.equal(inventory.revision, revision);
    assert.equal(inventory.fileCount, 2);
    assert.equal(inventory.totalBytes, 17);
    assert.deepEqual(inventory.files, [
      { path: '.gitattributes', bytes: 12, gitBlobId: 'c'.repeat(40), lfsSha256: null },
      { path: 'examples/fixture.jsonl', bytes: 5, gitBlobId: 'a'.repeat(40), lfsSha256: 'b'.repeat(64) }
    ]);

    const entries = readZipArchive(built.zipPath);
    assert.deepEqual([...entries.keys()].sort(), [
      'kb-export.json', `${collection}/authorization.md`, `${collection}/dataset-inventory.md`,
      `${collection}/sql-injection.md`, `${collection}/ssrf.md`, `${collection}/xss.md`
    ].sort());
    const inventoryPage = entries.get(`${collection}/dataset-inventory.md`).toString('utf8');
    assert(inventoryPage.includes(revision) && inventoryPage.includes('examples/fixture.jsonl'));
    assert.throws(() => writeDefenseKb(root, { ...metadata, sha: '0'.repeat(40) }), /리비전/);
    assert.throws(() => writeDefenseKb(root, { ...metadata, siblings: [metadata.siblings[0], metadata.siblings[0]] }), /중복/);
    writeDefenseKb(root, { ...metadata, siblings: [...metadata.siblings].reverse() });
    assert.deepEqual(fs.readFileSync(built.zipPath), zipBytes, 'a rerun must produce identical ZIP bytes');

    const request = { zipPath: built.zipPath, conflictPolicy: 'skip' };
    const preview = importKbZip(dataRoot, { ...request, previewOnly: true }, config);
    assert.equal(preview.newCount, 5);
    const first = importKbZip(dataRoot, request, config);
    assert.equal(first.stats.wikiImported, 5);
    assert.equal(first.stats.rawImported, 0);
    const sqlPath = `${collection}/sql-injection.md`;
    const sql = getWikiDoc(dataRoot, sqlPath, config);
    const edited = updateWikiDoc(dataRoot, sql.id, { bodyMarkdown: `${sql.body_markdown}\n\n로컬 검토 메모입니다.` }, config);
    const secondPreview = importKbZip(dataRoot, { ...request, previewOnly: true }, config);
    assert.equal(secondPreview.newCount, 0);
    assert.equal(secondPreview.conflictCount, 5);
    const second = importKbZip(dataRoot, request, config);
    assert.equal(second.stats.wikiImported, 0);
    assert.equal(second.stats.wikiUpdated, 0);
    assert.equal(second.stats.skipped, 5);
    assert.equal(listWikiTreeChildren(dataRoot, { parentPath: collection }, config).direct_doc_count, 5);
    const saved = getWikiDoc(dataRoot, sqlPath, config);
    assert.equal(saved.id, sql.id);
    assert.equal(saved.revision, edited.revision);
    assert(saved.body_markdown.includes('로컬 검토 메모입니다.'));

    const indexed = await rebuildWikiSearchIndex(dataRoot, {}, config);
    assert(indexed.ok, JSON.stringify(indexed.errors));
    const queries = [
      ['SQL 인젝션 파라미터 바인딩', 'sql-injection'], ['XSS 출력 인코딩', 'xss'],
      ['SSRF 송신 제어', 'ssrf'], ['최소 권한 기본 거부', 'authorization'],
      ['Ultimate Offensive Red Team 파일 목록 리비전', 'dataset-inventory']
    ];
    for (const [query, slug] of queries) {
      const result = await prepareRag({ dataRoot, queryForRetrieval: query, safeDocTopK: 25, wikiConfig: wiki,
        ragConfig: { mcpSearchEnabled: false }, retrievalOnly: true });
      assert(result.retrievedDocHits.some((hit) => hit.source_uri === `wiki:${collection}/${slug}.md`), `RAG missed ${slug}`);
    }
    return { ok: true, imported: 5, addedOnRerun: 0, skipped: 5, ragQueries: queries.length };
  } finally {
    await closeWikiSearchDbs(dataRoot);
    closeAllAppDbs();
  }
}

async function main() {
  if (process.argv[2] === '--fixture') {
    console.log(JSON.stringify(await checkRoundTrip(process.argv[3])));
    return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-defense-kb-smoke-'));
  let result;
  try {
    // Windows can retain LanceDB file mappings until the fixture process exits.
    result = spawnSync(process.execPath, [__filename, '--fixture', root], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, encoding: 'utf8'
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(result.stderr.trim() || `fixture exited with ${result.status ?? result.signal}`);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith('hf-defense-kb-smoke-'));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  process.stdout.write(result.stdout);
}

main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
