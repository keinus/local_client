const {hash, fail, checkAbort, boundedText, LIMITS} = require('./contracts');
const {buildChatBody,extractJson} = require('../llmClient');
const {generationCompletion} = require('./generationActivity');
const {resolveOpenAiModelProfile} = require('../openAiModelProfile');
const {loadPrompt} = require('../promptResources');
const {fetchLmStudioModels,loadedModelContext} = require('../lmStudioContext');
const {compositionV3Schema}=require('./compositionV3Schema');
const {createCompositionReferences}=require('./compositionReferences');
const {createCompositionTokenizer}=require('./compositionTokenizer');
const {compositionRequestRuntime,compositionTimeouts}=require('./compositionRuntime');
const {safeDiagnosticValue}=require('../errorDiagnostics');
const {parseCompositionJson}=require('./compositionJson');

async function createCompositionClient(options) {
  const {runtime,checkpoint,signal,onActivity,onProgress,budget={used:0}} = options;
  const requestRuntime=compositionRequestRuntime(runtime),timeouts=compositionTimeouts(runtime?.compositionTimeouts);
  const simple=options.protocolVersion===4;
  const version=simple ? 4 : 3, attempts=simple ? 2 : 4;
  if (!runtime?.model || !runtime?.baseUrl) fail('knowledge_llm_not_configured');
  const profile = resolveOpenAiModelProfile(runtime.model,runtime.modelMeta,runtime.modelOverrides);
  const loaded = await fetchLmStudioModels(runtime,{fetchImpl:runtime.fetchImpl,signal});
  let tokenizer=simple ? await createCompositionTokenizer(runtime,loaded,signal) : null;
  async function countText(value) {
    if (!tokenizer) return null;
    try {return {tokens:await tokenizer.countText(value),...tokenizer.identity};}
    catch(error) {await tokenizer.close();tokenizer=null;checkAbort(signal);return null;}
  }
  async function close() {await tokenizer?.close();}
  const modelContext = loadedModelContext(loaded,runtime.model)?.contextWindowTokens || profile.limit.context || 8192;
  const contextTokens = simple ? modelContext : Math.min(100000,modelContext);
  const outputTokens = Math.min(simple ? 20000 : 12000,profile.limit.output || (simple ? 20000 : 12000),Math.floor(contextTokens/3));
  // v4 uses the model's input/output budget, not the unrelated chat/RAG byte cap.
  // A real upstream 413 may still establish a transport limit for this client.
  let maxBytes = simple ? Infinity : Math.min(...[runtime.maxBodyBytes,runtime.upstreamMaxBytes,100000].map(Number).filter((n) => n>0));
  let inputTokens = Math.min(profile.limit.input || Infinity,contextTokens-outputTokens-2048);
  const system = loadPrompt(simple ? 'wiki/compose-simple.system.md' : 'wiki/compose-v3.system.md');
  const promptVersion = hash(system+(simple ? '\nprotocol:4\nwriter-metadata-reserve:1' : '\nreferenceEncoding:1'));
  const usage = [], audit = [];
  const phaseLabels={structure:'문서 구조 분석',source_analysis:'원문 검사 항목 분석',checklist_review:'검사 목록과 원문 대조',plan:'Wiki 분할 계획',boundary:'Wiki 경계 검토',write:'Wiki 본문 작성',repair:'문제 구간 수정',audit:'검사 항목별 Wiki 대조',independent:'Wiki 독립성 검수',editorial:'Wiki 편집 품질 검수',answers:'질문 답변 대조',metadata:'문서 정보 작성',metadata_audit:'문서 정보 검수'};
  if (simple) Object.assign(phaseLabels,{generate:'Wiki 생성 또는 작성 범위 계획',plan:'작성 범위 분할 계획',write:'작성 범위 본문 작성',review:'원문 대조 검수',review_verify:'검수 후보 확인',review_confirm:'검수 지적 재판정'});
  // The small v4 contract is validated locally; compatible servers do not all
  // implement json_object mode, and negotiating it adds an unnecessary call.
  let jsonMode = !simple && profile.capabilities.structuredOutput ? 'schema' : 'none';
  let reasoning: any = profile.qwen && profile.qwen.reasoning.canDisable !== false ? {reasoning_effort:'none'} : {};
  function responseLimits(stage,payload) {
    if(!simple) return {limit:outputTokens,metadataReserve:0};
    // Planned titles belong to the application. Reserve their complete UTF-8
    // envelope so setting them locally remains safe even without a tokenizer.
    const metadataReserve=simple && stage==='write' ? Buffer.byteLength(JSON.stringify({title:payload.unit?.title || '',summary:''}))+32 : 0;
    const limit=simple && ['plan','review','review_verify','review_confirm'].includes(stage) ? Math.min(outputTokens,['plan','review_confirm'].includes(stage) ? 4096 : 6144) :
      Math.min(outputTokens,20000-metadataReserve);
    return {limit,metadataReserve};
  }
  function build(stage,payload,correction='',references=createCompositionReferences(payload)) {
    const {limit}=responseLimits(stage,payload);
    const sections=system.split(/\n\n(?=stage )/);
    const instruction=sections[0]+'\n\n'+sections.slice(1).filter((part) => part.split(':')[0].split(/\s+or\s+|\s+/).includes(stage)).join('\n\n');
    return buildChatBody({runtime,temperature:0.1,includeDefaultExtraBody:false,
      responseFormat:jsonMode==='schema' ? compositionV3Schema(stage) : jsonMode==='json' ? {type:'json_object'} : undefined,
      messages:[{role:'system',content:instruction},{role:'user',content:JSON.stringify({stage,...(simple ? payload : references.encode(payload)),...(simple && stage==='write' ? {responseTokenLimit:limit} : {}),userInstructions:['generate','plan','write','repair','metadata'].includes(stage) ? options.instructions || '' : '',...(correction ? {correction:simple ? correction : references.correction(correction)} : {})})}],
      extraBody:{...reasoning,[profile.maxOutputTokensParam === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens']:limit}});
  }
  function measure(request) {
    const wireBytes = Buffer.byteLength(JSON.stringify(request));
    // One UTF-8 byte per token is a conservative text bound, unlike bytes/3.
    // Count the entire wire envelope (including schema) and reserve chat framing.
    const inputUpperBound = wireBytes+256;
    const reservedOutput = simple ? Number(request.max_completion_tokens ?? request.max_tokens) : outputTokens;
    const availableInput = Math.min(profile.limit.input || Infinity,inputTokens+outputTokens-reservedOutput);
    return {wireBytes,inputUpperBound,outputTokens:reservedOutput,contextTokens,maxBytes:Number.isFinite(maxBytes) ? maxBytes : null,inputTokens:availableInput};
  }
  function fits(stage,payload) {
    const m = measure(build(stage,payload));
    return m.wireBytes+1200 <= maxBytes && m.inputUpperBound+1200 <= m.inputTokens;
  }
  async function measureAsync(request) {
    const m:any=measure(request);
    m.tokenCountMethod='utf8-upper-bound';
    if (tokenizer) {
      try {m.inputUpperBound=await tokenizer.countMessages(request.messages);m.tokenCountMethod='model-tokenizer';}
      catch(error) {await tokenizer.close();tokenizer=null;checkAbort(signal);}
    }
    return m;
  }
  async function fitsAsync(stage,payload) {
    const m=await measureAsync(build(stage,payload));
    return m.wireBytes+1200<=maxBytes && m.inputUpperBound+1200<=m.inputTokens;
  }
  async function request(key,stage,payload,validate) {
    checkAbort(signal);
    const {limit:responseLimit,metadataReserve}=responseLimits(stage,payload);
    const finalLimit=responseLimit+metadataReserve;
    const inputHash=hash(JSON.stringify({version,payload,stage,promptVersion,model:runtime.model,endpoint:hash(runtime.baseUrl),contextTokens,outputTokens,instructions:options.instructions || ''}));
    let correction='';
    const cacheKey='compose-v'+version+':'+key;
    const cached=checkpoint?.get(cacheKey,inputHash);
    if (cached) {
      try {const value=validate(structuredClone(cached.rawValue ?? cached.value),{outputTokens:finalLimit,usage:cached.usage}); audit.push({step:key,stage,cached:true,measurement:cached.measurement});return value;}
      catch (error) {correction=String(error.message || error.code).slice(0,800);}
    }
    const references=createCompositionReferences(payload);
    const phase=phaseLabels[stage] || stage;
    const maxAttempts=simple && ['review_verify','review_confirm'].includes(stage) ? 1 : attempts;
    for (let attempt=0;attempt<maxAttempts;attempt++) {
      checkAbort(signal);
      let requestBody=build(stage,payload,correction,references), measurement=await measureAsync(requestBody);
      if (measurement.wireBytes>maxBytes || measurement.inputUpperBound>measurement.inputTokens) {
        if (correction) {requestBody=build(stage,payload,'',references);measurement=await measureAsync(requestBody);}
        if (measurement.wireBytes>maxBytes || measurement.inputUpperBound>measurement.inputTokens) {
          const error:any=new Error('knowledge_request_budget');error.code='knowledge_request_budget';error.details=measurement;throw error;
        }
      }
      budget.used++;
      onProgress?.({phase,current:audit.length+1,total:audit.length+1,calls:budget.used});
      const auditEntry:any={step:key,stage,attempt:attempt+1,measurement,timeouts,...(metadataReserve ? {metadataReserveTokens:metadataReserve} : {})};
      audit.push(auditEntry);
      const outputGuard=new AbortController(),payloadText=JSON.stringify(payload);let outputTail='';
      const guardedActivity=(event) => {
        if (event.type==='delta' && event.content) {
          outputTail=(outputTail+event.content).slice(-1024);
          const repeated=outputTail.match(/([?\uFFFD])\1{511,}/)?.[0];
          // Preserve literal source data; only stop repetition absent from input.
          if (repeated && !payloadText.includes(repeated.slice(0,512))) outputGuard.abort('knowledge_model_degenerate_output');
        }
        onActivity?.(event.type==='error' && outputGuard.signal.aborted ? {...event,content:'모델이 의미 없는 문자를 반복하여 요청을 중지했습니다. 완료한 단계는 보관됩니다.'} : event);
      };
      let result;
      try {
        result=await generationCompletion({runtime:requestRuntime,body:requestBody,signal:signal ? AbortSignal.any([signal,outputGuard.signal]) : outputGuard.signal,fetchImpl:runtime.fetchImpl,
          ...(simple ? {disableBodyByteLimit:true,skipContextWindowPreflight:measurement.tokenCountMethod==='model-tokenizer',modelProfile:{...profile,limit:{...profile.limit,context:contextTokens}}} : {}),
          reasoningAsContent:false,timeoutCode:'knowledge_llm_timeout'},{onActivity:guardedActivity,phase,attempt:attempt+1});
        auditEntry.timing=result.completion.timing;
        auditEntry.finishReason=result.completion.finishReason || result.completion.finish_reason || '';
        auditEntry.usage=safeDiagnosticValue(result.completion.usage || null);
        auditEntry.responseCharacters={content:String(result.completion.content || '').length,reasoning:String(result.completion.reasoningContent || '').length};
        if (outputGuard.signal.aborted) fail('knowledge_model_degenerate_output');
      }
      catch (error) {
        auditEntry.error=safeDiagnosticValue({code:error.code,message:error.message,errorDetails:error.errorDetails});
        checkAbort(signal);
        if (outputGuard.signal.aborted) fail('knowledge_model_degenerate_output');
        if (['context_window_input_too_large','upstream_input_too_large'].includes(error.code)) {inputTokens=Math.floor(inputTokens*0.75);fail('knowledge_request_budget');}
        // Some compatible servers fail inside their constrained-decoding grammar.
        // Retry without server-side grammar, retaining the exact local validator.
        if (attempt<maxAttempts-1 && jsonMode!=='none' && error.code==='provider_stream_error' && /Unexpected empty grammar stack|failed to (?:parse|compile|initialize).{0,40}grammar|grammar.{0,60}(?:exception|sampler|sampling)/i.test(String(error.message || ''))) {
          jsonMode='none';
          onActivity?.({type:'note',phase,content:'모델 서버의 JSON 형식 생성 오류로 호환 모드를 사용합니다. 응답 항목과 근거 검증은 동일하게 수행합니다.'});
          continue;
        }
        throw error;
      }
      checkAbort(signal);
      if (!result.completion.ok) {
        const status=result.completion.status, detail=String(result.completion.errorText || '');
        auditEntry.error=safeDiagnosticValue({code:'knowledge_llm_http_'+status,status,responseBody:detail});
        if ([400,422].includes(status) && jsonMode!=='none' && /response_format|json.?mode|json_schema|structured/i.test(detail)) {jsonMode=jsonMode==='schema' ? 'json' : 'none';continue;}
        if ([400,422].includes(status) && Object.keys(reasoning).length && /reasoning|thinking/i.test(detail)) {reasoning={};continue;}
        if (status===413) {maxBytes=Math.floor(Math.min(maxBytes,measurement.wireBytes)*0.75);fail('knowledge_request_budget');}
        if ([400,422].includes(status) && /context.{0,30}(length|window|limit)|too many tokens|maximum.{0,20}token/i.test(detail)) {inputTokens=Math.floor(inputTokens*0.75);fail('knowledge_request_budget');}
        if ([408,429,500,502,503,504].includes(status) && attempt<maxAttempts-1) continue;
        fail('knowledge_llm_http_'+status);
      }
      if (/length|max_tokens|token_limit/.test(auditEntry.finishReason) || simple && Number(result.completion.usage?.completion_tokens)>responseLimit) {
        auditEntry.error={code:'knowledge_composition_output_limit'};
        fail('knowledge_composition_output_limit');
      }
      try {
        const text=boundedText(String(result.completion.content || ''),LIMITS.textBytes,'composition_response').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
        let wireValue=extractJson(text);
        if(simple && !wireValue) {
          const recovered=parseCompositionJson(text);
          wireValue=recovered.value;
          if(recovered.repairedEscapes)auditEntry.repairedJsonEscapes=recovered.repairedEscapes;
        }
        if (!wireValue || typeof wireValue!=='object' || Array.isArray(wireValue)) fail('knowledge_invalid_composition_json');
        const parsed=simple ? wireValue : references.decode(wireValue,stage==='write' || stage==='repair');
        const value=validate(parsed,{outputTokens:finalLimit,usage:result.completion.usage});
        checkpoint?.put(cacheKey,inputHash,{value:structuredClone(value),rawValue:structuredClone(parsed),wireValue:structuredClone(wireValue),references:references.mapping,promptVersion,usage:result.completion.usage || null,measurement});
        usage.push(result.completion.usage || null);return value;
      } catch (error) {
        auditEntry.validationError=safeDiagnosticValue({code:error.code,message:error.message});
        correction=String(error.message || error.code).slice(0,800);
        onActivity?.({type:'note',phase:stage,content:'응답 형식을 다시 확인합니다. ('+(attempt+1)+'/'+maxAttempts+')'});
        if (error.code==='knowledge_composition_output_limit' || attempt===maxAttempts-1) throw error;
      }
    }
    fail('knowledge_composition_failed');
  }
  return {request,fits,fitsAsync,measure,measureAsync,countText,close,build,usage,audit,promptVersion,contextTokens,outputTokens};
}
module.exports={createCompositionClient};
