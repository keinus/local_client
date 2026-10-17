const assert=require('node:assert/strict');
const {createSourceChecklist,validateChecklistReview}=require('../src/knowledge/sourceChecklist');
const {composeWikisV3,validateAudit,wikiUnits,qualitySummary,reviewEditorial}=require('../src/knowledge/wikiComposerV3');
const {createV3Fixture}=require('./knowledge-composition-v3-fixture');
const {documentIr}=require('../src/knowledge/documentIr');
const {hash}=require('../src/knowledge/contracts');

async function runChecklistSmoke() {
  const first='The cabinet holds a blue atlas.',second='The brass key is kept in the east drawer.';
  const primary=[{id:'e1',text:first+' '+second}],calls=[];
  let analysis=0,reviews=0;
  const client={fits:()=>true,request:async(key,stage,payload,validate)=>{
    calls.push(stage);assert(!payload.wiki && !payload.wikiUnits && !payload.plan);
    if (stage==='source_analysis') {
      analysis++;return validate({elements:[{id:'e1',facts:(analysis===1 ? [first] : [first,second]).map(s=>({statement:s,sourceQuote:s}))}]});
    }
    reviews++;
    assert.equal(payload.primary[0].text,primary[0].text);
    return validate({elements:[{id:'e1',status:reviews===1 ? 'incomplete' : 'complete',reason:reviews===1 ? 'The drawer was omitted.' : '',missing:reviews===1 ? [{statement:second,sourceQuote:second}] : []}],facts:payload.checklist.flatMap(e=>e.facts.map(f=>({id:f.id,status:'supported',reason:''})))});
  }};
  const checklist=await createSourceChecklist(client,{primary});
  assert.deepEqual(calls,['source_analysis','checklist_review','source_analysis','checklist_review']);
  assert.equal(checklist[0].facts.length,2);assert.equal(checklist[0].review.status,'complete');
  const fake={coverage:[{id:'e1',status:'covered',reason:'',facts:[{id:checklist[0].facts[0].id,wikiUnitIds:['w0'],status:'covered',reason:''}]}],support:[{id:'w0',sourceIds:['e1'],status:'supported',reason:''}]};
  assert.throws(()=>validateAudit(fake,primary,[],wikiUnits(first),checklist),/Return exactly one result/,'a judge cannot silently omit a known source fact');
  fake.coverage[0].facts.push({id:checklist[0].facts[1].id,wikiUnitIds:[],status:'partial',reason:'The drawer is missing.'});fake.coverage[0].status='partial';
  const report=validateAudit(fake,primary,[],wikiUnits(first),checklist);
  assert.equal(report.coverage[0].facts[1].sourceQuote,second,'the source evidence is restored from the immutable checklist');
  const contradictoryReview=validateChecklistReview({elements:[{id:'e1',status:'complete',reason:'',missing:[{sourceQuote:second,statement:second}]}],facts:checklist[0].facts.map(f=>({id:f.id,status:'supported',reason:''}))},primary,checklist);
  assert.equal(contradictoryReview[0].review.status,'incomplete','a complete declaration cannot override a reported omission');
  const item={title:'Cabinet',summary:'Contents',tags:[],body:first,primaryElementIds:['e1'],qualityReport:{version:3,reviewProtocol:2,bodyHash:hash(first),metadataHash:hash(JSON.stringify(['Cabinet','Contents',[]])),...report,sourceChecklist:checklist,editorial:{status:'clear',issues:[]},metadataStatus:'supported',independence:{issues:[]}}};
  const missing=structuredClone(item);missing.qualityReport.coverage[0].facts.pop();missing.qualityReport.coverage[0].status='covered';
  assert.equal(qualitySummary([missing]).status,'needs_review');
  const incomplete=structuredClone(item);incomplete.qualityReport.coverage[0].status='covered';incomplete.qualityReport.coverage[0].facts[1].status='covered';incomplete.qualityReport.sourceChecklist=contradictoryReview;
  assert.equal(qualitySummary([incomplete]).status,'needs_review');
  const legacy=structuredClone(item);delete legacy.qualityReport.reviewProtocol;
  assert.equal(qualitySummary([legacy]).status,'unreviewed');
  const edited=await reviewEditorial({fits:()=>true,request:async(k,s,p,v)=>{
    assert.equal(s,'editorial');assert(!p.primary && !p.context && !p.checklist);
    return v({status:'issues',issues:[{field:'title',unitId:'',reason:'Damaged title.'}]});
  }},first,{title:'Cab?inet',summary:'Contents'});
  assert.equal(edited.issues[0].quote,'Cab?inet');
  const fixture=createV3Fixture(),stages=[];
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'fixture-200k',modelMeta:{context_length:206336},maxBodyBytes:33000,fetchImpl:async(url,init)=>{
    const request=JSON.parse(init.body),payload=JSON.parse(request.messages.at(-1).content);stages.push(payload.stage);
    if (['source_analysis','checklist_review'].includes(payload.stage)) {assert(!payload.wiki && !payload.wikiUnits && !payload.previousBody);assert.equal(payload.userInstructions,'');}
    if (payload.stage==='editorial') {assert(!payload.primary && !payload.context && !payload.checklist);assert.equal(payload.userInstructions,'');}
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(fixture.reply(payload))},finish_reason:'stop'}]}));
  }};
  const result=await composeWikisV3({body:primary[0].text,ir:documentIr(primary[0].text),runtime,imageMode:'off',instructions:'WRITER_ONLY_PRESENTATION_REQUEST'});
  assert(stages.indexOf('checklist_review')<stages.indexOf('write'));
  assert(stages.indexOf('audit')<stages.indexOf('editorial'));
  assert.equal(result.qualityReport.status,'reviewed');
  const changed=structuredClone(result.items[0]);changed.qualityReport.editorial=edited;
  assert.equal(qualitySummary([changed]).status,'needs_review');
  console.log(JSON.stringify({ok:true,suite:'knowledge-checklist',checks:['source-only-analysis','independent-list-review','omission-repair','fixed-fact-IDs','incomplete-list-blocks-pass','old-results-unreviewed','source-blind-editorial']}));
}
if (require.main===module) runChecklistSmoke().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
module.exports={runChecklistSmoke};
