const assert=require('node:assert/strict');
const {documentIr}=require('../src/knowledge/documentIr');
const {documentElements,renderElement}=require('../src/knowledge/documentElements');
const {composeWikisV3:composeWikis}=require('../src/knowledge/wikiComposerV3');
const {validateDraft}=require('../src/knowledge/coverageValidator');
const {createV3Fixture}=require('./knowledge-composition-v3-fixture');
const {htmlToMarkdown}=require('../src/knowledge/htmlImport');
const {hash}=require('../src/knowledge/contracts');
const {analyzeImages}=require('../src/knowledge/imageAnalysis');

async function runV3Smoke() {
  await require('./smoke-knowledge-checklist').runChecklistSmoke();
  await require('./smoke-knowledge-writing-scope').runWritingScopeSmoke();
  const {createCompositionReferences}=require('../src/knowledge/compositionReferences');
  const fullId='e_'+'a'.repeat(20),otherId='e_'+'b'.repeat(20);
  const referenceInput={primary:[{id:fullId,text:'Keep '+otherId+' and {{source:r2}} literally.'}],context:[{id:'r1',text:'Existing reference'},{id:otherId,parentId:fullId,text:'Background'}],sourceInsertions:[{elementId:fullId,token:'{{source:'+fullId+'}}'}]};
  const references=createCompositionReferences(referenceInput),encoded=references.encode(referenceInput);
  assert.equal(encoded.primary[0].id,'r3');assert.equal(encoded.primary[0].text,referenceInput.primary[0].text);
  assert.equal(encoded.context[1].parentId,'r3');assert.equal(encoded.sourceInsertions[0].token,'{{source:r3}}');
  assert.deepEqual(references.decode(encoded),referenceInput);
  const referenceResult=references.decode({id:'r3',sourceIds:['r4'],body:'{{source:r3}}',wikiQuote:'{{source:r2}}',sourceQuote:otherId},true);
  assert.equal(referenceResult.id,fullId);assert.deepEqual(referenceResult.sourceIds,[otherId]);assert.equal(referenceResult.body,'{{source:'+fullId+'}}');
  assert.equal(referenceResult.wikiQuote,'{{source:r2}}');assert.equal(referenceResult.sourceQuote,otherId);
  assert.equal(references.decode({body:'{{source:r2}}'},true).body,'{{source:r2}}','aliases must not collide with literal source markers');
  assert.equal(references.decode({id:'r999'}).id,'r999','unknown references must remain invalid; no approximate identity restoration');
  const html=await htmlToMarkdown('<h1>논문</h1><blockquote>Quoted condition</blockquote><p>결과<sup><a href="#footnote-1">1</a></sup></p><ol><li id="footnote-1">성인에게만 적용</li></ol><table><tr><td rowspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table><figure><img src="cid:a"><figcaption>Figure 1. Result</figcaption></figure>',async () => 'a'.repeat(64));
  assert.match(html.body,/> Quoted condition/);assert.match(html.body,/\[\^footnote-1\]:/);assert.match(html.body,/rowspan="2"/);
  const idx=documentElements(html.body,documentIr(html.body));
  assert(idx.elements.some((e) => e.relations.some((r) => r.type==='footnote')));
  assert(idx.elements.some((e) => e.relations.some((r) => r.type==='captionOf')));
  assert.equal(idx.elements.map((e) => html.body.slice(e.startUtf16,e.endUtf16)).join(''),html.body);
  const tables=await htmlToMarkdown('<table><caption>시험 조건</caption><tr><th>대상</th><th>값</th></tr><tr><td>A</td><td>120</td></tr></table><table><caption>병합 조건</caption><tr><td colspan="2">'+('긴 셀 자료 '.repeat(800))+'</td></tr></table>',async () => null);
  assert.match(tables.body,/표 설명: 시험 조건/);assert.match(tables.body,/표 설명: 병합 조건/);
  assert.match(tables.body,/\| 대상 \| 값 \|\n\| --- \| --- \|/);
  const tableIndex=documentElements(tables.body,documentIr(tables.body));
  for (const element of tableIndex.elements.filter((e) => e.tablePrefix!=null)) {
    const rendered=renderElement(tables.body,element);
    assert.equal((rendered.match(/<td\b/g) || []).length,(rendered.match(/<\/td>/g) || []).length,'continued HTML cells must be closed');
    assert(rendered.includes(tables.body.slice(element.startUtf16,element.endUtf16)),'table source bytes must remain intact');
  }
  const raw='# 연구 결과\n\n성인 120명에게 4주 적용했다. 차이는 통계적으로 유의하지 않았다.\n\n'+
    '```ts\n'+Array.from({length:850},(_,i) => 'const value'+i+' = '+i+'; // retain exact\n').join('')+'```\n\n'+
    Array.from({length:500},(_,i) => '## Topic '+i+'\n\n'+'원문 조건과 예외를 모두 보존합니다. '.repeat(30)+'\n\n').join('');
  const sourceEstimatedTokens=require('../src/contextWindow/tokenEstimation').estimateTextTokens(raw);
  assert(sourceEstimatedTokens>100000);
  const fixture=createV3Fixture({questions:true}),cache=new Map(),requests=[],completed=[];
  const checkpoint={get:(key,digest) => cache.get(key+digest),put:(key,digest,value) => cache.set(key+digest,value)};
  const runtime={model:'fixture-200k',modelMeta:{context_length:206336,max_output_tokens:65536},modelOverrides:{contextWindow:206336},baseUrl:'http://127.0.0.1:1/v1',maxBodyBytes:33000,
    fetchImpl:async (_url,init) => {
      const request=JSON.parse(init.body),p=JSON.parse(request.messages.at(-1).content);requests.push(request);
      assert(Buffer.byteLength(init.body)<=33000);
      assert(Buffer.byteLength(init.body)+request.max_tokens+2304<=100000);
      if (p.stage==='independent') {assert(!p.primary && !p.context);assert(!JSON.stringify(p).includes('expectedAnswer'));}
      if (['source_analysis','checklist_review'].includes(p.stage)) {assert(!p.wiki && !p.wikiUnits && !p.previousBody);}
      if (p.stage==='editorial') {assert(!p.primary && !p.context && !p.checklist);}
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(fixture.reply(p))},finish_reason:'stop'}]}),{status:200});
    }};
  // Use the same metadata shape as live model discovery.
  runtime.modelMeta={...runtime.modelMeta,context_length:206336};
  const args={body:raw,ir:documentIr(raw),runtime,checkpoint,maxChars:40000,imageMode:'off',onWikiCompleted:(v) => completed.push(v)};
  const result=await composeWikis(args);
  assert.equal(result.compositionVersion,3);assert(result.items.length>1);assert(completed.length===result.items.length);
  assert.equal(new Set(result.items.flatMap((i) => i.primaryElementIds)).size,result.documentElements.elements.length);
  assert(result.items.every((i) => i.body.length<=40000 && i.qualityReport.coverage.length===i.primaryElementIds.length));
  assert.equal(result.items.flatMap((i) => i.qualityReport.coverage).filter((r) => r.status==='covered').length,result.documentElements.elements.length);
  for (const item of result.items) for (const row of item.qualityReport.coverage) for (const fact of row.facts) {
    const evidence=fact.wikiEvidence[0];
    assert.equal(item.body.slice(evidence.startUtf16,evidence.endUtf16),fact.wikiQuote,'assembled Wiki evidence offsets must resolve to the exact original section text');
  }
  assert(result.items.map((i) => i.body).join('\n').includes('const value849 = 849;'));
  const before=requests.length;const replay=await composeWikis(args);assert.equal(requests.length,before,'resume must revalidate and reuse checkpoints');assert.deepEqual(replay.items,result.items);
  const controller=new AbortController();let finished=0;
  await assert.rejects(composeWikis({...args,signal:controller.signal,onWikiCompleted:() => {finished++;controller.abort();}}),/knowledge_canceled/);
  assert.equal(finished,1,'cancel preserves the first completed Wiki checkpoint');
  const draft={...result,wikiOnly:true,snapshotDigest:'test',planRevision:1,draftRevision:1,items:result.items.map((i,n) => ({...i,id:'item'+n,path:'wiki/test-'+n+'.md'}))};
  assert(validateDraft(draft,raw,args.ir).valid);
  const missing=structuredClone(draft);missing.items[0].primaryElementIds.shift();assert.throws(() => validateDraft(missing,raw,args.ir),/knowledge_draft_coverage/);
  draft.items[0].body+='\nChanged after audit';const validation=validateDraft(draft,raw,args.ir);assert(validation.valid);assert(validation.qualityReport.statuses.unreviewed>0);
  const f=createV3Fixture({omit:true});
  const repaired=await composeWikis({body:'Adults only. Do not use in children.',ir:documentIr('Adults only. Do not use in children.'),runtime:{...runtime,fetchImpl:async (_url,init) => new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(f.reply(JSON.parse(JSON.parse(init.body).messages.at(-1).content)))},finish_reason:'stop'}]}),{status:200})}});
  assert.equal(f.phases.repair,1);assert(repaired.items[0].body.includes('Do not use in children.'));
  const broken=createV3Fixture();
  const uncertain=await composeWikis({body:'A complete condition.',ir:documentIr('A complete condition.'),runtime:{...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content);
    const value=p.stage==='audit' ? {coverage:[],support:[]} : broken.reply(p);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
  }}});
  assert(uncertain.items[0].body.includes('A complete condition.'));assert.equal(uncertain.qualityReport.statuses.uncertain,1,'invalid judge output is uncertainty, not source loss');
  assert(uncertain.items[0].qualityReport.coverage[0].reason.includes('ID'),'incomplete reviews must explain the response-contract failure');
  const stubborn=createV3Fixture({omit:true});
  const stillMissing=await composeWikis({body:'A complete condition.',ir:documentIr('A complete condition.'),runtime:{...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content),value=stubborn.reply(p);
    if (p.stage==='repair') value.body='## LLM 작성 검증\n\nIncomplete.';
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
  }}});
  assert.equal(stubborn.phases.repair,2);assert.equal(stillMissing.qualityReport.statuses.partial,1);
  const unresolvedDraft={...stillMissing,wikiOnly:true,items:stillMissing.items.map((i,n) => ({...i,id:'u'+n,path:'wiki/unresolved-'+n+'.md'}))};
  assert(validateDraft(unresolvedDraft,'A complete condition.',documentIr('A complete condition.')).valid,'semantic findings do not disable Wiki-only save');
  const tinySource='| Name | Value |\n| --- | --- |\n| X | '+('Exact cell content '.repeat(250))+' |\n';
  const tinyFixture=createV3Fixture();
  const mockRuntime={...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(tinyFixture.reply(p))},finish_reason:p.stage==='independent' ? 'length' : 'stop'}]}),{status:200});
  }};
  const tiny=await composeWikis({body:tinySource,ir:documentIr(tinySource),runtime:mockRuntime,maxChars:1800});
  assert(tiny.items.length>1 && tiny.items.every((i) => i.body.length<=1800));
  assert(tiny.items.some((i) => i.qualityReport.independence.issues.length),'optional review output limits must retain drafts');
  const visionCache=new Map(),visionCheckpoint={get:(k,h) => visionCache.get(k+h),put:(k,h,v) => visionCache.set(k+h,v)};
  let visionCalls=0;
  const pictureBody='![스캔 페이지](kb-asset:'+'a'.repeat(64)+')\n';
  const vision=await analyzeImages({body:pictureBody,runtime:{...runtime,maxBodyBytes:100000,fetchImpl:async (_url,init) => {
    visionCalls++;
    const request=JSON.parse(init.body),verification=request.messages[0].content.includes('Independently compare');
    const response=verification ? {status:'incomplete',issues:['표의 마지막 행과 각주가 누락되었습니다.']} : {schemaVersion:1,occurrenceId:'image-1',description:'연구 결과',visibleText:'성인 120명',uncertainties:[]};
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(response)},finish_reason:'stop'}]}),{status:200});
  }},sourceContext:{title:'스캔',tags:[]},checkpoint:visionCheckpoint,budget:{used:0,maxCalls:Infinity,contextLimit:100000},maxRequestBytes:100000,
    getImage:async () => ({bytes:Buffer.from('mock image'),mime:'image/jpeg',width:1200,height:1800})});
  assert.equal(visionCalls,2);assert.equal(vision[0].review.status,'incomplete');
  const imageFixture=createV3Fixture();
  const imageResult=await composeWikis({body:pictureBody,ir:documentIr(pictureBody),runtime:{...mockRuntime,fetchImpl:async (_url,init) => new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(imageFixture.reply(JSON.parse(JSON.parse(init.body).messages.at(-1).content)))},finish_reason:'stop'}]}),{status:200})},analyzeSelectedImages:async () => vision});
  assert.equal(imageResult.qualityReport.statuses.uncertain,1,'a preserved scan with incomplete transcription cannot pass coverage');
  assert(imageResult.qualityReport.extractionIssues.some((s) => s.includes('마지막 행')));
  const retrievalSource='RemoteConcept means adults only.\n\n'+Array.from({length:85},(_,i) => 'Section '+i+' has its own complete content.\n\n').join('')+'Apply RemoteConcept to this example.';
  const retrievalFixture=createV3Fixture();let searches=0,reads=0,refinements=0;
  const retrieval=await composeWikis({body:retrievalSource,ir:documentIr(retrievalSource),runtime:{...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content),value=retrievalFixture.reply(p);
    if (p.stage==='structure' && p.elements.length>1) value.elements[0].uncertain=true;
    else if (p.stage==='structure') refinements++;
    if (p.stage==='plan' && p.primary.some((e) => e.text.includes('Apply RemoteConcept'))) {
      if (p.remainingLookups===3) {searches++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({pages:[],readIds:[],searchQueries:['RemoteConcept']})}}]}));}
      if (p.remainingLookups===2) {reads++;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({pages:[],readIds:[p.catalog.find((e) => e.label.includes('means adults')).id],searchQueries:[]})}}]}));}
      assert(p.context.some((e) => e.text.includes('means adults only')),'planning must read actual remote evidence after search');
    }
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
  }}});
  assert.equal(searches,1);assert.equal(reads,1);assert(refinements>0);assert.equal(retrieval.qualityReport.statuses.unreviewed,0);
  const markerFixture=createV3Fixture();let markerWrites=0;
  const markerBody='A paragraph with a condition, not a verbatim insertion.';
  const markerResult=await composeWikis({body:markerBody,ir:documentIr(markerBody),runtime:{...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content),value=markerFixture.reply(p);
    if (p.stage==='write') {
      assert.deepEqual(p.sourceInsertions,[]);
      if (++markerWrites===1) value.body+='\n{{source:'+p.primary[0].id+'}}';
      else assert(p.correction.includes('No source insertion token is permitted'),'repair feedback must explain how to remove a non-protected citation');
    }
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
  }}});
  assert.equal(markerWrites,2);assert(markerResult.items[0].body.includes('with a condition'));assert(!markerResult.items[0].body.includes('{{source:'));
  const quoteFixture=createV3Fixture();let quoteAudits=0;
  const quoteBody='Measure at 13:00. Skip measurement during rain.';
  const quoteResult=await composeWikis({body:quoteBody,ir:documentIr(quoteBody),runtime:{...runtime,fetchImpl:async (_url,init) => {
    const p=JSON.parse(JSON.parse(init.body).messages.at(-1).content),value=quoteFixture.reply(p);
    if (p.stage==='audit') {
      if (++quoteAudits===1) value.coverage[0].wikiQuote='Measure at 13:00. ... during rain.';
      else assert(p.correction.includes('one exact contiguous substring'),'quote feedback must explain that joined excerpts are invalid');
    }
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
  }}});
  assert.equal(quoteAudits,2);assert.equal(quoteResult.qualityReport.statuses.covered,1);
  const {createCompositionClient}=require('../src/knowledge/compositionClient');
  let grammarAttempts=0,validated=0;
  const grammarClient=await createCompositionClient({runtime:{...runtime,model:'gpt-4.1',fetchImpl:async (_url,init) => {
    const request=JSON.parse(init.body);
    if (++grammarAttempts===1) {
      assert(request.response_format,'the first request uses structured output');
      return new Response('data: '+JSON.stringify({error:{message:'Unexpected empty grammar stack after accepting piece: ? (30)'}})+'\n\n',{headers:{'content-type':'text/event-stream'}});
    }
    assert(!request.response_format,'grammar failures must disable server constrained decoding');
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({status:'supported'})},finish_reason:'stop'}]}));
  }}});
  assert.equal(await grammarClient.request('grammar-regression','metadata_audit',{metadata:{title:'A'},wiki:'A'},(v) => {validated++;assert.equal(v.status,'supported');return v.status;}),'supported');
  assert.equal(grammarAttempts,2);assert.equal(validated,1);assert.equal(grammarClient.audit.length,2,'record failed attempts as well as successful request budgets');
  const engineClient=await createCompositionClient({runtime:{...runtime,model:'gpt-4.1',fetchImpl:async () => new Response('data: '+JSON.stringify({error:{message:'engine out of memory'}})+'\n\n',{headers:{'content-type':'text/event-stream'}})}});
  await assert.rejects(engineClient.request('unrelated-error','metadata_audit',{metadata:{title:'A'},wiki:'A'},(v) => v),/engine out of memory/,'unrelated engine errors must remain visible');
  const punctuation='?'.repeat(600);
  const streamBody=(text) => new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  const loopingClient=await createCompositionClient({runtime:{...runtime,fetchImpl:async () => streamBody(punctuation)}});
  await assert.rejects(loopingClient.request('loop','write',{primary:[{text:'A factual sentence.'}]},(v) => v),/knowledge_model_degenerate_output/);
  assert.equal(loopingClient.audit.length,1,'a degenerated server response must not consume all retries');
  const literalClient=await createCompositionClient({runtime:{...runtime,fetchImpl:async () => streamBody(JSON.stringify({body:punctuation}))}});
  assert.equal(await literalClient.request('literal-punctuation','write',{primary:[{text:punctuation}]},(v) => v.body),punctuation,'literal source punctuation must remain lossless');
  const {validateAudit,wikiUnits}=require('../src/knowledge/wikiComposerV3');
  const verboseSource='The difference is not statistically significant.',verboseWiki='The difference is statistically significant.';
  const verboseReport=validateAudit({coverage:[{id:'e1',status:'changed',wikiQuote:verboseWiki,reason:'Long explanation. '.repeat(300),facts:[{sourceQuote:verboseSource,wikiQuote:verboseWiki,status:'changed',reason:'설명 '.repeat(1000)}]}],support:[{id:'w0',status:'unsupported',sourceIds:['e1'],reason:'More detail. '.repeat(300)}]},[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki));
  assert.equal(verboseReport.coverage[0].status,'changed');assert.equal(verboseReport.support[0].status,'unsupported');
  assert.equal(verboseReport.coverage[0].facts[0].sourceQuote,verboseSource);assert.equal(verboseReport.coverage[0].facts[0].wikiQuote,verboseWiki);
  assert(verboseReport.coverage[0].reason.includes('검수 설명 표시 한도'));assert(Buffer.byteLength(verboseReport.coverage[0].reason)<=1200);
  const ungrounded=structuredClone(verboseReport);ungrounded.coverage[0].facts[0].wikiQuote='';
  assert.throws(() => validateAudit(ungrounded,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/matching OR contradictory Wiki text/,'meaning-change findings need actual contradictory evidence');
  const factAnchor=structuredClone(verboseReport);factAnchor.coverage[0].wikiQuote='';
  assert.equal(validateAudit(factAnchor,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)).coverage[0].wikiQuote,verboseWiki,'an exact fact quote can anchor the element without another generated quote');
  const inconsistent=structuredClone(verboseReport);inconsistent.coverage[0].status='partial';inconsistent.coverage[0].facts[0].status='covered';
  assert.throws(() => validateAudit(inconsistent,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/element status must follow/,'a missing-content verdict needs a missing-content fact');
  assert.throws(() => validateAudit({coverage:[null],support:[]},[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/knowledge_invalid_audit_ids/,'malformed responses must become review uncertainty, not crash the pipeline');
  const auditSchema=require('../src/knowledge/compositionV3Schema').compositionV3Schema('audit').json_schema.schema;
  assert.deepEqual(Object.keys(auditSchema.properties.coverage.items.properties),['id','facts','reason','status']);
  const referenced=structuredClone(verboseReport);delete referenced.coverage[0].wikiQuote;
  const referencedFact=referenced.coverage[0].facts[0];delete referencedFact.wikiQuote;referencedFact.wikiUnitIds=['w0'];
  const grounded=validateAudit(referenced,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki));
  assert.equal(grounded.coverage[0].status,'changed');
  assert.equal(grounded.coverage[0].facts[0].wikiQuote,verboseWiki);
  assert.deepEqual(grounded.coverage[0].facts[0].wikiEvidence,[{id:'w0',startUtf16:0,endUtf16:verboseWiki.length}]);
  assert.equal(referencedFact.sourceQuote,verboseSource,'references must not rewrite original evidence');
  referencedFact.wikiUnitIds=['w1'];
  const duplicateUnits=[{id:'w0',text:verboseWiki,startUtf16:0,endUtf16:verboseWiki.length},{id:'w1',text:verboseWiki,startUtf16:verboseWiki.length,endUtf16:verboseWiki.length*2}];
  const duplicateReport=validateAudit({...referenced,support:[...referenced.support,{...referenced.support[0],id:'w1'}]},[{id:'e1',text:verboseSource}],[],duplicateUnits);
  assert.equal(duplicateReport.coverage[0].wikiStart,verboseWiki.length,'an explicit unit reference must not drift to an earlier identical paragraph');
  referencedFact.wikiUnitIds=['w999'];
  assert.throws(() => validateAudit(referenced,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/supplied wikiUnits IDs/);
  referencedFact.wikiUnitIds=['w0','w0'];
  assert.throws(() => validateAudit(referenced,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/without duplicates/);
  referencedFact.wikiUnitIds=[];
  assert.throws(() => validateAudit(referenced,[{id:'e1',text:verboseSource}],[],wikiUnits(verboseWiki)),/actual Wiki evidence/);
  console.log(JSON.stringify({ok:true,suite:'knowledge-composition-v3',requests:before,sourceEstimatedTokens,elements:result.documentElements.elements.length,wikis:result.items.length,checks:['33KB-request','100K-context','large-code','large-table','all-element-audit','wiki-only-QA','repair','checkpoint-reuse','cancel','edit-invalidation','structure','uncertain-judge','bounded-repair-warning-save','scan-transcription-audit','partial-window','source-lookup','targeted-structure-refinement']}));
}
if (require.main===module) runV3Smoke().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
module.exports={runV3Smoke};
