const fs = require('node:fs');
const path = require('node:path');
const { ASSET_ID } = require('./contracts');
const { objectPath } = require('./assetStore');
const GRACE_MS = 7 * 24 * 3600000;

function cleanCrashFiles(root, db, time) {
  const base = path.resolve(root, 'wiki_assets');
  let cleaned = 0;
  const old = (file) => {
    const stat = fs.lstatSync(file);
    return !stat.isSymbolicLink() && stat.mtimeMs < time - GRACE_MS;
  };
  // Only our opaque, generated names are eligible. Live parsing is bounded to
  // minutes; the seven-day grace also protects captures in another app window.
  const staging = path.join(base, 'staging');
  for (const name of fs.existsSync(staging) ? fs.readdirSync(staging) : []) {
    if (cleaned >= 100 || !/^(parsed|image|replacement|restore)_[a-f0-9-]+$/.test(name)) continue;
    const target = path.resolve(staging, name);
    if (target.startsWith(staging + path.sep) && old(target) && fs.realpathSync(target) === target) {
      fs.rmSync(target, {recursive: true, force: true}); cleaned++;
    }
  }
  for (const [folder, pattern] of [['captures', /^capture_[a-f0-9-]+$/], ['downloads', /^download_[a-f0-9-]+$/]] as const) {
    const directory = path.join(staging, folder);
    if (fs.existsSync(directory) && !fs.lstatSync(directory).isSymbolicLink()) for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name);
      if (cleaned < 100 && pattern.test(name) && old(file)) {fs.unlinkSync(file); cleaned++;}
    }
  }
  // Crashes before DB publication can leave objects with no row. Move them to
  // the same grace-period trash; never infer reachability from filenames alone.
  const objects = path.join(base, 'objects'), trash = path.join(base, 'trash');
  for (const shard of fs.existsSync(objects) ? fs.readdirSync(objects) : []) {
    if (!/^[a-f0-9]{2}$/.test(shard) || fs.lstatSync(path.join(objects, shard)).isSymbolicLink()) continue;
    for (const name of fs.readdirSync(path.join(objects, shard))) {
      if (cleaned >= 100 || !/^[a-f0-9]{64}(?:\.tmp_[a-f0-9-]+)?$/.test(name)) continue;
      const file = path.join(objects, shard, name);
      if (!old(file)) continue;
      db.transaction(() => {
        if (ASSET_ID.test(name)) {
          if (db.prepare('SELECT 1 FROM wiki_blob_objects WHERE id=?').get(name)) return;
          const target = path.join(trash, name);
          if (fs.existsSync(target)) fs.unlinkSync(file);
          else {fs.renameSync(file, target); fs.utimesSync(target, new Date(time), new Date(time));}
        } else fs.unlinkSync(file);
        cleaned++;
      }).immediate();
    }
  }
  for (const name of fs.readdirSync(trash)) {
    const file = path.join(trash, name);
    if (cleaned < 100 && ASSET_ID.test(name) && old(file)) db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM wiki_blob_objects WHERE id=?').get(name)) {fs.unlinkSync(file); cleaned++;}
    }).immediate();
  }
  return cleaned;
}
function collectUnusedAssets(root, db, options: any = {}) {
  const time = Number(options.nowMs || Date.now());
  const cutoff = new Date(time - GRACE_MS).toISOString();
  const current = new Date(time).toISOString();
  let trashed = 0, deleted = 0, snapshots = 0;
  const trash = path.join(root, 'wiki_assets', 'trash');
  fs.mkdirSync(trash, {recursive: true});
  db.transaction(() => {
    // Completed review projections and audit receipts do not keep original files
    // forever. Live documents and unfinished drafts retain their own references.
    db.prepare(`DELETE FROM wiki_blob_refs WHERE change_item_id IN (
      SELECT i.id FROM wiki_change_set_items i JOIN wiki_change_sets c ON c.id=i.change_set_id WHERE c.status!='draft')`).run();
    db.prepare(`DELETE FROM wiki_source_spans WHERE change_item_id IN (
      SELECT i.id FROM wiki_change_set_items i JOIN wiki_change_sets c ON c.id=i.change_set_id WHERE c.status!='draft')`).run();
    db.prepare("DELETE FROM wiki_blob_refs WHERE session_id IN (SELECT id FROM wiki_import_sessions WHERE state IN ('committed','discarded'))").run();
    const orphans = db.prepare(`SELECT s.id FROM wiki_source_snapshots s WHERE s.source_doc_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM wiki_source_spans p WHERE p.snapshot_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM wiki_import_sessions i WHERE i.snapshot_id=s.id AND i.state NOT IN ('committed','discarded'))`).all();
    for (const snapshot of orphans) {
      db.prepare('UPDATE wiki_import_sessions SET snapshot_id=NULL WHERE snapshot_id=?').run(snapshot.id);
      db.prepare('DELETE FROM wiki_source_snapshots WHERE id=?').run(snapshot.id); snapshots++;
    }
    db.prepare('DELETE FROM wiki_blob_export_pins WHERE expires_ms<?').run(time);
  }).immediate();
  const rooted = `EXISTS(SELECT 1 FROM wiki_blob_refs r WHERE r.blob_id=b.id)
    OR EXISTS(SELECT 1 FROM wiki_source_snapshots s WHERE s.canonical_blob_id=b.id OR s.ir_blob_id=b.id)
    OR EXISTS(SELECT 1 FROM wiki_blob_export_pins p WHERE p.blob_id=b.id AND p.expires_ms>?)
    OR EXISTS(SELECT 1 FROM wiki_blob_variants v WHERE v.blob_id=b.id AND (
      EXISTS(SELECT 1 FROM wiki_blob_refs r WHERE r.blob_id=v.original_blob_id)
      OR EXISTS(SELECT 1 FROM wiki_blob_export_pins p WHERE p.blob_id=v.original_blob_id AND p.expires_ms>?)))`;
  db.transaction(() => {
    db.prepare(`UPDATE wiki_blob_objects AS b SET unreferenced_at=NULL WHERE state='ready' AND (${rooted})`).run(time, time);
    db.prepare(`UPDATE wiki_blob_objects AS b SET unreferenced_at=? WHERE state='ready' AND unreferenced_at IS NULL AND NOT (${rooted})`).run(current, time, time);
  }).immediate();
  const candidates = db.prepare(`SELECT b.* FROM wiki_blob_objects b WHERE unreferenced_at<? AND NOT (${rooted}) LIMIT 500`).all(cutoff, time, time);
  for (const candidate of candidates) {
    // Keep the short writer lock through the rename/unlink. All reference writers
    // validate ready state inside their transaction, including legacy entry points.
    db.transaction(() => {
      const row = db.prepare(`SELECT b.* FROM wiki_blob_objects b WHERE id=? AND NOT (${rooted})`).get(candidate.id, time, time);
      if (!row) return;
      const original = objectPath(root, row.id);
      const destination = path.join(trash, row.id);
      if (row.state === 'ready') {
        db.prepare("UPDATE wiki_blob_objects SET state='deleting',unreferenced_at=? WHERE id=?").run(current, row.id);
        if (fs.existsSync(original)) fs.renameSync(original, destination);
        trashed++;
      } else {
        // Recover a crash between marking and moving before the second grace period.
        if (fs.existsSync(original)) {
          fs.renameSync(original, destination);
          db.prepare('UPDATE wiki_blob_objects SET unreferenced_at=? WHERE id=?').run(current, row.id);
          return;
        }
        db.prepare('DELETE FROM wiki_blob_variants WHERE original_blob_id=? OR blob_id=?').run(row.id, row.id);
        if (fs.existsSync(destination)) fs.unlinkSync(destination);
        db.prepare('DELETE FROM wiki_blob_objects WHERE id=?').run(row.id);
        deleted++;
      }
    }).immediate();
  }
  const crashFiles = cleanCrashFiles(root, db, time);
  return {ok: true, trashed, deleted, snapshots, crashFiles, graceDays: 7};
}
module.exports = {collectUnusedAssets, GRACE_MS};
