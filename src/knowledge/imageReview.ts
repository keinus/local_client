const {boundedText,checkAbort,fail,hash} = require('./contracts');
const {buildChatBody,extractJson} = require('../llmClient');
const {generationCompletion} = require('./generationActivity');
const {loadPrompt} = require('../promptResources');

function visionMeasurement(requestBody,picture,profile,budget,maxRequestBytes) {
  const wireBytes=Buffer.byteLength(JSON.stringify(requestBody));
  if (wireBytes>maxRequestBytes) fail('knowledge_image_request_limit');
  if (!budget.contextLimit) return {wireBytes};
  const envelope=structuredClone(requestBody);
  for (const message of envelope.messages) if (Array.isArray(message.content)) {
    for (const part of message.content) if (part.type==='image_url') part.image_url.url='[image]';
  }
  const contextTokens=Math.min(100000,budget.contextLimit,profile.limit.context || 8192);
  const outputTokens=requestBody.max_completion_tokens || requestBody.max_tokens || 8192;
  const inputUpperBound=Buffer.byteLength(JSON.stringify(envelope))+256+32768;
  // This is a conservative reservation for a single <=2048px image, not a
  // provider-specific image tokenizer. Uncertain visual reading never passes.
  if (inputUpperBound+outputTokens+2048>contextTokens || inputUpperBound>(profile.limit.input || Infinity) || picture.width>2048 || picture.height>2048) fail('knowledge_image_model_context');
  return {wireBytes,inputUpperBound,outputTokens,contextTokens};
}

async function reviewImage({runtime,picture,result,profile,budget,maxRequestBytes,signal,onActivity}) {
  const system=loadPrompt('wiki/image-verification.system.md');
  const outputTokens=Math.min(2048,profile.limit.output || 2048);
  const promptVersion=hash(system);
  for (let attempt=0;attempt<2;attempt++) {
    checkAbort(signal);
    const requestBody=buildChatBody({runtime,includeDefaultExtraBody:false,temperature:0.1,
      messages:[{role:'system',content:system},{role:'user',content:[
        {type:'text',text:JSON.stringify({analysis:result})},
        {type:'image_url',image_url:{url:'data:image/jpeg;base64,'+Buffer.from(picture.bytes).toString('base64'),detail:'high'}}
      ]}],extraBody:{[profile.maxOutputTokensParam==='max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens']:outputTokens}});
    try {
      const measurement=visionMeasurement(requestBody,picture,profile,budget,maxRequestBytes);
      if (++budget.used>(budget.maxCalls ?? 64)) fail('knowledge_call_budget_exhausted');
      const out=await generationCompletion({runtime:{...runtime,maxBodyBytes:maxRequestBytes,overallTimeoutMs:180000},body:requestBody,
        signal,fetchImpl:runtime.fetchImpl,reasoningAsContent:false,timeoutCode:'knowledge_image_analysis_timeout'},
        {onActivity,phase:'이미지 원문 대조',attempt:attempt+1});
      checkAbort(signal);
      if (!out.completion.ok || /length|max_tokens|token_limit/.test(out.completion.finishReason || '')) fail('knowledge_image_review_incomplete');
      const value=extractJson(String(out.completion.content || '').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
      if (!value || !['complete','incomplete','uncertain'].includes(value.status) || !Array.isArray(value.issues) || value.issues.length>10) fail('knowledge_image_review_invalid');
      const issues=value.issues.map((v) => boundedText(v,800,'image_review_issue').trim());
      if (value.status==='complete' && issues.length) fail('knowledge_image_review_invalid');
      return {status:value.status,issues,promptVersion,measurement};
    } catch (error) {
      checkAbort(signal);
      if (attempt===1 || /budget|context|limit/.test(error.code || '')) return {status:'uncertain',issues:['이미지와 판독 결과 대조 미완료'],promptVersion};
    }
  }
}

module.exports={visionMeasurement,reviewImage};
