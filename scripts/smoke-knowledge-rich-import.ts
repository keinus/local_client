// Also exercises persisted pre-Wiki-workspace sessions for upgrade compatibility.
const {markLegacyImportSession} = require('./knowledge-legacy-fixture');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createImportService } = require('../src/knowledge/importService');
const { parseDocument } = require('../src/knowledge/documentParser');
const { documentIr } = require('../src/knowledge/documentIr');
const { hash, id } = require('../src/knowledge/contracts');
const { createCaptureStore } = require('../src/knowledge/captureStore');
const { objectPath, readBlob } = require('../src/knowledge/assetStore');
const wiki = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-rich-smoke-'));
  const config = {semanticSearchEnabled: false, searchSyncMode: 'manual'};
  let service;
  const png = await require('sharp')({create: {width: 8, height: 6, channels: 3, background: '#3388aa'}}).png().toBuffer();
  try {
    service = await createImportService(root, config, {parseDocument});
    await assert.rejects(createImportService(root, config, {parseDocument}), /knowledge_writer_busy/);
    const file = path.join(root, 'input.html');
    const body = '<h1>운영 지침</h1><p>첫 번째 문단. 한국어와 emoji 🧪</p><p><img alt="구성도" src="data:image/png;base64,' + png.toString('base64') + '"></p><p>Figure 1 설명입니다.</p><h2>복구</h2><p>두 번째 문단입니다.</p>';
    fs.writeFileSync(file, body);
    const request = {requestId: id(), title: '운영 지침', collectionPath: 'wiki/운영/가이드', capture: {file, name: 'input.html', kind: 'html', size: Buffer.byteLength(body)}, attachments: []};
    for (const collectionPath of ['raw/source', 'wiki/../outside', '/wiki/outside', 'wiki//empty', 'wiki/doc.md']) {
      assert.throws(() => service.create({...request, collectionPath}), /knowledge_invalid_collection_path/);
    }
    let session = service.create(request);
    assert.equal(service.create(request).id, session.id, 'create replay');
    assert.throws(() => service.create({...request, title: 'changed'}), /knowledge_request_conflict/);
    assert.throws(() => service.create({...request, collectionPath: 'wiki/다른곳'}), /knowledge_request_conflict/);
    session = markLegacyImportSession(service, session);
    session = await service.extract({sessionId: session.id});
    assert.equal(session.state, 'input_review');
    assert.match(session.draft.body, /kb-asset:[a-f0-9]{64}/);
    const sourceBody = session.draft.body;
    assert.equal(documentIr(sourceBody).blocks.map((block) => sourceBody.slice(block.startUtf16, block.endUtf16)).join(''), sourceBody);
    session = service.prepareImportSnapshot({sessionId: session.id, expectedRevision: session.revision, organization: 'wiki_draft', acceptExtraction: true});
    session = await service.plan({sessionId: session.id, expectedRevision: session.revision, mode: 'structure', granularity: 'fine'}, {});
    session = service.review({sessionId: session.id});
    assert.equal(session.collectionPath, request.collectionPath, 'selected collection survives extraction and planning');
    assert.ok(session.draft.items.every((item) => path.posix.dirname(item.path) === request.collectionPath), 'all generated Wikis belong directly to the selected collection');
    assert.equal(session.coverage.valid, true);
    const first = session.draft.items[0];
    if (first.last > first.first) {
      session = service.patchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision,
        operations: [{type: 'split', itemId: first.id, beforeBlock: first.first + 1}]});
    }
    assert.ok(session.draft.items.length > 1, 'multiple pages');
    for (const item of session.draft.items) {
      const preview = service.sourcePreview({sessionId:session.id,itemId:item.id});
      assert.equal(preview.body,item.body,'side-by-side preview uses the selected Wiki source span');
      assert.equal(preview.total,item.body.length);
    }
    assert.throws(() => service.sourcePreview({sessionId:session.id,itemId:'unrelated-item'}),/knowledge_item_not_found/);
    assert.equal(session.draft.items.map((item) => item.body).join(''), sourceBody, 'byte-preserving assembly');
    assert.throws(() => service.patchDraft({sessionId: session.id, expectedDraftRevision: 0, operations: []}), /knowledge_revision_conflict/);
    const apply = {
      requestId: id(), sessionId: session.id, expectedDraftRevision: session.draft.draftRevision,
      expectedPlanRevision: session.draft.planRevision, expectedSnapshotDigest: session.draft.snapshotDigest,
      includedItemIds: session.draft.items.map((item) => item.id), reviewDigest: session.coverage.digest
    };
    assert.throws(() => service.apply({...apply, includedItemIds: []}), /knowledge_apply_items_required/);
    assert.throws(() => wiki.applyWikiChangeSet(root, {changeSetId: session.changeSetId}, config), /knowledge_split_review_required/);
    const beforeApply = service.db.prepare("SELECT COUNT(*) AS count FROM wiki_docs WHERE layer='wiki'").get().count;
    const failurePath = session.draft.items.at(-1).path.replace(/'/g, "''");
    service.db.exec("CREATE TEMP TRIGGER injected_apply_failure BEFORE INSERT ON wiki_docs WHEN NEW.path='" + failurePath + "' BEGIN SELECT RAISE(ABORT,'injected_failure'); END");
    assert.throws(() => service.apply(apply), /injected_failure/);
    assert.equal(service.db.prepare("SELECT COUNT(*) AS count FROM wiki_docs WHERE layer='wiki'").get().count, beforeApply, 'mid-apply DB failure rolls back all pages');
    assert.equal(service.get({sessionId: session.id}).state, 'reviewing');
    service.db.exec('DROP TRIGGER injected_apply_failure');
    const receipt = service.apply(apply);
    assert.deepEqual(service.apply(apply), receipt, 'apply replay returns original receipt');
    assert.throws(() => service.apply({...apply, reviewDigest: 'changed'}), /knowledge_request_conflict/);
    assert.equal(receipt.wikiIds.length, session.draft.items.length);
    assert.ok(receipt.paths.every((value) => path.posix.dirname(value) === request.collectionPath), 'committed paths match the reviewed collection');
    const source = wiki.getWikiDoc(root, receipt.sourcePath, config);
    let repeated = service.legacy.createFromSource({docId:source.id, expectedRevision:source.revision, requestId:id(), collectionPath:request.collectionPath});
    repeated = await service.plan({sessionId:repeated.id, expectedRevision:repeated.revision, mode:'structure'}, {});
    assert.ok(repeated.draft.items.every((item) => path.posix.dirname(item.path) === request.collectionPath && !receipt.paths.includes(item.path)), 'repeated generation preserves collection without colliding with saved Wikis');
    const doc = service.db.prepare("SELECT * FROM wiki_docs WHERE layer='wiki' AND body_markdown LIKE '%kb-asset:%'").get();
    const blobId = doc.body_markdown.match(/kb-asset:([a-f0-9]{64})/)[1];
    assert.equal(hash(readBlob(root, service.db, blobId)), hash(png), 'original image bytes');
    const preview = service.previewAsset({owner: {docId: doc.id}, blobId});
    assert.equal(preview.mime, 'image/webp'); assert.ok(preview.bytes.length);
    assert.throws(() => service.previewAsset({owner: {docId: 'other'}, blobId}), /knowledge_asset_access_denied/);
    wiki.updateWikiDoc(root, doc.id, {bodyMarkdown: doc.body_markdown + '\n수정'}, config);
    assert.equal(service.db.prepare('SELECT content_mode FROM wiki_source_spans WHERE doc_id=?').get(doc.id).content_mode, 'edited');
    const assets = service.listAssets({});
    assert.ok(assets.some((asset) => asset.id === blobId));
    assert.ok(fs.existsSync(objectPath(root, blobId)));
    wiki.knowledgeStoreInternals.importKbFolderRows(service.db, [{path: 'wiki/운영', layer: 'wiki', name: '운영 폴더', sortOrder: 17}]);
    const archive = path.join(root, 'archive.zip');
    const exported = await wiki.exportKbZip(root, {zipPath: archive, forceZip64: true}, config);
    assert.equal(exported.schemaVersion, 3);
    const restoredRoot = path.join(root, 'restored');
    const restored = await wiki.importKbZip(restoredRoot, {zipPath: archive}, config);
    assert.equal(restored.stats.wikiImported, receipt.wikiIds.length);
    const restoredDb = wiki.knowledgeStoreInternals.openWikiDb(restoredRoot, config);
    const restoredDoc = restoredDb.prepare('SELECT * FROM wiki_docs WHERE path=?').get(doc.path);
    assert.equal(restoredDb.prepare("SELECT sort_order FROM wiki_folders WHERE path='wiki/운영'").get().sort_order, 17);
    assert.match(restoredDoc.body_markdown, /kb-asset:/);
    assert.equal(hash(readBlob(restoredRoot, restoredDb, blobId)), hash(png), 'backup original bytes');
    const priorRevision = restoredDoc.revision;
    const snapshotCount = restoredDb.prepare('SELECT COUNT(*) AS count FROM wiki_source_snapshots').get().count;
    await wiki.importKbZip(restoredRoot, {zipPath: archive, conflictPolicy: 'skip'}, config);
    assert.equal(restoredDb.prepare('SELECT revision FROM wiki_docs WHERE id=?').get(restoredDoc.id).revision, priorRevision);
    assert.equal(restoredDb.prepare('SELECT COUNT(*) AS count FROM wiki_source_snapshots').get().count, snapshotCount, 'repeat restore reuses identical snapshots');
    await wiki.importKbZip(restoredRoot, {zipPath: archive, conflictPolicy: 'overwrite'}, config);
    assert.ok(!restoredDb.prepare("SELECT 1 FROM wiki_source_links l JOIN wiki_docs r ON r.path=l.raw_path WHERE l.raw_revision!=r.source_revision OR l.raw_hash!=r.content_hash").get(), 'current links rebase on exact restored source');
    const {collectUnusedAssets, GRACE_MS} = require('../src/knowledge/assetGc');
    const {putBlob} = require('../src/knowledge/assetStore');
    const orphan = putBlob(root, service.db, Buffer.from('unused'));
    const {addRef, previewAsset} = require('../src/knowledge/assetStore');
    const snapshotOnly = putBlob(root, service.db, Buffer.from('unsupported-original'), 'image/x-unsupported');
    addRef(service.db, {snapshot_id: session.snapshotId}, snapshotOnly, 'image', 'snapshot-only');
    const epoch = Date.now();
    collectUnusedAssets(root, service.db, {nowMs: epoch});
    collectUnusedAssets(root, service.db, {nowMs: epoch + GRACE_MS + 1000});
    assert.equal(service.db.prepare('SELECT state FROM wiki_blob_objects WHERE id=?').get(orphan).state, 'deleting');
    assert.ok(fs.existsSync(objectPath(root, blobId)), 'referenced original survives GC');
    const retained = service.listAssets({}).find((asset) => asset.id === snapshotOnly);
    assert.ok(retained.owner.docId, 'snapshot-only asset keeps a live document owner after session GC');
    assert.equal(previewAsset(root, service.db, retained.owner, snapshotOnly).unsupported, true);
    collectUnusedAssets(root, service.db, {nowMs: epoch + GRACE_MS * 2 + 2000});
    assert.equal(service.db.prepare('SELECT 1 FROM wiki_blob_objects WHERE id=?').get(orphan), undefined);
    // Removing a Source must retain immutable provenance referenced by its Wikis.
    wiki.deleteWikiDoc(root, receipt.sourceId, config);
    assert.ok(service.db.prepare('SELECT 1 FROM wiki_source_snapshots WHERE id=?').get(session.snapshotId));
    assert.ok(service.previewAsset({owner: {docId: doc.id}, blobId}).bytes.length);
    let currentDoc = service.db.prepare('SELECT * FROM wiki_docs WHERE id=?').get(doc.id);
    let changed = await service.updateAsset({docId: doc.id, expectedRevision: currentDoc.revision, blobId, occurrenceId: 'image-1', alt: '변경한 설명'});
    assert.match(service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(doc.id).body_markdown, /변경한 설명/);
    await assert.rejects(service.updateAsset({docId: doc.id, expectedRevision: currentDoc.revision, blobId, occurrenceId: 'image-1', alt: '오래된 수정'}), /knowledge_revision_conflict/);
    const replacementFile = path.join(root, 'replacement.png');
    const replacement = await require('sharp')({create: {width: 10, height: 10, channels: 3, background: '#ffaa33'}}).png().toBuffer();
    fs.writeFileSync(replacementFile, replacement);
    changed = await service.updateAsset({docId: doc.id, expectedRevision: changed.revision, blobId, occurrenceId: 'image-1', capture: {file: replacementFile, kind: 'image'}});
    assert.match(service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(doc.id).body_markdown, new RegExp(hash(replacement)));
    changed = await service.updateAsset({docId: doc.id, expectedRevision: changed.revision, blobId: hash(replacement), occurrenceId: 'image-1', unlink: true});
    assert.ok(!service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(doc.id).body_markdown.includes('kb-asset:'));
    assert.equal(hash(readBlob(root, service.db, blobId)), hash(png), 'replace/unlink retains original snapshot bytes');
    const capture = createCaptureStore(root);
    const upload = await capture.begin(1, {name: 'x.txt', kind: 'text', size: 3});
    await capture.append(1, {...upload, sequence: 0, bytes: Uint8Array.from([97,98,99])});
    await capture.append(1, {...upload, sequence: 0, bytes: Uint8Array.from([97,98,99])});
    await assert.rejects(capture.append(1, {...upload, sequence: 0, bytes: Uint8Array.from([98,98,99])}), /knowledge_capture_sequence/);
    assert.throws(() => capture.get(2, upload.captureId), /knowledge_capture_not_found/);
    await capture.finish(1, upload); capture.close();
    let pending = service.create({...request, requestId: id(), title: '중단 복구', collectionPath: ''});
    pending = markLegacyImportSession(service, pending, '');
    pending = await service.extract({sessionId: pending.id});
    pending = service.prepareImportSnapshot({sessionId: pending.id, expectedRevision: pending.revision, organization: 'wiki_draft', acceptExtraction: true});
    pending = service.cancel({sessionId: pending.id});
    assert.equal(pending.state, 'canceled');
    pending = service.resume({sessionId: pending.id});
    assert.equal(pending.state, 'paused');
    service.db.prepare("UPDATE wiki_import_sessions SET state='planning' WHERE id=?").run(pending.id);
    await service.shutdown(); service = null;
    service = await createImportService(root, config, {parseDocument});
    assert.equal(service.get({sessionId: pending.id}).state, 'paused', 'unfinished execution recovers without automatic model spend');
    assert.equal(service.get({sessionId: pending.id}).error, 'knowledge_interrupted');
    pending = service.resume({sessionId: pending.id});
    pending = await service.plan({sessionId: pending.id, expectedRevision: pending.revision, mode: 'structure'}, {});
    assert.ok(pending.draft.items.every((item) => item.path.startsWith('wiki/imported/')), 'unassigned imports retain automatic collection routing');
    pending = service.review({sessionId: pending.id});
    service.db.prepare('UPDATE wiki_docs SET source_revision=source_revision+1 WHERE id=?').run(pending.sourceDocId);
    assert.throws(() => service.apply({requestId: id(), sessionId: pending.id, expectedDraftRevision: pending.draft.draftRevision, expectedPlanRevision: pending.draft.planRevision,
      expectedSnapshotDigest: pending.draft.snapshotDigest, includedItemIds: pending.draft.items.map((item) => item.id), reviewDigest: pending.coverage.digest}), /knowledge_source_changed/);
    service.discard({sessionId: pending.id});
    await assert.rejects(service.extract({sessionId: pending.id}), /knowledge_resume_state/);
    await service.shutdown(); service = null;
    console.log(JSON.stringify({ok: true, suite: 'knowledge-rich-import', checks: ['source-bytes','images','multi-page','coverage','CAS','apply-replay','legacy-bypass','reference-hook','source-delete','capture-replay']}));
  } finally {
    if (service) await service.shutdown();
    wiki.stopBackgroundSearchProjectionDrains(root, config);
    closeAllAppDbs();
    if (path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-rich-smoke-')) fs.rmSync(root, {recursive: true, force: true});
  }
}
main().catch((error) => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
