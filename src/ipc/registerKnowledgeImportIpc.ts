const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { LIMITS, fail, hash, boundedText } = require('../knowledge/contracts');
const { downloadDocument } = require('../knowledge/documentDownload');
const { createCaptureStore } = require('../knowledge/captureStore');
const { createProcessRpc } = require('../knowledge/processRpc');
const { scheduleSearchProjectionDrain } = require('../wikiStore');

function registerKnowledgeImportIpc({ipcMain, dataRoot, getConfig, getRuntime, dialog, getWindow, clipboard, onErrorLog}: any) {
  const captures = createCaptureStore(dataRoot);
  const rpc = createProcessRpc(path.join(__dirname, '..', 'workers', 'knowledgeImportProcess.js'), {
    timeoutMs: 45 * 60000, shutdownTimeoutMs:12000, serviceName: 'PrivateArchive Knowledge Import',
    onConnectionFailure: (method, causeCode) => {
      const channel = method === 'generateImport' ? 'generate-import' : method;
      onErrorLog?.(`knowledge:${channel} code=knowledge_llm_connection_failed causeCode=${causeCode}`);
    }
  });
  const senders = new Set();
  const downloads = new Map<string, any>();
  const cleanup = setInterval(() => {
    for (const [key, value] of downloads) if (value.state !== 'downloading' && value.finishedAt < Date.now()-600000) downloads.delete(key);
  },60000);
  cleanup.unref();
  function sender(event) {
    const senderId = event.sender.id;
    if (!senders.has(senderId)) {
      senders.add(senderId);
      event.sender.once?.('destroyed', () => {
        senders.delete(senderId); void captures.removeSender(senderId);
        for (const download of downloads.values()) if (download.owner === senderId) download.controller.abort();
      });
    }
    return senderId;
  }
  function request(method, input = {}, runtime?) {
    return rpc.call(method, {dataRoot, config: getConfig(), input, ...(runtime ? {runtime} : {})});
  }
  ipcMain.handle('knowledge:capture-begin', (event, input) => captures.begin(sender(event), input));
  ipcMain.handle('knowledge:capture-append', (event, input) => captures.append(sender(event), input));
  ipcMain.handle('knowledge:capture-finish', (event, input) => captures.finish(sender(event), input));
  ipcMain.handle('knowledge:capture-release', (event, input) => captures.remove(sender(event), input?.captureId));
  ipcMain.handle('knowledge:capture-clipboard', (event, input) => {
    if (getConfig()?.wiki?.richImportEnabled === false) fail('knowledge_feature_disabled');
    return require('../knowledge/clipboardCapture').captureClipboardSupplement(clipboard || require('electron').clipboard, captures, sender(event), input);
  });
  ipcMain.handle('knowledge:download-document', (event, input) => {
    if (getConfig()?.wiki?.richImportEnabled === false) fail('knowledge_feature_disabled');
    const owner = sender(event);
    const requestId = boundedText(input?.requestId,100,'request_id');
    if (!requestId) fail('knowledge_request_id_required');
    const url = boundedText(input?.url,8192,'url');
    const key = owner + ':' + requestId, digest = hash(url);
    const previous = downloads.get(key);
    if (previous) {
      if (previous.digest !== digest) fail('knowledge_request_conflict');
      return previous.promise;
    }
    const active = [...downloads.values()].filter((value) => value.state === 'downloading');
    if (active.length >= 2 || active.some((value) => value.owner === owner)) fail('knowledge_download_busy');
    // Preserve idempotency receipts until expiry, with a hard memory bound.
    for (const [oldKey,value] of downloads) if (value.state !== 'downloading' && value.finishedAt < Date.now()-600000) downloads.delete(oldKey);
    if (downloads.size >= 100) fail('knowledge_download_busy');
    const entry = {owner,digest,controller:new AbortController(),state:'downloading',received:0,total:0,finishedAt:0,promise:null};
    downloads.set(key,entry);
    entry.promise = (async () => {
      let downloaded, captureId;
      try {
        downloaded = await downloadDocument(dataRoot,{url,signal:entry.controller.signal,onProgress:({received,total}) => {
          entry.received = received; entry.total = total;
        }});
        if (entry.controller.signal.aborted) fail('knowledge_canceled');
        ({captureId} = await captures.begin(owner,downloaded));
        let sequence = 0;
        for await (const bytes of fs.createReadStream(downloaded.file,{highWaterMark:LIMITS.chunkBytes})) {
          if (entry.controller.signal.aborted) fail('knowledge_canceled');
          await captures.append(owner,{captureId,sequence:sequence++,bytes});
        }
        if (entry.controller.signal.aborted) fail('knowledge_canceled');
        const capture = await captures.finish(owner,{captureId});
        if (entry.controller.signal.aborted) fail('knowledge_canceled');
        captures.get(owner,captureId,true).source = downloaded.source;
        entry.state = 'completed';
        return {...capture,source:downloaded.source};
      } catch (error) {
        entry.state = 'failed';
        if (captureId) await captures.remove(owner,captureId);
        throw error;
      }
      finally {
        entry.finishedAt = Date.now();
        if (downloaded) await fsp.unlink(downloaded.file).catch(() => {});
      }
    })();
    return entry.promise;
  });
  ipcMain.handle('knowledge:download-status', (event, input) => {
    const entry = downloads.get(sender(event) + ':' + input?.requestId);
    if (!entry) fail('knowledge_download_not_found');
    return {state:entry.state,received:entry.received,total:entry.total};
  });
  ipcMain.handle('knowledge:cancel-download', (event, input) => {
    const entry = downloads.get(sender(event) + ':' + input?.requestId);
    if (!entry) fail('knowledge_download_not_found');
    if (entry.state === 'downloading') entry.controller.abort();
    return {ok:true};
  });
  ipcMain.handle('knowledge:choose-document', async (event) => {
    const result = await dialog.showOpenDialog(getWindow?.(event), {properties: ['openFile'], filters: [{name: '문서·이미지', extensions: ['pdf','docx','md','markdown','html','htm','txt','png','jpg','jpeg','webp','gif']}]});
    if (result.canceled || result.filePaths.length !== 1) return {canceled: true};
    const file = result.filePaths[0];
    const stat = await fsp.stat(file);
    if (!stat.isFile()) fail('knowledge_invalid_file');
    const kind = require('../knowledge/importSources').documentKind(file);
    const owner = sender(event);
    const {captureId} = await captures.begin(owner, {name: path.basename(file), size: stat.size, kind});
    let sequence = 0;
    for await (const bytes of fs.createReadStream(file, {highWaterMark: LIMITS.chunkBytes})) {
      await captures.append(owner, {captureId, sequence: sequence++, bytes});
    }
    return captures.finish(owner, {captureId});
  });
  ipcMain.handle('knowledge:choose-import-source', async (event,input) => {
    if(getConfig()?.wiki?.richImportEnabled===false)fail('knowledge_feature_disabled');
    if(input?.kind==='archive')fail('knowledge_archive_restore_required');
    if(input?.kind!=='folder')fail('knowledge_invalid_import_batch');
    const picked=await dialog.showOpenDialog(getWindow?.(event),{title:'Wiki를 생성할 자료 폴더 선택',properties:['openDirectory']});
    if(picked.canceled || picked.filePaths.length!==1)return {canceled:true};
    return request('stageSources',{requestId:input.requestId,kind:input.kind,path:picked.filePaths[0],collectionPath:input.collectionPath});
  });
  ipcMain.handle('knowledge:create-import', (event, input) => {
    const owner = sender(event);
    if (!input || !Array.isArray(input.attachments || []) || (input.attachments || []).length > LIMITS.images) fail('knowledge_image_count_limit');
    return request('create', {
      requestId: input.requestId, title: input.title, collectionPath: input.collectionPath, importBatch:input.importBatch, captureWarnings: input.captureWarnings, capture: captures.get(owner, input.captureId, true),
      attachments: (input.attachments || []).map((item) => ({key: item.key, capture: captures.get(owner, item.captureId, true)}))
    });
  });
  ipcMain.handle('knowledge:resolve-image', (event, input) => request('resolveImage', {
    sessionId: input.sessionId, expectedRevision: input.expectedRevision, occurrenceId: input.occurrenceId,
    capture: captures.get(sender(event), input.captureId, true)
  }));
  ipcMain.handle('knowledge:update-asset', async (event, input) => {
    const result = await request('updateAsset', {
      docId: input.docId, expectedRevision: input.expectedRevision, occurrenceId: input.occurrenceId,
      blobId: input.blobId, alt: input.alt, unlink: input.unlink,
      ...(input.captureId ? {capture: captures.get(sender(event), input.captureId, true)} : {})
    },getRuntime());
    scheduleSearchProjectionDrain(dataRoot, {delayMs: 25}, getConfig());
    return result;
  });
  const handler = (method) => async (_event, input) => {
    const result = await request(method, input);
    if (method === 'prepareImportSnapshot') scheduleSearchProjectionDrain(dataRoot, {delayMs: 25}, getConfig());
    return result;
  };
  ipcMain.handle('knowledge:extract', handler('extract'));
  ipcMain.handle('knowledge:create-wiki-draft', handler('createWikiDraft'));
  ipcMain.handle('knowledge:patch-input', handler('patchInput'));

  ipcMain.handle('knowledge:prepare-import-snapshot', handler('prepareImportSnapshot'));
  ipcMain.handle('knowledge:get-import', handler('get'));
  ipcMain.handle('knowledge:list-imports', handler('list'));
  ipcMain.handle('knowledge:review', handler('review'));
  ipcMain.handle('knowledge:review-history', handler('reviewHistory'));
  ipcMain.handle('knowledge:recheck', (_event,input) => request('recheck',input,getRuntime()));
  ipcMain.handle('knowledge:preview-archive', handler('previewArchive'));
  ipcMain.handle('knowledge:patch-draft', (_event,input) => request('patchDraft',input,getRuntime()));
  ipcMain.handle('knowledge:cancel-import', handler('cancel'));
  ipcMain.handle('knowledge:resume-import', handler('resume'));
  ipcMain.handle('knowledge:collect-assets', handler('collectAssets'));
  ipcMain.handle('knowledge:discard-import', handler('discard'));
  ipcMain.handle('knowledge:source-preview', handler('sourcePreview'));
  ipcMain.handle('knowledge:preview-asset', handler('previewAsset'));
  ipcMain.handle('knowledge:list-assets', handler('listAssets'));
  ipcMain.handle('knowledge:plan', (_event, input) => request('plan', input, getRuntime()));
  ipcMain.handle('knowledge:generate-import', (_event,input) => request('generateImport',input,getRuntime()));
  ipcMain.handle('knowledge:apply', async (_event, input) => {
    const result = await request('apply', input);
    scheduleSearchProjectionDrain(dataRoot, {delayMs: 25, limit: 250}, getConfig());
    return result;
  });
  ipcMain.handle('knowledge:download-asset', async (event, input) => {
    const asset = await request('assetPath', {owner: input.owner, blobId: input.blobId});
    const ext = ({'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif'})[asset.mime] || '.bin';
    const result = await dialog.showSaveDialog(getWindow?.(event), {defaultPath: asset.name || 'image-' + input.blobId.slice(0, 12) + ext});
    if (result.canceled || !result.filePath) return {canceled: true};
    await fsp.copyFile(asset.path, result.filePath);
    return {ok: true};
  });
  return {
    stageSources: input => request('stageSources',input),
    getImport: input => request('get',input),
    generateImport: input => request('generateImport',input,getRuntime()),
    cancelImport: input => request('cancel',input),
    exportKbZip: (input) => request('exportArchive', input),
    shutdown: async () => {
      clearInterval(cleanup);
      for (const entry of downloads.values()) entry.controller.abort();
      await Promise.allSettled([...downloads.values()].map((entry) => entry.promise));
      captures.close(); await rpc.shutdown();
    }
  };
}
module.exports = { registerKnowledgeImportIpc };
