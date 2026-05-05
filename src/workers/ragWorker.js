const { parentPort, workerData } = require('node:worker_threads');
const { initWiki, searchWikiDocs } = require('../wikiStore');
const { buildContextMessage, injectAfterFirstSystem, selectContextHits } = require('../contextAssembler');
const { normalizeError } = require('../errors');

function wikiDocToDocHit(row, index) {
  const body = String(row?.body_markdown || row?.body_text || row?.summary || '').trim();
  const path = String(row?.path || '').trim();
  const score = Number(row?.search_score || Math.max(1, 100 - index));
  return {
    source_uri: path ? `wiki:${path}` : 'wiki',
    title: String(row?.title || path || 'Wiki').trim(),
    section_path: path,
    excerpt: String(row?.summary || '').trim(),
    text: body,
    raw_body_text: body,
    retrieval_text: body,
    matched_child_id: path,
    matched_child_text: body,
    matched_child_excerpt: String(row?.summary || body.slice(0, 700)).trim(),
    score,
    rerank_score: score,
    dense_rank: null,
    sparse_rank: index + 1,
    retrieval_rationale: `wiki:${Array.isArray(row?.search_sources) ? row.search_sources.join('+') : 'search'}`,
    source_diversity_group: path || String(row?.id || ''),
    start_line: 1,
    end_line: Math.max(1, body.split(/\r?\n/).length)
  };
}

async function main() {
  const payload = workerData && typeof workerData === 'object' ? workerData : {};
  const dataRoot = String(payload.dataRoot || '');
  const queryForRetrieval = String(payload.queryForRetrieval || '');
  const safeDocTopK = Number(payload.safeDocTopK || 8);
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const budgets = payload.budgets && typeof payload.budgets === 'object' ? payload.budgets : {};
  const ragConfig = payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {};
  const wikiConfig = payload.wikiConfig && typeof payload.wikiConfig === 'object' ? payload.wikiConfig : {};

  initWiki(dataRoot, { wiki: wikiConfig });
  const wikiRows = queryForRetrieval
    ? await searchWikiDocs(dataRoot, {
        query: queryForRetrieval,
        limit: safeDocTopK,
        includeRaw: false,
        includeSystem: false
      }, { wiki: wikiConfig })
    : [];
  const docHits = wikiRows.map(wikiDocToDocHit).filter((hit) => hit.text);
  const selectedHits = selectContextHits({
    docHits,
    ragConfig
  });
  const contextMessage = buildContextMessage({
    docHits: selectedHits.docHits,
    budgets: {
      contextMaxCharsTotal: Number(budgets.contextMaxCharsTotal || 24000),
      contextDocsMaxChars: Number(budgets.contextDocsMaxChars || 14000)
    },
    ragConfig
  });
  const injected = injectAfterFirstSystem(messages, contextMessage);
  parentPort?.postMessage({
    type: 'result',
    result: {
      docHits: selectedHits.docHits,
      messages: injected
    }
  });
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', error: normalizeError(err, 'rag_worker_failed') });
});
