const { sameApiPath } = require('../../apiPaths');
const { fetchModelCatalog, fallbackModelCatalog, modelCatalogPayload } = require('../../modelCatalog');
const { createWikiDoc, getWikiDoc, updateWikiDoc } = require('../../wikiStore');

async function handleModelsRoute(context) {
  const { req, res, reqId, live, providerKey, onLog, http } = context;
  if (req.method !== 'GET' || !sameApiPath(context.pathname, live.apiPaths.providerModelsPath)) return false;

  const auth = req.headers.authorization || '';
  if (auth !== `Bearer ${providerKey}`) {
    onLog(`req_id=${reqId} auth_failed`);
    http.jsonError(res, 401, 'Invalid API key', 'invalid_api_key');
    return true;
  }

  if (!live.upstreamBaseUrl) {
    http.writeJson(res, 200, modelCatalogPayload(fallbackModelCatalog(live.defaultModelId), live.defaultModelId));
    return true;
  }

  try {
    const result = await fetchModelCatalog({
      baseUrl: live.upstreamBaseUrl,
      token: live.upstreamToken,
      timeoutMs: live.upstreamTimeoutMs,
      apiPaths: live.apiPaths
    });
    http.writeJson(res, 200, modelCatalogPayload(result.models, live.defaultModelId));
  } catch (err) {
    onLog(`req_id=${reqId} models_error=${err.message}`);
    if (String(err?.message || '') === 'upstream_timeout') {
      http.jsonError(res, 504, 'Upstream timeout', 'upstream_timeout', 'api_error');
      return true;
    }
    http.jsonError(res, 502, 'Upstream error', 'upstream_bad_response', 'api_error');
  }
  return true;
}

async function handleWikiDocumentsRoute(context) {
  const { req, res, reqId, live, dataRoot, onLog, http, validation } = context;
  if (req.method !== 'POST' || !sameApiPath(context.pathname, live.apiPaths.providerWikiDocsPath)) return false;

  const local = http.assertLocalRestRequest(req);
  if (!local.ok) {
    onLog(`req_id=${reqId} wiki_rest_rejected code=${local.code}`);
    http.jsonError(res, local.status, local.message, local.code);
    return true;
  }
  let body;
  try {
    body = await http.readBody(req, live.maxBodyBytes);
  } catch (err) {
    onLog(`req_id=${reqId} wiki_docs_parse_error code=${err.code || 'internal_error'}`);
    http.jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
    return true;
  }
  const checked = validation.validateWikiRestDocBody(body);
  if (!checked.ok) {
    onLog(`req_id=${reqId} wiki_docs_validation_error code=${checked.code}`);
    http.jsonError(res, checked.status, checked.message, checked.code);
    return true;
  }
  try {
    const existing = getWikiDoc(dataRoot, checked.docPath, { wiki: live.wikiConfig });
    if (existing && existing.layer !== 'wiki') {
      http.jsonError(res, 409, 'Existing path is not a wiki document', 'wiki_path_conflict');
      return true;
    }
    if (checked.mode === 'create' && existing) {
      http.jsonError(res, 409, 'Wiki document already exists', 'wiki_doc_exists');
      return true;
    }
    if (checked.mode === 'update' && !existing) {
      http.jsonError(res, 404, 'Wiki document not found', 'wiki_doc_not_found');
      return true;
    }
    if (checked.mode === 'skip' && existing) {
      http.writeJson(res, 200, { ok: true, action: 'skipped', doc: existing });
      return true;
    }
    const doc = existing
      ? updateWikiDoc(dataRoot, checked.docPath, checked.docInput, { wiki: live.wikiConfig })
      : createWikiDoc(dataRoot, checked.docInput, { wiki: live.wikiConfig });
    if (doc?.status === 'split_required') {
      http.writeJson(res, 413, { ok: false, status: 'split_required', candidates: doc.candidates || [] });
      return true;
    }
    http.writeJson(res, existing ? 200 : 201, {
      ok: true,
      action: existing ? 'updated' : 'created',
      doc
    });
  } catch (err) {
    onLog(`req_id=${reqId} wiki_docs_error=${err.message}`);
    http.jsonError(res, 400, err.message || 'Wiki document write failed', 'wiki_doc_write_failed');
  }
  return true;
}

async function handleWikiQueryRoute(context) {
  const { req, res, reqId, live, host, providerKey, onLog, http, validation } = context;
  if (req.method !== 'POST' || !sameApiPath(context.pathname, live.apiPaths.providerWikiQueryPath)) return false;

  const local = http.assertLocalRestRequest(req);
  if (!local.ok) {
    onLog(`req_id=${reqId} wiki_rest_rejected code=${local.code}`);
    http.jsonError(res, local.status, local.message, local.code);
    return true;
  }
  let body;
  try {
    body = await http.readBody(req, live.maxBodyBytes);
  } catch (err) {
    onLog(`req_id=${reqId} wiki_query_parse_error code=${err.code || 'internal_error'}`);
    http.jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
    return true;
  }
  const checked = validation.validateWikiRestQueryBody(body, live);
  if (!checked.ok) {
    onLog(`req_id=${reqId} wiki_query_validation_error code=${checked.code}`);
    http.jsonError(res, checked.status, checked.message, checked.code);
    return true;
  }
  const controller = new AbortController();
  const abortByClient = () => {
    if (!controller.signal.aborted) controller.abort('client_disconnected');
  };
  req.on('aborted', abortByClient);
  res.on('close', () => {
    if (!res.writableEnded) abortByClient();
  });
  try {
    const result = await context.runInternalWikiQuery({
      server: context.server,
      host,
      providerKey,
      live,
      query: checked.query,
      topK: checked.topK,
      signal: controller.signal
    });
    http.writeJson(res, 200, {
      ok: true,
      answer: result.answer,
      citations: result.citations,
      citationAudit: result.citationAudit,
      ragTrace: result.ragTrace,
      completionId: String(result.payload?.id || ''),
      model: String(result.payload?.model || live.defaultModelId || ''),
      usage: result.payload?.usage || null
    });
  } catch (err) {
    onLog(`req_id=${reqId} wiki_query_error=${err.message}`);
    if (err?.name === 'AbortError' || String(err?.message || '').includes('client_disconnected')) {
      return true;
    }
    http.jsonError(res, err.status || 502, err.message || 'Wiki query failed', err.code || 'wiki_query_failed', 'api_error');
  }
  return true;
}

async function tryHandleProviderRestRoute(context: any = {}) {
  if (await handleModelsRoute(context)) return true;
  if (await handleWikiDocumentsRoute(context)) return true;
  return await handleWikiQueryRoute(context);
}

module.exports = {
  tryHandleProviderRestRoute
};
