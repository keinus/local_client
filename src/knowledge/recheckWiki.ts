const {hash,fail,checkAbort,managedImages,now} = require('./contracts');
const {createCompositionClient} = require('./compositionClient');
const {createSourceChecklist} = require('./sourceChecklist');
const {validateAudit,wikiUnits,reviewEditorial,sourcePayload,incompleteReview,reviewReason} = require('./wikiComposerV3');

// Rechecking only replaces the report. The caller retains the immutable source,
// assignments, user text, metadata and plan; no writing/repair stage is invoked.
async function recheckWiki(options) {
  const {body,index,item,signal} = options;
  if (index?.canonicalHash!==hash(body)) fail('knowledge_snapshot_corrupt');
  const byId=new Map<string,any>(index.elements.map(e=>[e.id,e]));
  const primary=(item.primaryElementIds || []).map(id=>byId.get(id));
  const context=(item.contextElementIds || []).map(id=>byId.get(id));
  if (!primary.length || [...primary,...context].some(e=>!e || e.hash!==hash(body.slice(e.startUtf16,e.endUtf16)))) fail('knowledge_element_partition');
  const client=await createCompositionClient({...options,instructions:''});
  const units=wikiUnits(item.body),coverage=[],support=[],sourceChecklist=[];
  const images=options.imageAnalysis || [];
  for (const element of primary) {
    checkAbort(signal);
    const source=[sourcePayload(body,element)],background=context.map(e=>sourcePayload(body,e));
    const occurrences=managedImages(body).filter(image=>image.startUtf16>=element.startUtf16 && image.endUtf16<=element.endUtf16);
    const imageEvidence=images.filter(r=>occurrences.some(i=>i.occurrenceId===r.occurrenceId)).map(r=>({occurrenceId:r.occurrenceId,result:r.result,review:r.review}));
    let checklist=item.qualityReport?.sourceChecklist?.find(e=>e.id===element.id && e.sourceHash===hash(source[0].text) && e.review?.status==='complete');
    if (!checklist) {
      try { [checklist]=await createSourceChecklist(client,{primary:source,context:background,imageEvidence}); }
      catch (error) {
        if (!incompleteReview(error)) throw error;
        checklist={id:element.id,sourceHash:hash(source[0].text),facts:[],review:{status:'uncertain',reason:'원문 검사 목록을 완료하지 못했습니다.',facts:[],missing:[]}};
      }
    }
    sourceChecklist.push(checklist);
    const reports=[];
    async function visit(part) {
      const payload={primary:source,context:background,checklist:[{id:element.id,facts:checklist.facts}],wikiUnits:part.map(({id,text})=>({id,text})),imageEvidence};
      if (!client.fits('audit',payload) && part.length>1) {
        const mid=Math.ceil(part.length/2);await visit(part.slice(0,mid));await visit(part.slice(mid));return;
      }
      try {
        if (!checklist.facts.length || !client.fits('audit',payload)) fail('knowledge_request_budget');
        const report=await client.request('recheck:'+hash(JSON.stringify(payload)),'audit',payload,v=>validateAudit(v,source,background,part,payload.checklist));
        reports.push(report.coverage[0]);
        support.push(...report.support.map(r=>({...r,id:element.id+':'+r.id,...(primary.length>1 && r.status!=='supported' ? {status:'uncertain',reason:'부분 원문 대조: '+r.reason} : {})})));
      } catch (error) {
        if (!incompleteReview(error)) throw error;
        reports.push({id:element.id,status:'uncertain',reason:'이 구간의 원문 대조를 완료하지 못했습니다.',facts:checklist.facts.map(f=>({...f,status:'uncertain',wikiQuote:'',reason:'검수 입력 또는 응답 제한'}))});
      }
    }
    await visit(units);
    const facts=checklist.facts.map(f=>{
      const candidates=reports.flatMap(r=>r.facts || []).filter(r=>r.id===f.id);
      // Contradiction wins; evidence in any window can prove presence. Missing
      // content is reported only after every Wiki window has been inspected.
      const chosen=['changed','covered','uncertain','partial'].map(status=>candidates.find(r=>r.status===status)).find(Boolean);
      return {...f,...(chosen || {status:'uncertain',wikiQuote:'',reason:'검수 결과 없음'})};
    });
    let status=['changed','partial','uncertain'].find(s=>facts.some(f=>f.status===s)) || (facts.length ? 'covered' : 'uncertain');
    if (occurrences.length && (imageEvidence.length<occurrences.length || imageEvidence.some(r=>r.review?.status!=='complete' || r.result?.uncertainties?.length))) status='uncertain';
    const first=facts.find(f=>f.wikiQuote),anchor=first?.wikiEvidence?.[0];
    coverage.push({id:element.id,status,facts,wikiQuote:first?.wikiQuote || '',reason:status==='covered' ? '원문 대조 완료' : facts.find(f=>f.status!=='covered')?.reason || '이미지 또는 원문 검수 미완료',
      ...(anchor ? {wikiStart:anchor.startUtf16,wikiEnd:anchor.endUtf16} : {})});
  }
  const metadata={title:item.title,summary:item.summary,tags:item.tags};
  let metadataStatus='uncertain';
  const metadataPayload={metadata,wiki:item.body};
  if (client.fits('metadata_audit',metadataPayload)) {
    try {metadataStatus=await client.request('recheck-metadata:'+hash(JSON.stringify(metadataPayload)),'metadata_audit',metadataPayload,v=>{
      if (!['supported','unsupported','uncertain'].includes(v.status)) fail('knowledge_invalid_audit_status');return v.status;
    });} catch(error) {if (!incompleteReview(error)) throw error;}
  }
  const selected=item.qualityReport?.independence?.questionSet || [],answers=[];
  const available=new Set([...primary,...context].map(e=>e.id));
  if (selected.some(q=>!q.sourceIds?.length || q.sourceIds.some(id=>!available.has(id)))) fail('knowledge_invalid_question');
  const independence={questions:selected.length,questionSet:selected,issues:[],windowed:false};
  if (!item.qualityReport?.independence?.questionSet) independence.issues.push({quote:'',reason:'이전 기록에 독립성 검사 질문이 없어 질문별 대조를 완료하지 못했습니다.'});
  const exact=(rows,ids)=>{
    if (!Array.isArray(rows) || rows.length!==ids.length || new Set(rows.map(r=>r.id)).size!==ids.length || rows.some(r=>!ids.includes(r.id))) fail('knowledge_invalid_audit_ids');
  };
  async function independent(part) {
    const payload={wiki:part.map(u=>u.text).join(''),questions:selected.map(({id,question})=>({id,question})),partialWindow:part.length!==units.length};
    if (!client.fits('independent',payload) && part.length>1) {
      independence.windowed=true;const mid=Math.ceil(part.length/2);await independent(part.slice(0,mid));await independent(part.slice(mid));return;
    }
    try {
      const issues=await client.request('recheck-independence:'+hash(JSON.stringify(payload)),'independent',payload,v=>{
        exact(v.answers,selected.map(q=>q.id));
        if (!Array.isArray(v.issues)) fail('knowledge_invalid_audit_ids');
        for (const answer of v.answers) if (answer.wikiQuote && !payload.wiki.includes(answer.wikiQuote)) fail('knowledge_invalid_audit_quote');
        return {answers:v.answers,issues:v.issues.map(r=>({quote:String(r.quote || ''),reason:reviewReason(r.reason)}))};
      });answers.push(...issues.answers.filter(a=>a.wikiQuote));independence.issues.push(...issues.issues);
    } catch(error) {if (!incompleteReview(error)) throw error;independence.issues.push({quote:'',reason:'독립성 검사 미완료'});}
  }
  await independent(units);
  if (selected.length) {
    const payload={questions:selected,source:[...new Set<string>(selected.flatMap(q=>q.sourceIds))].map(id=>sourcePayload(body,byId.get(id))),answers:selected.flatMap(q=>answers.filter(a=>a.id===q.id).slice(0,2))};
    try {
      const checked=await client.request('recheck-answers:'+hash(JSON.stringify(payload)),'answers',payload,v=>{
        exact(v.results,selected.map(q=>q.id));
        if (v.results.some(r=>!['answered','missing','changed','uncertain'].includes(r.status))) fail('knowledge_invalid_audit_status');
        return v.results;
      });
      independence.issues.push(...checked.filter(r=>r.status!=='answered').map(r=>({quote:'',reason:reviewReason(r.reason),question:selected.find(q=>q.id===r.id)?.question})));
    } catch(error) {if (!incompleteReview(error)) throw error;independence.issues.push({quote:'',reason:'질문 답변 대조 미완료'});}
  }
  const definitions=new Set([...item.body.matchAll(/^\s*\[\^([^\]]+)\]:/gm)].map(m=>m[1]));
  for (const note of new Set([...item.body.matchAll(/\[\^([^\]]+)\](?!:)/g)].map(m=>m[1]))) {
    if (!definitions.has(note)) independence.issues.push({quote:'[^'+note+']',reason:'연결된 각주 설명이 없습니다.'});
  }
  const editorial=await reviewEditorial(client,item.body,metadata);
  checkAbort(signal);
  const consolidatedSupport=units.map(unit=>{
    const rows=support.filter(r=>r.id.endsWith(':'+unit.id)),supported=rows.find(r=>r.status==='supported');
    return {id:unit.id,status:supported ? 'supported' : primary.length===1 && rows.some(r=>r.status==='unsupported') ? 'unsupported' : 'uncertain',
      sourceIds:[...new Set(rows.filter(r=>r.status==='supported').flatMap(r=>r.sourceIds))],reason:supported?.reason || rows[0]?.reason || '본문 구간 근거 대조 미완료'};
  });
  return {version:3,reviewProtocol:2,reviewedAt:now(),sourceChecklist,model:options.runtime.model,promptVersion:client.promptVersion,
    bodyHash:hash(item.body),metadataHash:hash(JSON.stringify([item.title,item.summary,item.tags])),coverage,support:consolidatedSupport,metadataStatus,independence,editorial};
}
module.exports={recheckWiki};
