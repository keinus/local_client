const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const yazl = require('yazl');
const { LIMITS, fail, id, hash, now, json, ASSET_ID, managedImages, boundedText } = require('./contracts');
const { walkZip } = require('./zipStreams');
const { ensureKnowledgeSchema } = require('./schema');
const { objectPath, putBlob, addRef, readBlob } = require('./assetStore');
const { appDbPath } = require('../sqliteDb');
const MARKER = 'kb-format-v3';

function isV3Archive(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(30);
    if (fs.readSync(fd, header, 0, 30, 0) !== 30 || header.readUInt32LE(0) !== 0x04034b50) return false;
    const length = header.readUInt16LE(26);
    if (length !== MARKER.length) return false;
    const name = Buffer.alloc(length); fs.readSync(fd, name, 0, length, 30);
    return name.toString('utf8') === MARKER;
  } finally {fs.closeSync(fd);}
}
function hasRichContent(db) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='wiki_source_snapshots'").get() &&
    (db.prepare('SELECT 1 FROM wiki_source_snapshots LIMIT 1').get() ||
     db.prepare('SELECT 1 FROM wiki_blob_refs WHERE doc_id IS NOT NULL LIMIT 1').get()));
}
function safeDocPath(doc) {
  const value = doc.path;
  if (typeof value !== 'string' || value.length > 1024 || /[\\\x00-\x1f:*?"<>|]/.test(value) ||
      value.split('/').some((p) => !p || p === '.' || p === '..') ||
      !(doc.layer === 'raw' && value.startsWith('raw/') || doc.layer === 'wiki' && value.startsWith('wiki/') || doc.layer === 'schema' && value === 'schema.md')) fail('knowledge_archive_doc_path');
  return value;
}
async function exportArchive(root, input, config = {}) {
  const wiki = require('../wikiStore');
  const writer = wiki.knowledgeStoreInternals.openWikiDb(root, config);
  if (!hasRichContent(writer)) return wiki.exportKbZip(root, {...input, legacyOnly: true}, config);
  const Database = require('better-sqlite3');
  const reader = new Database(appDbPath(root, config), {readonly: true});
  reader.pragma('busy_timeout=5000');
  const exportId = id('export');
  const zipPath = path.resolve(input.zipPath || input.zip_path);
  const temp = zipPath + '.' + exportId + '.tmp';
  let manifest;
  let selectedIds;
  let heartbeat;
  let zip;
  let output;
  try {
    // Taking a DB snapshot and pinning its blobs under the same write barrier
    // prevents GC from retiring an object between those two operations.
    writer.transaction(() => {
      reader.exec('BEGIN');
      const docs = reader.prepare(`SELECT id,layer,type,path,category,sort_order,title,source_uri,mime_type,output_format,summary,
        tags_json,status,management_mode,freshness_status,immutable,content_hash,source_revision,revision,created_at,updated_at,
        length(CAST(body_markdown AS BLOB)) AS bodyBytes
        FROM wiki_docs WHERE layer IN ('raw','wiki','schema') AND (path='schema.md' OR path LIKE 'raw/%' OR path LIKE 'wiki/%') ORDER BY path`).all();
      selectedIds = new Set(docs.map((doc) => doc.id));
      const spans = reader.prepare('SELECT * FROM wiki_source_spans WHERE doc_id IS NOT NULL').all().filter((span) => selectedIds.has(span.doc_id));
      const snapshotIds = new Set(spans.map((span) => span.snapshot_id));
      const snapshots = reader.prepare('SELECT * FROM wiki_source_snapshots').all().filter((snapshot) => selectedIds.has(snapshot.source_doc_id) || snapshotIds.has(snapshot.id));
      snapshots.forEach((snapshot) => snapshotIds.add(snapshot.id));
      const refs = reader.prepare('SELECT * FROM wiki_blob_refs WHERE doc_id IS NOT NULL OR snapshot_id IS NOT NULL').all()
        .filter((ref) => selectedIds.has(ref.doc_id) || snapshotIds.has(ref.snapshot_id));
      const blobIds = new Set(refs.map((ref) => ref.blob_id));
      for (const snapshot of snapshots) {blobIds.add(snapshot.canonical_blob_id); blobIds.add(snapshot.ir_blob_id);}
      const variants = reader.prepare('SELECT * FROM wiki_blob_variants').all().filter((variant) => blobIds.has(variant.original_blob_id));
      variants.forEach((variant) => blobIds.add(variant.blob_id));
      const blobs = [...blobIds].map((blobId) => {
        const blob = reader.prepare("SELECT * FROM wiki_blob_objects WHERE id=? AND state='ready'").get(blobId);
        if (!blob) fail('knowledge_archive_missing_asset');
        writer.prepare('INSERT INTO wiki_blob_export_pins VALUES(?,?,?)').run(exportId, blobId, Date.now() + 120000);
        return blob;
      });
      manifest = {
        schemaVersion: 3, exportedAt: now(), docs,
        reviews: reader.prepare('SELECT * FROM wiki_doc_reviews').all().filter((row) => selectedIds.has(row.doc_id)),
        folders: reader.prepare('SELECT * FROM wiki_folders').all(),
        claims: reader.prepare('SELECT * FROM wiki_claims').all().filter((row) => selectedIds.has(row.doc_id)),
        evidence: reader.prepare('SELECT * FROM wiki_evidence').all().filter((row) => selectedIds.has(row.doc_id)),
        sourceLinks: reader.prepare('SELECT * FROM wiki_source_links').all().filter((row) => selectedIds.has(row.wiki_doc_id)),
        snapshots, refs, spans, blobs, variants
      };
    }).immediate();
    heartbeat = setInterval(() => {
      try {writer.prepare('UPDATE wiki_blob_export_pins SET expires_ms=? WHERE export_id=?').run(Date.now() + 120000, exportId);} catch {}
    }, 30000);
    for (const doc of manifest.docs) {
      if (doc.bodyBytes > 64 * 1024 * 1024) fail('knowledge_archive_text_limit');
      doc.bodySha256 = hash(reader.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(doc.id).body_markdown);
    }
    const serialized = Buffer.from(JSON.stringify(manifest));
    if (serialized.length > 64 * 1024 * 1024) fail('knowledge_archive_manifest_limit');
    if (manifest.docs.length + manifest.blobs.length + 2 > LIMITS.archiveEntries ||
        manifest.docs.reduce((total, doc) => total + doc.bodyBytes, 0) + manifest.blobs.reduce((total, blob) => total + blob.byte_size, 0) + serialized.length > LIMITS.archiveBytes) fail('knowledge_archive_limit');
    zip = new yazl.ZipFile();
    zip.on('error', (error) => zip.outputStream.destroy(error));
    await fsp.mkdir(path.dirname(zipPath), {recursive: true});
    output = pipeline(zip.outputStream, fs.createWriteStream(temp, {flags: 'wx'}));
    output.catch(() => {});
    // Keep the version marker first for bounded, synchronous format detection.
    zip.addBuffer(Buffer.from('3\n'), MARKER, {compress: false});
    zip.addBuffer(serialized, 'kb-export.json');
    for (const doc of manifest.docs) {
      if (input.shouldCancel?.()) fail('knowledge_canceled');
      zip.addReadStreamLazy(safeDocPath(doc), {size: doc.bodyBytes}, (callback) => {
        try {
          const body = reader.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(doc.id).body_markdown;
          callback(null, Readable.from([Buffer.from(body)]));
        } catch (error) {callback(error);}
      });
    }
    for (const blob of manifest.blobs) {
      const file = objectPath(root, blob.id);
      zip.addReadStreamLazy('assets/objects/' + blob.id, {size: blob.byte_size}, (callback) => {
        async function* verifiedBytes() {
          const digest = crypto.createHash('sha256');
          let size = 0;
          for await (const chunk of fs.createReadStream(file)) {
            if (input.shouldCancel?.()) fail('knowledge_canceled');
            digest.update(chunk); size += chunk.length; yield chunk;
          }
          if (digest.digest('hex') !== blob.id || size !== blob.byte_size) fail('knowledge_asset_corrupt');
        }
        callback(null, Readable.from(verifiedBytes()));
      });
    }
    zip.end({forceZip64Format: Boolean(input.forceZip64)});
    await output;
    const file = await fsp.open(temp, 'r+');
    try {await file.sync();} finally {await file.close();}
    await fsp.rename(temp, zipPath);
    return {ok: true, schemaVersion: 3, zipPath, fileCount: 2 + manifest.docs.length + manifest.blobs.length,
      docCount: manifest.docs.length, rawCount: manifest.docs.filter((doc) => doc.layer === 'raw').length,
      wikiCount: manifest.docs.filter((doc) => doc.layer === 'wiki').length, assetCount: manifest.blobs.length};
  } catch (error) {
    zip?.outputStream.destroy(error);
    if (output) await output.catch(() => {});
    throw error;
  } finally {
    clearInterval(heartbeat);
    try {reader.exec('ROLLBACK');} catch {}
    reader.close();
    writer.prepare('DELETE FROM wiki_blob_export_pins WHERE export_id=?').run(exportId);
    await fsp.unlink(temp).catch(() => {});
  }
}
async function importArchive(root, input, config = {}) {
  const wiki = require('../wikiStore');
  const store = wiki.knowledgeStoreInternals;
  const db = store.openWikiDb(root, config);
  db.pragma('synchronous=FULL');
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='knowledge_schema_migrations'").get()) {
    fs.mkdirSync(path.join(root, 'backups'), {recursive: true});
    await db.backup(path.join(root, 'backups', 'before-knowledge-restore-' + Date.now() + '.sqlite'));
  }
  ensureKnowledgeSchema(db);
  const stage = path.join(root, 'wiki_assets', 'staging', id('restore'));
  fs.mkdirSync(stage, {recursive: true});
  const entries = new Map<string, any>();
  const mode = input.conflictPolicy || input.conflict_policy || 'overwrite';
  if (!['skip', 'overwrite'].includes(mode)) fail('knowledge_archive_conflict_policy');
  const stagedDb = new (require('better-sqlite3'))(path.join(stage, 'documents.sqlite'));
  stagedDb.exec('CREATE TABLE documents(id TEXT PRIMARY KEY, body TEXT NOT NULL)');
  try {
    await walkZip(input.zipPath || input.zip_path, {bytes: Math.min(input.maxExpandedBytes ?? Infinity, LIMITS.archiveBytes), entries: LIMITS.archiveEntries}, async (name, stream) => {
      if (input.shouldCancel?.()) fail('knowledge_canceled');
      const file = path.join(stage, id('entry'));
      const digest = crypto.createHash('sha256');
      let size = 0;
      async function* checked() {
        for await (const bytes of stream) {
          if (input.shouldCancel?.()) fail('knowledge_canceled');
          size += bytes.length; digest.update(bytes);
          if (!name.startsWith('assets/objects/') && size > 64 * 1024 * 1024) fail('knowledge_archive_text_limit');
          yield bytes;
        }
      }
      await pipeline(Readable.from(checked()), fs.createWriteStream(file, {flags: 'wx'}));
      entries.set(name, {file, size, hash: digest.digest('hex')});
    });
    const manifest = json(fs.readFileSync(entries.get('kb-export.json')?.file || '', 'utf8'));
    if (!manifest || manifest.schemaVersion !== 3) fail('knowledge_archive_manifest');
    for (const key of ['docs','folders','claims','evidence','sourceLinks','snapshots','refs','spans','blobs','variants']) {
      if (!Array.isArray(manifest[key]) || manifest[key].length > LIMITS.archiveEntries) fail('knowledge_archive_manifest');
    }
    const expected = new Set([MARKER, 'kb-export.json']);
    const reviews = manifest.reviews === undefined ? [] : manifest.reviews;
    if (!Array.isArray(reviews) || reviews.length > LIMITS.archiveEntries) fail('knowledge_archive_reviews');
    const reviewedDocs = new Set();
    const reviewableDocs = new Set(manifest.docs.filter((doc) => doc.layer === 'wiki').map((doc) => doc.id));
    for (const review of reviews) {
      if (!review || typeof review.last_reviewed_at !== 'string' || review.last_reviewed_at.length > 32 ||
          !Number.isFinite(Date.parse(review.last_reviewed_at)) || reviewedDocs.has(review.doc_id) ||
          !reviewableDocs.has(review.doc_id)) fail('knowledge_archive_reviews');
      reviewedDocs.add(review.doc_id);
    }
    const docIds = new Set(), docPaths = new Set(), blobIds = new Set(), snapshotIds = new Set();
    for (const doc of manifest.docs) {
      const docPath = safeDocPath(doc);
      if (docIds.has(doc.id) || docPaths.has(docPath)) fail('knowledge_archive_duplicate');
      docIds.add(doc.id); docPaths.add(docPath); expected.add(docPath);
      if (entries.get(docPath)?.hash !== doc.bodySha256) fail('knowledge_archive_hash');
      const body = new TextDecoder('utf-8', {fatal: true}).decode(fs.readFileSync(entries.get(docPath).file));
      stagedDb.prepare('INSERT INTO documents VALUES(?,?)').run(doc.id, body);
    }
    for (const blob of manifest.blobs) {
      if (!ASSET_ID.test(blob.id) || blobIds.has(blob.id)) fail('knowledge_archive_blob');
      blobIds.add(blob.id);
      const name = 'assets/objects/' + blob.id; expected.add(name);
      if (entries.get(name)?.hash !== blob.id || entries.get(name)?.size !== blob.byte_size) fail('knowledge_archive_hash');
      // Individual imported objects have the same operational bound as captures.
      if (blob.byte_size > 64 * 1024 * 1024) fail('knowledge_archive_object_limit');
    }
    if (expected.size !== entries.size || [...entries.keys()].some((name) => !expected.has(name))) fail('knowledge_archive_unexpected_entry');
    for (const snapshot of manifest.snapshots) {
      if (snapshotIds.has(snapshot.id) || !blobIds.has(snapshot.canonical_blob_id) || !blobIds.has(snapshot.ir_blob_id)) fail('knowledge_archive_snapshot');
      snapshotIds.add(snapshot.id);
      const body = fs.readFileSync(entries.get('assets/objects/' + snapshot.canonical_blob_id).file, 'utf8');
      const ir = json(fs.readFileSync(entries.get('assets/objects/' + snapshot.ir_blob_id).file, 'utf8'));
      if (!ir || ir.canonicalHash!==hash(body) || !Array.isArray(ir.blocks) || !ir.blocks.length) fail('knowledge_archive_snapshot');
      let end=0;
      for (const [ordinal,block] of ir.blocks.entries()) {
        if (block.ordinal!==ordinal || block.startUtf16!==end || !Number.isSafeInteger(block.endUtf16) || block.endUtf16<=end || block.endUtf16>body.length || block.hash!==hash(body.slice(end,block.endUtf16))) fail('knowledge_archive_snapshot');
        end=block.endUtf16;
      }
      if (end!==body.length) fail('knowledge_archive_snapshot');
      for (const span of manifest.spans.filter((span) => span.snapshot_id === snapshot.id)) {
        if (!docIds.has(span.doc_id) || !['preserve','edited'].includes(span.content_mode) || !Number.isSafeInteger(span.start_block) || !Number.isSafeInteger(span.end_block) || span.start_block<0 || span.end_block<span.start_block || !ir.blocks[span.end_block]) fail('knowledge_archive_span');
        if (span.details_json) {
          const details=json(boundedText(span.details_json,8*1024*1024,'span_details'));
          if (!details || typeof details!=='object') fail('knowledge_archive_span');
          if ([3,4].includes(details.version)) {
            if (!Array.isArray(details.spans)) fail('knowledge_archive_span');
            for (const s of details.spans) if (!(details.version===4 ? /^s_[a-f0-9]{20}$/ : /^e_[a-f0-9]{20}$/).test(s.elementId) || !['primary','context'].includes(s.role) || !Number.isSafeInteger(s.startUtf16) || !Number.isSafeInteger(s.endUtf16) || s.startUtf16<0 || s.endUtf16<=s.startUtf16 || s.endUtf16>body.length || s.hash!==hash(body.slice(s.startUtf16,s.endUtf16))) fail('knowledge_archive_span');
          }
        }
        const content = stagedDb.prepare('SELECT body FROM documents WHERE id=?').get(span.doc_id).body;
        if (span.content_mode === 'preserve' && (hash(content) !== span.body_hash ||
            content !== require('./documentIr').sliceBlocks(body, ir, span.start_block, span.end_block))) fail('knowledge_archive_span');
      }
    }
    for (const ref of manifest.refs) {
      if (!blobIds.has(ref.blob_id) || !((ref.doc_id && docIds.has(ref.doc_id) && !ref.snapshot_id) || (ref.snapshot_id && snapshotIds.has(ref.snapshot_id) && !ref.doc_id)) ||
          ref.session_id || ref.change_item_id) fail('knowledge_archive_reference');
    }
    for (const span of manifest.spans) if (!docIds.has(span.doc_id) || !snapshotIds.has(span.snapshot_id) || span.change_item_id) fail('knowledge_archive_span');
    for (const variant of manifest.variants) if (!blobIds.has(variant.blob_id) || !blobIds.has(variant.original_blob_id) || variant.profile !== 'display-v1') fail('knowledge_archive_variant');
    for (const doc of manifest.docs) for (const image of managedImages(stagedDb.prepare('SELECT body FROM documents WHERE id=?').get(doc.id).body)) if (!blobIds.has(image.blobId)) fail('knowledge_archive_missing_asset');
    // A backup may be untrusted. Re-decode originals in the bounded parser;
    // never trust imported display variants or their claimed MIME/dimensions.
    const imageIds = new Set(manifest.refs.filter((ref) => ref.purpose === 'image').map((ref) => ref.blob_id));
    for (const doc of manifest.docs) for (const image of managedImages(stagedDb.prepare('SELECT body FROM documents WHERE id=?').get(doc.id).body)) imageIds.add(image.blobId);
    const variants: any[] = [];
    if (imageIds.size) {
      const parser = require('./processRpc').createProcessRpc(path.join(__dirname, '..', 'workers', 'knowledgeDocumentProcess.js'), {timeoutMs: LIMITS.parserTimeoutMs});
      try {
        for (const blobId of imageIds) {
          if (input.shouldCancel?.()) fail('knowledge_canceled');
          const parsed = await parser.call('parse', {file: entries.get('assets/objects/' + blobId).file, kind: 'image', outputDir: path.join(stage, 'images')});
          const image = parsed.images[0];
          const original = manifest.blobs.find((blob) => blob.id === blobId);
          original.detected_mime = image.mime;
          const provenance = json(original.metadata_json, {}).provenance;
          const validProvenance = provenance?.format === 'pdf' && provenance.representation === 'rendered_crop' &&
            Number.isSafeInteger(provenance.page) && provenance.page > 0 &&
            Number.isInteger(provenance.figure) && provenance.figure > 0 && provenance.figure <= LIMITS.images &&
            ['raster_figure','vector_figure','combined_figure','scanned_page','page_visual'].includes(provenance.kind) &&
            Array.isArray(provenance.bbox) && provenance.bbox.length === 4 && provenance.bbox.every((value) => Number.isFinite(value) && value >= 0 && value <= 1);
          original.metadata_json = JSON.stringify({width: image.width, height: image.height, pages: image.pages, unsupported: image.unsupported,
            ...(validProvenance ? {provenance:{format:'pdf',representation:'rendered_crop',page:provenance.page,figure:provenance.figure,kind:provenance.kind,bbox:provenance.bbox}} : {})});
          if (image.displayFile) variants.push({originalId: blobId, file: image.displayFile});
        }
      } finally {parser.kill();}
    }
    if (input.previewOnly) return require('./archivePreview').previewDocuments(manifest.docs,docPath=>store.getDocById(db,docPath));
    // Publish verified immutable objects before the atomic database restore.
    for (const blob of manifest.blobs) {
      if (input.shouldCancel?.()) fail('knowledge_canceled');
      putBlob(root, db, fs.readFileSync(entries.get('assets/objects/' + blob.id).file), blob.detected_mime, json(blob.metadata_json, {}));
    }
    for (const variant of variants) variant.blobId = putBlob(root, db, fs.readFileSync(variant.file), 'image/webp');
    if (input.shouldCancel?.()) fail('knowledge_canceled');
    const receipt = db.transaction(() => {
      if (input.shouldCancel?.()) fail('knowledge_canceled');
      const mapping = new Map(), skipped = new Set();
      store.importKbFolderRows(db, manifest.folders.filter((folder) =>
        mode !== 'skip' || !db.prepare('SELECT 1 FROM wiki_folders WHERE path=?').get(folder.path)));
      const stats = {scanned: manifest.docs.length, rawImported: 0, rawUpdated: 0, wikiImported: 0, wikiUpdated: 0, skipped: 0, errors: 0};
      const ordered = [...manifest.docs].sort((a, b) => Number(a.layer === 'wiki') - Number(b.layer === 'wiki'));
      for (const doc of ordered) {
        if (input.shouldCancel?.()) fail('knowledge_canceled');
        const existing = store.getDocById(db, doc.path);
        if (existing && existing.layer !== doc.layer) fail('knowledge_archive_layer_conflict');
        if (existing && mode === 'skip') {mapping.set(doc.id, existing.id); skipped.add(doc.id); stats.skipped++; continue;}
        const sourceRevision = existing?.layer === 'raw' ? Math.max(existing.source_revision + 1, Number(doc.source_revision || 1)) : doc.source_revision;
        const bodyMarkdown = stagedDb.prepare('SELECT body FROM documents WHERE id=?').get(doc.id).body;
        const docInput = {...doc, bodyMarkdown, id: existing?.id || id('doc'), tags: json(doc.tags_json, []), source_revision: sourceRevision, claims: [], evidence: [], sourceLinks: []};
        const result = existing ? store.updateDocRow(db, existing.id, docInput, {allowRawUpdate: true, allowSystemPageMutation: true,skipWikiSizeValidation:true}) : store.insertDocRow(db, docInput);
        mapping.set(doc.id, result.id);
        if (doc.layer === 'raw' || doc.layer === 'wiki') stats[doc.layer + (existing ? 'Updated' : 'Imported')]++;
        db.prepare('DELETE FROM wiki_source_spans WHERE doc_id=?').run(result.id);
      }
      // Relation restoration uses the established wiki-store normalization.
      for (const doc of ordered) if (!skipped.has(doc.id)) db.prepare('DELETE FROM wiki_doc_reviews WHERE doc_id=?').run(mapping.get(doc.id));
      for (const review of reviews) if (!skipped.has(review.doc_id)) {
        db.prepare('INSERT INTO wiki_doc_reviews(doc_id,last_reviewed_at) VALUES(?,?)')
          .run(mapping.get(review.doc_id), new Date(review.last_reviewed_at).toISOString());
      }
      for (const doc of ordered) if (!skipped.has(doc.id)) {
        const claims = manifest.claims.filter((claim) => claim.doc_id === doc.id);
        const evidence = manifest.evidence.filter((ev) => ev.doc_id === doc.id).map((ev) => ({...ev, source_doc_id: mapping.get(ev.source_doc_id) || ''}));
        const sourceLinks = manifest.sourceLinks.filter((link) => link.wiki_doc_id === doc.id).map((link) => {
          const archivedRaw = manifest.docs.find((raw) => raw.path === link.raw_path && raw.layer === 'raw');
          const restoredRaw = archivedRaw && store.getDocById(db, mapping.get(archivedRaw.id));
          // Only rebase a relationship that was current in the archive and still
          // has the exact same source bytes. Historical stale links stay stale.
          const current = archivedRaw && restoredRaw && link.raw_revision === archivedRaw.source_revision &&
            link.raw_hash === archivedRaw.bodySha256 && restoredRaw.content_hash === archivedRaw.bodySha256;
          return {raw_path: link.raw_path, raw_revision: current ? restoredRaw.source_revision : link.raw_revision,
            raw_hash: link.raw_hash, link_type: link.link_type};
        });
        store.updateDocRow(db, mapping.get(doc.id), {claims, evidence, sourceLinks}, {allowRawUpdate: true, allowSystemPageMutation: true, preserveRevision: true});
      }
      const snapshots = new Map();
      for (const snapshot of manifest.snapshots) {
        const mappedSource = mapping.get(snapshot.source_doc_id) || null;
        const existingSnapshot = db.prepare('SELECT id FROM wiki_source_snapshots WHERE digest=? AND source_doc_id IS ?').get(snapshot.digest, mappedSource);
        if (existingSnapshot) {snapshots.set(snapshot.id, existingSnapshot.id); continue;}
        const snapshotId = id('snapshot'); snapshots.set(snapshot.id, snapshotId);
        db.prepare('INSERT INTO wiki_source_snapshots VALUES(?,?,?,?,?,?,?,?,?,?)').run(snapshotId,
          mappedSource, snapshot.source_path, snapshot.source_revision, snapshot.source_content_hash, snapshot.digest,
          snapshot.canonical_blob_id, snapshot.ir_blob_id, snapshot.extraction_json, snapshot.created_at);
      }
      for (const ref of manifest.refs) if (ref.snapshot_id && !db.prepare('SELECT 1 FROM wiki_blob_refs WHERE snapshot_id=? AND purpose=? AND occurrence_id=?')
        .get(snapshots.get(ref.snapshot_id), ref.purpose, ref.occurrence_id)) {
        addRef(db, {snapshot_id: snapshots.get(ref.snapshot_id)}, ref.blob_id, ref.purpose, ref.occurrence_id, json(ref.metadata_json, {}));
      }
      // Image occurrences are rebuilt from the verified body. Restore analysis
      // provenance only onto that same occurrence/blob, never onto a new link.
      for (const ref of manifest.refs) if (ref.doc_id && !skipped.has(ref.doc_id) && ref.purpose === 'image') {
        const analyses = json(ref.metadata_json,{}).imageAnalysis;
        if (!Array.isArray(analyses) || !analyses.length) continue;
        if (analyses.length > LIMITS.images) fail('knowledge_archive_image_analysis');
        for (const record of analyses) {
          if (record.blobId !== ref.blob_id || typeof record.model !== 'string' || record.model.length > 600 ||
              !/^image-\d+$/.test(record.occurrenceId) || !/^[a-f0-9]{64}$/.test(record.inputHash) || !/^[a-f0-9]{64}$/.test(record.promptVersion)) fail('knowledge_archive_image_analysis');
          require('./imageAnalysis').validateImageAnalysis(record.result,record.occurrenceId);
        }
        const live = db.prepare("SELECT * FROM wiki_blob_refs WHERE doc_id=? AND blob_id=? AND purpose='image' AND occurrence_id=?")
          .get(mapping.get(ref.doc_id),ref.blob_id,ref.occurrence_id);
        if (live) db.prepare('UPDATE wiki_blob_refs SET metadata_json=? WHERE id=?').run(JSON.stringify({...json(live.metadata_json,{}),imageAnalysis:analyses}),live.id);
      }
      for (const span of manifest.spans) if (!skipped.has(span.doc_id)) db.prepare('INSERT INTO wiki_source_spans(id,doc_id,change_item_id,snapshot_id,start_block,end_block,content_mode,body_hash,details_json) VALUES(?,?,NULL,?,?,?,?,?,?)')
        .run(id('span'), mapping.get(span.doc_id), snapshots.get(span.snapshot_id), span.start_block, span.end_block, span.content_mode, span.body_hash,span.details_json || '{}');
      for (const originalId of imageIds) db.prepare('DELETE FROM wiki_blob_variants WHERE original_blob_id=?').run(originalId);
      for (const variant of variants) db.prepare('INSERT OR REPLACE INTO wiki_blob_variants VALUES(?,?,?)').run(variant.originalId, 'display-v1', variant.blobId);
      // Restoring a Source can also invalidate Wikis not present in this archive.
      db.prepare(`UPDATE wiki_docs SET freshness_status='needs_refresh' WHERE layer='wiki' AND freshness_status!='conflict'
        AND EXISTS(SELECT 1 FROM wiki_source_links l LEFT JOIN wiki_docs r ON r.path=l.raw_path AND r.layer='raw'
          WHERE l.wiki_doc_id=wiki_docs.id AND (r.id IS NULL OR r.source_revision!=l.raw_revision OR r.content_hash!=l.raw_hash))`).run();
      store.rebuildWikiIndex(db);
      if (input.shouldCancel?.()) fail('knowledge_canceled');
      return {ok: true, schemaVersion: 3, stats, importedPaths: manifest.docs.filter((doc) => !skipped.has(doc.id)).map((doc) => doc.path)};
    }).immediate();
    wiki.scheduleSearchProjectionDrain(root, {limit: 250, delayMs: 25}, config);
    return receipt;
  } finally {
    stagedDb.close();
    if (path.resolve(stage).startsWith(path.resolve(root, 'wiki_assets', 'staging') + path.sep)) await fsp.rm(stage, {recursive: true, force: true});
  }
}
module.exports = {isV3Archive, hasRichContent, exportArchive, importArchive};
