const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { checkAbort, fail, hash, id, managedImages } = require('../src/knowledge/contracts');
const { createImportService } = require('../src/knowledge/importService');
const { createWikiSizeMeter, validateWikiSizeReceipt } = require('../src/knowledge/wikiSizePolicy');
const { storedWikiSize, storedWikiItem } = require('../src/knowledge/wikiStoredSize');
const { closeAllAppDbs } = require('../src/sqliteDb');
const wiki = require('../src/wikiStore');

const config = { semanticSearchEnabled: false, searchSyncMode: 'manual' };
const fixtureRuntime = { model: 'fixture', baseUrl: 'http://127.0.0.1:1/v1' };

function prepare(service, session) {
  return service.prepareImportSnapshot({ sessionId: session.id, expectedRevision: session.revision, acceptExtraction: true });
}

function author(service, session, runtime = fixtureRuntime) {
  return service.plan({ sessionId: session.id, expectedRevision: session.revision, mode: 'auto', imageMode: 'off' }, runtime);
}

async function completeWiki({ body, ir, runtime, onWikiCompleted }) {
  const meter = await createWikiSizeMeter({ runtime });
  try {
    const last = ir.blocks.length - 1;
    const item = { title: '정리 문서', summary: '원본 확인', tags: ['기록'], body, first: 0, last, sourceRanges: [{ first: 0, last }],
      sourceSpans: [{ role: 'primary', startUtf16: 0, endUtf16: body.length, hash: hash(body) }], sizePolicy: meter.sizePolicy };
    const measurement = await meter.measure(item);
    assert.equal(measurement.status, 'verified');
    const items = [{ ...item, sizeReceipt: measurement.sizeReceipt }];
    onWikiCompleted({ items, stage: 'writing', completedUnits: 1, processedElements: body.length, totalElements: body.length });
    return { compositionVersion: 5, mode: 'llm', model: runtime.model, promptVersion: 'fixture', items,
      imageAnalysis: [], excludedSources: [], sizePolicy: meter.sizePolicy, finished: true };
  } finally { await meter.close(); }
}

function deferred() {
  let release: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

function heldCleanup() {
  const entered = deferred();
  const aborted = deferred();
  const cleanup = deferred();
  return {
    entered: entered.promise, aborted: aborted.promise, release: cleanup.release,
    async wait(signal) {
      signal.addEventListener('abort', aborted.release, { once: true });
      entered.release();
      await cleanup.promise;
      checkAbort(signal);
    }
  };
}

async function awaitSignal(promise, detail) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(detail)), 3000);
    })]);
  } finally { clearTimeout(timer); }
}

async function checkShutdown(root) {
  const composerCleanup = heldCleanup(), reviewCleanup = heldCleanup();
  let holdComposer = false, closing;
  const service = await createImportService(root, config, {
    composeWikis: (options) => holdComposer ? composerCleanup.wait(options.signal) : completeWiki(options),
    recheckWiki: ({ signal }) => reviewCleanup.wait(signal)
  });
  try {
    const create = () => prepare(service, service.createWikiDraft({ requestId: id(), title: '종료 테스트', bodyMarkdown: '# 원문\n\n작성할 내용' }));
    let ready = await author(service, create());
    ready = service.review({ sessionId: ready.id });
    const reviewing = service.recheck({ sessionId: ready.id, itemId: ready.draft.items[0].id, expectedDraftRevision: ready.draft.draftRevision }, fixtureRuntime);
    const reviewCanceled = assert.rejects(reviewing, /knowledge_canceled/);
    reviewCanceled.catch(() => {});
    await awaitSignal(reviewCleanup.entered, 'the source review did not start');
    holdComposer = true;
    const pending = create();
    const composing = author(service, pending);
    const compositionCanceled = assert.rejects(composing, /knowledge_canceled/);
    compositionCanceled.catch(() => {});
    await awaitSignal(composerCleanup.entered, 'the composer did not start');

    let stopped = false;
    closing = service.shutdown().then(result => { stopped = true; return result; });
    await awaitSignal(Promise.all([composerCleanup.aborted, reviewCleanup.aborted]), 'shutdown did not abort both active operations');
    await nextTurn();
    assert.equal(stopped, false, 'shutdown must wait for canceled work to settle');
    composerCleanup.release();
    await compositionCanceled;
    await nextTurn();
    assert.equal(stopped, false, 'settling the author must still leave shutdown waiting for the review');
    reviewCleanup.release();
    await reviewCanceled;
    assert.deepEqual(await closing, { ok: true });
    assert.equal(service.get({ sessionId: pending.id }).state, 'paused');
    assert.equal(service.get({ sessionId: pending.id }).error, 'knowledge_interrupted');
    assert.equal(service.get({ sessionId: ready.id }).state, 'reviewing');
    assert.equal(service.db.prepare("SELECT owner FROM wiki_import_lease WHERE name='writer'").get(), undefined);
  } finally {
    composerCleanup.release();
    reviewCleanup.release();
    await (closing || service.shutdown());
  }
}

function captureFile(root, name, kind, bytes) {
  const file = path.join(root, name);
  fs.writeFileSync(file, bytes);
  return { file, name, kind, size: Buffer.byteLength(bytes) };
}

async function checkRecoveryAndAssetEdit(root) {
  fs.mkdirSync(root);
  const png = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#5599cc' } }).png().toBuffer();
  const original = '<html><body><p>Original captured HTML</p><img src="diagram.png"></body></html>';
  const alternate = 'Unused plain-text clipboard attachment to retain with original.';
  const capture = captureFile(root, 'source.html', 'html', original);
  const textAttachment = captureFile(root, 'clipboard.txt', 'text', alternate);
  const imageAttachment = captureFile(root, 'diagram.png', 'image', png);
  const imageId = hash(png);
  const body = '# 원문\n\n' + '가'.repeat(6800) + '\n\n![그림](kb-asset:' + imageId + ')\n';
  let initialLength, providerRequests = 0;
  let holdBacklink;
  const counted = [];
  const sdkPath = require.resolve('@lmstudio/sdk'), previousSdk = require.cache[sdkPath];
  class TestLmStudioClient {
    constructor(options) { assert.equal(options.baseUrl, 'ws://127.0.0.1:1234'); }
    llm = { listLoaded: async () => [{ identifier: 'fixture', path: 'original.gguf', countTokens: async value => {
      if (holdBacklink && value.includes('[[wiki/stale-receipt.md]]')) {
        holdBacklink.started.release();
        await holdBacklink.cleanup.promise;
      }
      counted.push(JSON.parse(value));
      initialLength ??= value.length;
      return 19700 + value.length - initialLength;
    } }] };
    async [Symbol.asyncDispose]() {}
  }
  require.cache[sdkPath] = { loaded: true, exports: { LMStudioClient: TestLmStudioClient, Chat: { from: value => value } } } as any;
  const runtime = { model: 'fixture', baseUrl: 'http://127.0.0.1:1234/v1', fetchImpl: async url => {
    assert.equal(url, 'http://127.0.0.1:1234/api/v1/models');
    providerRequests++;
    return new Response(JSON.stringify({ models: [{ type: 'llm', key: 'fixture', loaded_instances: [{ id: 'fixture', config: { context_length: 48000 } }] }] }));
  } };
  let service;
  try {
    service = await createImportService(root, config, {
      parseDocument: async input => {
        assert.equal(input.kind, 'html');
        assert.equal(input.attachments.length, 2);
        return { body, images: [{ file: imageAttachment.file, blobId: imageId, mime: 'image/png', width: 2, height: 2 }],
          extraction: { warnings: [], unresolved: [], imageCount: 1 } };
      },
      composeWikis: async options => { await completeWiki(options); fail('knowledge_fixture_paused'); }
    });
    let parent = service.create({ requestId: id(), title: '첨부가 있는 원문', capture,
      attachments: [{ key: 'clipboard-text', capture: textAttachment }, { key: 'diagram.png', capture: imageAttachment }] });
    parent = prepare(service, await service.extract({ sessionId: parent.id }));
    await assert.rejects(author(service, parent, runtime), /knowledge_fixture_paused/);
    const recover = session => service.createWikiDraft({ requestId: id(), recoverCompleted: { sessionId: session.id, index: 0 } });
    const recovered = recover(parent);
    assert.equal(recovered.state, 'reviewing');
    assert.equal(recovered.coverage.valid, true);
    assert.notEqual(recovered.snapshotId, parent.snapshotId);
    const refs = snapshotId => service.db.prepare(`SELECT blob_id,purpose,occurrence_id,metadata_json FROM wiki_blob_refs
      WHERE snapshot_id=? AND purpose='original' ORDER BY occurrence_id`).all(snapshotId);
    assert.deepEqual(refs(recovered.snapshotId), refs(parent.snapshotId), 'the child snapshot owns copies of every original reference');
    assert.deepEqual(refs(recovered.snapshotId).map(ref => ref.blob_id), [hash(original), hash(alternate), imageId]);

    assert.equal(service.discard({ sessionId: parent.id }).state, 'discarded');
    assert.equal(service.collectAssets().snapshots, 1);
    assert.equal(service.db.prepare('SELECT id FROM wiki_source_snapshots WHERE id=?').get(parent.snapshotId), undefined);
    assert.throws(() => service.assetPath({ owner: { sessionId: parent.id }, blobId: hash(original) }), /knowledge_asset_access_denied/);
    for (const expected of [Buffer.from(original), Buffer.from(alternate), png]) {
      const asset = service.assetPath({ owner: { sessionId: recovered.id }, blobId: hash(expected) });
      assert.deepEqual(fs.readFileSync(asset.path), expected);
    }
    assert.equal(recovered.original.name, capture.name);

    const receipt = service.apply({ requestId: id(), sessionId: recovered.id, expectedDraftRevision: recovered.draft.draftRevision,
      expectedPlanRevision: recovered.draft.planRevision, expectedSnapshotDigest: recovered.draft.snapshotDigest,
      includedItemIds: recovered.draft.items.map(item => item.id), reviewDigest: recovered.coverage.digest });
    const doc = wiki.getWikiDoc(root, receipt.wikiIds[0], config);
    assert(Buffer.byteLength(doc.body_markdown) > 20000, 'fixture must exceed the conservative UTF-8 limit');
    const image = managedImages(doc.body_markdown)[0];
    const edit = { docId: doc.id, expectedRevision: doc.revision, occurrenceId: image.occurrenceId, blobId: image.blobId, alt: '확인한 그림' };
    await assert.rejects(service.updateAsset(edit), /knowledge_wiki_size_unverified/);
    assert.equal(wiki.getWikiDoc(root, doc.id, config).revision, doc.revision);
    const editReceipt = await service.updateAsset(edit, runtime);
    assert.equal(editReceipt.revision, doc.revision + 1);
    assert.equal(providerRequests, 2, 'generation and the accepted asset edit discover the same tokenizer');
    const updated = wiki.getWikiDoc(root, doc.id, config);
    assert.equal(managedImages(updated.body_markdown)[0].alt, edit.alt);
    assert.deepEqual(counted.at(-1), [updated.title, updated.summary, updated.tags, updated.body_markdown]);
    const size = storedWikiSize(service.db, doc.id);
    assert.equal(size.sizeReceipt.method, 'model-tokenizer');
    assert.equal(validateWikiSizeReceipt({ ...storedWikiItem(updated), ...size }).status, 'verified');
    await assert.rejects(service.updateAsset({ ...edit, expectedRevision: updated.revision, alt: 'x'.repeat(400) }, runtime), /knowledge_wiki_size_over_limit/);
    assert.equal(wiki.getWikiDoc(root, doc.id, config).body_markdown, updated.body_markdown);

    const move = (title, newPath) => Promise.resolve().then(() => wiki.moveWikiDoc(root, updated.path, { title, newPath }, config, runtime));
    await assert.rejects(move('x'.repeat(512), 'wiki/oversized-title.md'), /knowledge_wiki_size_over_limit/);
    const unchanged = wiki.getWikiDoc(root, doc.id, config);
    assert.equal(unchanged.path, updated.path);
    assert.equal(unchanged.title, updated.title);
    const renamed = await move('새 제목', 'wiki/lifecycle-renamed.md');
    assert.equal(renamed.title, '새 제목');
    assert.equal(renamed.path, 'wiki/lifecycle-renamed.md');
    assert.deepEqual(counted.at(-1), [renamed.title, updated.summary, updated.tags, updated.body_markdown]);
    assert.equal(validateWikiSizeReceipt({ ...storedWikiItem(renamed), ...storedWikiSize(service.db, doc.id) }).status, 'verified');

    const target = name => wiki.createWikiDoc(root, {title:name,path:`wiki/links/${name}.md`,bodyMarkdown:`# ${name}\n`}, config);
    const targetA = target('a'), targetB = target('b');
    await wiki.updateWikiDoc(root, doc.id, {bodyMarkdown:`${renamed.body_markdown}\n\n[[${targetA.path}]] and [[${targetB.path}|second]]\n`}, config, runtime);
    function verifyBacklinks(expectedA, expectedB) {
      const linked = wiki.getWikiDoc(root, doc.id, config);
      assert(linked.body_markdown.includes(`[[${expectedA}]] and [[${expectedB}|second]]`));
      assert.equal(validateWikiSizeReceipt({ ...storedWikiItem(linked), ...storedWikiSize(service.db, doc.id) }).status, 'verified');
      return linked;
    }
    await wiki.moveWikiDoc(root, targetA.id, {newPath:'wiki/links/moved.md'}, config, runtime);
    verifyBacklinks('wiki/links/moved.md',targetB.path);
    await wiki.moveAndUpdateWikiDoc(root, targetA.id, {newPath:'wiki/links/updated.md',title:'Updated'}, config, runtime);
    verifyBacklinks('wiki/links/updated.md',targetB.path);
    await wiki.renameWikiFolder(root, {path:'wiki/links',newPath:'wiki/renamed'}, config, runtime);
    verifyBacklinks('wiki/renamed/updated.md','wiki/renamed/b.md');
    await wiki.moveWikiFolder(root, {path:'wiki/renamed',targetParentPath:'wiki/nested'}, config, runtime);
    verifyBacklinks('wiki/nested/renamed/updated.md','wiki/nested/renamed/b.md');
    await wiki.moveWikiDocs(root, {paths:[targetA.id,targetB.id],targetFolder:'wiki/bulk'}, config, runtime);
    const beforeRace = verifyBacklinks('wiki/bulk/updated.md','wiki/bulk/b.md');

    holdBacklink = {started:deferred(),cleanup:deferred()};
    const moving = Promise.resolve().then(() => wiki.moveWikiDoc(root, targetA.id, {newPath:'wiki/stale-receipt.md'}, config, runtime));
    const staleRejected = assert.rejects(moving, /knowledge_wiki_size_unverified|wiki_update_conflict/);
    staleRejected.catch(() => {});
    try {
      await awaitSignal(holdBacklink.started.promise, 'the backlink was not sent to the tokenizer');
      const changed = await wiki.updateWikiDoc(root, doc.id, {bodyMarkdown:beforeRace.body_markdown+'\nConcurrent edit.'}, config, runtime);
      holdBacklink.cleanup.release();
      await staleRejected;
      assert.equal(wiki.getWikiDoc(root,targetA.id,config).path,'wiki/bulk/updated.md');
      assert.equal(verifyBacklinks('wiki/bulk/updated.md','wiki/bulk/b.md').body_markdown,changed.body_markdown);
    } finally {holdBacklink.cleanup.release();holdBacklink=null;}

    const current = wiki.getWikiDoc(root, doc.id, config);
    await wiki.updateWikiDoc(root,doc.id,{bodyMarkdown:`${current.body_markdown}\n[[${current.path}]]\n`},config,runtime);
    const selfMoved = await wiki.moveAndUpdateWikiDoc(root,doc.id,{newPath:'wiki/with-self-link.md',title:'자기 링크'},config,runtime);
    assert(selfMoved.body_markdown.includes('[[wiki/with-self-link.md]]'));
    assert.equal(selfMoved.title,'자기 링크');
    assert.equal(validateWikiSizeReceipt({ ...storedWikiItem(selfMoved), ...storedWikiSize(service.db, doc.id) }).status, 'verified');
    const explicitPath = `wiki/${'x'.repeat(450)}.md`;
    const explicitBody = '# Replaced body\n';
    const replacedBody = await wiki.moveAndUpdateWikiDoc(root,doc.id,{newPath:explicitPath,bodyMarkdown:explicitBody},config,runtime);
    assert.equal(replacedBody.path,explicitPath);
    assert.equal(replacedBody.body_markdown,explicitBody,'only the explicit final body needs to fit');
    assert.equal(validateWikiSizeReceipt({ ...storedWikiItem(replacedBody), ...storedWikiSize(service.db, doc.id) }).status, 'verified');

    const pasted = prepare(service, service.createWikiDraft({ requestId: id(), title: '붙여넣은 이미지', bodyMarkdown: body, assetOwner: { docId: doc.id } }));
    await assert.rejects(author(service, pasted, runtime), /knowledge_fixture_paused/);
    const recoveredPaste = recover(pasted);
    assert.equal(recoveredPaste.state, 'reviewing', 'recovering an image already attached to the new snapshot must be idempotent');
    assert.equal(occurrenceCount(recoveredPaste.snapshotId), 1);
    function occurrenceCount(snapshotId) {
      return service.db.prepare("SELECT COUNT(*) AS count FROM wiki_blob_refs WHERE snapshot_id=? AND purpose='image' AND occurrence_id='image-1'").get(snapshotId).count;
    }
  } finally {
    await service?.shutdown();
    if (previousSdk) require.cache[sdkPath] = previousSdk;
    else delete require.cache[sdkPath];
  }
}

async function main() {
  const temp = path.resolve(os.tmpdir());
  const prefix = path.join(temp, 'wiki-agent-lifecycle-');
  const root = fs.mkdtempSync(prefix);
  try {
    await checkShutdown(path.join(root, 'shutdown'));
    await checkRecoveryAndAssetEdit(path.join(root, 'assets'));
    console.log('SMOKE OK: Wiki shutdown settlement, recovered attachment GC retention, and stored size limits for asset edits, titles, and backlinks');
  } finally {
    closeAllAppDbs();
    assert(path.resolve(root).startsWith(prefix) && path.dirname(path.resolve(root)) === temp);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }
}

main().catch(error => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
