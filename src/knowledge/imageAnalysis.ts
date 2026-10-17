const {LIMITS, fail, hash, boundedText, checkAbort, managedImages} = require('./contracts');
const {sliceBlocks} = require('./documentIr');
const {buildChatBody} = require('../llmClient');
const {generationCompletion} = require('./generationActivity');
const {resolveOpenAiModelProfile} = require('../openAiModelProfile');
const {loadPrompt} = require('../promptResources');
const {visionMeasurement,reviewImage} = require('./imageReview');

function validateImageAnalysis(value, occurrenceId) {
  if (!value || value.schemaVersion !== 1 || value.occurrenceId !== occurrenceId ||
      Object.keys(value).some((key) => !['schemaVersion','occurrenceId','description','visibleText','uncertainties'].includes(key))) fail('knowledge_image_analysis_invalid');
  const description = boundedText(value.description,6400,'image_description').trim();
  const visibleText = boundedText(value.visibleText,24000,'visible_text').trim();
  if (!description || description.length > 1600 || visibleText.length > 6000 ||
      !Array.isArray(value.uncertainties) || value.uncertainties.length > 10) fail('knowledge_image_analysis_invalid');
  const uncertainties = value.uncertainties.map((value) => boundedText(value,800,'uncertainty').trim());
  return {schemaVersion:1,occurrenceId,description,visibleText,uncertainties};
}
function contextFor(body, image) {
  // Bound local context and omit opaque asset IDs to keep metadata useful.
  return body.slice(Math.max(0,image.startUtf16-800),Math.min(body.length,image.endUtf16+800))
    .replace(/!\[[^\]\r\n]*\]\(kb-asset:[a-f0-9]{64}\)/g,'[원본 이미지]').slice(0,1800);
}
function explicitInputModalities(meta: any = {}) {
  return meta.inputModalities || meta.input_modalities || meta.raw?.architecture?.input_modalities || meta.modalities?.input;
}
async function analyzeImages({body, runtime, sourceContext, getImage, checkpoint, signal, onProgress, onActivity, budget, maxRequestBytes, occurrenceIds}: any) {
  const images = managedImages(body).filter((image) => !occurrenceIds || occurrenceIds.includes(image.occurrenceId));
  if (!images.length) return [];
  if (!runtime?.baseUrl || !runtime?.model) fail('knowledge_llm_not_configured');
  const profile = resolveOpenAiModelProfile(runtime.model,runtime.modelMeta,runtime.modelOverrides);
  const declared = explicitInputModalities(runtime.modelMeta);
  if ((Array.isArray(declared) && declared.length && !declared.includes('image')) || !profile.capabilities.output.text) fail('knowledge_image_model_required');
  const outputTokens = Math.min(8192,profile.limit.output || 8192,Math.max(1024,(profile.limit.context || 8192)-4096));
  const system = loadPrompt('wiki/image-analysis.system.md')+(budget.contextLimit ? '\nTranscribe the entire readable image, including all table cells, captions, notes and qualifications. If the full text cannot fit the response limits, explicitly record the untranscribed region in uncertainties; never silently shorten it.' : '');
  const promptVersion = hash(system+(budget.contextLimit ? loadPrompt('wiki/image-verification.system.md') : ''));
  const results = [];
  for (let index = 0; index < images.length; index++) {
    checkAbort(signal);
    const image = images[index];
    const context = {occurrenceId:image.occurrenceId,sourceTitle:sourceContext.title,tags:sourceContext.tags,
      caption:image.alt,nearbyText:contextFor(body,image)};
    const inputHash = hash(JSON.stringify({blobId:image.blobId,context,model:runtime.model,profile,
      endpointHash:hash(String(runtime.baseUrl)),promptVersion,pipeline:'vision-jpeg-2048-v1',maxRequestBytes}));
    const key = 'vision:' + image.occurrenceId;
    const cached = checkpoint.get(key,inputHash);
    if (cached) {
      results.push({...cached,result:validateImageAnalysis(cached.result,image.occurrenceId)});
      onActivity?.({type:'note',phase:'이미지 설명 생성',content:'검증을 마친 이미지 설명을 재사용합니다.'});
      continue;
    }
    if (budget.used >= (budget.maxCalls ?? LIMITS.calls)) fail('knowledge_call_budget_exhausted');
    const picture = await getImage(image);
    checkAbort(signal);
    const bytes = Buffer.from(picture.bytes);
    if (picture.mime !== 'image/jpeg' || bytes.length > LIMITS.previewBytes) fail('knowledge_image_analysis_input');
    let lastInvalid = false;
    let responseFormat = profile.capabilities?.structuredOutput ? {type:'json_object'} : undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      checkAbort(signal);
      if (++budget.used > (budget.maxCalls ?? LIMITS.calls)) fail('knowledge_call_budget_exhausted');
      onProgress?.({phase:'이미지 설명 생성',current:index+1,total:images.length,calls:budget.used});
      const requestBody = buildChatBody({runtime,messages:[
        {role:'system',content:system},
        {role:'user',content:[
          {type:'text',text:JSON.stringify(context) + (lastInvalid ? '\nThe previous response was invalid. Return the specified complete JSON object.' : '')},
          {type:'image_url',image_url:{url:'data:image/jpeg;base64,' + bytes.toString('base64'),detail:'high'}}
        ]}
      ],temperature:0.1,includeDefaultExtraBody:false,responseFormat,
      extraBody:{[profile.maxOutputTokensParam === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens']:outputTokens}});
      const measurement=visionMeasurement(requestBody,picture,profile,budget,maxRequestBytes);
      try {
        const out = await generationCompletion({runtime:{...runtime,maxBodyBytes:maxRequestBytes,overallTimeoutMs:180000},
          body:requestBody,signal,fetchImpl:runtime.fetchImpl,reasoningAsContent:false,timeoutCode:'knowledge_image_analysis_timeout'},
          {onActivity,phase:'이미지 설명 생성',attempt:attempt+1});
        checkAbort(signal);
        if (!out.completion.ok) {
          const status = out.completion.status, detail = String(out.completion.errorText || '');
          if ([400,422].includes(status) && /response_format|json.?mode|structured.output/i.test(detail) && responseFormat) {
            onActivity?.({type:'note',phase:'이미지 설명 생성',content:'응답 형식을 지원하지 않아 호환 형식으로 다시 요청합니다.'});
            responseFormat = undefined; continue;
          }
          if ([400,415,422].includes(status) && /image|vision|multimodal|content.*(array|list)/i.test(detail)) fail('knowledge_image_model_required');
          if ([408,429,500,502,503,504].includes(status) && attempt < 2) {
            onActivity?.({type:'note',phase:'이미지 설명 생성',content:'일시적인 서버 오류로 이미지 분석을 다시 요청합니다.'});
            await new Promise<void>((resolve,reject) => {
              const abort = () => {clearTimeout(timer); reject(new Error('knowledge_canceled'));};
              const timer = setTimeout(() => {signal?.removeEventListener('abort',abort); resolve();},500*(attempt+1));
              signal?.addEventListener('abort',abort,{once:true});
              if (signal?.aborted) abort();
            });
            continue;
          }
          fail('knowledge_image_analysis_http_' + status);
        }
        let result;
        try {
          const text = String(out.completion.content || '').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
          if (text.length > 40000 || /length|max_tokens|token_limit/.test(out.completion.finishReason || out.completion.finish_reason || '')) fail('knowledge_image_analysis_invalid');
          result = validateImageAnalysis(JSON.parse(text),image.occurrenceId);
        } catch {
          if (attempt < 2) {
            onActivity?.({type:'note',phase:'이미지 설명 생성',content:'이미지 설명 응답을 검증할 수 없어 수정 요청합니다.'});
            lastInvalid = true; continue;
          }
          fail('knowledge_image_analysis_invalid');
        }
        const review=budget.contextLimit ? await reviewImage({runtime,picture,result,profile,budget,maxRequestBytes,signal,onActivity}) : undefined;
        const record = {blobId:image.blobId,occurrenceId:image.occurrenceId,inputHash,model:runtime.model,promptVersion,
          generatedAt:new Date().toISOString(),input:{mime:picture.mime,width:picture.width,height:picture.height,hash:hash(bytes)},
          usage:out.completion.usage || null,result,measurement,...(review ? {review} : {})};
        checkpoint.put(key,inputHash,record); results.push(record); break;
      } catch (error) {
        checkAbort(signal);
        if (/^knowledge_/.test(error.code || error.message || '')) throw error;
        if (/context_window|context.*large/i.test(error.code || error.message || '')) fail('knowledge_image_model_context');
        fail('knowledge_image_analysis_failed');
      }
    }
    if (results.length !== index+1) fail('knowledge_image_analysis_failed');
  }
  return results;
}
function plainMarkdown(value) {
  return String(value).replace(/[\\`*_[\]<>!#|]/g,'\\$&');
}
function analysisMarkdown(record) {
  const value = validateImageAnalysis(record.result,record.occurrenceId);
  const sections = ['**이미지 설명 · AI 생성**',plainMarkdown(value.description)];
  if (value.visibleText) sections.push('**이미지에서 읽은 텍스트**',plainMarkdown(value.visibleText));
  if (value.uncertainties.length) sections.push('**확인 필요**',...value.uncertainties.map((text) => '- ' + plainMarkdown(text)));
  return '\n\n' + sections.join('\n\n') + '\n\n';
}
// Keep the original block IDs/ordinals. Descriptions live only in Wiki drafts;
// their source spans still point at the immutable original image blocks.
function withImageDescriptions(body, ir, records = []) {
  const byOccurrence = new Map(records.map((record) => [record.occurrenceId,record]));
  const images = managedImages(body);
  const blocks = [], parts = [];
  let offset = 0;
  for (const block of ir.blocks) {
    let next = '', cursor = block.startUtf16;
    for (const image of images.filter((image) => image.startUtf16 >= block.startUtf16 && image.endUtf16 <= block.endUtf16)) {
      const record = byOccurrence.get(image.occurrenceId);
      if (!record) continue;
      if (record.blobId !== image.blobId) fail('knowledge_image_analysis_source_changed');
      next += body.slice(cursor,image.endUtf16) + analysisMarkdown(record);
      cursor = image.endUtf16;
    }
    next += body.slice(cursor,block.endUtf16);
    parts.push(next);
    blocks.push({...block,startUtf16:offset,endUtf16:offset+next.length,estimatedTokens:Math.ceil(Buffer.byteLength(next)/3)});
    offset += next.length;
    if (offset > LIMITS.textBytes) fail('knowledge_image_analysis_output_limit');
  }
  const enriched = parts.join('');
  boundedText(enriched,LIMITS.textBytes,'wiki_generation_context');
  return {body:enriched,ir:{...ir,canonicalHash:hash(enriched),blocks,images:managedImages(enriched)}};
}
function planningDescriptions(records) {
  // Full transcriptions remain in the Wiki. Compact planning context keeps a
  // scanned page from exceeding the split model's single-block input budget.
  return records.map((record) => ({...record,result:{...record.result,description:record.result.description.slice(0,400),
    visibleText:record.result.visibleText.slice(0,800),uncertainties:record.result.uncertainties.slice(0,2).map((value) => value.slice(0,100))}}));
}
function fitGeneratedSections(sections, generated, maxChars) {
  const result = [];
  for (const section of sections) {
    let first = section.first, part = 1;
    for (let i = first; i <= section.last; i++) {
      if (sliceBlocks(generated.body,generated.ir,i,i).length > maxChars) fail('knowledge_atomic_block_too_large');
      if (i > first && sliceBlocks(generated.body,generated.ir,first,i).length > maxChars) {
        result.push({...section,first,last:i-1,title:section.title + ' (' + part++ + ')'}); first = i;
      }
    }
    result.push({...section,first,title:section.title + (part > 1 ? ' (' + part + ')' : '')});
  }
  if (result.length > LIMITS.pages) fail('knowledge_page_count_limit');
  return result;
}
module.exports = {analyzeImages,validateImageAnalysis,withImageDescriptions,analysisMarkdown,planningDescriptions,fitGeneratedSections};
