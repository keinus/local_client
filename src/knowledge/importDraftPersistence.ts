const { hash, id, json, managedImages } = require('./contracts');
const { addRef } = require('./assetStore');
const { sourceRanges, sourceText } = require('./sourceRanges');
const { knowledgeStoreInternals: store } = require('../wikiStore');

function changeSetDocuments(items) {
  return items.map((item) => ({itemId: item.id, path: item.path, title: item.title, summary: item.summary,
    tags: item.tags, bodyMarkdown: item.body}));
}

function persistSpans(db, item, snapshotId, body, ir, owner) {
  const ranges = sourceRanges(item);
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    const details = item.sourceSpans ? {
      version: item.sizePolicy ? 5 : item.qualityReport?.version === 4 ? 4 : 3,
      ...(item.sizePolicy ? {sizePolicy: item.sizePolicy, sizeReceipt: item.sizeReceipt} : {}),
      spans: item.sourceSpans.filter((span) => span.role === 'context' ? i === 0
        : span.startUtf16 < ir.blocks[range.last].endUtf16 && span.endUtf16 > ir.blocks[range.first].startUtf16),
      ...(i === 0 ? {qualityReport: item.qualityReport} : {})
    } : {};
    db.prepare('INSERT INTO wiki_source_spans(id,doc_id,change_item_id,snapshot_id,start_block,end_block,content_mode,body_hash,details_json) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id('span'), owner.docId || null, owner.itemId || null, snapshotId, range.first, range.last,
        item.sourceSpans ? 'edited' : item.body === sourceText(body, ir, item) ? 'preserve' : 'edited', hash(item.body), JSON.stringify(details));
  }
}

function persistChangeItemSources(db, items, snapshotId, body, ir) {
  for (const item of items) {
    persistSpans(db, item, snapshotId, body, ir, {itemId: item.id});
    for (const image of managedImages(item.body)) {
      addRef(db, {change_item_id: item.id}, image.blobId, 'image', image.occurrenceId);
    }
  }
}

function writeAppliedWiki(db, item, draft, {snapshot, body, ir}, raw, targetWiki) {
  const updating = targetWiki?.path === item.path;
  const payload = {
    path: item.path, layer: 'wiki', ...(updating ? {} : {type: 'concept'}),
    title: item.title, summary: item.summary, tags: item.tags, bodyMarkdown: item.body,
    ...(draft.wikiOnly ? {managementMode: 'human_curated', freshnessStatus: 'current'}
      : {sourcePath: raw.path, sourceRevision: snapshot.source_revision, sourceHash: snapshot.source_content_hash})
  };
  const doc = updating ? store.updateDocRow(db, targetWiki.id, payload, item.sizePolicy ? {skipWikiSizeValidation: true} : {})
    : store.insertDocRow(db, payload);
  // Attachment ownership and backup reachability survive AI edits without a Source document.
  persistSpans(db, item, snapshot.id, body, ir, {docId: doc.id});
  for (const ref of db.prepare("SELECT * FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").all(doc.id)) {
    const analyses = (draft.imageAnalysis || []).filter((record) => record.blobId === ref.blob_id &&
      ir.images.some((image) => image.occurrenceId === record.occurrenceId && sourceRanges(item).some((range) =>
        image.startUtf16 >= ir.blocks[range.first].startUtf16 && image.endUtf16 <= ir.blocks[range.last].endUtf16)));
    if (analyses.length) db.prepare('UPDATE wiki_blob_refs SET metadata_json=? WHERE id=?')
      .run(JSON.stringify({...json(ref.metadata_json, {}), imageAnalysis: analyses}), ref.id);
  }
  return doc;
}

module.exports = { changeSetDocuments, persistChangeItemSources, writeAppliedWiki };
