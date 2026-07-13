/* eslint-disable no-console */
const {
  initWiki,
  listWikiDocs,
  createWikiDoc,
  getWikiDoc,
  listWikiFolders,
  createWikiFolder,
  deleteWikiFolder,
  moveWikiDoc,
  moveWikiDocs,
  moveWikiFolder,
  reorderWikiDocs,
  deleteWikiDocs
} = require('../src/wikiStore');
const { getAppDb } = require('../src/sqliteDb');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function docByPath(rows, path) {
  return rows.find((row) => row.path === path);
}

function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-management');
  const init = initWiki(dataRoot);
  assert(init.ok, 'wiki init should succeed');

  const alpha = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    sortOrder: 20,
    path: 'wiki/guides/alpha.md',
    title: 'Alpha',
    summary: 'Alpha guide',
    tags: ['alpha'],
    bodyMarkdown: '# Alpha\n\nSee [[wiki/guides/beta.md]].\n'
  });
  const beta = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    sortOrder: 10,
    path: 'wiki/guides/beta.md',
    title: 'Beta',
    summary: 'Beta guide',
    tags: ['beta'],
    bodyMarkdown: '# Beta\n'
  });
  assert(alpha.category === 'guides', 'created doc should keep category');
  assert(Number(beta.sort_order) === 10, 'created doc should keep sort order');

  const moved = moveWikiDoc(dataRoot, beta.path, {
    newPath: 'wiki/guides/beta-renamed.md',
    title: 'Beta Renamed',
    type: 'guide',
    category: 'guides',
    sortOrder: 30
  });
  assert(moved.path === 'wiki/guides/beta-renamed.md', 'move should update path');
  assert(moved.title === 'Beta Renamed', 'move should update title');
  assert(Number(moved.sort_order) === 30, 'move should update sort order');
  assert(getWikiDoc(dataRoot, 'wiki/guides/alpha.md').body_markdown.includes('[[wiki/guides/beta-renamed.md]]'), 'move should rewrite wiki links');

  const db = getAppDb(dataRoot);
  db.prepare("UPDATE wiki_docs SET vector_status = 'synced', vector_indexed_revision = revision WHERE id IN (?, ?)")
    .run(alpha.id, beta.id);
  db.prepare('DELETE FROM vector_sync_queue WHERE doc_id IN (?, ?)').run(alpha.id, beta.id);

  const reordered = reorderWikiDocs(dataRoot, {
    items: [
      { path: 'wiki/guides/beta-renamed.md', category: 'guides', sortOrder: 10 },
      { path: 'wiki/guides/alpha.md', category: 'guides', sortOrder: 20 }
    ]
  });
  assert(reordered.length === 2, 'reorder should update two docs');
  const reorderedVectorRows = db.prepare(
    'SELECT id, vector_status, vector_indexed_revision FROM wiki_docs WHERE id IN (?, ?) ORDER BY id'
  ).all(alpha.id, beta.id);
  assert(reorderedVectorRows.every((row) => row.vector_status === 'pending'), 'reorder should mark vectors pending');
  assert(reorderedVectorRows.every((row) => Number(row.vector_indexed_revision || 0) === 0), 'reorder should clear indexed revision');
  assert(
    Number(db.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue WHERE doc_id IN (?, ?)').get(alpha.id, beta.id).n || 0) === 2,
    'reorder should queue both docs for vector sync'
  );

  const rows = listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 });
  assert(Number(docByPath(rows, 'wiki/guides/beta-renamed.md').sort_order) === 10, 'beta sort order should be persisted');
  assert(Number(docByPath(rows, 'wiki/guides/alpha.md').sort_order) === 20, 'alpha sort order should be persisted');
  assert(docByPath(rows, 'wiki/guides/alpha.md').category === 'guides', 'category should survive reorder');

  const recreateTarget = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/recreate-target.md',
    title: 'Recreate Target',
    bodyMarkdown: '# Recreate Target\n'
  });
  const recreateSource = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/recreate-source.md',
    title: 'Recreate Source',
    bodyMarkdown: '# Recreate Source\n\n[[wiki/concepts/recreate-target.md]]\n'
  });
  assert(
    db.prepare('SELECT to_doc_id FROM wiki_links WHERE from_doc_id = ?').get(recreateSource.id)?.to_doc_id === recreateTarget.id,
    'link should initially resolve to the target id'
  );
  deleteWikiDocs(dataRoot, { paths: [recreateTarget.path] });
  const recreatedTarget = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: recreateTarget.path,
    title: 'Recreated Target',
    bodyMarkdown: '# Recreated Target\n'
  });
  const survivingLink = db.prepare('SELECT to_doc_id, target_path FROM wiki_links WHERE from_doc_id = ?').get(recreateSource.id);
  assert(survivingLink?.to_doc_id === '', 'deleting a target should clear stale incoming to_doc_id');
  const graphTarget = db.prepare(
    "SELECT d.id FROM wiki_links l JOIN wiki_docs d ON d.id = l.to_doc_id OR (l.to_doc_id = '' AND d.path = l.target_path) WHERE l.from_doc_id = ?"
  ).get(recreateSource.id);
  assert(graphTarget?.id === recreatedTarget.id, 'recreated path should resolve through the graph fallback');

  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/bulk-target', name: 'bulk-target' });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    path: 'wiki/bulk/a.md',
    title: 'Bulk A',
    bodyMarkdown: '# Bulk A\n'
  });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    path: 'wiki/bulk/b.md',
    title: 'Bulk B',
    bodyMarkdown: '# Bulk B\n'
  });
  const bulkMoved = moveWikiDocs(dataRoot, {
    layer: 'wiki',
    paths: ['wiki/bulk/a.md', 'wiki/bulk/b.md'],
    targetFolder: 'wiki/bulk-target'
  });
  assert(bulkMoved.movedCount === 2, 'bulk move should move two docs');
  assert(docByPath(listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 }), 'wiki/bulk-target/a.md'), 'bulk move should move first doc');
  assert(docByPath(listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 }), 'wiki/bulk-target/b.md'), 'bulk move should move second doc');
  const bulkDeleted = deleteWikiDocs(dataRoot, {
    paths: ['wiki/bulk-target/a.md', 'wiki/bulk-target/b.md']
  });
  assert(bulkDeleted.deletedCount === 2, 'bulk delete should delete two wiki docs');
  const afterBulkDelete = listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 });
  assert(!docByPath(afterBulkDelete, 'wiki/bulk-target/a.md'), 'bulk delete should remove first doc');
  assert(!docByPath(afterBulkDelete, 'wiki/bulk-target/b.md'), 'bulk delete should remove second doc');

  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/folder-parent', name: 'folder-parent' });
  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/folder-move/nested', name: 'nested' });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    path: 'wiki/folder-move/nested/child.md',
    title: 'Folder Move Child',
    bodyMarkdown: '# Folder Move Child\n'
  });
  const movedFolder = moveWikiFolder(dataRoot, {
    layer: 'wiki',
    path: 'wiki/folder-move',
    targetParentPath: 'wiki/folder-parent'
  });
  assert(movedFolder.path === 'wiki/folder-parent/folder-move', 'folder move should update folder path');
  assert(docByPath(listWikiDocs(dataRoot, { layer: 'wiki', limit: 200 }), 'wiki/folder-parent/folder-move/nested/child.md'), 'folder move should rewrite child doc path');

  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/folder-parent/root-child', name: 'root-child' });
  createWikiDoc(dataRoot, {
    layer: 'wiki', type: 'guide', path: 'wiki/folder-parent/root-child/root.md',
    title: 'Root Move', bodyMarkdown: '# Root Move\n'
  });
  const movedToRoot = moveWikiFolder(dataRoot, {
    layer: 'wiki',
    path: 'wiki/folder-parent/root-child',
    targetParentPath: 'wiki'
  });
  assert(movedToRoot.path === 'wiki/root-child', 'moving to the Wiki root must not create wiki/wiki');
  assert(getWikiDoc(dataRoot, 'wiki/root-child/root.md'), 'moving to the Wiki root should preserve the child document');
  assert(!getWikiDoc(dataRoot, 'wiki/wiki/root-child/root.md'), 'moving to the Wiki root must not duplicate the layer prefix');

  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/a_b', name: 'a_b' });
  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/acb', name: 'acb' });
  createWikiDoc(dataRoot, { layer: 'wiki', type: 'guide', path: 'wiki/a_b/delete.md', title: 'Delete', bodyMarkdown: '# Delete\n' });
  createWikiDoc(dataRoot, { layer: 'wiki', type: 'guide', path: 'wiki/acb/keep.md', title: 'Keep', bodyMarkdown: '# Keep\n' });
  const wildcardDeleted = deleteWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/a_b' });
  assert(wildcardDeleted.deletedDocs === 1, 'underscore folder delete must match only the literal folder path');
  assert(getWikiDoc(dataRoot, 'wiki/acb/keep.md'), 'underscore folder delete must not delete wildcard matches');

  createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/guides/nested', name: 'nested' });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'guide',
    category: 'guides',
    sortOrder: 40,
    path: 'wiki/guides/nested/gamma.md',
    title: 'Gamma',
    summary: 'Nested guide',
    tags: ['gamma'],
    bodyMarkdown: '# Gamma\n'
  });
  const deleted = deleteWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/guides' });
  assert(deleted.ok === true, 'folder delete should succeed');
  assert(deleted.deletedDocs === 3, `folder delete should delete child docs, got ${deleted.deletedDocs}`);
  const afterDeleteRows = listWikiDocs(dataRoot, { layer: 'wiki', limit: 100 });
  assert(!docByPath(afterDeleteRows, 'wiki/guides/alpha.md'), 'folder delete should remove direct child docs');
  assert(!docByPath(afterDeleteRows, 'wiki/guides/beta-renamed.md'), 'folder delete should remove renamed child docs');
  assert(!docByPath(afterDeleteRows, 'wiki/guides/nested/gamma.md'), 'folder delete should remove nested child docs');
  const afterFolders = listWikiFolders(dataRoot, { layer: 'wiki' });
  assert(!afterFolders.some((row) => String(row.path || '').startsWith('wiki/guides')), 'folder delete should remove nested folder rows');
  const indexAfterDelete = getWikiDoc(dataRoot, 'index.md');
  assert(indexAfterDelete?.layer === 'system' && indexAfterDelete?.type === 'index', 'folder delete should preserve the deterministic system index');
  assert(!indexAfterDelete.body_markdown.includes('wiki/guides/alpha.md'), 'folder delete should remove deleted paths from the deterministic index');
  assert(!indexAfterDelete.body_markdown.includes('wiki/guides/beta-renamed.md'), 'folder delete should remove renamed deleted paths from the deterministic index');
  assert(!indexAfterDelete.body_markdown.includes('wiki/guides/nested/gamma.md'), 'folder delete should remove nested deleted paths from the deterministic index');

  console.log(JSON.stringify({ ok: true, moved: moved.path, reordered: reordered.length, deletedDocs: deleted.deletedDocs }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
