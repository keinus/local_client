const assert=require('node:assert/strict');
const {buildReviewChecks,verifyReview,numericValues,verificationPayload}=require('../src/knowledge/reviewVerification');
const {reviewWikis,qualitySummary}=require('../src/knowledge/wikiComposerSimple');
const {composeWikisSimple:composeWikis}=require('../src/knowledge/wikiComposerSimple');
const {documentIr}=require('../src/knowledge/documentIr');
const {createCompositionClient}=require('../src/knowledge/compositionClient');

async function run() {
  const numbers=numericValues('0.0037 3.7e-3 3.7 × 10⁻³ 3.7×10\n−3');
  assert.equal(new Set(numbers.map(row=>row.value)).size,1,'scientific notation and line breaks must not invent missing values');
  assert.equal(numbers.at(-1).raw,'3.7×10\n−3','candidate quotations retain the original minus sign');
  assert.equal(numericValues('84.483.4 2.3.1').length,0,'joined decimal cells and section numbers are ambiguous, not known missing scalars');
  const unchanged=buildReviewChecks('Calibration: 3.7 × 10⁻³.',[{id:1,body:'교정값: 0.0037.'}],[]);
  assert(!unchanged.checks.some(row=>row.category==='numbers'));
  const source='Calibration uses 0.0037, not 0.0041. The new actuator replaces the old relay.\n\nReferences\nA. Author. The theory of a sensor is applicable to light. 2023.';
  const wikis=[{id:1,title:'교정',summary:'',tags:[],body:'교정에는 0.0041을 사용합니다. 새 actuator가 기존 relay에 추가됩니다.\n\n## 참고 문헌\nA. Author. The theory of a sensor is applicable to light. 2023.'}];
  const candidates=buildReviewChecks(source,wikis,[]);
  assert(candidates.checks.some(row=>row.category==='numbers'));
  assert(candidates.checks.some(row=>row.category==='relation'));
  assert(!candidates.checks.some(row=>row.category==='language'),'bibliography prose is allowed');
  for(const check of candidates.checks) {
    assert.equal(source.slice(check.source.startUtf16,check.source.endUtf16),check.source.text);
    for(const part of check.translations)assert.equal(wikis[part.wiki-1].body.slice(part.startUtf16,part.endUtf16),part.text);
  }
  const many=buildReviewChecks(Array.from({length:120},(_,i)=>'Experiment '+i+': '+('padding '.repeat(80))+' Only sensor '+i+' was tested.\n').join(''),[{id:1,body:'sensor 실험 기록'}],[]);
  assert.equal(many.checks.length,20);
  assert(many.remainingCandidates>0,'the cap cannot silently declare unchecked candidates passed');
  const packed=verificationPayload(candidates.checks,source);
  for(const check of packed.checks){
    assert(source.includes(check.source));
    assert(check.translations.every(part=>wikis.some(wiki=>wiki.id===part.wiki&&wiki.body.includes(part.text))));
  }
  assert(!packed.sources,'each case carries its own evidence without cross-case references');

  const finding={wiki:1,kind:'distortion',reason:'검수 후보',sourceQuote:'The new actuator replaces the old relay.',wikiQuote:'새 actuator가 기존 relay에 추가됩니다.'};
  const calls=[];
  const client={fits:()=>true,request:async(key,stage,payload,validate)=>{
    calls.push(stage);
    return validate({checks:payload.checks.map(check=>({
      id:check.id,verdict:check.category==='finding' ? 'rejected' : 'uncertain',wiki:1,kind:'uncertain',reason:'근거 확인',sourceQuote:'',wikiQuote:''
    }))});
  }};
  const verified=await verifyReview(client,source,wikis,[finding]);
  assert.deepEqual(calls,['review_verify'],'one batch, never one call per candidate');
  assert(!verified.issues.some(row=>row.reason===finding.reason),'rejected preliminary findings do not leak into final issues');
  const badIds={...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(()=>({id:payload.checks[0].id,verdict:'rejected',reason:'중복'}))})};
  await assert.rejects(verifyReview(badIds,source,wikis,[finding]),/knowledge_invalid_composition_json/);
  const fabricated={...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',wiki:1,kind:'distortion',reason:'잘못된 인용',sourceQuote:'invented source',wikiQuote:wikis[0].body
  }))})};
  const invalid=await verifyReview(fabricated,source,wikis,[]);
  assert(invalid.issues.every(row=>row.kind==='uncertain' && !row.sourceQuote),'an invented quotation cannot become a confirmed semantic defect');
  const implicitWiki=await verifyReview({...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',kind:'distortion',reason:'대체를 추가로 바꿈',
    sourceQuote:finding.sourceQuote,wikiQuote:finding.wikiQuote,sourceMeaning:'새 장치가 기존 장치를 대체',wikiMeaning:'기존 장치에 새 장치를 추가'
  }))})},source,wikis,[finding]);
  assert(implicitWiki.issues.some(row=>row.kind==='distortion'),'a missing Wiki id is resolved only when that case has one possible Wiki');
  const batchStages=[];
  const refuted=await verifyReview({...client,request:async(key,stage,payload,validate)=>{
    batchStages.push(stage);
    return validate({checks:payload.checks.map(check=>stage==='review_confirm' ?
      {id:check.id,verdict:'rejected',reason:'원문과 번역이 같은 의미'} :
      {id:check.id,verdict:'confirmed',wiki:1,kind:'distortion',reason:'검증할 주장',sourceQuote:finding.sourceQuote,wikiQuote:finding.wikiQuote})});
  }},source,wikis,[finding]);
  assert.deepEqual(batchStages,['review_verify','review_confirm'],'one bounded discovery and one adjudication batch, never per-finding calls');
  assert(refuted.issues.length>0&&refuted.issues.every(row=>row.kind==='uncertain'),'conflicting judges must not silently pass a potentially real defect');
  assert(refuted.verification.candidateIssues.length>0,'rejected candidates remain available for audit');
  const repeated=await verifyReview({...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',kind:'omission',reason:'실험값 누락',sourceQuote:'0.0037',wikiQuote:''
  }))})},'Trial A uses 0.0037. Trial B also uses 0.0037.',[{id:1,body:'Trial: 두 실험의 설명입니다.'}],[]);
  assert(repeated.issues.some(row=>row.kind==='omission'&&row.sourceEvidence.matches.length===2),'repeated quoted values are real evidence, with every location retained');
  const captionOnly=await verifyReview({...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',kind:'omission',reason:'실험값 누락',sourceQuote:'Calibration results.',wikiQuote:''
  }))})},'Calibration results. A = 0.0037.',[{id:1,body:'Calibration: 교정 결과입니다.'}],[]);
  assert(captionOnly.issues.length>0&&captionOnly.issues.every(row=>row.kind==='uncertain'&&!row.verification.numericEvidence),'a caption without any missing value cannot substantiate numerical omission');
  const english='The calibration procedure is performed with a fresh reference sample.';
  const language=await verifyReview({...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',kind:'distortion',reason:'영어 본문 미번역',sourceQuote:english
  }))})},english,[{id:1,body:english}],[]);
  assert(language.issues.some(row=>row.kind==='distortion'&&row.wikiQuote===english&&row.verification.wikiQuoteOrigin==='candidate-focus'),'a missing language quote uses the exact selected sentence, never invented text');
  const localOmission={...client,request:async(key,stage,payload,validate)=>validate({checks:payload.checks.map(check=>({
    id:check.id,verdict:'confirmed',wiki:1,kind:'omission',reason:'일부 발췌에 보이지 않음',sourceQuote:'The new actuator replaces the old relay.',wikiQuote:''
  }))})};
  const local=await verifyReview(localOmission,source,wikis,[finding]);
  assert(local.issues.filter(row=>row.verification.category!=='numbers').every(row=>row.kind==='uncertain'),'cropped passages cannot prove global absence');
  const unsupported=await verifyReview({...client,request:async(key,stage,payload,validate)=>localOmission.request(key,stage,payload,value=>validate({
    checks:value.checks.map(row=>({...row,kind:'unsupported',wikiQuote:finding.wikiQuote}))
  }))},source,wikis,[finding]);
  assert(unsupported.issues.some(row=>row.verification.grounded && row.kind==='uncertain' && !row.verification.scopeSufficient),'a quoted local passage cannot establish absence of support elsewhere in the source');
  const incomplete=(await reviewWikis({fits:()=>true,request:async(key,stage,payload,validate)=>{
    if(stage==='review_verify')throw Object.assign(new Error('network down'),{code:'network_down'});
    return validate({issues:[],summary:'초기 검수'});
  }},source,wikis))[0];
  assert(!incomplete.complete);
  assert.equal(qualitySummary([{...wikis[0],qualityReport:incomplete}]).status,'unreviewed');

  // Exercise the actual transport: follow-up failures get no retry or rewrite.
  const stages=[];
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'fixture',modelMeta:{context_length:100000,max_output_tokens:20000},fetchImpl:async(url,init)=>{
    const payload=JSON.parse(JSON.parse(init.body).messages.at(-1).content);
    stages.push(payload.stage);
    if(payload.stage==='review_verify')return new Response('unavailable',{status:503});
    const value=payload.stage==='generate' ? {mode:'single',wiki:{title:'교정',tags:[],body:wikis[0].body}} : {issues:[],summary:'초기 검수'};
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
  }};
  const result=await composeWikis({body:source,ir:documentIr(source),runtime,imageMode:'off'});
  assert.deepEqual(stages,['generate','review','review_verify']);
  assert.equal(result.items[0].body,wikis[0].body);
  assert.equal(result.qualityReport.status,'unreviewed');
  const confirmationStages=[];
  const confirmationFailure=await composeWikis({body:source,ir:documentIr(source),imageMode:'off',runtime:{...runtime,fetchImpl:async(url,init)=>{
    const payload=JSON.parse(JSON.parse(init.body).messages.at(-1).content);confirmationStages.push(payload.stage);
    if(payload.stage==='review_confirm')return new Response('unavailable',{status:503});
    const value=payload.stage==='generate' ? {mode:'single',wiki:{title:'교정',tags:[],body:wikis[0].body}} :
      payload.stage==='review' ? {issues:[],summary:'초기 검수'} :
      {checks:payload.checks.map(check=>({id:check.id,verdict:'confirmed',wiki:1,kind:'distortion',reason:'검증 후보',sourceQuote:finding.sourceQuote,wikiQuote:finding.wikiQuote}))};
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
  }}});
  assert.deepEqual(confirmationStages,['generate','review','review_verify','review_confirm']);
  assert.equal(confirmationFailure.qualityReport.status,'unreviewed','adjudication failure must not silently approve candidate findings');
  assert.equal(confirmationFailure.items[0].body,wikis[0].body);
  const reasoningRuntime={...runtime,modelMeta:{...runtime.modelMeta,qwen:{reasoning:{mode:'effort',supportedEfforts:['low'],canDisable:true}}}};
  const reasoningClient=await createCompositionClient({runtime:reasoningRuntime,protocolVersion:4});
  try {
    const verify=reasoningClient.build('review_verify',{}),confirm=reasoningClient.build('review_confirm',{}),full=reasoningClient.build('review',{}),write=reasoningClient.build('write',{unit:{title:'검증'}});
    assert.equal(verify.reasoning_effort,'none');
    assert.equal(verify.max_tokens,6144);
    assert.equal(confirm.reasoning_effort,'none');
    assert.equal(confirm.max_tokens,4096,'compact adjudication has a smaller bounded output budget');
    assert.equal(full.reasoning_effort,'none');
    assert.equal(full.max_tokens,6144);
    assert.equal(write.reasoning_effort,'none');
    assert(write.max_tokens<=20000,'verification reasoning never changes the Wiki cap');
  } finally {await reasoningClient.close();}
  console.log('SMOKE PASS: bounded discovery/adjudication, quote/scope gates, no retry loop');
}
if(require.main===module)run().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
module.exports={run};
