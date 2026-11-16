const assert=require('node:assert/strict');
const {composeWikisSimple:composeWikis}=require('../src/knowledge/wikiComposerSimple');
const {documentIr}=require('../src/knowledge/documentIr');
const {validateDraft}=require('../src/knowledge/coverageValidator');
const {withinWikiTokenLimit,qualitySummary,recheckWikiSimple}=require('../src/knowledge/wikiComposerSimple');
const {simpleReply}=require('./knowledge-composition-simple-fixture');
const {hash}=require('../src/knowledge/contracts');

function fixture(reply=simpleReply,maxBodyBytes=33000,contextTokens=100000) {
  const requests=[],cache=new Map();let active=0;
  const runtime:any={baseUrl:'http://127.0.0.1:1/v1',model:'qwen3.8-27b',maxBodyBytes,
    modelMeta:{context_length:contextTokens,max_output_tokens:32768},
    fetchImpl:async (_url,options)=>{
      assert.equal(++active,1,'generation requests must be sequential');
      try {
        const request=JSON.parse(options.body),payload=JSON.parse(request.messages.at(-1).content);
        assert(Buffer.byteLength(options.body)+request.max_tokens+2304<=contextTokens,'respect the model context, including output reserve');
        assert(request.max_tokens<=20000 && request.max_tokens>0,'cap the actual API output parameter');
        requests.push({request,payload});const value=await reply(payload,requests.length);
        if (value?.httpStatus) return new Response(JSON.stringify({error:{message:value.errorMessage}}),{status:value.httpStatus});
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value?.raw ?? value)},finish_reason:value?.finish || 'stop'}],usage:{completion_tokens:value?.tokens ?? 100}}),{status:200});
      } finally {active--;}
    }};
  const checkpoint={get:(key,digest)=>cache.get(key+digest),put:(key,digest,value)=>cache.set(key+digest,value)};
  return {requests,runtime,checkpoint};
}
const input=body=>({body,ir:documentIr(body),title:'A technical guide',imageMode:'off',reviewMode:'baseline'});
const plan={mode:'split',document:{title:'Complete operating guide'},pages:[{title:'Operation',scope:'Operating rule and its conditions',startQuote:''},{title:'Recovery',scope:'Recovery steps and exceptions',startQuote:'Recovery requires a backup.'}]};
async function runSimpleSmoke() {
  const source='Operate at 4 units only below 30 C.\n\nRecovery requires a backup. Never remove the backup before verification.';
  let f=fixture(),completed=[];
  const args={...input(source),...f,instructions:'Keep conditions',onWikiCompleted:value=>completed.push(value)};
  const result=await composeWikis(args);
  assert.equal(result.compositionVersion,4);assert.equal(result.items.length,1);assert.equal(result.maxWikiTokens,20000);
  assert.deepEqual(f.requests.map(r=>r.payload.stage),['generate','review'],'single generation and one read-only review');
  assert.equal(f.requests[0].payload.source,source);assert.equal(f.requests[1].payload.source,source);
  assert.equal(f.requests[1].payload.wikis[0].body,result.items[0].body);assert.equal(f.requests[1].payload.userInstructions,'');
  assert.equal(f.requests[0].payload.userInstructions,'Keep conditions');assert.equal(result.qualityReport.status,'reviewed');
  assert.equal(result.items[0].summary,'','a complete rewrite does not need a generated summary');
  assert.equal(result.qualityReport.scope,'source-fidelity');
  const writingPrompt=f.requests[0].request.messages[0].content;
  assert.match(writingPrompt,/Rewrite the entire assigned source faithfully in Korean/);
  assert.match(writingPrompt,/Do not summarize, abridge/);
  assert.match(writingPrompt,/startQuote/,'built resources must contain the current source-boundary contract');
  assert.match(writingPrompt,/table rows and cells, captions, footnotes, appendices, citations and references/);
  assert(!writingPrompt.includes('Remove repetition and incidental detail'));
  assert(!writingPrompt.includes('summary:string'),'generation must not request a summary field');
  assert.match(f.requests[1].request.messages[0].content,/Report missing information even when the main conclusion survives/);
  assert.match(f.requests[1].request.messages[0].content,/reviewFocus/,'built resources must contain focused review instructions');
  assert.equal(f.requests[0].request.max_tokens,20000);
  assert.equal(f.requests[1].request.max_tokens,6144,'leave room for concrete findings rather than truncating a long audit');
  assert(!f.requests[1].request.messages[0].content.includes('stage generate'),'review receives no authoring instructions');
  assert.equal(completed.length,2);assert.equal(completed[0].items[0].qualityReport.complete,false,'persist each Wiki before review');
  await composeWikis(args);assert.equal(f.requests.length,2,'checkpoint reuse does not repeat valid requests');
  const draft={...result,wikiOnly:true,items:result.items.map((item,i)=>({...item,id:'i'+i,path:'wiki/test-'+i+'.md'}))};
  assert(validateDraft(draft,source,args.ir,10).valid,'the obsolete character cap does not override a valid generation limit');
  draft.items[0].summary+=' changed';assert.equal(validateDraft(draft,source,args.ir).qualityReport.status,'unreviewed','metadata edits invalidate review');
  draft.items[0].body+=' changed';assert.equal(qualitySummary(draft.items).status,'unreviewed');
  assert(withinWikiTokenLimit(draft.items[0]));draft.items[0].body='가'.repeat(20000);assert(!withinWikiTokenLimit(draft.items[0]));
  assert(validateDraft(draft,source,args.ir).issues.some(issue=>issue.code==='wiki_token_limit'));

  f=fixture(p=>p.stage==='review' ? {httpStatus:400,errorMessage:'Engine unavailable; token=private-fixture-credential'} : simpleReply(p));
  const unavailable=await composeWikis({...input(source),...f});
  assert.equal(unavailable.items[0].body,result.items[0].body,'failed review retains the written draft');
  assert.equal(unavailable.items[0].qualityReport.complete,false,'HTTP rejection is never a successful review');
  assert.equal(f.requests.length,2,'an unsupported HTTP rejection does not repeat inference');
  const httpError=unavailable.audit.find(row=>row.stage==='review').error;
  assert.equal(httpError.code,'knowledge_llm_http_400');
  assert.equal(httpError.status,400);
  assert.match(httpError.responseBody,/Engine unavailable/);
  assert(!httpError.responseBody.includes('private-fixture-credential'),'HTTP diagnostics redact credentials');

  const order=[];f=fixture(p=>{
    if (p.stage==='generate') return plan;
    if (p.stage==='write') {order.push(p.unit.index);return simpleReply(p);}
    assert.equal(p.wikis.length,1);return simpleReply(p);
  });
  const multi=await composeWikis({...input(source),...f,onWikiCompleted:value=>assert.equal(value.stage==='writing' ? value.items.length : value.completedUnits,order.length)});
  assert.deepEqual(order,[1,2]);assert.deepEqual(f.requests.map(r=>r.payload.stage),['generate','write','write','review']);
  assert.equal(multi.items.length,1);assert.equal(multi.writingUnitCount,2);
  assert.equal(f.requests.filter(row=>row.payload.stage==='write').map(row=>row.payload.source).join(''),source,'writers receive every source character exactly once');
  assert.deepEqual(multi.items[0].sourceSpans.map(span=>source.slice(span.startUtf16,span.endUtf16)),f.requests.filter(row=>row.payload.stage==='write').map(row=>row.payload.source));
  assert.equal(multi.items[0].summary,'');
  assert(multi.items[0].writingUnits.every(unit=>unit.summary===''),'plans and writes without summaries merge without retries or synthetic overviews');
  assert(validateDraft({...multi,wikiOnly:true,items:multi.items.map((item,i)=>({...item,id:'s'+i,path:'wiki/s'+i+'.md'}))},source,documentIr(source)).valid,'shared original source is valid provenance');

  f=fixture((p,n)=>p.stage==='generate' ? n===1 ? {mode:'split',pages:[{title:'Same title',scope:'Operating conditions'},{title:' same   TITLE ',scope:'Recovery'}]} : plan : simpleReply(p));
  const distinct=await composeWikis({...input(source),...f});
  assert.deepEqual(distinct.items[0].writingUnits.map(unit=>unit.title),plan.pages.map(page=>page.title));
  assert.equal(f.requests.length,5,'duplicate plan titles get one bounded correction, no separate naming pass');
  assert.match(f.requests[1].payload.correction,/distinct.*titles/);

  let badTitle=true;f=fixture(p=>{
    if (p.stage==='generate') return plan;
    if (p.stage==='write' && badTitle) {badTitle=false;return {...simpleReply(p),title:'Generic document title'};}
    return simpleReply(p);
  });
  const named=await composeWikis({...input(source),...f});
  assert.deepEqual(named.items[0].writingUnits.map(unit=>unit.title),plan.pages.map(page=>page.title));
  assert.equal(f.requests.length,4,'a planned title is applied locally without regenerating the body');
  for(const row of f.requests.filter(row=>row.payload.stage==='write')){
    const reserve=Buffer.byteLength(JSON.stringify({title:row.payload.unit.title,summary:''}))+32;
    assert(row.request.max_tokens+reserve<=20000,'the reserved title envelope cannot exceed the final Wiki token limit');
    assert.equal(row.payload.responseTokenLimit,row.request.max_tokens);
  }

  let echoedPlan=false;f=fixture(p=>{
    if(p.stage==='generate') return plan;
    if(p.stage==='write' && !echoedPlan) {
      echoedPlan=true;
      return {mode:'plan',units:[{title:p.unit.title,scope:p.unit.scope,startQuote:''}]};
    }
    if(p.stage==='write' && p.correction) assert.match(p.correction,/complete Korean rewrite/,'retry requests the body rather than another plan');
    return simpleReply(p);
  });
  const direct=await composeWikis({...input(source),...f});
  assert.equal(direct.writingUnitCount,2,'a plan echo never creates additional writing units');
  assert.deepEqual(f.requests.map(row=>row.payload.stage),['generate','write','write','write','review']);
  assert(direct.items[0].body.includes('Recovery requires a backup.'));
  const directPrompt=f.requests.find(row=>row.payload.stage==='write').request.messages[0].content;
  assert(!directPrompt.includes('startQuote'),'writer has no plan schema');
  assert.match(directPrompt,/Return the written body, not another plan/);

  f=fixture(p=>p.stage==='generate' ? {raw:{},finish:'length'} : p.stage==='plan' ? plan : simpleReply(p));
  const overflow=await composeWikis({...input(source),...f});
  assert.equal(overflow.items.length,1);assert.deepEqual(f.requests.map(r=>r.payload.stage),['generate','plan','write','write','review'],'truncation triggers a smaller plan, never a partial Wiki');
  f=fixture(p=>p.stage==='generate' ? {raw:simpleReply(p),tokens:20001} : p.stage==='plan' ? plan : simpleReply(p));
  assert.equal((await composeWikis({...input(source),...f})).items.length,1,'provider usage exceeding its output limit cannot become a saved Wiki');

  let generatedBody='';f=fixture(p=>{
    if (p.stage==='generate') {const value=simpleReply(p);generatedBody=value.wiki.body;return value;}
    return {issues:[{wiki:1,kind:'distortion',reason:'A value needs checking.',sourceQuote:'invented quotation',wikiQuote:''}],summary:'One issue.'};
  });
  const flagged=await composeWikis({...input(source),...f});
  assert.equal(flagged.items[0].body,generatedBody,'review must never rewrite content');assert.equal(flagged.qualityReport.status,'needs_review');
  assert.equal(flagged.items[0].qualityReport.issues[0].sourceQuote,'','unverified quotes are not shown as evidence');assert.equal(f.requests.length,2);

  f=fixture(p=>p.stage==='review' ? {} : simpleReply(p));
  const failedJudge=await composeWikis({...input(source),...f});assert.equal(failedJudge.items.length,1);assert.equal(failedJudge.qualityReport.status,'unreviewed');
  assert.equal(f.requests.length,3,'malformed review has one bounded correction');
  const recheck=fixture();const checked=await recheckWikiSimple({body:source,item:failedJudge.items[0],runtime:recheck.runtime});assert(checked.complete);
  assert.deepEqual(recheck.requests.map(r=>r.payload.stage),['review','review_verify'],'recheck confirms candidates without rewriting the existing Wiki');

  const large='## Section\n\n한국어와 emoji 🧪. Conditions stay together.\n\n'.repeat(280);
  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Summary',summary:'',tags:[],body:'A compact summary.'}} : simpleReply(p),10000,14000);
  const windowed=await composeWikis({...input(large),...f});
  const generations=f.requests.filter(r=>r.payload.stage==='generate');assert(generations.length>1);
  assert.equal(generations.map(r=>r.payload.source).join(''),large,'input windows cover the exact original, in order');
  assert(generations.every(r=>Buffer.from(r.payload.source).toString()===r.payload.source),'no broken Unicode');
  assert(windowed.warnings.length>0);assert(windowed.items.every(withinWikiTokenLimit));
  const tooSmall=fixture(simpleReply,33000,3000);
  await assert.rejects(composeWikis({...input(source),...tooSmall}),/knowledge_request_budget/,'instructions that cannot fit fail before recursively fragmenting the source');
  assert.equal(tooSmall.requests.length,0);

  // A source that fits the actual model input limit must not be split for the
  // size of a speculative future plan. This uses unrelated synthetic content.
  const edge='Sensor reading. '.repeat(1600);
  const {createCompositionClient}=require('../src/knowledge/compositionClient');
  const probe=fixture(),client=await createCompositionClient({...probe,protocolVersion:4});
  const payload={title:'A technical guide',maxWikiTokens:20000,responseTokenLimit:client.outputTokens,source:edge,sourceWindow:{startUtf16:0,endUtf16:edge.length,partial:false}};
  const inputLimit=client.measure(client.build('generate',payload)).inputUpperBound+1200;
  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Sensor',summary:'',tags:[],body:'Sensor readings.'}} : simpleReply(p));
  f.runtime.modelMeta.max_input_tokens=inputLimit;
  const intact=await composeWikis({...input(edge),...f});assert.equal(intact.warnings.length,0);assert.equal(f.requests[0].payload.source,edge);
  assert(!f.requests[0].request.response_format,'simple generation avoids response-format negotiation');

  // Neither legacy byte cap (33 KB / 100 KB) may fragment a source that fits
  // the actually loaded model. The transport receives both full payloads.
  const fullSource='## Measurement protocol\n\nRecord each reading with its unit and operating conditions.\n\n'.repeat(1500);
  assert(Buffer.byteLength(fullSource)>100000);
  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Measurement protocol',summary:'',tags:[],body:'Record readings, units and operating conditions.'}} : simpleReply(p),33000,206336);
  const transport=f.runtime.fetchImpl;
  f.runtime.contextWindowProvider='lmstudio';
  f.runtime.upstreamMaxBytes=33000;
  f.runtime.modelMeta.context_length=8192;
  f.runtime.fetchImpl=async(url,init)=>init.body ? transport(url,init) : new Response(JSON.stringify({models:[{type:'llm',key:f.runtime.model,loaded_instances:[{id:f.runtime.model,config:{context_length:206336}}]}]}),{status:200});
  const full=await composeWikis({...input(fullSource),...f});
  assert.deepEqual(f.requests.map(r=>r.payload.stage),['generate','review']);
  assert(f.requests.every(r=>r.payload.source===fullSource && !r.payload.sourceWindow.partial));
  assert(full.audit.every(row=>row.measurement.wireBytes>100000 && row.measurement.maxBytes===null));
  assert(full.audit.every(row=>row.measurement.contextTokens===206336));
  assert.equal(full.audit[1].measurement.outputTokens,6144,'review reserves its actual response budget');
  assert.equal(full.qualityReport.status,'reviewed');
  assert.equal(full.warnings.length,0);

  f=fixture();f.runtime.modelMeta.max_output_tokens=1024;
  await composeWikis({...input(source),...f});
  assert(f.requests.every(row=>row.request.max_tokens===1024),'respect a smaller model output limit');

  f=fixture();let rejectedRequests=0;
  f.runtime.fetchImpl=async()=>{rejectedRequests++;return new Response('Request too large',{status:413});};
  await assert.rejects(composeWikis({...input(source),...f}),/knowledge_request_budget/);
  assert.equal(rejectedRequests,1,'an actual server body limit fails promptly rather than retrying forever');

  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Long body',summary:'',tags:[],body:'a'.repeat(45000)}} : simpleReply(p));
  const longWiki=await composeWikis({...input(source),...f});
  assert(withinWikiTokenLimit(longWiki.items[0]));assert(longWiki.items[0].body.length>40000,'valid token-bounded output is not cut at the former character ceiling');
  longWiki.items[0].body+=' edited';assert(!withinWikiTokenLimit(longWiki.items[0]),'an edited body cannot reuse the original generation receipt');

  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Summary',summary:'',tags:[],body:'b'.repeat(9000)}} : {issues:[{wiki:1,kind:'omission',reason:'Not in this Wiki fragment.',sourceQuote:'',wikiQuote:''}],summary:'A partial check.'},12000,14000);
  const partial=await composeWikis({...input('A short original.'),...f});
  assert.equal(partial.items[0].qualityReport.limited,true);assert.equal(partial.qualityReport.status,'needs_review');
  assert.equal(partial.items[0].qualityReport.issues.length,0,'partial Wiki windows cannot establish omissions from the whole Wiki');

  // Boundary near the context ceiling must use a few substantial windows,
  // never dozens of tiny Wiki fragments against nearly full-size originals.
  const reviewSource='Generic measurement conditions.\n'.repeat(810);
  f=fixture(p=>p.stage==='generate' ? {mode:'single',wiki:{title:'Measurements',summary:'m'.repeat(650),tags:[],body:('## Results\n\n'+'Measured values and their limits. '.repeat(30)+'\n\n').repeat(32)}} : simpleReply(p),33000,60000);
  const bounded=await composeWikis({...input(reviewSource),...f});
  const reviewCalls=f.requests.filter(r=>r.payload.stage==='review');
  assert(reviewCalls.length<=4,'review batching must not degenerate into tiny fragments');
  assert.equal(bounded.items.length,1);assert.equal(bounded.qualityReport.status,'needs_review','limited comparison is not an unqualified pass');

  const abort=new AbortController();f=fixture(p=>p.stage==='generate' ? plan : simpleReply(p));
  await assert.rejects(composeWikis({...input(source),...f,signal:abort.signal,onWikiCompleted:()=>abort.abort()}),/knowledge_canceled/);
  assert.deepEqual(f.requests.map(r=>r.payload.stage),['generate','write'],'cancel stops after preserving the completed page');
  const resumed=await composeWikis({...input(source),...f});assert.equal(resumed.items.length,1);assert.equal(f.requests.filter(r=>r.payload.stage==='generate').length,1);
  console.log(JSON.stringify({ok:true,suite:'knowledge-composition-simple',cases:23}));
}
if (require.main===module) runSimpleSmoke().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
module.exports={runSimpleSmoke};
