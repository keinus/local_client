const path = require('node:path');
const { getDocByPath } = require('./documentDb');
const { normalizeFolderPath } = require('./documentFields');
const { insertDocRow, updateDocRow } = require('./documentWrites');
const {
  KB_ZIP_SCHEMA_VERSION,
  assertKbDocPath,
  kbDocManifest,
  parseKbZipManifest,
  normalizeKbImportConflictPolicy,
  validateKbZipEntries,
  importKbDocInput,
  kbImportDocMatchesExisting,
  groupedByDocPath,
  sourceLinksByWikiPath,
  normalizeKbClaims,
  docsForKbLayer
} = require('./kbManifest');
const { importKbFolderRows, normalizeKbEvidence, restoreSourceLinksForDoc } = require('./kbRestoreRows');
const { kbZipError, readZipArchive, writeZipArchive } = require('./kbZipCodec');
const { isoNow } = require('./rowValues');
const { appendLog, rebuildWikiIndex } = require('./systemPages');

function exportLegacyKbZip(db, zipPath) {
  const docs = db.prepare(`SELECT d.*, r.last_reviewed_at FROM wiki_docs d
    LEFT JOIN wiki_doc_reviews r ON r.doc_id = d.id
    WHERE d.status != 'archived' AND (d.path = 'schema.md' OR d.path LIKE 'raw/%' OR d.path LIKE 'wiki/%') ORDER BY d.path`).all();
  const docIds = docs.map((doc) => doc.id);
  const manifest: any = {
    schemaVersion: KB_ZIP_SCHEMA_VERSION,
    exportedAt: isoNow(),
    docs: docs.map(kbDocManifest),
    folders: db.prepare("SELECT layer, path, name, sort_order AS sortOrder FROM wiki_folders WHERE path LIKE 'raw/%' OR path LIKE 'wiki/%' ORDER BY path").all(),
    sourceLinks: [],
    claims: [],
    evidence: []
  };
  if (docIds.length) {
    manifest.sourceLinks = db.prepare(
      `SELECT raw_path AS rawPath, raw_revision AS rawRevision, raw_hash AS rawHash,
              wiki_path AS wikiPath, link_type AS linkType
       FROM wiki_source_links
       ORDER BY wiki_path, raw_path`
    ).all();
    manifest.claims = db.prepare(
      `SELECT d.path AS docPath, c.claim_id AS claimId, c.claim_text AS claimText,
              c.claim_type AS claimType, c.confidence, c.status
       FROM wiki_claims c
       JOIN wiki_docs d ON d.id = c.doc_id
       WHERE d.status != 'archived'
       ORDER BY d.path, c.claim_id`
    ).all();
    manifest.evidence = db.prepare(
      `SELECT d.path AS docPath, e.claim_id AS claimId, e.evidence_id AS evidenceId,
              e.source_path AS sourcePath, e.source_revision AS sourceRevision, e.source_hash AS sourceHash,
              e.usage_type AS usageType, e.citation_label AS citationLabel, e.locator,
              e.quote_offset AS quoteOffset, e.quote_length AS quoteLength,
              e.evidence_quote AS evidenceQuote, e.confidence
       FROM wiki_evidence e
       JOIN wiki_docs d ON d.id = e.doc_id
       WHERE d.status != 'archived'
       ORDER BY d.path, e.claim_id, e.evidence_id`
    ).all();
  }
  const entries = [{
    name: 'kb-export.json',
    data: JSON.stringify(manifest, null, 2)
  }];
  for (const doc of docs) {
    entries.push({
      name: assertKbDocPath(doc.path),
      data: doc.body_markdown || ''
    });
  }
  writeZipArchive(zipPath, entries);
  return {
    ok: true,
    zipPath,
    fileCount: entries.length,
    docCount: docs.length,
    rawCount: docs.filter((doc) => doc.layer === 'raw').length,
    wikiCount: docs.filter((doc) => doc.layer === 'wiki').length
  };
}

function createKbImportStats() {
  return {
    scanned: 0,
    rawImported: 0,
    rawUpdated: 0,
    wikiImported: 0,
    wikiUpdated: 0,
    schemaImported: 0,
    schemaUpdated: 0,
    skipped: 0,
    errors: 0
  };
}

function emitKbImportStatus(onStatus, row: any = {}) {
  if (typeof onStatus !== 'function') return;
  onStatus({ status: 'running', ...row });
}

function assertNotKbImportCanceled(shouldCancel) {
  if (typeof shouldCancel === 'function' && shouldCancel()) {
    const err: any = new Error('job_canceled');
    err.code = 'job_canceled';
    throw err;
  }
}

function readLegacyKbImport(zipPath, input) {
  const conflictPolicy = normalizeKbImportConflictPolicy(input);
  const shouldCancel = typeof input.shouldCancel === 'function' ? input.shouldCancel : null;
  const onStatus = typeof input.onStatus === 'function' ? input.onStatus : null;
  // Restore stored bodies in full, independent of the current authoring limits.
  const entries = readZipArchive(zipPath, { shouldCancel, maxExpandedBytes: input.maxExpandedBytes });
  const manifest = parseKbZipManifest(entries);
  validateKbZipEntries(entries, manifest);
  const stats = createKbImportStats();
  stats.scanned = manifest.docs.length;
  emitKbImportStatus(onStatus, {
    phase: 'importing',
    progress: { current: 0, total: stats.scanned, unit: 'docs' },
    stats
  });
  return { zipPath, conflictPolicy, shouldCancel, onStatus, entries, manifest, stats };
}

function restoreLegacyKbImport(db, archive, previewOnly, searchProjectionEnabled) {
  const { zipPath, conflictPolicy, shouldCancel, onStatus, entries, manifest, stats } = archive;
  const importedPaths = [];
  if (previewOnly) {
    const { previewDocuments } = require('../knowledge/archivePreview');
    return previewDocuments(manifest.docs, (docPath) => getDocByPath(db, docPath));
  }
  const tx = db.transaction(() => {
    assertNotKbImportCanceled(shouldCancel);
    importKbFolderRows(db, conflictPolicy === 'skip' && Array.isArray(manifest.folders) ? manifest.folders.filter((folder) => {
      const folderPath = normalizeFolderPath(folder?.path || '', folder?.layer || 'wiki');
      return !db.prepare('SELECT 1 FROM wiki_folders WHERE path = ?').get(folderPath);
    }) : manifest.folders);
    const rawByPath = new Map();
    function recordImportedPath(docPath) {
      importedPaths.push(docPath);
      emitKbImportStatus(onStatus, {
        phase: 'importing',
        progress: { current: importedPaths.length, total: stats.scanned, unit: 'docs' },
        stats,
        meta: { current_path: docPath }
      });
    }

    for (const doc of docsForKbLayer(manifest, 'schema')) {
      assertNotKbImportCanceled(shouldCancel);
      const inputDoc = importKbDocInput(doc, entries);
      const docPath = inputDoc.path;
      const existing = getDocByPath(db, docPath);
      let row;
      if (existing) {
        if (existing.layer !== 'schema') throw kbZipError('kb_zip_layer_conflict', docPath);
        if (conflictPolicy === 'skip') {
          stats.skipped += 1;
          row = existing;
        } else {
          row = updateDocRow(db, existing.id, inputDoc, {
            searchProjectionEnabled: false,
            changeSummary: 'KB ZIP schema import',
            revisionOrigin: 'import'
          });
          stats.schemaUpdated += 1;
        }
      } else {
        row = insertDocRow(db, inputDoc, {
          searchProjectionEnabled: false,
          changeSummary: 'KB ZIP schema import',
          revisionOrigin: 'import'
        });
        stats.schemaImported += 1;
      }
      recordImportedPath(row.path);
    }
    for (const doc of docsForKbLayer(manifest, 'raw')) {
      assertNotKbImportCanceled(shouldCancel);
      const inputDoc = importKbDocInput(doc, entries);
      const docPath = inputDoc.path;
      const existing = getDocByPath(db, docPath);
      let row;
      if (existing) {
        if (existing.layer !== 'raw') throw kbZipError('kb_zip_layer_conflict', docPath);
        if (conflictPolicy === 'skip') {
          stats.skipped += 1;
          row = existing;
        } else if (kbImportDocMatchesExisting(existing, inputDoc, doc)) {
          stats.skipped += 1;
          row = existing;
        } else {
          row = updateDocRow(db, existing.id, {
            ...inputDoc,
            sourceRevision: Math.max(
              Number(existing.source_revision || 1) + 1,
              Number(doc?.sourceRevision || doc?.source_revision || 1)
            ),
            managementMode: 'source'
          }, {
            allowRawUpdate: true,
            searchProjectionEnabled: false,
            changeSummary: 'KB ZIP import',
            revisionOrigin: 'import'
          });
          stats.rawUpdated += 1;
        }
      } else {
        row = insertDocRow(db, {
          ...inputDoc,
          immutable: 1,
          sourceRevision: Math.max(1, Number(doc?.sourceRevision || doc?.source_revision || 1) || 1)
        }, { searchProjectionEnabled: false, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
        stats.rawImported += 1;
      }
      rawByPath.set(row.path, row);
      recordImportedPath(row.path);
    }

    const claimsByPath = groupedByDocPath(manifest.claims);
    const evidenceByPath = groupedByDocPath(manifest.evidence);
    const sourceLinksByPath = sourceLinksByWikiPath(manifest.sourceLinks);
    for (const doc of docsForKbLayer(manifest, 'wiki')) {
      assertNotKbImportCanceled(shouldCancel);
      const inputDoc = importKbDocInput(doc, entries);
      const docPath = inputDoc.path;
      const claims = normalizeKbClaims(claimsByPath.get(docPath));
      const evidence = normalizeKbEvidence(db, evidenceByPath.get(docPath), rawByPath);
      const existing = getDocByPath(db, docPath);
      let row;
      let preserveExistingRelations = false;
      if (existing) {
        if (existing.layer !== 'wiki') throw kbZipError('kb_zip_layer_conflict', docPath);
        if (conflictPolicy === 'skip') {
          stats.skipped += 1;
          row = existing;
          preserveExistingRelations = true;
        } else {
          row = updateDocRow(db, existing.id, {
            ...inputDoc,
            claims,
            evidence
          }, { searchProjectionEnabled, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
          stats.wikiUpdated += 1;
        }
      } else {
        row = insertDocRow(db, {
          ...inputDoc,
          claims,
          evidence
        }, { searchProjectionEnabled, changeSummary: 'KB ZIP import', revisionOrigin: 'import' });
        stats.wikiImported += 1;
      }
      if (!preserveExistingRelations) {
        restoreSourceLinksForDoc(db, row, sourceLinksByPath.get(docPath) || [], rawByPath);
        db.prepare('DELETE FROM wiki_doc_reviews WHERE doc_id = ?').run(row.id);
        if (doc.lastReviewedAt !== undefined) {
          if (typeof doc.lastReviewedAt !== 'string' || doc.lastReviewedAt.length > 32 || !Number.isFinite(Date.parse(doc.lastReviewedAt))) {
            throw kbZipError('kb_zip_invalid_review_date', docPath);
          }
          db.prepare('INSERT INTO wiki_doc_reviews(doc_id, last_reviewed_at) VALUES (?, ?)')
            .run(row.id, new Date(doc.lastReviewedAt).toISOString());
        }
      }
      recordImportedPath(row.path);
    }
    appendLog(db, 'kb_zip_import', 'wiki/kb-import.md', [
      `Imported KB ZIP ${path.basename(zipPath)}.`,
      `Raw created ${stats.rawImported}, raw updated ${stats.rawUpdated}, wiki created ${stats.wikiImported}, wiki updated ${stats.wikiUpdated}, skipped ${stats.skipped}.`
    ]);
    rebuildWikiIndex(db);
    assertNotKbImportCanceled(shouldCancel);
    return { ok: true, zipPath, importedPaths, stats };
  });
  return conflictPolicy === 'skip' ? tx.immediate() : tx();
}

module.exports = { exportLegacyKbZip, readLegacyKbImport, restoreLegacyKbImport };
