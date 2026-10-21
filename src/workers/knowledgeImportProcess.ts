const { serveProcess } = require('../knowledge/processRpc');
const { createImportService } = require('../knowledge/importService');
let servicePromise = null;
serveProcess(async (method, payload) => {
  if (method === 'shutdown') return servicePromise ? (await servicePromise).shutdown() : {ok: true};
  if ((payload.config?.wiki || payload.config)?.richImportEnabled === false &&
      ['create','createWikiDraft','extract','resolveImage','patchInput','prepareImportSnapshot','plan','recheck','stageSources','generateImport'].includes(method)) throw new Error('knowledge_feature_disabled');
  if (!servicePromise) {
    servicePromise = createImportService(payload.dataRoot, payload.config).catch((error) => {servicePromise = null; throw error;});
  }
  const service = await servicePromise;
  const allowed = ['create','createWikiDraft','extract','resolveImage','patchInput','prepareImportSnapshot','plan','review','recheck','reviewHistory','patchDraft','apply','cancel','resume','discard','sourcePreview','get','list','previewAsset','listAssets','assetPath','updateAsset','collectAssets','exportArchive','previewArchive','stageSources','generateImport'];
  if (!allowed.includes(method)) throw new Error('knowledge_invalid_method');
  return service[method](payload.input || {}, payload.runtime);
});
