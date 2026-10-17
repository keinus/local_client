const {hash,fail,boundedText}=require('./contracts');

function rows(value) {if (!Array.isArray(value)) fail('knowledge_invalid_checklist');return value;}
function text(value,max=1200) {return boundedText(value,max,'checklist').trim();}
function exact(rowsValue,ids) {
  const entries=rows(rowsValue),seen=new Set(entries.map(r=>r?.id));
  if (entries.length!==ids.length || seen.size!==ids.length || ids.some(id=>!seen.has(id)))
    fail('knowledge_invalid_checklist','Return each supplied element or fact ID exactly once.');
}
function validateChecklist(value,primary) {
  exact(value.elements,primary.map(e=>e.id));
  return primary.map(element=>{
    const row=value.elements.find(r=>r.id===element.id);
    const facts=rows(row.facts).map((fact,index)=>{
      const sourceQuote=text(fact.sourceQuote,12000),statement=text(fact.statement,2400);
      if (!statement || !sourceQuote || !element.text.includes(sourceQuote))
        fail('knowledge_invalid_checklist','Every fact needs a statement and an exact contiguous sourceQuote from its element.');
      return {id:'f_'+hash(JSON.stringify([element.id,index,statement,sourceQuote])).slice(0,20),statement,sourceQuote};
    });
    if (element.text.trim() && !facts.length) fail('knowledge_invalid_checklist','Do not omit an element. Include its content or explicitly describe its unresolved content.');
    return {id:element.id,sourceHash:hash(element.text),facts};
  });
}
function validateChecklistReview(value,primary,checklist) {
  exact(value.elements,primary.map(e=>e.id));
  const facts=checklist.flatMap(e=>e.facts);exact(value.facts,facts.map(f=>f.id));
  const checkedFacts=value.facts.map(row=>{
    if (!['supported','changed','uncertain'].includes(row.status)) fail('knowledge_invalid_checklist');
    return {id:row.id,status:row.status,reason:text(row.reason,2400)};
  });
  return primary.map(element=>{
    const entry=checklist.find(r=>r.id===element.id),review=value.elements.find(r=>r.id===element.id);
    if (!['complete','incomplete','uncertain'].includes(review.status)) fail('knowledge_invalid_checklist');
    const missing=rows(review.missing).map(fact=>{
      const sourceQuote=text(fact.sourceQuote,12000),statement=text(fact.statement,2400);
      if (!statement || !sourceQuote || !element.text.includes(sourceQuote)) fail('knowledge_invalid_checklist','Missing content must cite the actual source element.');
      return {sourceQuote,statement};
    });
    const factReviews=entry.facts.map(f=>checkedFacts.find(r=>r.id===f.id));
    const status=missing.length || factReviews.some(r=>r.status==='changed') ? 'incomplete' : factReviews.some(r=>r.status==='uncertain') ? 'uncertain' : review.status;
    return {...entry,review:{status,reason:text(review.reason,2400),missing,facts:factReviews}};
  });
}
async function createSourceChecklist(client,payload) {
  // This contract deliberately has no Wiki, plan, generated prose or evaluation labels.
  const source={primary:payload.primary,context:payload.context || [],imageEvidence:payload.imageEvidence || []};
  const key='checklist:'+hash(JSON.stringify(source));
  let previousChecklist,review;
  for (let revision=0;revision<3;revision++) {
    const analysis={...source,...(previousChecklist ? {previousChecklist,review} : {})};
    if (!client.fits('source_analysis',analysis)) fail('knowledge_request_budget');
    const checklist=await client.request(key+':analysis:'+revision,'source_analysis',analysis,v=>validateChecklist(v,source.primary));
    const verification={...source,checklist};
    if (!client.fits('checklist_review',verification)) fail('knowledge_request_budget');
    const result=await client.request(key+':review:'+revision,'checklist_review',verification,v=>validateChecklistReview(v,source.primary,checklist));
    if (result.every(e=>e.review.status==='complete') || revision===2) return result;
    previousChecklist=checklist;review=result.map(({id,review})=>({id,...review}));
  }
}
function checklistCurrent(elements,coverage) {
  if (!Array.isArray(elements) || !Array.isArray(coverage) || elements.length!==coverage.length) return false;
  const seen=new Set();
  return elements.every(element=>{
    if (!element || seen.has(element.id)) return false;seen.add(element.id);
    const record=coverage.find(r=>r.id===element.id),expected=element.facts?.map(f=>f.id),actual=record?.facts?.map(f=>f.id);
    return Array.isArray(expected) && expected.length>0 && new Set(expected).size===expected.length && Array.isArray(actual) && actual.length===expected.length && new Set(actual).size===actual.length && expected.every(id=>actual.includes(id));
  });
}
module.exports={createSourceChecklist,validateChecklist,validateChecklistReview,checklistCurrent};
