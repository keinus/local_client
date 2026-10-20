const {hash,fail,boundedText,checkAbort,managedImages,LIMITS} = require('./contracts');
const {documentElements,KINDS,PROTECTED,renderElement,elementSpans,splitOffsets} = require('./documentElements');
const {ordinalRanges} = require('./sourceRanges');
const {createCompositionClient} = require('./compositionClient');
const {createSourceChecklist,checklistCurrent} = require('./sourceChecklist');

function list(value) {if (!Array.isArray(value)) fail('knowledge_invalid_composition_json');return value;}
function short(value,max=1200) {return boundedText(value,max,'composition_field').trim();}
function reviewReason(value) {
  if (typeof value!=='string') fail('knowledge_invalid_audit_reason');
  const text=value.trim();if (Buffer.byteLength(text)<=1200) return text;
  let prefix='',bytes=0;
  for (const character of text) {const next=Buffer.byteLength(character);if (bytes+next>1100) break;prefix+=character;bytes+=next;}
  // Explanatory UI text is not original evidence. Keep the judgement and exact
  // quotes even when the model's explanation is verbose; rawValue stays cached.
  return prefix+'… (검수 설명 표시 한도)';
}
function exactIds(rows,ids) {
  const expected=new Set(ids),seen=new Set();
  for (const row of list(rows)) {
    if (!row || typeof row!=='object' || !expected.has(row.id) || seen.has(row.id)) fail('knowledge_invalid_audit_ids','Copy each supplied ID exactly once. Do not invent, shorten or duplicate IDs.');
    seen.add(row.id);
  }
  if (seen.size!==expected.size) fail('knowledge_invalid_audit_ids','Return exactly one result for EACH supplied ID.');
}
function sourcePayload(body,e) {
  return {id:e.id,kind:e.kind,parentId:e.parentId,groupId:e.groupId,part:e.part,parts:e.parts,protected:e.protected,
    page:e.page,relations:e.relations,...(e.layout ? {layout:e.layout} : {}),text:body.slice(e.startUtf16,e.endUtf16)};
}
function wikiUnits(body) {
  return splitOffsets(body,0,body.length,1800).map((span,i) => ({id:'w'+i,...span,text:body.slice(span.startUtf16,span.endUtf16)}));
}
function validateAudit(value,primary,context,units,checklist?) {
  exactIds(value.coverage,primary.map((e) => e.id));exactIds(value.support,units.map((e) => e.id));
  if (checklist) {
    exactIds(checklist,primary.map(e=>e.id));
    value={...value,coverage:value.coverage.map(row=>{
      const entry=checklist.find(e=>e.id===row.id);
      exactIds(row.facts,entry.facts.map(f=>f.id));
      return {...row,facts:row.facts.map(fact=>{
        const original=entry.facts.find(f=>f.id===fact.id);
        return {...fact,sourceQuote:original.sourceQuote,statement:original.statement};
      })};
    })};
  }
  const wiki=units.map((e) => e.text).join('');
  const unitsById=new Map<string,any>(units.map((unit) => [unit.id,unit]));
  const allowed=new Set([...primary,...context].map((e) => e.id));
  return {coverage:value.coverage.map((row) => {
    if (!['covered','partial','changed','uncertain'].includes(row.status)) fail('knowledge_invalid_audit_status');
    const source=primary.find((e) => e.id===row.id).text;
    const facts=list(row.facts).map((fact) => {
      if (!fact || typeof fact!=='object') fail('knowledge_invalid_audit_facts');
      if (!['covered','partial','changed','uncertain'].includes(fact.status)) fail('knowledge_invalid_audit_status');
      const sourceQuote=short(fact.sourceQuote,12000);
      let wikiQuote=short(fact.wikiQuote ?? '',12000),wikiEvidence;
      if (fact.wikiUnitIds!==undefined) {
        const ids=list(fact.wikiUnitIds);
        if (new Set(ids).size!==ids.length || ids.some((id) => !unitsById.has(id))) fail('knowledge_invalid_audit_quote','For '+row.id+', select only the supplied wikiUnits IDs, without duplicates.');
        wikiEvidence=ids.map((id) => {const unit=unitsById.get(id);return {id,startUtf16:unit.startUtf16,endUtf16:unit.endUtf16};});
        wikiQuote=ids.length ? unitsById.get(ids[0]).text : '';
      }
      if (!sourceQuote || !source.includes(sourceQuote)) fail('knowledge_invalid_audit_quote','For '+row.id+', sourceQuote must be an exact, contiguous, nonempty substring of that source element. Do not paraphrase or join excerpts with ellipses.');
      if (wikiQuote && !wiki.includes(wikiQuote) || ['covered','changed'].includes(fact.status) && !wikiQuote) fail('knowledge_invalid_audit_quote','For '+row.id+', covered and changed facts need actual Wiki evidence. Set wikiUnitIds to the IDs containing the matching OR contradictory Wiki text. If the fact is entirely missing, use partial. Legacy wikiQuote values must be exact contiguous substrings without ellipses.');
      return {...(fact.id ? {id:fact.id,statement:fact.statement} : {}),sourceQuote,wikiQuote,...(wikiEvidence ? {wikiEvidence} : {}),status:fact.status,reason:reviewReason(fact.reason)};
    });
    const factStatus=['changed','partial','uncertain'].find((status) => facts.some((fact) => fact.status===status)) || 'covered';
    if (source.trim() && !facts.length || row.status!==factStatus) fail('knowledge_invalid_audit_facts','For '+row.id+', element status must follow the fact results: changed if any changed, otherwise partial if any partial, otherwise uncertain if any uncertain, otherwise covered. Include every missing or altered detail as a fact.');
    const quote=short(row.wikiQuote ?? '',12000) || facts.find((fact) => fact.wikiQuote)?.wikiQuote || '';
    if (quote && !wiki.includes(quote)) fail('knowledge_invalid_audit_quote','For '+row.id+', coverage wikiQuote must be one exact contiguous substring of the supplied Wiki. Do not join excerpts with ellipses. Put separate excerpts in separate facts.');
    if (row.status==='covered' && !quote && source.trim()) fail('knowledge_invalid_audit_quote');
    const evidenceAnchor=!row.wikiQuote && facts.find((fact) => fact.wikiQuote)?.wikiEvidence?.[0];
    const start=evidenceAnchor ? evidenceAnchor.startUtf16 : quote ? wiki.indexOf(quote) : -1;
    return {id:row.id,status:row.status,wikiQuote:quote,reason:reviewReason(row.reason),facts,...(start>=0 ? {wikiStart:start,wikiEnd:start+quote.length} : {})};
  }),support:value.support.map((row) => {
    if (!['supported','unsupported','uncertain'].includes(row.status)) fail('knowledge_invalid_audit_status');
    const ids=list(row.sourceIds);
    if (ids.some((id) => !allowed.has(id)) || (row.status==='supported' && !ids.length)) fail('knowledge_invalid_audit_source');
    return {id:row.id,status:row.status,sourceIds:ids,reason:reviewReason(row.reason)};
  })};
}
function invalidReview(error) {return /^knowledge_(invalid_|input_limit|review_|element_)/.test(error.code || '');}
function reviewFailureReason(error) {
  return ({
    knowledge_invalid_audit_quote:'모델이 제시한 근거 인용이 실제 원문 또는 Wiki 문자열과 일치하지 않아 검수를 완료하지 못했습니다.',
    knowledge_invalid_audit_ids:'모델이 원문 요소별 검수 결과를 빠뜨리거나 잘못된 ID를 반환했습니다.',
    knowledge_invalid_audit_facts:'모델의 세부 사실 판정과 전체 판정이 일치하지 않아 검수를 완료하지 못했습니다.',
    knowledge_invalid_composition_json:'모델의 검수 응답이 올바른 JSON 형식이 아닙니다.'
  })[error.code] || '검수 응답을 확인할 수 없습니다.';
}
function incompleteReview(error) {
  return invalidReview(error) || ['knowledge_request_budget','knowledge_composition_output_limit'].includes(error.code);
}
function qualitySummary(items,extractionIssues=[]) {
  const statuses={covered:0,partial:0,changed:0,uncertain:0,unreviewed:0,excluded:0};
  let unsupported=0,checklistIssues=0,editorialIssues=0;
  for (const item of items) {
    if (item.included===false) {statuses.excluded+=(item.primaryElementIds || []).length;continue;}
    const report=item.qualityReport;
    const current=report?.version===3 && report?.reviewProtocol===2 && report?.bodyHash===hash(item.body) && report?.metadataHash===hash(JSON.stringify([item.title,item.summary,item.tags])) &&
      report?.coverage?.length===item.primaryElementIds.length && new Set(report.coverage.map((r) => r.id)).size===item.primaryElementIds.length && report.coverage.every((r) => item.primaryElementIds.includes(r.id));
    if (!current) {statuses.unreviewed+=(item.primaryElementIds || []).length;continue;}
    for (const row of report.coverage || []) statuses[row.status]=(statuses[row.status] || 0)+1;
    unsupported+=(report.support || []).filter((r) => r.status!=='supported').length;
    checklistIssues+=(report.sourceChecklist || []).filter(e=>e.review?.status!=='complete').length;
    if (!checklistCurrent(report.sourceChecklist,report.coverage)) checklistIssues++;
    if (report.editorial?.status!=='clear') editorialIssues++;
  }
  return {version:3,scope:'semantic',statuses,unsupported,checklistIssues,editorialIssues,extractionIssues,
    status:statuses.unreviewed ? 'unreviewed' : checklistIssues || editorialIssues || statuses.partial || statuses.changed || statuses.uncertain || unsupported || extractionIssues.length || items.filter(i=>i.included!==false).some((i) => i.qualityReport?.independence?.issues?.length || i.qualityReport?.metadataStatus!=='supported') ? 'needs_review' : 'reviewed'};
}

async function reviewEditorial(client,body,metadata) {
  const units=wikiUnits(body),issues=[];let uncertain=false,windows=0;
  async function visit(part) {
    const payload={metadata,wikiUnits:part.map(({id,text})=>({id,text})),partialWindow:part.length!==units.length};
    if (!client.fits('editorial',payload)) {
      if (part.length>1) {const mid=Math.ceil(part.length/2);await visit(part.slice(0,mid));await visit(part.slice(mid));return;}
      uncertain=true;issues.push({field:'body',quote:'',reason:'편집 품질 검사 입력 제한'});return;
    }
    windows++;
    try {
      const report=await client.request('editorial:'+hash(JSON.stringify(payload)),'editorial',payload,v=>{
        if (!['clear','issues','uncertain'].includes(v.status)) fail('knowledge_invalid_editorial');
        const found=list(v.issues).map(issue=>{
          if (!['title','summary','body'].includes(issue.field)) fail('knowledge_invalid_editorial');
          const unit=part.find(u=>u.id===issue.unitId),reason=reviewReason(issue.reason);
          if (!reason || (issue.field==='body' ? !unit : issue.unitId!=='')) fail('knowledge_invalid_editorial');
          return {field:issue.field,unitId:issue.unitId,reason,quote:issue.field==='body' ? unit.text : metadata[issue.field],...(unit ? {startUtf16:unit.startUtf16,endUtf16:unit.endUtf16} : {})};
        });
        if (v.status==='clear' && found.length || v.status==='issues' && !found.length) fail('knowledge_invalid_editorial');
        return {status:v.status,issues:found};
      });
      uncertain ||= report.status==='uncertain';issues.push(...report.issues);
    } catch (error) {if (!incompleteReview(error)) throw error;uncertain=true;issues.push({field:'body',quote:'',reason:'편집 품질 검사 응답 미완료'});}
  }
  await visit(units);
  if (uncertain && !issues.length) issues.push({field:'body',quote:'',reason:'편집 품질 판단 불가'});
  return {status:uncertain ? 'uncertain' : issues.length ? 'issues' : 'clear',issues,windowed:windows>1};
}

async function composeWikisV3(options) {
  const {body,ir,title='',maxChars=40000,signal,checkpoint,onActivity,imageMode='auto'}=options;
  const extraction=options.extraction || {};
  const index=documentElements(body,ir,extraction,Math.min(1600,Math.max(128,Math.floor((maxChars-300)/2))));
  const elements=index.elements,byId=new Map<string,any>(elements.map((e) => [e.id,e]));
  const client=await createCompositionClient(options);
  if (options.budget?.contextLimit) options.budget.contextLimit=client.contextTokens;
  const warnings=[],extractionIssues=[...(extraction.warnings || []),...(extraction.unresolved || []).map((r) => r.reason || '읽지 못한 이미지')];
  const sourceImages=managedImages(body);
  let imageAnalysis=[];
  if (sourceImages.length && imageMode==='auto' && options.analyzeSelectedImages) for (const image of sourceImages) {
    try {imageAnalysis.push(...await options.analyzeSelectedImages([image.occurrenceId]));}
    catch (error) {
      checkAbort(signal);
      if (!/^knowledge_image_/.test(error.code || '')) throw error;
      extractionIssues.push('이미지 내용 미검수: '+error.code);
    }
  }
  const imagesByElement=new Map(elements.map((e) => [e.id,sourceImages.filter((image) => image.startUtf16>=e.startUtf16 && image.endUtf16<=e.endUtf16).map((i) => i.occurrenceId)]));
  const imageEvidence=(rows) => {
    const ids=new Set(rows.flatMap((e) => imagesByElement.get(e.id) || []));
    return imageAnalysis.filter((r) => ids.has(r.occurrenceId)).map((r) => ({occurrenceId:r.occurrenceId,result:r.result,review:r.review}));
  };
  for (const image of sourceImages) if (!imageAnalysis.some((r) => r.occurrenceId===image.occurrenceId)) extractionIssues.push('이미지 내용 미검수: '+image.occurrenceId);
  for (const record of imageAnalysis) if (record.review?.status!=='complete') extractionIssues.push(...(record.review?.issues?.length ? record.review.issues.map((issue) => record.occurrenceId+': '+issue) : ['이미지 판독 대조 미완료: '+record.occurrenceId]));
  async function batches(rows,stage,payload,run) {
    const output=[];
    async function visit(part) {
      checkAbort(signal);
      if (!client.fits(stage,payload(part))) {
        if (part.length===1) fail('knowledge_element_budget');
        const mid=Math.ceil(part.length/2);await visit(part.slice(0,mid));await visit(part.slice(mid));return;
      }
      try {output.push(...await run(part));}
      catch (error) {
        if (!['knowledge_request_budget','knowledge_composition_output_limit'].includes(error.code) || part.length===1) throw error;
        const mid=Math.ceil(part.length/2);await visit(part.slice(0,mid));await visit(part.slice(mid));
      }
    }
    // Bound output cardinality too: a list of 1000 IDs may fit input but not output.
    const batchSize=stage==='structure' ? 100 : 20;
    for (let start=0;start<rows.length;start+=batchSize) await visit(rows.slice(start,start+batchSize));
    return output;
  }
  const questions=[];
  const imageHints=(rows) => imageEvidence(rows).map((r) => ({occurrenceId:r.occurrenceId,description:r.result.description,review:r.review?.status || 'uncertain'}));
  const structurePayload=(rows) => ({title,elements:rows.map((e) => sourcePayload(body,e)),imageHints:imageHints(rows),
    ancestors:[...new Set<string>(rows.map((e) => e.parentId).filter(Boolean))].map((id) => sourcePayload(body,byId.get(id))),
    previous:elements.slice(Math.max(0,rows[0].ordinal-2),rows[0].ordinal).map((e) => ({id:e.id,kind:e.kind,parentId:e.parentId,text:body.slice(e.startUtf16,e.endUtf16)}))});
  await batches(elements,'structure',structurePayload,async (rows) => {
    const payload=structurePayload(rows),allowed=new Set([...rows,...payload.ancestors,...elements.slice(Math.max(0,rows[0].ordinal-2),rows[0].ordinal)].map((e) => e.id));
    const result=await client.request('structure:'+rows[0].id+':'+rows.at(-1).id,'structure',payload,(value) => {
      exactIds(value.elements,rows.map((e) => e.id));
      return {elements:value.elements.map((r) => {
        if (!KINDS.includes(r.kind) || r.parentId && (!allowed.has(r.parentId) || byId.get(r.parentId).ordinal>=byId.get(r.id).ordinal) || list(r.relatedIds).some((id) => !allowed.has(id))) fail('knowledge_invalid_structure');
        return {id:r.id,kind:r.kind,parentId:r.parentId || null,relatedIds:r.relatedIds,uncertain:!!r.uncertain};
      }),questions:list(value.questions).slice(0,5).map((q) => {
        if (!list(q.sourceIds).length || q.sourceIds.some((id) => !allowed.has(id))) fail('knowledge_invalid_question');
        return {question:short(q.question),expectedAnswer:short(q.expectedAnswer,2400),sourceIds:q.sourceIds};
      })};
    });
    for (const [readingOffset,label] of result.elements.entries()) {
      const e:any=byId.get(label.id);e.inferred={kind:label.kind,parentId:label.parentId,uncertain:label.uncertain};
      e.readingOrder=rows[0].ordinal+readingOffset;
      // Syntax determines protected byte insertion; a model cannot unprotect data.
      if (['paragraph','unknown'].includes(e.kind)) e.kind=label.kind;
      if (PROTECTED.has(e.kind)) e.protected=true;
      for (const targetId of label.relatedIds) if (targetId!==e.id) e.relations.push({type:'related',targetId});
      if (!e.parentId && label.parentId!==e.id) e.parentId=label.parentId;
    }
    questions.push(...result.questions);return [];
  });
  // Re-read only ambiguous elements with their neighboring source, never the
  // growing conversation or the complete document. Ambiguity remains visible.
  for (const e of elements.filter((row) => row.inferred?.uncertain || row.kind==='unknown')) {
    const neighbors=elements.slice(Math.max(0,e.ordinal-6),e.ordinal+7).filter((row) => row.id!==e.id);
    const payload={...structurePayload([e]),previous:neighbors.map((row) => sourcePayload(body,row))};
    while (payload.previous.length && !client.fits('structure',payload)) payload.previous.pop();
    const allowed=new Set([e,...payload.previous,...payload.ancestors].map((row) => row.id));
    try {
      const label=await client.request('refine-structure:'+e.id,'structure',payload,(v) => {
        exactIds(v.elements,[e.id]);const label=v.elements[0];
        if (!KINDS.includes(label.kind) || label.parentId && (!allowed.has(label.parentId) || byId.get(label.parentId).ordinal>=e.ordinal) || list(label.relatedIds).some((id) => !allowed.has(id))) fail('knowledge_invalid_structure');
        return label;
      });
      e.inferred={kind:label.kind,parentId:label.parentId || null,uncertain:!!label.uncertain};
      if (['paragraph','unknown'].includes(e.sourceKind)) e.kind=label.kind;
      if (PROTECTED.has(e.kind)) e.protected=true;
      if (!e.sourceParentId) e.parentId=label.parentId || null;
      e.relations=e.relations.filter((r) => r.type!=='related');
      for (const targetId of label.relatedIds) if (targetId!==e.id) e.relations.push({type:'related',targetId});
    } catch (error) {if (!incompleteReview(error)) throw error;}
  }
  const uncertainStructure=elements.filter((e) => e.inferred?.uncertain || e.kind==='unknown').length;
  if (uncertainStructure) extractionIssues.push(uncertainStructure+'개 원문 요소의 구조 분류를 확인해야 합니다.');
  function contextFor(rows,additional=[]) {
    const own=new Set(rows.map((e) => e.id)),ids=new Set(additional);
    for (const e of rows) {if (e.parentId) ids.add(e.parentId);for (const r of e.relations) ids.add(r.targetId);}
    const firstTitle=elements.find((e) => e.kind==='title');if (firstTitle) ids.add(firstTitle.id);
    return [...ids].filter((id) => !own.has(id) && byId.has(id)).map((id) => byId.get(id));
  }
  const checklistPayload=(rows) => ({primary:rows.map(e=>sourcePayload(body,e)),context:contextFor(rows).map(e=>sourcePayload(body,e)),imageEvidence:imageEvidence(rows)});
  const sourceChecklist=await batches(elements,'source_analysis',checklistPayload,async rows=>{
    try {return await createSourceChecklist(client,checklistPayload(rows));}
    catch (error) {
      if (!invalidReview(error)) throw error;
      return rows.map(e=>({id:e.id,sourceHash:hash(body.slice(e.startUtf16,e.endUtf16)),facts:[],review:{status:'uncertain',reason:'원문 검사 목록 작성 또는 대조 미완료',missing:[],facts:[]}}));
    }
  });
  const checklistById=new Map<string,any>(sourceChecklist.map(e=>[e.id,e]));
  const requirements=(rows) => rows.map(e=>{const entry=checklistById.get(e.id);return {id:e.id,facts:entry.facts};});
  const planPayload=(rows) => ({title,primary:rows.map((e) => sourcePayload(body,e)),context:contextFor(rows).map((e) => sourcePayload(body,e)),imageHints:imageHints(rows),
    catalog:elements.filter((e) => ['title','heading','footnote','caption','reference'].includes(e.kind) && Math.abs(e.ordinal-rows[0].ordinal)<60).map((e) => ({id:e.id,kind:e.kind,label:body.slice(e.startUtf16,Math.min(e.endUtf16,e.startUtf16+160))})),maxWikiChars:maxChars});
  const searchable=elements.map((e) => ({element:e,text:body.slice(e.startUtf16,e.endUtf16).toLocaleLowerCase()}));
  const planned=await batches([...elements].sort((a,b) => a.readingOrder-b.readingOrder),'plan',planPayload,async (rows) => {
    const payload={...planPayload(rows),remainingLookups:3},allowed=new Set([...rows,...contextFor(rows)].map((e) => e.id));
    let result;
    for (let lookup=0;lookup<4;lookup++) {
      result=await client.request('plan:'+rows[0].id+':'+rows.at(-1).id+':'+lookup,'plan',payload,(value) => {
      if (value.searchQueries?.length && lookup<3) {
        if (list(value.searchQueries).length>3) fail('knowledge_invalid_source_lookup');
        return {searchQueries:value.searchQueries.map((q) => short(q,240)).filter(Boolean)};
      }
      if (value.readIds?.length && lookup<3) {
        if (list(value.readIds).length>4 || value.readIds.some((id) => !payload.catalog.some((e) => e.id===id))) fail('knowledge_invalid_source_lookup');
        return {readIds:value.readIds};
      }
      const pages=list(value.pages);if (!pages.length) fail('knowledge_invalid_composition_plan');
      exactIds(pages.flatMap((p) => list(p.primaryIds).map((id) => ({id}))),rows.map((e) => e.id));
      return pages.map((p) => {
        if (!p.primaryIds.length || list(p.contextIds).some((id) => !allowed.has(id))) fail('knowledge_invalid_composition_plan');
        const pageTitle=short(p.title,600);if (!pageTitle) fail('knowledge_invalid_composition_plan');
        return {title:pageTitle,purpose:short(p.purpose,2400),headings:list(p.headings).map((h) => short(h,600)),primaryIds:p.primaryIds,contextIds:p.contextIds};
      });
      });
      if (!result.readIds && !result.searchQueries) break;
      if (result.searchQueries) {
        const terms=result.searchQueries.join(' ').toLocaleLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean).slice(0,16);
        const matches=searchable.map((row) => ({...row,score:terms.filter((term) => row.text.includes(term)).length}))
          .filter((row) => row.score && !allowed.has(row.element.id)).sort((a,b) => b.score-a.score).slice(0,8);
        for (const row of matches) if (!payload.catalog.some((e) => e.id===row.element.id)) {
          const at=Math.max(0,Math.min(...terms.map((term) => row.text.indexOf(term)).filter((n) => n>=0))-60);
          payload.catalog.push({id:row.element.id,kind:row.element.kind,label:body.slice(row.element.startUtf16+at,Math.min(row.element.endUtf16,row.element.startUtf16+at+240))});
        }
      }
      for (const id of result.readIds || []) if (!allowed.has(id)) {payload.context.push(sourcePayload(body,byId.get(id)));allowed.add(id);}
      payload.remainingLookups=2-lookup;
      if (!client.fits('plan',payload)) fail('knowledge_request_budget');
    }
    return result;
  });
  const plans=[];
  for (const plan of planned) {
    const prev=plans.at(-1);
    if (prev && prev.primaryIds.length+plan.primaryIds.length<=100) {
      const compact=(p) => ({title:p.title,purpose:p.purpose,headings:p.headings.slice(0,8),elementCount:p.primaryIds.length});
      const payload={left:compact(prev),right:compact(plan),evidence:[...prev.primaryIds.slice(-2),...plan.primaryIds.slice(0,2)].map((id) => sourcePayload(body,byId.get(id)))};
      if (client.fits('boundary',payload)) {
        let decision;
        try {decision=await client.request('boundary:'+hash(JSON.stringify(payload)),'boundary',payload,(v) => {
          if (typeof v.merge!=='boolean') fail('knowledge_invalid_boundary');return {merge:v.merge,reason:short(v.reason)};
        });} catch (error) {if (!incompleteReview(error)) throw error;warnings.push('인접 Wiki 경계 검토 미완료');}
        if (decision?.merge) {prev.primaryIds.push(...plan.primaryIds);prev.contextIds=[...new Set([...prev.contextIds,...plan.contextIds])];prev.headings=[...new Set([...prev.headings,...plan.headings])];continue;}
      }
    }
    plans.push(plan);
  }
  exactIds(plans.flatMap((p) => p.primaryIds.map((id) => ({id}))),elements.map((e) => e.id));
  const items=[];
  function materialize(text,rows) {
    text=short(text,LIMITS.textBytes);
    for (const e of rows.filter((e) => e.protected)) {
      const token='{{source:'+e.id+'}}';
      if (text.split(token).length!==2) fail('knowledge_invalid_source_placeholder','Insert '+token+' exactly once.');
    }
    text=text.replace(/\{\{source:([^}]+)\}\}/g,(_,id) => {
      const e=rows.find((e) => e.id===id);
      if (!e || !e.protected) {
        const tokens=rows.filter((row) => row.protected).map((row) => '{{source:'+row.id+'}}');
        fail('knowledge_invalid_source_placeholder','Do not use {{source:'+id+'}}. '+(tokens.length ? 'Only these insertion tokens are allowed: '+tokens.join(', ')+'.' : 'No source insertion token is permitted for this section. Remove ALL {{source:...}} tokens and write ordinary prose.'));
      }
      return renderElement(body,e);
    });
    const allowed=new Set(sourceImages.map((i) => i.blobId));
    if (managedImages(text).some((i) => !allowed.has(i.blobId))) fail('knowledge_unknown_draft_asset');
    if (!text) fail('knowledge_invalid_composition_json');return text;
  }
  async function inspect(text,rows,context,key) {
    const units=wikiUnits(text);
    const payload={primary:rows.map((e) => sourcePayload(body,e)),context:context.map((e) => sourcePayload(body,e)),checklist:requirements(rows),wikiUnits:units.map(({id,text}) => ({id,text})),imageEvidence:imageEvidence(rows)};
    if (!client.fits('audit',payload)) fail('knowledge_request_budget');
    try {
      if (payload.checklist.some(e=>!e.facts.length)) fail('knowledge_invalid_checklist');
      return await client.request(key,'audit',payload,(v) => validateAudit(v,payload.primary,payload.context,units,payload.checklist));
    }
    catch (error) {
      if (!invalidReview(error)) throw error;
      return {coverage:rows.map((e) => ({id:e.id,status:'uncertain',wikiQuote:'',reason:reviewFailureReason(error),facts:checklistById.get(e.id).facts.map(f=>({...f,wikiQuote:'',status:'uncertain',reason:reviewFailureReason(error)}))})),
        support:units.map((u) => ({id:u.id,status:'uncertain',sourceIds:[],reason:reviewFailureReason(error)}))};
    }
  }
  async function independent(text,rows,key,contextIds=[]) {
    const own=new Set(rows.map((e) => e.id)),available=new Set([...own,...contextIds]);
    const selected=questions.filter((q) => q.sourceIds.some((id) => own.has(id)) && q.sourceIds.every((id) => available.has(id))).slice(0,5).map((q,i) => ({id:'q'+i,...q}));
    const results=[],issues=[];
    const windows=[];let pending='';
    const query=selected.map(({id,question}) => ({id,question}));
    for (const span of splitOffsets(text,0,text.length,Math.min(4000,Math.max(400,Math.floor(client.contextTokens/8))))) {
      const next=text.slice(span.startUtf16,span.endUtf16);
      if (pending && !client.fits('independent',{wiki:pending+next,questions:query,partialWindow:true})) {windows.push(pending);pending='';}
      pending+=next;
    }
    if (pending) windows.push(pending);
    for (let w=0;w<windows.length;w++) {
      const payload={wiki:windows[w],questions:selected.map(({id,question}) => ({id,question})),partialWindow:windows.length>1};
      try {
        const checked=await client.request(key+':independent:'+w,'independent',payload,(v) => {
          exactIds(v.answers,selected.map((q) => q.id));
          return {answers:v.answers.map((a) => {
            const wikiQuote=short(a.wikiQuote,4000);if (wikiQuote && !windows[w].includes(wikiQuote)) fail('knowledge_invalid_audit_quote','For answer '+a.id+', wikiQuote must be one exact contiguous substring of the supplied Wiki. Copy the evidence without ellipses, added punctuation or paraphrasing.');
            return {id:a.id,answer:short(a.answer,2400),wikiQuote};
          }),issues:list(v.issues).map((issue) => ({quote:short(issue.quote,2000),reason:reviewReason(issue.reason)}))};
        });results.push(...checked.answers.filter((a) => a.wikiQuote));issues.push(...checked.issues);
      } catch (error) {if (!incompleteReview(error)) throw error;issues.push({quote:'',reason:'독립성 검사 미완료'});}
    }
    if (selected.length) {
      const payload={questions:selected,source:[...new Set<string>(selected.flatMap((q) => q.sourceIds))].map((id) => sourcePayload(body,byId.get(id))),answers:selected.flatMap((q) => results.filter((r) => r.id===q.id).slice(0,2))};
      try {
        const checked=await client.request(key+':answers','answers',payload,(v) => {
          exactIds(v.results,selected.map((q) => q.id));
          return v.results.map((r) => {if (!['answered','missing','changed','uncertain'].includes(r.status)) fail('knowledge_invalid_audit_status');return {id:r.id,status:r.status,reason:reviewReason(r.reason)};});
        });
        issues.push(...checked.filter((r) => r.status!=='answered').map((r) => ({quote:'',reason:r.reason,question:selected.find((q) => q.id===r.id)?.question})));
      } catch (error) {if (!incompleteReview(error)) throw error;issues.push({quote:'',reason:'질문 답변 대조 미완료'});}
    }
    return {questions:selected.length,questionSet:selected,issues,windowed:windows.length>1};
  }
  for (let pi=0;pi<plans.length;pi++) {
    const plan=plans[pi],rows=plan.primaryIds.map((id) => byId.get(id)).sort((a,b) => a.readingOrder-b.readingOrder);
    const positions=new Map(rows.map((e,index) => [e.id,index+1]));
    // Compute the assignment from the actual batch, including adaptive retries.
    // Positions refer to the merged topic, not source pages or final size splits.
    const payloadFor=(part) => ({title,wiki:{title:plan.title,purpose:plan.purpose,referenceHeadings:plan.headings},
      writingScope:{primaryIds:part.map((e) => e.id),firstElement:positions.get(part[0].id),lastElement:positions.get(part.at(-1).id),
        totalElements:rows.length,startsTopic:part[0].id===rows[0].id,endsTopic:part.at(-1).id===rows.at(-1).id},
      primary:part.map((e) => sourcePayload(body,e)),context:contextFor(part,plan.contextIds).map((e) => sourcePayload(body,e)),
      checklist:requirements(part),
      sourceInsertions:part.filter((e) => e.protected).map((e) => ({elementId:e.id,token:'{{source:'+e.id+'}}'})),
      imageEvidence:imageEvidence(part),maxBodyChars:Math.min(maxChars-500,6000)});
    const sections=await batches(rows,'write',(part) => ({...payloadFor(part),reviewReserve:part.map((e) => body.slice(e.startUtf16,e.endUtf16)).join('').repeat(2)}),async (part) => {
      const payload=payloadFor(part),key='write:'+hash(JSON.stringify(payload));
      let text=await client.request(key,'write',payload,(v) => materialize(v.body,part));
      if (text.length>Math.min(maxChars-500,12000)) fail('knowledge_composition_output_limit');
      const context=contextFor(part,plan.contextIds);
      let report=await inspect(text,part,context,key+':audit');
      for (let attempt=0;attempt<2 && (report.coverage.some((r) => ['partial','changed'].includes(r.status)) || report.support.some((r) => r.status==='unsupported'));attempt++) {
        const findings={coverage:report.coverage.filter((r) => r.status!=='covered').map((r) => ({id:r.id,status:r.status,reason:r.reason,facts:(r.facts || []).filter((f) => f.status!=='covered').map(({wikiQuote,...fact}) => fact)})),support:report.support.filter((r) => r.status!=='supported')};
        const repairPayload={...payload,previousBody:text,findings};
        if (!client.fits('repair',repairPayload)) break;
        try {
          const next=await client.request(key+':repair:'+attempt,'repair',repairPayload,(v) => materialize(v.body,part));
          if (next.length>Math.min(maxChars-500,12000)) fail('knowledge_composition_output_limit');
          const reviewed=await inspect(next,part,context,key+':recheck:'+attempt);
          text=next;report=reviewed;
        } catch (error) {if (!invalidReview(error) && !['knowledge_request_budget','knowledge_composition_output_limit'].includes(error.code)) throw error;break;}
      }
      return [{body:text,primaryIds:part.map((e) => e.id),contextIds:context.map((e) => e.id),report}];
    });
    let pending=[];
    async function finish() {
      if (!pending.length) return;
      const text=pending.map((s) => s.body).join('\n\n'),primaryIds=pending.flatMap((s) => s.primaryIds),contextIds=[...new Set(pending.flatMap((s) => s.contextIds))].filter((id) => !primaryIds.includes(id));
      const selected=primaryIds.map((id) => byId.get(id));
      let metadata={title:plan.title+(sections.length!==pending.length ? ' · '+(items.length+1) : ''),summary:plan.purpose,tags:[]};
      let metadataStatus='uncertain';
      const metadataPayload={wiki:text};
      if (client.fits('metadata',metadataPayload)) {
        try {metadata=await client.request('metadata:'+hash(text),'metadata',metadataPayload,(v) => {
          const pageTitle=short(v.title,600);if (!pageTitle) fail('knowledge_invalid_metadata');
          return {title:pageTitle,summary:short(v.summary,2400),tags:list(v.tags).slice(0,20).map((tag) => short(tag,160))};
        });}
        catch (error) {if (!incompleteReview(error)) throw error;warnings.push('문서 정보 자동 작성 미완료');}
      }
      const metadataAudit={metadata,wiki:text};
      if (client.fits('metadata_audit',metadataAudit)) {
        try {metadataStatus=await client.request('metadata-audit:'+hash(JSON.stringify(metadataAudit)),'metadata_audit',metadataAudit,(v) => {
          if (!['supported','unsupported','uncertain'].includes(v.status)) fail('knowledge_invalid_audit_status');return v.status;
        });} catch (error) {if (!incompleteReview(error)) throw error;}
      }
      const independence=await independent(text,selected,'wiki:'+hash(text),contextIds);
      const editorial=await reviewEditorial(client,text,metadata);
      const definitions=new Set([...text.matchAll(/^\s*\[\^([^\]]+)\]:/gm)].map((m) => m[1]));
      const missingNotes=[...new Set([...text.matchAll(/\[\^([^\]]+)\](?!:)/g)].map((m) => m[1]).filter((id) => !definitions.has(id)))];
      for (const note of missingNotes) independence.issues.push({quote:'[^'+note+']',reason:'연결된 각주 설명이 없습니다.'});
      const coverage=[],support=[];let offset=0;
      for (const section of pending) {
        coverage.push(...section.report.coverage.map((r) => ({
          ...r,...(r.wikiStart!=null ? {wikiStart:r.wikiStart+offset,wikiEnd:r.wikiEnd+offset} : {}),
          ...(r.facts ? {facts:r.facts.map((fact) => ({
            ...fact,...(fact.wikiEvidence ? {wikiEvidence:fact.wikiEvidence.map((e) => ({
              id:offset+':'+e.id,startUtf16:e.startUtf16+offset,endUtf16:e.endUtf16+offset
            }))} : {})
          }))} : {})
        })));
        support.push(...section.report.support.map((r) => ({...r,id:offset+':'+r.id})));
        offset+=section.body.length+2;
      }
      // An uninspected image cannot receive a semantic pass from a text-only audit.
      for (const row of coverage) {
        const e:any=byId.get(row.id);
        if (managedImages(body.slice(e.startUtf16,e.endUtf16)).length && (!imageEvidence([e]).length || imageEvidence([e]).some((r) => r.review?.status!=='complete' || r.result.uncertainties?.length))) {row.status='uncertain';row.reason='이미지 내용 미검수 또는 판독 불확실';}
      }
      const ranges=ordinalRanges(selected.flatMap((e) => e.sourceRanges.flatMap((r) => Array.from({length:r.last-r.first+1},(_,i) => r.first+i))));
      const item={...metadata,body:text,first:ranges[0].first,last:ranges.at(-1).last,sourceRanges:ranges,
        primaryElementIds:primaryIds,contextElementIds:contextIds,sourceSpans:[...elementSpans(elements,primaryIds),...elementSpans(elements,contextIds,'context')],
        qualityReport:{version:3,reviewProtocol:2,sourceChecklist:primaryIds.map(id=>checklistById.get(id)),model:options.runtime.model,promptVersion:client.promptVersion,bodyHash:hash(text),metadataHash:hash(JSON.stringify([metadata.title,metadata.summary,metadata.tags])),coverage,support,independence,editorial,metadataStatus},
        uncertainties:[...coverage.filter((r) => r.status!=='covered').map((r) => r.reason),...independence.issues.map((r) => r.reason),...editorial.issues.map(r=>r.reason),...primaryIds.map(id=>checklistById.get(id)).filter(e=>e.review.status!=='complete').map(e=>e.review.reason || '검사 목록 확인 필요')]};
      items.push(item);
      checkpoint?.put('compose-v3:completed:'+hash(JSON.stringify(primaryIds)),hash(JSON.stringify({bodyHash:hash(body),item,promptVersion:client.promptVersion})),item);
      options.onWikiCompleted?.({items:[...items],totalPlanned:plans.length,processedElements:items.reduce((n,i) => n+i.primaryElementIds.length,0),totalElements:elements.length});
      onActivity?.({type:'note',phase:'Wiki 초안 보관',content:items.length+'개 Wiki 초안을 보관했습니다.'});
      if (items.length>LIMITS.pages) fail('knowledge_page_count_limit');pending=[];
    }
    for (const section of sections) {if (pending.length && [...pending,section].reduce((n,s) => n+s.body.length+2,0)>maxChars) await finish();pending.push(section);}
    await finish();
  }
  exactIds(items.flatMap((i) => i.primaryElementIds.map((id) => ({id}))),elements.map((e) => e.id));
  return {compositionVersion:3,mode:'llm',model:options.runtime.model,promptVersion:client.promptVersion,items,imageAnalysis,
    documentContext:{title},documentElements:index,excludedSources:[],qualityReport:qualitySummary(items,extractionIssues),warnings,
    usage:client.usage,audit:client.audit};
}
module.exports={composeWikisV3,validateAudit,qualitySummary,wikiUnits,reviewEditorial,sourcePayload,incompleteReview,reviewReason};
