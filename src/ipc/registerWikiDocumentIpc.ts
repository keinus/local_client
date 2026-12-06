const { getWikiSearchDiagnostics } = require('../wikiSearchStore');
const { getEmbeddingHostTelemetry } = require('../embeddingHost');
const { getWikiSearchProjectionHostStatus } = require('../wikiSearchProjectionHost');
const {
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  moveAndUpdateWikiDoc,
  moveWikiDocs,
  reorderWikiDocs,
  reorderWikiFolders,
  deleteWikiDoc,
  deleteWikiDocs,
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  renameWikiFolder,
  moveWikiFolder,
  deleteWikiFolder,
  listWikiDocs,
  getWikiDoc,
  draftWikiEditWithLlm,
  createWikiChangeSet,
  listWikiChangeSets,
  getWikiChangeSet,
  rejectWikiChangeSet,
  runWikiLint,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  exportMarkdown,
  wikiStats
} = require('../wikiStore');
const {
  asBoolean,
  asNonNegativeInt,
  asObject,
  asObjectArray,
  asPositiveInt,
  asString,
  asStringArray,
  hasPayloadKey
} = require('./payload');

const WIKI_LIST_DOCS_LIMIT_MAX = 100000;

function registerWikiDocumentIpc({
  ipcMain,
  dataRoot,
  getAppliedConfig,
  ensureWikiInitialized,
  buildRagWorkerUpstreamConfig,
  getKnowledgeRuntime,
  wikiApplyChangeSet,
  knowledgeImports
}) {
  ipcMain.handle('wiki:init', async () => {
    return ensureWikiInitialized();
  });

  ipcMain.handle('wiki:stats', async () => {
    ensureWikiInitialized();
    const appliedConfig = getAppliedConfig();
    const wikiSearchStatus = await getWikiSearchDiagnostics(dataRoot, appliedConfig).catch((err) => ({
      ready: false,
      reason: 'wiki_search_diagnostics_failed',
      errors: [err?.message || String(err || '')]
    }));
    return {
      ...wikiStats(dataRoot, appliedConfig, { includeWikiCoverage: true }),
      wikiSearchStatus,
      embeddingHostTelemetry: typeof getEmbeddingHostTelemetry === 'function'
        ? getEmbeddingHostTelemetry(appliedConfig)
        : null,
      searchProjectionHost: typeof getWikiSearchProjectionHostStatus === 'function'
        ? getWikiSearchProjectionHostStatus()
        : null
    };
  });

  ipcMain.handle('wiki:list-docs', async (_event, payload) => {
    const p = asObject(payload);
    const offsetKey = hasPayloadKey(p, 'offset') ? 'offset' : hasPayloadKey(p, 'pageOffset') ? 'pageOffset' : 'page_offset';
    ensureWikiInitialized();
    return listWikiDocs(dataRoot, {
      layer: asString(p, 'layer', '', 64).trim(),
      type: asString(p, 'type', '', 64).trim(),
      status: asString(p, 'status', '', 64).trim(),
      query: asString(p, 'query', '', 512).trim(),
      searchScope: asString(p, 'searchScope', 'all', 64).trim() || 'all',
      category: asString(p, 'category', '', 128).trim(),
      tag: asString(p, 'tag', '', 128).trim(),
      sourceFilter: asString(p, 'sourceFilter', '', 64).trim(),
      sortMode: asString(p, 'sortMode', '', 64).trim(),
      sortDirection: asString(p, 'sortDirection', '', 16).trim(),
      parentPath: asString(p, 'parentPath', '', 1024).trim(),
      paths: hasPayloadKey(p, 'paths') ? asStringArray(p, 'paths', 2000, 1024) : undefined,
      limit: asPositiveInt(p, 'limit', 500, WIKI_LIST_DOCS_LIMIT_MAX),
      offset: asNonNegativeInt(p, offsetKey, 0, WIKI_LIST_DOCS_LIMIT_MAX),
      includeBody: asBoolean(p, 'includeBody', false)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-folders', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiFolders(dataRoot, {
      layer: asString(p, 'layer', '', 64).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-tree-children', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiTreeChildren(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      parentPath: asString(p, 'parentPath', '', 1024).trim() || asString(p, 'path', '', 1024).trim(),
      status: asString(p, 'status', 'active', 64).trim() || 'active',
      pageLimit: asPositiveInt(p, 'pageLimit', 300, WIKI_LIST_DOCS_LIMIT_MAX),
      pageOffset: asNonNegativeInt(p, hasPayloadKey(p, 'pageOffset') ? 'pageOffset' : 'page_offset', 0, WIKI_LIST_DOCS_LIMIT_MAX),
      includeBody: asBoolean(p, 'includeBody', false)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:create-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return createWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:rename-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return renameWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      oldPath: asString(p, 'oldPath', '', 1024).trim(),
      newPath: asString(p, 'newPath', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:move-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return moveWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      oldPath: asString(p, 'oldPath', '', 1024).trim(),
      targetParentPath: asString(p, 'targetParentPath', '', 1024).trim() || asString(p, 'targetParent', '', 1024).trim(),
      targetFolder: asString(p, 'targetFolder', '', 1024).trim(),
      newPath: asString(p, 'newPath', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:reorder-folders', async (_event, payload) => {
    const p = asObject(payload);
    if (!Array.isArray(p.paths) || p.paths.length > 2000) throw new Error('wiki_folder_order_invalid');
    const paths = p.paths.map((value) => asString({ path: value }, 'path', '', 1024).trim());
    ensureWikiInitialized();
    return reorderWikiFolders(dataRoot, { paths }, getAppliedConfig());
  });

  ipcMain.handle('wiki:delete-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return deleteWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:get-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    return getWikiDoc(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:create-doc', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const input: any = {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      type: asString(p, 'type', 'concept', 64).trim() || 'concept',
      path: asString(p, 'path', '', 1024).trim(),
      category: asString(p, 'category', '', 128).trim(),
      sortOrder: hasPayloadKey(p, 'sortOrder')
        ? asNonNegativeInt(p, 'sortOrder', 0, 100000)
        : asNonNegativeInt(p, 'sort_order', 0, 100000),
      title: asString(p, 'title', '', 512).trim(),
      summary: asString(p, 'summary', '', 4096),
      bodyMarkdown: asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024),
      tags: asStringArray(p, 'tags', 32, 128) || [],
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      sourceRevision: asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000),
      sourceHash: asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim(),
      managementMode: asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim() || 'hybrid',
      editOrigin: asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim() || 'human',
      changeSummary: asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim() || 'create'
    };
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      input.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      input.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      input.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return createWikiDoc(dataRoot, input, getAppliedConfig());
  });

  ipcMain.handle('wiki:update-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const patch: any = {};
    if (hasPayloadKey(p, 'title')) patch.title = asString(p, 'title', '', 512).trim();
    if (hasPayloadKey(p, 'summary')) patch.summary = asString(p, 'summary', '', 4096);
    if (hasPayloadKey(p, 'bodyMarkdown') || hasPayloadKey(p, 'body_markdown')) {
      patch.bodyMarkdown = hasPayloadKey(p, 'bodyMarkdown')
        ? asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024)
        : asString(p, 'body_markdown', '', 2 * 1024 * 1024);
    }
    if (hasPayloadKey(p, 'tags')) patch.tags = asStringArray(p, 'tags', 32, 128) || [];
    if (hasPayloadKey(p, 'status')) patch.status = asString(p, 'status', '', 64).trim();
    if (hasPayloadKey(p, 'sourcePath') || hasPayloadKey(p, 'source_path')) {
      patch.sourcePath = asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'sourceRevision') || hasPayloadKey(p, 'source_revision')) {
      patch.sourceRevision = asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000);
    }
    if (hasPayloadKey(p, 'sourceHash') || hasPayloadKey(p, 'source_hash')) {
      patch.sourceHash = asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'type')) patch.type = asString(p, 'type', '', 64).trim();
    if (hasPayloadKey(p, 'category')) patch.category = asString(p, 'category', '', 128).trim();
    if (hasPayloadKey(p, 'sortOrder')) {
      patch.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      patch.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    if (hasPayloadKey(p, 'managementMode') || hasPayloadKey(p, 'management_mode')) {
      patch.managementMode = asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim();
    }
    if (hasPayloadKey(p, 'editOrigin') || hasPayloadKey(p, 'edit_origin')) {
      patch.editOrigin = asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim();
    }
    if (hasPayloadKey(p, 'changeSummary') || hasPayloadKey(p, 'change_summary')) {
      patch.changeSummary = asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedRevision') || hasPayloadKey(p, 'expected_revision')) {
      patch.expectedRevision = hasPayloadKey(p, 'expectedRevision')
        ? asPositiveInt(p, 'expectedRevision', 0, 1000000)
        : asPositiveInt(p, 'expected_revision', 0, 1000000);
    }
    if (hasPayloadKey(p, 'baseContentHash') || hasPayloadKey(p, 'base_content_hash')) {
      patch.baseContentHash = asString(p, 'baseContentHash', '', 128).trim() || asString(p, 'base_content_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'expectedPath') || hasPayloadKey(p, 'expected_path')) {
      patch.expectedPath = asString(p, 'expectedPath', '', 1024).trim() || asString(p, 'expected_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      patch.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      patch.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      patch.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return updateWikiDoc(dataRoot, id, patch, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:move-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const input: any = {
      newPath: asString(p, 'newPath', '', 1024).trim(),
      title: asString(p, 'title', '', 512).trim(),
      type: asString(p, 'type', '', 64).trim(),
      category: asString(p, 'category', '', 128).trim()
    };
    if (hasPayloadKey(p, 'sortOrder')) {
      input.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      input.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    return moveWikiDoc(dataRoot, id, input, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:move-and-update-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const input: any = {};
    if (hasPayloadKey(p, 'newPath') || hasPayloadKey(p, 'new_path')) {
      input.newPath = asString(p, 'newPath', '', 1024).trim() || asString(p, 'new_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedPath') || hasPayloadKey(p, 'expected_path')) {
      input.expectedPath = asString(p, 'expectedPath', '', 1024).trim() || asString(p, 'expected_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedRevision') || hasPayloadKey(p, 'expected_revision')) {
      input.expectedRevision = hasPayloadKey(p, 'expectedRevision')
        ? asPositiveInt(p, 'expectedRevision', 0, 1000000)
        : asPositiveInt(p, 'expected_revision', 0, 1000000);
    }
    if (hasPayloadKey(p, 'baseContentHash') || hasPayloadKey(p, 'base_content_hash')) {
      input.baseContentHash = asString(p, 'baseContentHash', '', 128).trim() || asString(p, 'base_content_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'title')) input.title = asString(p, 'title', '', 512).trim();
    if (hasPayloadKey(p, 'summary')) input.summary = asString(p, 'summary', '', 4096);
    if (hasPayloadKey(p, 'bodyMarkdown') || hasPayloadKey(p, 'body_markdown')) {
      input.bodyMarkdown = hasPayloadKey(p, 'bodyMarkdown')
        ? asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024)
        : asString(p, 'body_markdown', '', 2 * 1024 * 1024);
    }
    if (hasPayloadKey(p, 'tags')) input.tags = asStringArray(p, 'tags', 32, 128) || [];
    if (hasPayloadKey(p, 'status')) input.status = asString(p, 'status', '', 64).trim();
    if (hasPayloadKey(p, 'type')) input.type = asString(p, 'type', '', 64).trim();
    if (hasPayloadKey(p, 'category')) input.category = asString(p, 'category', '', 128).trim();
    if (hasPayloadKey(p, 'sortOrder')) {
      input.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      input.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    if (hasPayloadKey(p, 'managementMode') || hasPayloadKey(p, 'management_mode')) {
      input.managementMode = asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim();
    }
    if (hasPayloadKey(p, 'editOrigin') || hasPayloadKey(p, 'edit_origin')) {
      input.editOrigin = asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim();
    }
    if (hasPayloadKey(p, 'changeSummary') || hasPayloadKey(p, 'change_summary')) {
      input.changeSummary = asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      input.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      input.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      input.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return moveAndUpdateWikiDoc(dataRoot, id, input, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:bulk-move-docs', async (_event, payload) => {
    const p = asObject(payload);
    const paths = asStringArray(p, 'paths', 500, 1024) || [];
    ensureWikiInitialized();
    return moveWikiDocs(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      paths,
      targetFolder: asString(p, 'targetFolder', '', 1024).trim() || asString(p, 'target_folder', '', 1024).trim()
    }, getAppliedConfig(), getKnowledgeRuntime());
  });

  ipcMain.handle('wiki:reorder-docs', async (_event, payload) => {
    const p = asObject(payload);
    if (!Array.isArray(p.items) || p.items.length > 2000) throw new Error('wiki_doc_order_invalid');
    const rawItems = p.items;
    ensureWikiInitialized();
    const items = rawItems
      .map((item) => {
        const row = asObject(item);
        const out: any = {
          id: asString(row, 'id', '', 1024).trim(),
          path: asString(row, 'path', '', 1024).trim()
        };
        if (hasPayloadKey(row, 'category')) out.category = asString(row, 'category', '', 128).trim();
        if (hasPayloadKey(row, 'sortOrder')) {
          out.sortOrder = asNonNegativeInt(row, 'sortOrder', 0, 100000);
        } else if (hasPayloadKey(row, 'sort_order')) {
          out.sort_order = asNonNegativeInt(row, 'sort_order', 0, 100000);
        }
        return out;
      })
      .filter((item) => item.id || item.path);
    return reorderWikiDocs(dataRoot, { items }, getAppliedConfig());
  });

  ipcMain.handle('wiki:delete-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    return deleteWikiDoc(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:bulk-delete-docs', async (_event, payload) => {
    const p = asObject(payload);
    const paths = asStringArray(p, 'paths', 500, 1024) || asStringArray(p, 'items', 500, 1024) || [];
    if (!paths.length) throw new Error('wiki_bulk_delete_paths_required');
    ensureWikiInitialized();
    return deleteWikiDocs(dataRoot, { paths }, getAppliedConfig());
  });

  ipcMain.handle('wiki:draft-edit-with-llm', async (event, payload) => {
    const p = asObject(payload);
    const docPath = asString(p, 'path', '', 1024).trim() || asString(p, 'id', '', 1024).trim();
    const instruction = asString(p, 'instruction', '', 16000).trim();
    const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
    if (!docPath) throw new Error('wiki_doc_id_required');
    if (!instruction) throw new Error('wiki_edit_instruction_required');
    ensureWikiInitialized();
    const upstreamConfig = {
      ...buildRagWorkerUpstreamConfig(),
      onDelta: streamRequestId
        ? (delta) => {
            event.sender.send('wiki:materialize-stream', {
              streamRequestId,
              path: docPath,
              operation: 'wiki_edit',
              ...asObject(delta)
            });
          }
        : undefined
    };
    try {
      const out = await draftWikiEditWithLlm(dataRoot, {
        ...p,
        path: docPath,
        instruction
      }, getAppliedConfig(), upstreamConfig);
      if (streamRequestId) {
        event.sender.send('wiki:materialize-stream', {
          streamRequestId,
          path: docPath,
          operation: 'wiki_edit',
          done: true
        });
      }
      return out;
    } catch (err) {
      if (streamRequestId) {
        event.sender.send('wiki:materialize-stream', {
          streamRequestId,
          path: docPath,
          operation: 'wiki_edit',
          error: String(err?.message || err || 'wiki_edit_failed'),
          done: true
        });
      }
      throw err;
    }
  });

  ipcMain.handle('wiki:create-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const documents = asObjectArray(p, 'documents', 100, 4 * 1024 * 1024) || [];
    if (!documents.length) throw new Error('wiki_change_set_documents_required');
    const coverageJson = JSON.stringify(asObject(p.coverage));
    if (coverageJson.length > 2 * 1024 * 1024) throw new Error('invalid_payload:coverage_too_large');
    const coverage = JSON.parse(coverageJson);
    ensureWikiInitialized();
    return createWikiChangeSet(dataRoot, {
      title: asString(p, 'title', '', 512).trim(),
      summary: asString(p, 'summary', '', 4096),
      sourceRawDocId: asString(p, 'sourceRawDocId', '', 256).trim() || asString(p, 'source_raw_doc_id', '', 256).trim(),
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      sourceRevision: asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000),
      sourceHash: asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim(),
      provider: asString(p, 'provider', 'manual', 64).trim() || 'manual',
      model: asString(p, 'model', '', 256).trim(),
      instruction: asString(p, 'instruction', '', 4096),
      coverage,
      documents
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-change-sets', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiChangeSets(dataRoot, {
      status: asString(p, 'status', '', 64).trim(),
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      targetPath: asString(p, 'targetPath', '', 1024).trim() || asString(p, 'target_path', '', 1024).trim(),
      limit: asPositiveInt(p, 'limit', 50, 500)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:get-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!id) throw new Error('wiki_change_set_id_required');
    ensureWikiInitialized();
    return getWikiChangeSet(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:apply-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const changeSetId = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!changeSetId) throw new Error('wiki_change_set_id_required');
    const documentInput = asObject(p.document);
    const document = Object.keys(documentInput).length ? {
      itemId: asString(documentInput, 'itemId', '', 256).trim(),
      title: asString(documentInput, 'title', '', 512).trim(),
      summary: asString(documentInput, 'summary', '', 4096),
      tags: asStringArray(documentInput, 'tags', 32, 128) || [],
      bodyMarkdown: asString(documentInput, 'bodyMarkdown', '', 2 * 1024 * 1024)
    } : undefined;
    ensureWikiInitialized();
    return wikiApplyChangeSet(dataRoot, {
      changeSetId,
      includedItemIds: asStringArray(p, 'includedItemIds', 500, 256)
        || asStringArray(p, 'included_item_ids', 500, 256),
      document,
      reviewNote: asString(p, 'reviewNote', '', 4096) || asString(p, 'review_note', '', 4096),
      editOrigin: 'human_review'
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:reject-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const changeSetId = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!changeSetId) throw new Error('wiki_change_set_id_required');
    ensureWikiInitialized();
    return rejectWikiChangeSet(dataRoot, {
      changeSetId,
      reason: asString(p, 'reason', '', 4096)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:run-lint', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return runWikiLint(dataRoot, {
      persist: asBoolean(p, 'persist', true),
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      paths: asStringArray(p, 'paths', 1000, 1024)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:search', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return searchWikiDocs(dataRoot, {
      query: asString(p, 'query', '', 512).trim(),
      limit: asPositiveInt(p, 'limit', 20, 100),
      includeRaw: p.includeRaw === true || p.include_raw === true,
      rawOnly: p.rawOnly === true || p.raw_only === true,
      includeSystem: p.includeSystem === true || p.include_system === true,
      layer: asString(p, 'layer', '', 64).trim(),
      types: asStringArray(p, 'types', 32, 128),
      tagsAny: asStringArray(p, 'tagsAny', 32, 128) || asStringArray(p, 'tags_any', 32, 128),
      tagsAll: asStringArray(p, 'tagsAll', 32, 128) || asStringArray(p, 'tags_all', 32, 128),
      ann: p.ann !== false && p.semantic !== false,
      graph: p.graph !== false,
      debug: p.debug === true
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:related', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return relatedWikiDocs(dataRoot, {
      id: asString(p, 'id', '', 1024).trim(),
      path: asString(p, 'path', '', 1024).trim(),
      query: asString(p, 'query', '', 512).trim(),
      limit: asPositiveInt(p, 'limit', 20, 100)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:query', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return queryWiki(dataRoot, {
      question: asString(p, 'question', '', 4096).trim() || asString(p, 'query', '', 4096).trim(),
      limit: asPositiveInt(p, 'limit', 8, 50),
      saveMode: asString(p, 'saveMode', '', 64).trim() || asString(p, 'save_mode', '', 64).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:export-markdown', async (_event, payload) => {
    const p = asObject(payload);
    const targetDir = asString(p, 'targetDir', '', 4096).trim() || asString(p, 'target_dir', '', 4096).trim();
    if (!targetDir) throw new Error('target_dir_required');
    ensureWikiInitialized();
    return exportMarkdown(dataRoot, { targetDir }, getAppliedConfig());
  });

  ipcMain.handle('wiki:export-kb-zip', async (_event, payload) => {
    const p = asObject(payload);
    const zipPath = asString(p, 'zipPath', '', 4096).trim() || asString(p, 'zip_path', '', 4096).trim();
    if (!zipPath) throw new Error('zip_path_required');
    ensureWikiInitialized();
    return knowledgeImports.exportKbZip({zipPath});
  });
}

module.exports = { registerWikiDocumentIpc };
