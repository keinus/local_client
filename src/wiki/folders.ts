const { escapeSqlLike, appendEvent, withDb } = require('./documentDb');
const {
  normalizeFolderPath,
  folderNameFromPath,
  folderLayerFromPath,
  normalizeTreeParentPath
} = require('./documentFields');
const {
  WIKI_LIST_DOCS_LIMIT_MAX,
  WIKI_LIST_DOCS_METADATA_COLUMNS,
  pathPrefixEnd,
  rowToDoc,
  attachSourceLinkSummaries
} = require('./documentReads');
const { isoNow, randomId } = require('./rowValues');

function listWikiFolders(dataRoot, filter: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const folders = new Map(db.prepare('SELECT * FROM wiki_folders ORDER BY layer, sort_order, path').all()
      .map((row) => [row.path, { ...row, persisted: true }]));
    const docs = db.prepare("SELECT layer, path FROM wiki_docs WHERE status = 'active'").all();
    for (const doc of docs) {
      const parts = String(doc.path || '').split('/').filter(Boolean);
      if (parts.length <= 1) continue;
      parts.pop();
      for (let index = 1; index <= parts.length; index += 1) {
        const folderPath = parts.slice(0, index).join('/');
        if (!folderPath.startsWith('raw/') && !folderPath.startsWith('wiki/')) continue;
        if (!folders.has(folderPath)) {
          folders.set(folderPath, {
            id: `virtual:${folderPath}`,
            layer: folderLayerFromPath(folderPath),
            path: folderPath,
            name: folderNameFromPath(folderPath),
            sort_order: 0,
            created_at: '',
            updated_at: '',
            persisted: false
          });
        }
      }
    }
    const layer = String(filter.layer || '').trim();
    return ([...folders.values()] as any[]).filter((row) => !layer || row.layer === layer);
  });
}

function listWikiTreeChildren(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const layer = String(input.layer || '').trim() === 'raw' ? 'raw' : 'wiki';
    const parentPath = normalizeTreeParentPath(input.parentPath || input.path || layer, layer);
    const status = String(input.status || 'active').trim() || 'active';
    const includeBody = input.includeBody === true || input.include_body === true;
    const pageLimit = Math.max(1, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(input.pageLimit || input.limit || 300)));
    const pageOffset = Math.max(0, Math.min(WIKI_LIST_DOCS_LIMIT_MAX, Number(input.pageOffset ?? input.page_offset ?? 0) || 0));
    const prefix = `${parentPath.replace(/\/+$/g, '')}/`;
    const params = {
      layer,
      status,
      prefix,
      prefixEnd: pathPrefixEnd(prefix),
      restStart: prefix.length + 1,
      pageLimit,
      pageOffset
    };

    const directDocCount = Number(db.prepare(
      `SELECT COUNT(*) AS n
       FROM wiki_docs
       WHERE layer = @layer
         AND status = @status
         AND path >= @prefix
         AND path < @prefixEnd
         AND instr(substr(path, @restStart), '/') = 0`
    ).get(params).n || 0);
    const descendantDocCount = Number(db.prepare(
      `SELECT COUNT(*) AS n
       FROM wiki_docs
       WHERE layer = @layer
         AND status = @status
         AND path >= @prefix
         AND path < @prefixEnd`
    ).get(params).n || 0);

    const docRows = db.prepare(
      `SELECT ${includeBody ? '*' : WIKI_LIST_DOCS_METADATA_COLUMNS}
       FROM wiki_docs
        WHERE layer = @layer
          AND status = @status
          AND path >= @prefix
          AND path < @prefixEnd
          AND instr(substr(path, @restStart), '/') = 0
        ORDER BY sort_order ASC, title ASC, path ASC
        LIMIT @pageLimit OFFSET @pageOffset`
    ).all(params).map((row) => rowToDoc(row));

    const derivedFolders = db.prepare(
      `SELECT
         substr(rest, 1, instr(rest, '/') - 1) AS name,
         COUNT(*) AS child_doc_count,
         MAX(updated_at) AS updated_at
       FROM (
         SELECT substr(path, @restStart) AS rest, updated_at
         FROM wiki_docs
         WHERE layer = @layer
           AND status = @status
           AND path >= @prefix
           AND path < @prefixEnd
       )
       WHERE instr(rest, '/') > 0
       GROUP BY name`
    ).all(params);

    const persistedFolders = db.prepare(
      `SELECT *
       FROM wiki_folders
       WHERE layer = @layer
         AND path >= @prefix
         AND path < @prefixEnd
         AND instr(substr(path, @restStart), '/') = 0`
    ).all(params);

    const folders = new Map();
    // An empty nested folder still makes each ancestor reachable when browsing one level at a time.
    const folderAncestors = db.prepare(
      `SELECT substr(rest, 1, instr(rest, '/') - 1) AS name, MAX(updated_at) AS updated_at
       FROM (SELECT substr(path, @restStart) AS rest, updated_at FROM wiki_folders
         WHERE layer = @layer AND path >= @prefix AND path < @prefixEnd)
       WHERE instr(rest, '/') > 0 GROUP BY name`
    ).all(params);
    for (const row of folderAncestors) {
      const folderPath = `${parentPath}/${row.name}`;
      folders.set(folderPath, { id: `virtual:${folderPath}`, layer, path: folderPath, name: row.name,
        sort_order: 0, child_doc_count: 0, created_at: '', updated_at: row.updated_at, persisted: false });
    }
    for (const row of derivedFolders) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      const folderPath = `${parentPath}/${name}`;
      folders.set(folderPath, {
        id: `virtual:${folderPath}`,
        layer,
        path: folderPath,
        name,
        sort_order: 0,
        child_doc_count: Number(row.child_doc_count || 0),
        created_at: '',
        updated_at: String(row.updated_at || ''),
        persisted: false
      });
    }
    for (const row of persistedFolders) {
      const folderPath = String(row.path || '').trim();
      if (!folderPath) continue;
      const previous = folders.get(folderPath) || {};
      folders.set(folderPath, {
        ...previous,
        ...row,
        child_doc_count: Number(previous.child_doc_count || 0),
        persisted: true
      });
    }

    const folderRows = [...folders.values()]
      .sort((a, b) => (
        Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
        String(a.path || '').localeCompare(String(b.path || ''), 'ko')
      ));
    const docs = attachSourceLinkSummaries(db, docRows);
    return {
      layer,
      parentPath,
      folders: folderRows,
      docs,
      direct_doc_count: directDocCount,
      descendant_doc_count: descendantDocCount,
      page_limit: pageLimit,
      page_offset: pageOffset,
      next_page_offset: pageOffset + docs.length,
      has_more_docs: directDocCount > pageOffset + docs.length
    };
  });
}

function createWikiFolder(dataRoot, input: any = {}, config = {}) {
  return withDb(dataRoot, config, (db) => {
    const layer = String(input.layer || 'wiki').trim() === 'raw' ? 'raw' : 'wiki';
    const folderPath = normalizeFolderPath(input.path || input.name, layer);
    const now = isoNow();
    const row = {
      id: randomId('folder'),
      layer: folderLayerFromPath(folderPath),
      path: folderPath,
      name: String(input.name || folderNameFromPath(folderPath)).trim() || folderNameFromPath(folderPath),
      sort_order: Math.max(0, Math.floor(Number(input.sort_order ?? input.sortOrder ?? 0) || 0)),
      created_at: now,
      updated_at: now
    };
    db.prepare(
      `INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
       VALUES (@id, @layer, @path, @name, @sort_order, @created_at, @updated_at)
       ON CONFLICT(path) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`
    ).run(row);
    appendEvent(db, 'folder_create', row.id, `Created folder ${row.path}`, { path: row.path, layer: row.layer });
    return db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(row.path);
  });
}

function reorderWikiFolders(dataRoot, input: any = {}, config = {}) {
  const paths = (Array.isArray(input.paths) ? input.paths : [])
    .map((value) => normalizeFolderPath(value, 'wiki'));
  if (!paths.length || paths.length > 2000 || new Set(paths).size !== paths.length) {
    throw new Error('wiki_folder_order_invalid');
  }
  const parent = paths[0].split('/').slice(0, -1).join('/');
  if (!parent || paths.some((value) => !value.startsWith('wiki/') || value.split('/').slice(0, -1).join('/') !== parent)) {
    throw new Error('wiki_folder_order_parent_mismatch');
  }
  return withDb(dataRoot, config, (db) => db.transaction(() => {
    const available = new Set(listWikiFolders(dataRoot, { layer: 'wiki' }, config).map((row) => row.path));
    [...available].forEach((folderPath) => {
      const parts = String(folderPath).split('/');
      for (let index = 2; index < parts.length; index += 1) available.add(parts.slice(0, index).join('/'));
    });
    if (paths.some((value) => !available.has(value))) throw new Error('wiki_folder_not_found');
    const now = isoNow();
    const save = db.prepare(`INSERT INTO wiki_folders(id, layer, path, name, sort_order, created_at, updated_at)
      VALUES (@id, 'wiki', @path, @name, @sort_order, @created_at, @updated_at)
      ON CONFLICT(path) DO UPDATE SET sort_order = excluded.sort_order, updated_at = excluded.updated_at`);
    paths.forEach((folderPath, index) => save.run({
      id: randomId('folder'), path: folderPath, name: folderNameFromPath(folderPath),
      sort_order: (index + 1) * 10, created_at: now, updated_at: now
    }));
    appendEvent(db, 'folder_reorder', '', `Reordered collections in ${parent}`, { paths });
    return paths.map((folderPath) => db.prepare('SELECT * FROM wiki_folders WHERE path = ?').get(folderPath));
  })());
}

function wikiFolderRenamePaths(input) {
  const oldPath = normalizeFolderPath(input.path || input.oldPath, input.layer || 'wiki');
  const newPath = normalizeFolderPath(input.newPath || input.path, folderLayerFromPath(oldPath));
  if (folderLayerFromPath(oldPath) !== folderLayerFromPath(newPath)) throw new Error('wiki_folder_layer_change_blocked');
  if (newPath.startsWith(`${oldPath}/`)) throw new Error(`wiki_folder_move_into_self_blocked:${oldPath}:${newPath}`);
  return { oldPath, newPath };
}

function wikiFolderDocuments(db, oldPath) {
  return db.prepare("SELECT id, path FROM wiki_docs WHERE path LIKE ? ESCAPE '!' ORDER BY path")
    .all(`${escapeSqlLike(oldPath)}/%`);
}

module.exports = {
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  reorderWikiFolders,
  wikiFolderRenamePaths,
  wikiFolderDocuments
};
