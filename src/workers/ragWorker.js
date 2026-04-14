const { parentPort, workerData } = require('node:worker_threads');
const { getDocHitsResult, getCodeHitsResult } = require('../ragRetrievers');
const { buildContextMessage, injectAfterFirstSystem, selectContextHits } = require('../contextAssembler');
const { createAppError, normalizeError } = require('../errors');

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  const dataRoot = String(payload.dataRoot || '');
  const selectedKbId = String(payload.selectedKbId || 'default');
  const selectedCodeKbId = String(payload.selectedCodeKbId || 'default');
  const queryForRetrieval = String(payload.queryForRetrieval || '');
  const safeDocTopK = Number(payload.safeDocTopK || 8);
  const safeCodeTopK = Number(payload.safeCodeTopK || 8);
  const docStoreMode = String(payload.docStoreMode || 'lancedb_prefer');
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const budgets = payload.budgets && typeof payload.budgets === 'object' ? payload.budgets : {};
  const ragConfig = payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {};
  const upstreamConfig = payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {};

  const docOut = await getDocHitsResult(dataRoot, selectedKbId, queryForRetrieval, safeDocTopK, {
    mode: docStoreMode,
    ragConfig,
    upstreamConfig
  });
  if (!docOut.ok) throw createAppError(docOut.error.code, docOut.error.message, docOut.error.cause);
  const codeOut = await getCodeHitsResult(dataRoot, selectedCodeKbId, queryForRetrieval, safeCodeTopK, {
    ragConfig,
    upstreamConfig
  });
  if (!codeOut.ok) throw createAppError(codeOut.error.code, codeOut.error.message, codeOut.error.cause);
  const selectedHits = selectContextHits({
    docHits: Array.isArray(docOut.value) ? docOut.value : [],
    codeHits: Array.isArray(codeOut.value) ? codeOut.value : [],
    ragConfig
  });
  const contextMessage = buildContextMessage({
    docHits: selectedHits.docHits,
    codeHits: selectedHits.codeHits,
    budgets: {
      contextMaxCharsTotal: Number(budgets.contextMaxCharsTotal || 24000),
      contextDocsMaxChars: Number(budgets.contextDocsMaxChars || 14000),
      contextCodeMaxChars: Number(budgets.contextCodeMaxChars || 10000)
    },
    ragConfig
  });
  const injected = injectAfterFirstSystem(messages, contextMessage);
  parentPort?.postMessage({
    type: 'result',
    result: {
      docHits: selectedHits.docHits,
      codeHits: selectedHits.codeHits,
      messages: injected
    }
  });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'rag_worker_failed') });
});
