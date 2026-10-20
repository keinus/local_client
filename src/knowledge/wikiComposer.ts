const {LIMITS,fail,hash,boundedText,checkAbort,managedImages} = require('./contracts');
const {sliceBlocks} = require('./documentIr');
const {sourceRanges,validateSourceRanges,ordinalRanges} = require('./sourceRanges');
const {buildChatBody,extractJson} = require('../llmClient');
const {generationCompletion} = require('./generationActivity');
const {resolveOpenAiModelProfile} = require('../openAiModelProfile');
const {loadPrompt} = require('../promptResources');
const {compositionSchema} = require('./compositionSchema');
const {validateEvidence,reviewSection,finalizeMetadata,retainDocumentContext,validateBoundaryEvidence} = require('./compositionReview');
const COMPOSITION_VERSION=2;

function sameBoundaryGroups(before, after, at) {
  const group=(items,ordinal) => JSON.stringify(items.find((item) => sourceRanges(item).some((range) => ordinal>=range.first && ordinal<=range.last))?.sourceRanges || []);
  return group(before,at)===group(after,at) && group(before,at-1)===group(after,at-1);
}

function validateCompositionPlan(value, ir, imageIds = []) {
  if (!value || !Array.isArray(value.pages) || !value.pages.length || value.pages.length > LIMITS.pages ||
      !Array.isArray(value.excludedSources) || !Array.isArray(value.imageIds)) fail('knowledge_invalid_composition_plan');
  const owned = new Uint8Array(ir.blocks.length);
  const overlaps = new Set();
  const claim = (ranges) => {
    validateSourceRanges(ranges,ir);
    for (const range of ranges) for (let i=range.first;i<=range.last;i++) {
      if (owned[i]) overlaps.add(i);
      owned[i] = 1;
    }
  };
  const pages = value.pages.map((page) => {
    const title = boundedText(page.title,600,'title').trim();
    if (!title || !Array.isArray(page.tags) || page.tags.length > 20) fail('knowledge_invalid_composition_plan');
    claim(page.sourceRanges);
    return {title,summary:boundedText(page.summary,2400,'summary'),reason:boundedText(page.reason,2400,'reason'),
      tags:page.tags.map((tag) => boundedText(tag,160,'tag')),sourceRanges:page.sourceRanges.map(({first,last}) => ({first,last})),
      first:page.sourceRanges[0].first,last:page.sourceRanges.at(-1).last};
  });
  const excludedSources = value.excludedSources.map((range) => {
    claim([range]);
    const reason = boundedText(range.reason,2400,'exclusion_reason').trim();
    if (!reason) fail('knowledge_invalid_composition_plan');
    return {first:range.first,last:range.last,reason};
  });
  const missing = [...owned.keys()].filter((i) => !owned[i]);
  if (overlaps.size) fail('knowledge_composition_overlap','Assign each block only once, including exclusions. Repeated ranges: '+JSON.stringify(ordinalRanges(overlaps)));
  if (missing.length) fail('knowledge_composition_missing','Assign ALL missing original ranges (inclusive): '+JSON.stringify(ordinalRanges(missing)));
  if (new Set(value.imageIds).size !== value.imageIds.length || value.imageIds.some((id) => !imageIds.includes(id))) fail('knowledge_composition_image');
  const context=value.documentContext;
  if (!context || !Array.isArray(context.evidence) || context.evidence.length>20) fail('knowledge_document_context');
  const contextText=context.evidence.map(item => boundedText(item.quote,6000,'context_quote')).join('\n');
  return {pages,excludedSources,imageIds:value.imageIds,documentContext:{text:boundedText(contextText,6000,'document_context'),evidence:context.evidence}};
}

async function composeWikis({body,ir,runtime,title='',instructions='',maxChars=40000,signal,checkpoint,onProgress,onActivity,budget={used:0},imageMode='auto',analyzeSelectedImages,sourceFormat='markdown'}: any) {
  if (!runtime?.model || !runtime?.baseUrl) fail('knowledge_llm_not_configured');
  const profile = resolveOpenAiModelProfile(runtime.model,runtime.modelMeta,runtime.modelOverrides);
  const outputTokens = Math.min(12000,profile.limit.output || 12000,Math.max(1024,Math.floor((profile.limit.context || 8192)/3)));
  // These limits bound transport, never the number or boundaries of final Wikis.
  let inputBytes = Math.min(Number(runtime.maxBodyBytes || runtime.upstreamMaxBytes || 100000)-12000,
    (Math.min(profile.limit.input || Infinity,(profile.limit.context || 8192)-outputTokens-2048))*3);
  if (inputBytes < 4000) fail('knowledge_model_context_too_small');
  let responseFormatMode = profile.capabilities.structuredOutput ? 'schema' : 'none';
  // Qwen's default extended reasoning can exhaust the entire JSON output budget
  // before emitting any body. Use its direct-response mode for this bounded
  // editorial pipeline; retain a compatibility retry for unsupported servers.
  let reasoningOptions: any = profile.qwen && profile.qwen.reasoning.canDisable !== false ? {reasoning_effort:'none'} : {};
  const usage = [], audit = [];
  const prompts = Object.fromEntries(['read','plan','write','outline','review','judge','metadata'].map(kind => [kind,loadPrompt('wiki/compose-'+kind+'.system.md')]));
  const promptVersion = hash(JSON.stringify(prompts));
  const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
  const withInstructions = (payload) => instructions ? {...payload,userInstructions:instructions} : payload;
  const fits = (payload,kind) => bytes(withInstructions(payload))+Buffer.byteLength(prompts[kind]) < inputBytes;
  const imageIds = imageMode === 'auto' ? managedImages(body).map((image) => image.occurrenceId) : [];
  const images = managedImages(body).map((image) => ({id:image.occurrenceId,alt:image.alt,block:ir.blocks.find((block) => image.startUtf16 >= block.startUtf16 && image.endUtf16 <= block.endUtf16)?.ordinal}));
  const blocks = ir.blocks.map((block) => {
    const text=sliceBlocks(body,ir,block.ordinal,block.ordinal);
    return [block.ordinal,sourceFormat==='pdf-native' ? require('./pdfImport').decodePdfMarkdownText(text) : text];
  });
  async function request(key,kind,payload,validate,phase) {
    checkAbort(signal);
    payload = withInstructions(payload);
    const inputHash = hash(JSON.stringify({payload,promptVersion,compositionVersion:COMPOSITION_VERSION,model:runtime.model,profile,endpoint:hash(runtime.baseUrl),maxChars,temperature:0.1,reasoningOptions}));
    const cached = checkpoint?.get('compose:'+key,inputHash);
    let correction = '', previousOutput = '';
    if (cached) {
      try {
        const value = validate(cached.value);
        onActivity?.({type:'note',phase,content:'검증을 마친 저장 결과를 재사용합니다. (' + key + ')'});
        return value;
      }
      catch (error) {
        correction=String(error.message || error.code).slice(0,1000);
        const raw=JSON.stringify(cached.value);
        previousOutput=bytes(payload)+Buffer.byteLength(raw)+Buffer.byteLength(prompts[kind])+2000<inputBytes ? raw : '';
      }
    }
    for (let attempt=0;attempt<4;attempt++) {
      checkAbort(signal);
      if (++budget.used > LIMITS.calls) fail('knowledge_call_budget_exhausted');
      onProgress?.({phase,current:audit.length+1,total:audit.length+1,calls:budget.used});
      const responseFormat=responseFormatMode==='schema' ? compositionSchema(kind,payload) : responseFormatMode==='json' ? {type:'json_object'} : undefined;
      const requestBody = buildChatBody({runtime,temperature:0.1,includeDefaultExtraBody:false,responseFormat,
        messages:[{role:'system',content:prompts[kind]},{role:'user',content:JSON.stringify(payload)+(correction?'\nCorrect the previous invalid result: '+correction+(previousOutput?'\nPrevious invalid output:\n'+previousOutput:''):'')}],
        extraBody:{...reasoningOptions,...(profile.maxOutputTokensParam === 'omit' ? {} : {[profile.maxOutputTokensParam === 'max_completion_tokens'?'max_completion_tokens':'max_tokens']:outputTokens})}});
      const result = await generationCompletion({runtime:{...runtime,overallTimeoutMs:600000},body:requestBody,signal,fetchImpl:runtime.fetchImpl,reasoningAsContent:false,timeoutCode:'knowledge_llm_timeout'},
        {onActivity,phase,attempt:attempt+1}).catch((error) => {
          // Local preflight limits need the same bounded split/replan path as
          // HTTP 413; otherwise a long source fails before reaching the server.
          if (['context_window_input_too_large','upstream_input_too_large'].includes(error.code)) fail('knowledge_composition_context');
          throw error;
        });
      checkAbort(signal);
      if (!result.completion.ok) {
        const status = result.completion.status, message = String(result.completion.errorText || '');
        if ([400,422].includes(status) && responseFormat && /response_format|json.?mode|json_schema|structured.output/i.test(message)) {
          onActivity?.({type:'note',phase,content:'서버가 응답 형식을 지원하지 않아 호환 형식으로 다시 요청합니다. 결과 검증은 그대로 유지합니다.'});
          responseFormatMode=responseFormatMode==='schema' ? 'json' : 'none';continue;
        }
        if ([400,422].includes(status) && Object.keys(reasoningOptions).length && /reasoning|thinking|think.*support/i.test(message)) {
          onActivity?.({type:'note',phase,content:'서버가 reasoning 설정을 지원하지 않아 해당 옵션 없이 다시 요청합니다.'});
          reasoningOptions={};continue;
        }
        if (status === 413 || [400,422].includes(status) && /context.{0,30}(length|window|limit)|maximum.{0,20}(context|token)|too many tokens|request.{0,15}too large/i.test(message)) fail('knowledge_composition_context');
        if ([408,429,500,502,503,504].includes(status) && attempt<3) {
          onActivity?.({type:'note',phase,content:'일시적인 서버 오류로 다시 요청합니다. (HTTP ' + status + ')'});
          continue;
        }
        fail('knowledge_llm_http_'+status);
      }
      try {
        if (/length|max_tokens|token_limit/.test(result.completion.finishReason || result.completion.finish_reason || '')) fail('knowledge_composition_output_limit');
        const text = String(result.completion.content || '').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
        const parsed=extractJson(boundedText(text,LIMITS.textBytes,'composition_response'));
        if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) fail('knowledge_invalid_composition_json',
          'Return one valid JSON object. Escape backslashes inside JSON strings, and encode Markdown line breaks as JSON newline escapes. Do not use invalid JSON escapes such as backslash-underscore.');
        const value = validate(parsed);
        checkpoint?.put('compose:'+key,inputHash,{value,usage:result.completion.usage || null,promptVersion,
          reasoningOptions,reasoningChars:String(result.completion.reasoningContent || '').length});
        usage.push(result.completion.usage || null); audit.push({step:key,phase});
        return value;
      } catch (error) {
        onActivity?.({type:'note',phase,content:attempt===3 ? '응답 검증에 실패해 생성을 중단합니다. 원문과 완료한 단계는 보관됩니다.' : '응답 형식·원문 근거 검증에 실패해 수정 요청을 보냅니다. (' + (attempt+2) + '/4)'});
        correction = String(error.message || error.code).slice(0,1000);
        const raw=String(result.completion.content || '');
        previousOutput=bytes(payload)+Buffer.byteLength(raw)+Buffer.byteLength(prompts[kind])+2000<inputBytes ? raw : '';
        checkpoint?.put('compose-failure:'+key+':'+attempt,inputHash,{error:correction,
          content:result.completion.content,finishReason:result.completion.finishReason,usage:result.completion.usage || null,
          reasoningOptions,reasoningChars:String(result.completion.reasoningContent || '').length});
        if (attempt===3) throw error;
      }
    }
    fail('knowledge_composition_failed');
  }
  async function readParts(rows, key) {
    const parts = []; let pending = [];
    for (const row of rows) {
      if (pending.length && !fits({title,blocks:[...pending,row]},'read')) {parts.push(pending);pending=[];}
      pending.push(row);
    }
    if (pending.length) parts.push(pending);
    const notes = [];
    for (let i=0;i<parts.length;i++) {
      const part = parts[i], first=part[0][0], last=part.at(-1)[0];
      try {
        notes.push(await request(key+':'+first+'-'+last,'read',{title,first,last,blocks:part},(value) => {
          if (value.first!==first || value.last!==last || typeof value.notes!=='string' || !value.notes.trim()) fail('knowledge_invalid_reading','expected first='+first+', last='+last+' and nonempty notes');
          return {first,last,notes:boundedText(value.notes,24000,'reading_notes')};
        },'원문 읽기'));
      } catch (error) {
        if (error.code!=='knowledge_composition_context' || part.length===1) throw error;
        onActivity?.({type:'note',phase:'원문 읽기',content:'모델 입력 한도를 넘어 원문을 더 작은 구간으로 나눠 다시 읽습니다.'});
        inputBytes = Math.max(4000,Math.floor(inputBytes/2));
        notes.push(...await readParts(part,key));
      }
    }
    return notes;
  }
  async function reviewBoundary(key,kind,payload,rows,at,validate,phase) {
    let evidence=rows;
    const reviewPayload=() => ({...payload,boundaryEvidence:evidence,boundaryEvidenceSides:{at,
      before:evidence.filter(([ordinal])=>ordinal<at).map(([ordinal])=>ordinal),
      after:evidence.filter(([ordinal])=>ordinal>=at).map(([ordinal])=>ordinal)}});
    const shrink=() => {
      if (evidence.length<=2) fail('knowledge_composition_context');
      // Preserve the blocks immediately on both sides. A fixed neighborhood
      // of long paragraphs can exceed the request budget even after planning.
      const distance=([ordinal]) => Math.min(Math.abs(ordinal-at),Math.abs(ordinal-at+1));
      evidence=evidence.slice().sort((a,b)=>distance(a)-distance(b))
        .slice(0,Math.max(2,Math.floor(evidence.length/2))).sort((a,b)=>a[0]-b[0]);
      onActivity?.({type:'note',phase,content:'경계 양쪽 원문은 유지하고 주변 문맥을 줄여 입력 한도에 맞춥니다.'});
    };
    while (true) {
      while (!fits(reviewPayload(),kind)) shrink();
      try {return await request(key,kind,reviewPayload(),value=>validate(value,evidence),phase);}
      catch (error) {
        if (error.code!=='knowledge_composition_context') throw error;
        shrink();
      }
    }
  }
  let source: any = {blocks};
  const context = {title,...(instructions ? {userInstructions:instructions} : {}),totalBlocks:ir.blocks.length,maxWikiChars:maxChars,images,imageInterpretation:imageMode==='auto'};
  if (!fits({...context,source},'plan')) source = {readings:await readParts(blocks,'read')};
  async function fitPlanSource(previousPlan = undefined) {
    if (fits({...context,source,previousPlan},'plan')) return;
    if (source.blocks) source={readings:await readParts(blocks,'read')};
    if (fits({...context,source,previousPlan},'plan')) return;
    const available=inputBytes-bytes({...context,previousPlan})-Buffer.byteLength(prompts.plan)-2000;
    const maxNotesBytes=Math.floor(available/Math.max(1,source.readings.length));
    if (maxNotesBytes<512) fail('knowledge_composition_context');
    const readings=[];
    for (const reading of source.readings) {
      if (bytes(reading)<=maxNotesBytes) {readings.push(reading);continue;}
      const {first,last}=reading;
      readings.push(await request('condense:'+first+'-'+last+':'+maxNotesBytes,'read',{
        title,first,last,reading,maxNotesBytes,
        task:'Condense the supplied reading into a much shorter topic outline. Keep source block intervals for each topic, example continuations and substantive vs irrelevant regions. Do not repeat each rule or code. Stay within maxNotesBytes UTF-8 bytes. The writer will receive the original source, not these notes.'
      },(value) => {
        if (value?.first!==first || value?.last!==last || typeof value.notes!=='string' || !value.notes.trim() || bytes(value)>maxNotesBytes)
          fail('knowledge_invalid_reading','Return first='+first+', last='+last+' and compact notes within '+maxNotesBytes+' UTF-8 bytes');
        return {first,last,notes:value.notes};
      },'전체 목차 정리'));
    }
    source={readings};
    if (!fits({...context,source,previousPlan},'plan')) fail('knowledge_composition_context');
  }
  const validatePlan = (value) => {
    const validated=validateCompositionPlan(value,ir,imageIds);
    if (validated.documentContext.text) validateEvidence(validated.documentContext.evidence,[[-1,title],...blocks]);
    return validated;
  };
  const validateRevisedPlan=(value,previous) => {
    const validated=validatePlan(value);
    // Organization review cannot silently discard already verified source context.
    validated.documentContext=retainDocumentContext(previous.documentContext,validated.documentContext);
    return validated;
  };
  await fitPlanSource();
  let plan;
  try {plan=await request('plan','plan',{...context,source},validatePlan,'Wiki 구성 계획');}
  catch (error) {
    if (error.code!=='knowledge_composition_context') throw error;
    onActivity?.({type:'note',phase:'Wiki 구성 계획',content:'모델 입력 한도를 넘어 원문을 구간별로 읽은 뒤 구성을 다시 계획합니다.'});
    inputBytes=Math.max(4000,Math.floor(inputBytes/2));
    source={readings:await readParts(blocks,'read')};
    await fitPlanSource();
    plan=await request('plan','plan',{...context,source},validatePlan,'Wiki 구성 계획');
  }
  await fitPlanSource(plan);
  plan=await request('plan-review','plan',{...context,source,previousPlan:plan},value => validateRevisedPlan(value,plan),'전체 구성·누락 검토');
  // Verify final Wiki boundaries against original text, not just reading notes.
  // The model can move the boundaries; code checks only the returned contract.
  const reviewedWikiBoundaries=new Set();
  const boundaryKey=(items,at) => at+':'+hash(JSON.stringify(items.filter(item => sourceRanges(item).some(range => range.first<=at && range.last>=at-1)).map(item => item.sourceRanges)));
  while (true) {
    const at=plan.pages.flatMap(page => page.sourceRanges.map(range => range.first)).find(at => at>0 && !reviewedWikiBoundaries.has(boundaryKey(plan.pages,at)));
    if (at===undefined) break;
    const boundaryEvidence=blocks.slice(Math.max(0,at-16),Math.min(blocks.length,at+24));
    const previousPlan={pages:plan.pages,excludedSources:plan.excludedSources,imageIds:plan.imageIds,documentContext:plan.documentContext};
    plan=await reviewBoundary('plan-boundary-'+at,'plan',{...context,previousPlan,boundariesToReview:[at]},boundaryEvidence,at,(value,boundaryEvidence) => {
      const corrected=validateRevisedPlan(value,plan), review=value.boundaryReviews?.[0];
      if (value.boundaryReviews?.length!==1 || review?.at!==at || !['keep','move'].includes(review.decision) || !String(review.reason || '').trim()) fail('knowledge_boundary_review_required',
        'Return boundaryReviews with at='+at+', decision, reason and evidence {before:{sourceBlock,quote},after:{sourceBlock,quote}}. Preserve the full corrected plan.');
      if (review.decision==='move' && sameBoundaryGroups(plan.pages,corrected.pages,at)) fail('knowledge_boundary_not_moved','The source groups around block '+at+' are unchanged. Return the corrected source assignments.');
      const evidence=validateBoundaryEvidence(review,at,boundaryEvidence);
      return {...corrected,boundaryReviews:[{...review,evidence}]};
    },'Wiki 경계 원문 대조');
    reviewedWikiBoundaries.add(boundaryKey(plan.pages,at));
  }
  const imageAnalysis = plan.imageIds.length && analyzeSelectedImages ? await analyzeSelectedImages(plan.imageIds) : [];
  const selectedImageAssets=new Set(managedImages(body).filter((image) => plan.imageIds.includes(image.occurrenceId)).map((image) => image.blobId));
  const items = [];
  for (let index=0;index<plan.pages.length;index++) {
    const page = plan.pages[index];
    const originals = sourceRanges(page).flatMap((range) => blocks.slice(range.first,range.last+1));
    const maxSectionSourceBytes=Math.max(1024,Math.floor(inputBytes/2)-3000);
    const blockSizes=originals.map(([ordinal,text]) => [ordinal,Buffer.byteLength(text)]);
    let outlineSource: any={original:originals};
    if (!fits({wiki:page,...outlineSource,blockSizes},'outline')) {
      await fitPlanSource({wiki:page,blockSizes});
      outlineSource={readingMap:source};
    }
    const validateOutline=(value) => {
      if (!Array.isArray(value?.sections) || !value.sections.length || value.sections.length>LIMITS.pages) fail('knowledge_invalid_outline');
      const remaining=new Set(originals.map(([ordinal]) => ordinal));
      const allowed=new Set(remaining),overlaps=new Set<number>();
      const sections=value.sections.map((section) => {
        const heading=boundedText(section.title,600,'section_title').trim();
        if (!heading) fail('knowledge_invalid_outline');
        validateSourceRanges(section.sourceRanges,ir);
        let size=0;
        for (const range of section.sourceRanges) for (let i=range.first;i<=range.last;i++) {
          if (!allowed.has(i)) fail('knowledge_outline_coverage','Block '+i+' is outside this Wiki sourceRanges');
          if (!remaining.delete(i)) overlaps.add(i);
          size+=Buffer.byteLength(blocks[i][1]);
        }
        if (size>maxSectionSourceBytes) fail('knowledge_section_input_limit',heading+' uses '+size+' source bytes; use coherent smaller sections within '+maxSectionSourceBytes+' bytes');
        return {title:heading,sourceRanges:section.sourceRanges.map(({first,last}) => ({first,last}))};
      });
      if (overlaps.size) fail('knowledge_outline_coverage','Sections overlap at ranges '+JSON.stringify(ordinalRanges(overlaps))+'. Assign every source block only ONCE. Use disjoint sourceRanges for nonadjacent topics. One section is also valid if it fits maxSectionSourceBytes. Return the full corrected outline.');
      if (remaining.size) fail('knowledge_outline_missing','Assign ALL missing original ranges (inclusive): '+JSON.stringify(ordinalRanges(remaining))+'. Return the full corrected outline covering the entire Wiki sourceRanges.');
      return {sections};
    };
    let outline=await request('outline-'+index,'outline',{sourceTitle:title,wiki:page,...outlineSource,blockSizes,maxSectionSourceBytes},validateOutline,
      'Wiki 내부 목차 구성 · '+(index+1)+'/'+plan.pages.length);
    const reviewedSectionBoundaries=new Set();
    while (true) {
      const at=outline.sections.flatMap(section => section.sourceRanges.map(range => range.first))
        .find(at => originals.some(([ordinal]) => ordinal===at-1) && !reviewedSectionBoundaries.has(boundaryKey(outline.sections,at)));
      if (at===undefined) break;
      const boundaryEvidence=originals.filter(([ordinal]) => ordinal>=at-12 && ordinal<=at+16);
      outline=await reviewBoundary('outline-review-'+index+'-'+at,'outline',
        {sourceTitle:title,wiki:page,blockSizes,maxSectionSourceBytes,previousOutline:{sections:outline.sections},boundariesToReview:[at]},boundaryEvidence,at,(value,boundaryEvidence) => {
          const corrected=validateOutline(value),review=value.boundaryReviews?.[0];
          if (value.boundaryReviews?.length!==1 || review?.at!==at || !['keep','move'].includes(review.decision) || !String(review.reason || '').trim()) fail('knowledge_boundary_review_required');
          if (review.decision==='move' && sameBoundaryGroups(outline.sections,corrected.sections,at)) fail('knowledge_boundary_not_moved');
          const evidence=validateBoundaryEvidence(review,at,boundaryEvidence);
          return {...corrected,boundaryReviews:[{...review,evidence}]};
        },'절 경계 원문 대조 · '+(index+1)+'/'+plan.pages.length);
      reviewedSectionBoundaries.add(boundaryKey(outline.sections,at));
    }
    const written=[];
    for (let si=0;si<outline.sections.length;si++) {
      const section=outline.sections[si];
      const original=sourceRanges(section).flatMap((range) => blocks.slice(range.first,range.last+1));
      const allowedAssets=new Set(original.flatMap(([,text]) => managedImages(text).map((image) => image.blobId)));
      const relatedImages=imageAnalysis.filter((record) => allowedAssets.has(record.blobId));
      const writingOriginal=original.map(([ordinal,text]) => {
        // Honor the LLM's global visual selection in the writing input as well
        // as the output contract. Native text and stored Source stay intact.
        let selectedText=text;
        if (imageMode==='auto') for (const image of managedImages(text).reverse()) if (!selectedImageAssets.has(image.blobId))
          selectedText=selectedText.slice(0,image.startUtf16)+selectedText.slice(image.endUtf16);
        return [ordinal,selectedText];
      });
      // Planned headings can be stale after boundary edits. Assigned original
      // blocks, rather than those headings, define the writer's complete scope.
      const base={sourceTitle:title,documentContext:plan.documentContext,section:{sourceRanges:section.sourceRanges},original:writingOriginal,
        imageEvidence:relatedImages.map(({occurrenceId,result}) => ({occurrenceId,result})),maxChars};
      const validateBody=(value) => {
        const content=boundedText(value?.body,LIMITS.textBytes,'wiki_body');
        if (!content.trim() || content.length>maxChars || !Array.isArray(value.uncertainties) || value.uncertainties.length>100) fail('knowledge_invalid_wiki_body');
        if (!/^##[^\S\r\n]+[^\r\n]+\r?\n/m.test(content) || /^#\s/m.test(content)) fail('knowledge_wiki_heading',
          'Start with a level-two heading followed by a real newline and body. Do not repeat the Wiki title or double-escape Markdown line breaks.');
        if (managedImages(content).some((image) => !allowedAssets.has(image.blobId))) fail('knowledge_unknown_draft_asset');
        if (imageMode==='auto' && managedImages(content).some((image) => !selectedImageAssets.has(image.blobId))) fail('knowledge_unselected_wiki_image',
          'Remove image references and their page captions: the global editor did not select these images as useful visual evidence. Keep the substantive text. Do not reinsert duplicate PDF page images during source review.');
        return {body:content,uncertainties:value.uncertainties.map((item) => boundedText(item,2400,'uncertainty'))};
      };
      const phase=' · Wiki '+(index+1)+'/'+plan.pages.length+' · '+(si+1)+'/'+outline.sections.length;
      const initial=await request('section-write-'+index+'-'+si,'write',{...base,review:false},(value) => validateBody(value),'본문 작성'+phase);
      written.push(await reviewSection({request,base,initial,validateBody,key:index+'-'+si,phase,fits}));
    }
    const composed=written.map((part) => part.body.trim()).join('\n\n');
    if (composed.length>maxChars) fail('knowledge_composition_page_too_large',page.title);
    const metadata=await finalizeMetadata({request,fits,parts:written,documentContext:plan.documentContext,sourceTitle:title,key:index});
    items.push({...page,...metadata,body:composed,uncertainties:[...new Set(written.flatMap((part) => part.uncertainties))],outline:outline.sections,sourceReviewFindings:written.flatMap((part) => part.findings)});
  }
  return {items,excludedSources:plan.excludedSources,imageAnalysis,model:runtime.model,mode:'llm',compositionVersion:COMPOSITION_VERSION,documentContext:plan.documentContext,
    promptVersion,usage,audit,calls:budget.used};
}
module.exports = {composeWikis:require('./wikiComposerSimple').composeWikisSimple,composeWikisV2:composeWikis,validateCompositionPlan};
