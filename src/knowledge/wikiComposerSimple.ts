const {hash,fail,boundedText,checkAbort,managedImages,LIMITS,now}=require('./contracts');
const {createCompositionClient}=require('./compositionClient');
const {ordinalRanges}=require('./sourceRanges');
const {packWritingUnits}=require('./wikiPacking');
const {resolveWritingRanges}=require('./writingRanges');
const {quoteEvidence,verifiedQuote}=require('./quoteEvidence');
const {validateRewriteMarkdown}=require('./rewriteValidation');
const {createReviewPairs}=require('./reviewPairs');
const {verifyReview}=require('./reviewVerification');

const MAX_WIKI_TOKENS=20000;
const metadataHash=item=>hash(JSON.stringify([item.title,item.summary,item.tags]));
const text=(value,bytes,name)=>boundedText(value,bytes,name).trim();
const titleKey=value=>value.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();

// Complete generation is bounded by the provider's output-token parameter,
// including JSON and metadata. Edits invalidate that receipt. Without a matching
// receipt use a conservative UTF-8 byte bound, never an estimated token count.
function withinWikiTokenLimit(item) {
  const measurement=item.tokenMeasurement;
  if (measurement?.version===1 && measurement.bodyHash===hash(item.body) && measurement.metadataHash===metadataHash(item) &&
      measurement.model && measurement.modelPath && measurement.endpointHash && Number.isSafeInteger(measurement.tokens) && measurement.tokens>=0 && measurement.tokens<=MAX_WIKI_TOKENS) return true;
  const receipt=item.generationLimit;
  if (receipt?.bodyHash===hash(item.body) && receipt?.metadataHash===metadataHash(item) &&
      receipt.limit>0 && receipt.limit<=MAX_WIKI_TOKENS) return true;
  return Buffer.byteLength(JSON.stringify([item.title,item.summary,item.tags,item.body]))<=MAX_WIKI_TOKENS;
}
function validateWiki(value,receipt,source) {
  if (!value || typeof value!=='object') fail('knowledge_invalid_composition_json','Return title, tags and body.');
  // New rewrites do not request summaries. Keep optional existing metadata
  // compatible without asking the model to regenerate a body just to add it.
  const item:any={title:text(value.title,600,'title'),summary:text(value.summary ?? '',2400,'summary'),body:text(value.body,LIMITS.textBytes,'body')};
  if (!item.title || !item.body || !Array.isArray(value.tags) || value.tags.length>20) fail('knowledge_invalid_composition_json','A complete Wiki needs a nonempty title and body, and at most 20 tags.');
  item.tags=value.tags.map(tag=>text(tag,160,'tag'));
  validateRewriteMarkdown(item.body,source);
  if (Number(receipt.usage?.completion_tokens)>receipt.outputTokens) fail('knowledge_composition_output_limit');
  item.generationLimit={limit:receipt.outputTokens,bodyHash:hash(item.body),metadataHash:metadataHash(item),completionTokens:receipt.usage?.completion_tokens ?? null};
  return item;
}
function validatePlan(value,source) {
  const assignments=value?.units || value?.pages;
  if (!['plan','split'].includes(value?.mode) || !Array.isArray(assignments) || assignments.length<2 || assignments.length>LIMITS.pages) fail('knowledge_invalid_composition_plan','Return mode plan with 2 to '+LIMITS.pages+' units, each with title and scope.');
  const units=assignments.map(unit=>({title:text(unit.title,600,'title'),scope:text(unit.scope,2400,'scope'),startQuote:text(unit.startQuote ?? '',1200,'start_quote')}));
  if (units.some(unit=>!unit.title || !unit.scope) || new Set(units.map(unit=>titleKey(unit.title))).size!==units.length) fail('knowledge_invalid_composition_plan','Use distinct nonempty topic-specific titles and writing scopes; different scopes must not reuse the same title.');
  const document=value.document ? {title:text(value.document.title,600,'document_title'),summary:text(value.document.summary ?? '',2400,'document_summary')} : {};
  return {mode:'plan',units:resolveWritingRanges(units,source),document};
}
function validateGeneration(value,receipt,source) {
  if (['plan','split'].includes(value?.mode)) return validatePlan(value,source);
  if (value?.mode!=='single') fail('knowledge_invalid_composition_json','Return mode single with wiki, or mode plan with units.');
  return {mode:'single',wiki:validateWiki(value.wiki,receipt,source)};
}
function divide(body,start,end) {
  let mid=Math.floor((start+end)/2);
  const paragraph=body.lastIndexOf('\n\n',mid);
  if (paragraph>start+(end-start)/4) mid=paragraph+2;
  else {const line=body.lastIndexOf('\n',mid);if (line>start+(end-start)/4) mid=line+1;}
  if (mid>start && /[\uDC00-\uDFFF]/.test(body[mid])) mid--;
  if (mid<=start || mid>=end) fail('knowledge_request_budget');
  return mid;
}
function sourceWindow(body,start,end) {return {startUtf16:start,endUtf16:end,partial:start!==0 || end!==body.length};}
function qualitySummary(items,extractionIssues=[]) {
  const statuses={covered:0,partial:0,changed:0,uncertain:0,unreviewed:0,excluded:0};let unsupported=0;
  for (const item of items) {
    if (item.included===false) {statuses.excluded++;continue;}
    const report=item.qualityReport;
    if (report?.version!==4 || report.bodyHash!==hash(item.body) || report.metadataHash!==metadataHash(item) || !report.complete) {statuses.unreviewed++;continue;}
    const issues=report.issues || [];
    unsupported+=issues.filter(issue=>issue.kind==='unsupported').length;
    const status=issues.some(issue=>issue.kind==='distortion') ? 'changed' : issues.some(issue=>issue.kind==='omission') ? 'partial' : issues.length || report.limited ? 'uncertain' : 'covered';
    statuses[status]++;
  }
  return {version:4,scope:'source-fidelity',statuses,unsupported,extractionIssues,
    status:statuses.unreviewed ? 'unreviewed' : statuses.partial || statuses.changed || statuses.uncertain || unsupported || extractionIssues.length ? 'needs_review' : 'reviewed'};
}
async function reviewWikis(client,body,items,options:any={}) {
  const issues=items.map(()=>[]),windows=items.map(()=>[]),summaries=items.map(()=>[]),complete=items.map(()=>true),limited=items.map(()=>false);
  const all=items.map((item,index)=>({id:index+1,title:item.title,summary:item.summary,tags:item.tags,body:item.body}));
  const comparisonPairs=createReviewPairs(body,items,options.writingUnits);
  const focuses=options.reviewMode==='dual' ? ['coverage','fidelity'] : ['full'];
  async function visit(start,end,wikis,reviewFocus) {
    checkAbort(options.signal);
    // Input-sized generation already scopes each page to its original window.
    // Do not compare every page with every unrelated window of a large source.
    const spans=wikis.flatMap(wiki=>items[wiki.id-1].sourceSpans || []);
    if (spans.length) {start=Math.max(start,Math.min(...spans.map(span=>span.startUtf16)));end=Math.min(end,Math.max(...spans.map(span=>span.endUtf16)));}
    if (end<=start) return;
    const partialWiki=wikis.length!==all.length || wikis.some(wiki=>wiki.body!==all[wiki.id-1].body);
    const imageEvidence=(options.imageAnalysis || []).filter(row=>managedImages(body).some(image=>image.startUtf16>=start && image.startUtf16<end && image.occurrenceId===row.occurrenceId)).map(row=>({occurrenceId:row.occurrenceId,...row.result}));
    let payload:any={source:body.slice(start,end),sourceWindow:sourceWindow(body,start,end),wikis,wikiWindow:{partial:partialWiki},reviewFocus,...(imageEvidence.length ? {imageEvidence} : {})};
    if(comparisonPairs && !partialWiki && !payload.sourceWindow.partial) {
      const {source:unused,...rest}=payload;
      const paired={...rest,wikis:wikis.map(({body,...metadata})=>metadata),comparisonPairs};
      if(await (client.fitsAsync || client.fits)('review',paired)) payload=paired;
    }
    if (!await (client.fitsAsync || client.fits)('review',payload)) {
      // Split the larger side. Reserving almost the whole request for source
      // can leave only a few Wiki characters and multiply review calls.
      const sourceBytes=Buffer.byteLength(body.slice(start,end)),wikiBytes=Buffer.byteLength(JSON.stringify(wikis));
      if (end-start>512 && (sourceBytes>=wikiBytes || wikis.length===1 && wikis[0].body.length<=512)) {
        const mid=divide(body,start,end);await visit(start,mid,wikis,reviewFocus);await visit(mid,end,wikis,reviewFocus);return;
      }
      if (wikis.length>1) {const mid=Math.ceil(wikis.length/2);await visit(start,end,wikis.slice(0,mid),reviewFocus);await visit(start,end,wikis.slice(mid),reviewFocus);return;}
      if (wikis[0].body.length>512) {
        const wiki=wikis[0],mid=divide(wiki.body,0,wiki.body.length);
        await visit(start,end,[{...wiki,body:wiki.body.slice(0,mid)}],reviewFocus);await visit(start,end,[{...wiki,body:wiki.body.slice(mid),bodyOffset:(wiki.bodyOffset || 0)+mid}],reviewFocus);return;
      }
      if (end-start>512) {const mid=divide(body,start,end);await visit(start,mid,wikis,reviewFocus);await visit(mid,end,wikis,reviewFocus);return;}
      for (const wiki of wikis) {complete[wiki.id-1]=false;issues[wiki.id-1].push({kind:'uncertain',reason:'입력 한도로 원문 대조를 완료하지 못했습니다.'});}return;
    }
    try {
      const result=await client.request('review:'+hash(JSON.stringify(payload)),'review',payload,value=>{
        if (!Array.isArray(value.issues) || value.issues.length>100 || typeof value.summary!=='string') fail('knowledge_invalid_composition_json','Return issues array and summary string.');
        const allowed=new Set([0,...wikis.map(wiki=>wiki.id)]);
        const findings=value.issues.map(issue=>{
          if (!allowed.has(issue.wiki) || !['omission','distortion','unsupported','duplication','uncertain'].includes(issue.kind)) fail('knowledge_invalid_composition_json','Use the supplied numeric Wiki id (or 0) and a valid issue kind.');
          // These negative judgements require the missing half of the input.
          // Report the window limitation once instead of misleading findings.
          if (issue.kind==='unsupported' && payload.sourceWindow.partial || issue.kind==='omission' && partialWiki) return null;
          const reason=text(issue.reason,6000,'reason');if (!reason) fail('knowledge_invalid_composition_json','Each issue needs a reason.');
          const sourceEvidence=quoteEvidence(issue.sourceQuote,[{text:body.slice(start,end),offset:start}]);
          const wikiEvidence=quoteEvidence(issue.wikiQuote,wikis.filter(wiki=>!issue.wiki || wiki.id===issue.wiki).flatMap(wiki=>
            ['body','title','summary'].map(field=>({text:wiki[field] || '',offset:field==='body' ? wiki.bodyOffset || 0 : 0,location:{wiki:wiki.id,field}}))));
          // Optional quotes cannot trigger endless retries of useful judgements.
          return {wiki:issue.wiki,kind:issue.kind,reason,sourceQuote:verifiedQuote(sourceEvidence),wikiQuote:verifiedQuote(wikiEvidence),sourceEvidence,wikiEvidence,reviewFocus};
        });
        return {issues:findings.filter(Boolean),summary:text(value.summary,6000,'review_summary')};
      });
      for (const wiki of wikis) {
        const index=wiki.id-1;issues[index].push(...result.issues.filter(issue=>issue.wiki===0 || issue.wiki===wiki.id));
        windows[index].push({...payload.sourceWindow,wikiHash:hash(wiki.body),partialWiki,reviewFocus,layout:payload.comparisonPairs ? 'paired' : 'full-bundle'});summaries[index].push(result.summary);limited[index] ||= partialWiki || payload.sourceWindow.partial;
      }
    } catch(error) {
      checkAbort(options.signal);
      // A failed judge must not discard the completed drafts or appear as a pass.
      for (const wiki of wikis) {complete[wiki.id-1]=false;issues[wiki.id-1].push({kind:'uncertain',reason:'원문 대조 미완료: '+String(error.code || 'knowledge_review_failed')});}
    }
  }
  for (const focus of focuses) await visit(0,body.length,all,focus);
  const preliminaryIssues=issues.map(rows=>structuredClone(rows));
  let verification={status:options.reviewMode==='baseline' ? 'baseline' : 'unavailable',checks:0};
  if(!['baseline','dual'].includes(options.reviewMode) && complete.every(Boolean)){
    const candidates=[...new Map(issues.flat().map(issue=>[JSON.stringify(issue),issue])).values()];
    try {
      const checked=await verifyReview(client,body,all,candidates,comparisonPairs);
      verification=checked.verification;
      for(let index=0;index<items.length;index++){
        issues[index]=checked.issues.filter(issue=>!issue.wiki||issue.wiki===index+1);
        if(verification.status==='completed')summaries[index]=['전체 대조 후 선택한 후보 '+verification.checks+'개를 추가 확인했습니다. 확인 필요 항목을 포함하며 문서 전체의 무누락·정확성을 보증하지 않습니다.'];
      }
    } catch(error) {
      checkAbort(options.signal);
      verification={status:'failed',checks:0};
      for(let index=0;index<items.length;index++){
        complete[index]=false;
        issues[index].push({kind:'uncertain',reason:'검수 후보 확인·재판정 미완료: '+String(error.code||'knowledge_review_verification_failed')});
      }
    }
  }
  return items.map((item,index)=>({version:4,reviewMode:focuses.length===2 ? 'dual' : 'single',bodyHash:hash(item.body),metadataHash:metadataHash(item),sourceHash:hash(body),complete:complete[index],limited:limited[index],reviewedAt:now(),windows:windows[index],
    issues:issues[index].filter((issue,i,rows)=>rows.findIndex(other=>other.kind===issue.kind && other.reason===issue.reason)===i),summaries:summaries[index],preliminaryIssues:preliminaryIssues[index],verification}));
}
async function composeWikisSimple(options) {
  const {body,ir,runtime,signal,onActivity,onWikiCompleted}=options;
  if (!body?.trim() || !ir?.blocks?.length) fail('knowledge_empty_document');
  const client=await createCompositionClient({...options,protocolVersion:4});
  try {
  let items=[],checkedEmptyBudget=false;
  const warnings=[],sourceWindows=[];
  let document:any={title:text(options.title || '',600,'title')};
  const imageAnalysis=options.imageMode!=='off' && managedImages(body).length && options.analyzeSelectedImages ? await options.analyzeSelectedImages() : [];
  const base={title:options.title || '',maxWikiTokens:MAX_WIKI_TOKENS,responseTokenLimit:client.outputTokens};
  const images=managedImages(body);
  const evidence=(start,end)=>imageAnalysis.filter(row=>images.some(image=>image.startUtf16>=start && image.startUtf16<end && (image.occurrenceId===row.occurrenceId || image.blobId===row.blobId))).map(row=>({occurrenceId:row.occurrenceId,...row.result}));
  const payloadFor=async(start,end)=>{
    const source=body.slice(start,end),measured=await client.countText(source);
    return {...base,source,sourceWindow:sourceWindow(body,start,end),...(measured ? {sourceTokenCount:measured.tokens} : {}),
      ...(imageAnalysis.length ? {imageEvidence:evidence(start,end)} : {})};
  };
  async function partition(start,end) {
    if (sourceWindows.length>=LIMITS.pages) fail('knowledge_page_limit');
    const payload=await payloadFor(start,end);
    // Only measure the request we actually need. Reserving a hypothetical
    // maximum-sized future writing scope can fragment a source that fits intact.
    if (await client.fitsAsync('generate',payload)) {sourceWindows.push({start,end});return;}
    if(!checkedEmptyBudget) {
      checkedEmptyBudget=true;
      if(!await client.fitsAsync('generate',{...payload,source:'',...(payload.sourceTokenCount!==undefined ? {sourceTokenCount:0} : {})})) fail('knowledge_request_budget','The model context cannot fit the authoring instructions and output reserve.');
    }
    const mid=divide(body,start,end);await partition(start,mid);await partition(mid,end);
  }
  await partition(0,body.length);
  if (sourceWindows.length>1) {warnings.push('입력 한도로 원문을 '+sourceWindows.length+'개 범위로 나누어 생성했습니다.');onActivity?.({type:'note',phase:'Wiki 분할 계획',content:warnings[0]});}
  let planned=sourceWindows.length;
  function append(wiki,start,end,scope='') {
    if (items.length>=LIMITS.pages) fail('knowledge_page_limit');
    const allowed=new Set(images.map(image=>image.blobId));
    if (managedImages(wiki.body).some(image=>!allowed.has(image.blobId))) fail('knowledge_unknown_draft_asset');
    const ranges=ordinalRanges(ir.blocks.filter(block=>block.startUtf16<end && block.endUtf16>start).map(block=>block.ordinal));
    const span={elementId:'s_'+hash(body.slice(start,end)).slice(0,20),role:'primary',startUtf16:start,endUtf16:end,hash:hash(body.slice(start,end))};
    const item={...wiki,first:ranges[0].first,last:ranges.at(-1).last,sourceRanges:ranges,sourceSpans:[span],writingScope:scope,
      qualityReport:{version:4,bodyHash:hash(wiki.body),metadataHash:metadataHash(wiki),sourceHash:hash(body),complete:false,issues:[]}};
    items.push(item);onWikiCompleted?.({items:structuredClone(items),stage:'writing',completedUnits:items.length,totalPlanned:planned,processedElements:end,totalElements:body.length});
  }
  async function writePages(pages,start,end,depth=0) {
    if (depth>3 || planned>LIMITS.pages) fail('knowledge_page_limit');
    onActivity?.({type:'note',phase:'작성 범위 계획',content:pages.length+'개 범위를 순서대로 작성한 뒤, 내용을 유지하며 Wiki당 20,000토큰 이내로 합칩니다: '+pages.map(page=>page.title).join(' / ')});
    for (const [index,page] of pages.entries()) {
      const rangeStart=start+page.startUtf16,rangeEnd=start+page.endUtf16;
      checkAbort(signal);const payload={...await payloadFor(rangeStart,rangeEnd),unit:{title:page.title,scope:page.scope,index:index+1,total:pages.length}};let result;
      try {result=await client.request('write:'+hash(JSON.stringify(payload)),'write',payload,(value,receipt)=>{
        if (['plan','split'].includes(value?.mode)) fail('knowledge_invalid_composition_json',
          'This is a write request. Return {title,tags,body} with the complete Korean rewrite of source using unit.title. A repeated or smaller plan is not a written document. Use the supplied responseTokenLimit; the application requests a separate plan only after an actual output-limit failure.');
        const wiki=validateWiki({...value,title:page.title},receipt,payload.source);
        return {mode:'single',wiki};
      });}
      catch(error) {
        if (error.code!=='knowledge_composition_output_limit') throw error;
        result=await client.request('plan:'+hash(JSON.stringify(payload)),'plan',{...payload,scope:page.scope},value=>validatePlan(value,payload.source));
      }
      if (result.mode==='plan') {planned+=result.units.length-1;await writePages(result.units,rangeStart,rangeEnd,depth+1);}else append(result.wiki,rangeStart,rangeEnd,page.scope);
    }
  }
  for (const {start,end} of sourceWindows) {
    checkAbort(signal);const payload=await payloadFor(start,end);let result;
    try {result=await client.request('generate:'+hash(JSON.stringify(payload)),'generate',payload,(value,receipt)=>validateGeneration(value,receipt,payload.source));}
    catch(error) {
      if (error.code!=='knowledge_composition_output_limit') throw error;
      result=await client.request('plan:'+hash(JSON.stringify(payload)),'plan',{...payload,scope:''},value=>validatePlan(value,payload.source));
    }
    if (result.mode==='single') append(result.wiki,start,end);else {
      if (sourceWindows.length===1) document={...document,...result.document};
      planned+=result.units.length-1;await writePages(result.units,start,end);
    }
  }
  const writingUnitCount=items.length;
  const writingUnits=items;
  const packed=await packWritingUnits(items,client,document,signal);
  items=packed.items;
  if (packed.conservative && writingUnitCount>1) warnings.push('모델 토크나이저를 사용할 수 없어 병합에는 보수적인 UTF-8 바이트 상한을 적용했습니다. 내용은 줄이지 않았습니다.');
  onActivity?.({type:'note',phase:'Wiki 묶기',content:writingUnitCount+'개 작성 범위를 내용 축약 없이 '+items.length+'편으로 묶었습니다.'});
  // Replace provisional writing units with final pages before read-only review.
  onWikiCompleted?.({items:structuredClone(items),stage:'packed',completedUnits:writingUnitCount,totalPlanned:planned,finalWikiCount:items.length,processedElements:body.length,totalElements:body.length});
  const reports=await reviewWikis(client,body,items,{...options,imageAnalysis,writingUnits});
  for (const [index,item] of items.entries()) item.qualityReport=reports[index];
  const extractionIssues=(options.extraction?.warnings || []).map(warning=>typeof warning==='string' ? warning : JSON.stringify(warning));
  for (const image of imageAnalysis) {
    extractionIssues.push(...(image.result?.uncertainties || []));
    if (image.review && image.review.status!=='complete') extractionIssues.push(image.review.reason || '이미지 판독 확인이 필요합니다.');
  }
  return {compositionVersion:4,mode:'llm',model:runtime.model,promptVersion:client.promptVersion,maxWikiTokens:MAX_WIKI_TOKENS,
    items,writingUnitCount,imageAnalysis,documentContext:document,excludedSources:[],qualityReport:qualitySummary(items,extractionIssues),warnings,usage:client.usage,audit:client.audit};
  } finally {await client.close();}
}
async function recheckWikiSimple(options) {
  const client=await createCompositionClient({...options,protocolVersion:4});
  try {return (await reviewWikis(client,options.body,[options.item],options))[0];} finally {await client.close();}
}
module.exports={composeWikisSimple,recheckWikiSimple,qualitySummary,withinWikiTokenLimit,MAX_WIKI_TOKENS,reviewWikis};
