const {json,fail}=require('./contracts');
const {validateWikiSizeReceipt,measureWikiSizeConservatively,measureWikiSize}=require('./wikiSizePolicy');

function hasWikiSourceSpanDetails(db) {
  return Boolean(db.prepare("SELECT 1 FROM pragma_table_info('wiki_source_spans') WHERE name='details_json'").get());
}

function hasStoredWikiSizes(db) {
  return hasWikiSourceSpanDetails(db) && Boolean(db.prepare(
    "SELECT 1 FROM wiki_source_spans WHERE doc_id IS NOT NULL AND json_extract(details_json,'$.version')=5 LIMIT 1"
  ).get());
}

function storedWikiSize(db,docId) {
  if (!hasWikiSourceSpanDetails(db)) return null;
  const row=db.prepare("SELECT details_json FROM wiki_source_spans WHERE doc_id=? AND json_extract(details_json,'$.version')=5 ORDER BY rowid DESC LIMIT 1").get(docId);
  const details=json(row?.details_json,{});
  return details.sizePolicy ? {sizePolicy:details.sizePolicy,sizeReceipt:details.sizeReceipt} : null;
}

function storedWikiItem(existing,patch={}) {
  const value:any=patch;
  return {title:value.title ?? existing.title,summary:value.summary ?? existing.summary ?? '',
    tags:value.tags ?? existing.tags ?? json(existing.tags_json,[]),
    body:value.body_markdown ?? value.bodyMarkdown ?? existing.body_markdown};
}

async function measureStoredWikiEdit(db,existing,patch,runtime) {
  const contract=storedWikiSize(db,existing.id);
  if (!contract) return null;
  const item={...storedWikiItem(existing,patch),...contract};
  if (validateWikiSizeReceipt(item).status==='verified') return contract;
  const measurement=await measureWikiSize(item,{runtime:runtime || {},sizePolicy:contract.sizePolicy});
  if (measurement.status!=='verified') fail('knowledge_wiki_size_'+measurement.status);
  return {sizePolicy:measurement.sizePolicy,sizeReceipt:measurement.sizeReceipt};
}

// Called inside the same write transaction as the document mutation. Only the
// trusted store option can supply an asynchronously measured receipt.
function validateStoredWikiEdit(db,existing,item,measured?) {
  const stored=storedWikiSize(db,existing.id);
  if (!stored) return;
  const contract=measured || stored;
  const original=stored.sizePolicy,policy=contract.sizePolicy;
  const firstTokenizer=!original.tokenizer && policy.tokenizer && original.model===policy.model && original.endpointHash===policy.endpointHash &&
    original.version===policy.version && original.maxTokens===policy.maxTokens && original.targetTokens===policy.targetTokens;
  if (!firstTokenizer && JSON.stringify(policy)!==JSON.stringify(original)) fail('knowledge_wiki_size_policy_changed');
  let result=validateWikiSizeReceipt(item,policy,contract.sizeReceipt);
  let sizeReceipt=contract.sizeReceipt;
  if (result.status!=='verified') {
    result=measureWikiSizeConservatively(item,policy);
    sizeReceipt=result.sizeReceipt;
  }
  if (result.status!=='verified') fail('knowledge_wiki_size_'+result.status);
  const rows=db.prepare("SELECT id,details_json FROM wiki_source_spans WHERE doc_id=? AND json_extract(details_json,'$.version')=5").all(existing.id);
  for (const row of rows) db.prepare('UPDATE wiki_source_spans SET details_json=? WHERE id=?')
    .run(JSON.stringify({...json(row.details_json,{}),sizePolicy:policy,sizeReceipt}),row.id);
}

module.exports={hasStoredWikiSizes,storedWikiSize,storedWikiItem,measureStoredWikiEdit,validateStoredWikiEdit};
