// Also exercises persisted pre-Wiki-workspace sessions for upgrade compatibility.
const {markLegacyImportSession} = require('./knowledge-legacy-fixture');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {documentIr} = require('../src/knowledge/documentIr');
const {composeWikisV2:composeWikis,validateCompositionPlan} = require('../src/knowledge/wikiComposer');
const {validateDraft} = require('../src/knowledge/coverageValidator');
const {sourceText} = require('../src/knowledge/sourceRanges');
const {createImportService} = require('../src/knowledge/importService');
const {parseDocument} = require('../src/knowledge/documentParser');
const {closeAllAppDbs} = require('../src/sqliteDb');

function editorialResult(payload) {
  if (payload.edits) return {decisions:payload.edits.map(edit => ({id:edit.id,decision:'accept',reason:'The original supports this correction.'}))};
  if (payload.previousBody!==undefined) return {edits:payload.previousBody.includes('Unsupported advice.') ? [{
    before:'\n\nUnsupported advice.',after:'',reason:'Unsupported addition',
    evidence:[{sourceBlock:payload.original[0][0],quote:payload.original[0][1]}]
  }] : [],uncertainties:[]};
  if (payload.sections) return {title:'Verified scope',summary:'Scope of the completed text',tags:[],evidence:[{sourceBlock:payload.sections[0][0],quote:payload.sections[0][1].slice(0,100)}]};
}
function mockResponse(value,payload) {
  value=editorialResult(payload) || value;
  if (value.pages) value.documentContext ||= {text:'',evidence:[]};
  if (payload.boundariesToReview) {
    assert(!payload.previousPlan?.boundaryReviews && !payload.previousOutline?.boundaryReviews,'prior audit rationales never bias another boundary review');
    value.boundaryReviews=value.boundaryReviews.map(review=>({...review,evidence:[payload.boundaryEvidence.filter(([ordinal])=>ordinal<review.at).at(-1),payload.boundaryEvidence.find(([ordinal])=>ordinal>=review.at)]
      .map(([sourceBlock,text])=>({sourceBlock,quote:text.slice(0,100)}))}));
  }
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}),{status:200});
}
async function runComposerSmoke() {
  await require('./smoke-knowledge-generation-activity').runActivitySmoke();
  await require('./smoke-knowledge-composition-review').runReviewSmoke();
  await require('./smoke-knowledge-boundary-review').runBoundaryReviewSmoke();
  const {escapeText,decodePdfMarkdownText}=require('../src/knowledge/pdfImport');
  const nativePdfText='constexpr int SOME_CONSTANT = 1; const Anim* value; [capture] "C:\\path\\file" "\\n" <T> !';
  assert.equal(decodePdfMarkdownText(escapeText(nativePdfText)),nativePdfText,'PDF display escaping is decoded without changing native identifiers or C++ string escapes');
  const body = Array.from({length:70},(_,i) => 'Rule '+i+': '+('Source requirement with its exception and example. '.repeat(8))).join('\n\n');
  const ir = documentIr(body);
  let calls=0,readCalls=0,condenseCalls=0,boundaryReviews=0,rejectFormats=2;
  const sectionBody=(first,last) => '## Rules '+first+'–'+last+'\n\n'+Array.from({length:last-first+1},(_,i) => '- Rule '+(first+i)+': '+('Requirement and exception. '.repeat(4))).join('\n');
  const outputBody = Array.from({length:5},(_,i) => sectionBody(i*14,i*14+13).trim()).join('\n\n');
  assert(outputBody.length>7200,'fixture exceeds the former forced Wiki threshold');
  const composePlan = {documentContext:{evidence:[{sourceBlock:0,quote:'Rule 0:'}]},pages:[{title:'Complete rules',summary:'All related rules',tags:['rules'],reason:'One coherent subject',sourceRanges:[{first:0,last:ir.blocks.length-1}]}],excludedSources:[],imageIds:[]};
  const checkpoints = new Map();
  const runtime: any = {baseUrl:'http://127.0.0.1:1/v1',model:'composition-fixture',maxBodyBytes:32000,
    fetchImpl:async (_url,options) => {
      calls++; const request=JSON.parse(options.body);
      if (request.response_format && rejectFormats>0) {rejectFormats--;return new Response(JSON.stringify({error:'response_format unsupported'}),{status:400});}
      assert(!request.response_format,'rejected JSON mode remains disabled in later calls');
      const payload=JSON.parse(request.messages.at(-1).content.split('\nCorrect the previous')[0]);
      if (payload.section) assert(!payload.wiki && !payload.outline && !payload.section.title,'provisional headings cannot narrow writing scope');
      let value;
      if (payload.blocks && payload.first!=null) {readCalls++;value={first:payload.first,last:payload.last,notes:'The same rules continue across reading batches. '.repeat(310)};}
      else if (payload.reading) {condenseCalls++;value={first:payload.first,last:payload.last,notes:'Rules '+payload.first+'–'+payload.last+' continue across batches; exceptions belong with their rules.'};}
      else if (payload.source) value=payload.previousPlan ? {...composePlan,documentContext:{evidence:[]}} : {...composePlan,pages:[
        {...composePlan.pages[0],title:'First proposed fragment',sourceRanges:[{first:0,last:34}]},
        {...composePlan.pages[0],title:'Second proposed fragment',sourceRanges:[{first:35,last:ir.blocks.length-1}]}
      ]};
      else if (payload.maxSectionSourceBytes) {
        if (payload.previousOutline) {boundaryReviews++;assert(payload.boundaryEvidence.some(([,text]) => text.includes('Source requirement')),'boundary review receives original text');}
        value={sections:Array.from({length:5},(_,i) => ({title:'Rules '+i,sourceRanges:[{first:i*14,last:i*14+13}]})),
          boundaryReviews:(payload.boundariesToReview || []).map((at) => ({at,decision:at===13?'move':'keep',reason:'Keep the complete related source material together.'}))};
        if (!payload.previousOutline) {value.sections[0].sourceRanges[0].last=12;value.sections[1].sourceRanges[0].first=13;}
      }
      else if (editorialResult(payload)) value=editorialResult(payload);
      else value={body:sectionBody(payload.section.sourceRanges[0].first,payload.section.sourceRanges.at(-1).last)+(payload.review?'':'\n\nUnsupported advice.'),uncertainties:[],findings:payload.review?[{
        sourceBlock:payload.section.sourceRanges[0].first,sourceEvidence:'Source requirement with its exception and example.',problem:'Unsupported advice was added.',correction:'Remove the unsupported sentence.'}]:[]};
      return mockResponse(value,payload);
    }};
  const checkpoint={get:(key,digest) => checkpoints.get(key+digest),put:(key,digest,value) => checkpoints.set(key+digest,value)};
  const activityEvents=[];
  const args={body,ir,runtime,checkpoint,maxChars:40000,onActivity:event=>activityEvents.push(event)};
  const result=await composeWikis(args);
  assert(readCalls>1,'long source is read in bounded requests');
  assert(condenseCalls>0,'oversized reading maps are condensed by the model before global planning');
  assert(boundaryReviews>0,'model-created internal boundaries are checked against actual source');
  assert.equal(result.items.length,1,'the model global review can merge proposed pages across reading batches');
  assert.equal(result.documentContext.text,'Rule 0:','global plan review preserves previously verified context even when the model omits it');
  assert.equal(result.items[0].body,outputBody,'LLM body survives without forced size splitting');
  assert.equal(result.items[0].outline[0].sourceRanges[0].last,13,'model boundary correction is used by the writer');
  assert.equal(result.items[0].sourceReviewFindings.length,5,'source comparison findings are retained with the corrected body');
  const before=calls;
  assert.equal((await composeWikis(args)).items[0].body,outputBody);
  assert.equal(calls,before,'resume reuses all validated plan, writing and review checkpoints');
  assert(activityEvents.some(event=>event.content?.includes('호환 형식')),'compatibility fallback is visible');
  assert(activityEvents.some(event=>event.content?.includes('재사용')),'checkpoint reuse is visible');
  const cachedReview=[...checkpoints.keys()].find((key) => key.startsWith('compose:section-review-0-0'));
  checkpoints.get(cachedReview).value.body='# Unrequested full rewrite';
  rejectFormats=2; // A new invocation negotiates the server format again.
  assert.equal((await composeWikis(args)).items[0].body,outputBody);
  assert.equal(calls,before+3,'invalid cached output is repaired by the model, including format negotiation');
  const bad=structuredClone(composePlan); bad.pages[0].sourceRanges[0].last--;
  assert.throws(() => validateCompositionPlan(bad,ir),/knowledge_composition_missing/);
  bad.pages.push(composePlan.pages[0]);
  assert.throws(() => validateCompositionPlan(bad,ir),/knowledge_composition_overlap/);
  const missingPlan=structuredClone(composePlan);missingPlan.pages[0].sourceRanges[0].last=0;
  assert.throws(()=>validateCompositionPlan(missingPlan,ir),error=>error.message.includes('"first":1,"last":69'),'repair feedback reports the full missing interval, not only the first few block numbers');
  const invalidRuntime={...runtime,fetchImpl:async () => new Response(JSON.stringify({choices:[{message:{content:'{"pages":[]}'}}]}),{status:200})};
  await assert.rejects(composeWikis({body:'short source',ir:documentIr('short source'),runtime:invalidRuntime}),/knowledge_invalid_composition_plan/,'invalid model plans never become mechanical Wiki partitions');
  const pageImage='![Duplicate text page](kb-asset:'+ 'a'.repeat(64)+')';
  const imageBody='A complete source rule.\n\n'+pageImage,imageIr=documentIr(imageBody);
  let imageRepairs=0;
  const imageRuntime={...runtime,fetchImpl:async (_url,options) => {
    const message=JSON.parse(options.body).messages.at(-1).content;
    const payload=JSON.parse(message.split('\nCorrect the previous')[0]);
    const page={title:'Rule',summary:'A complete rule',tags:[],reason:'One coherent rule',sourceRanges:[{first:0,last:imageIr.blocks.length-1}]};
    const repaired=message.includes('knowledge_unselected_wiki_image');
    if (repaired) imageRepairs++;
    const value=payload.source ? {pages:[page],excludedSources:[],imageIds:[]} : payload.maxSectionSourceBytes ? {sections:[{title:'Rule',sourceRanges:page.sourceRanges}]} :
      {body:'## Rule\n\nA complete source rule.'+(repaired?'':'\n\n'+pageImage),uncertainties:[],findings:[]};
    return mockResponse(value,payload);
  }};
  const imageResult=await composeWikis({body:imageBody,ir:imageIr,runtime:imageRuntime});
  assert.equal(imageRepairs,1,'the writer obeys global image selection; review has no body to silently replace it');
  assert(!imageResult.items[0].body.includes('kb-asset:'));
  const boundaryBody='Introduction.\n\nThird-party code rules.\n\nFormatting rules.',boundaryIr=documentIr(boundaryBody);
  const topic=(title,first,last) => ({title,summary:title,tags:[],reason:'Independent subject',sourceRanges:[{first,last}]});
  const initialBoundaryPlan={pages:[topic('Introduction',0,0),topic('Formatting',1,2)],excludedSources:[],imageIds:[]};
  const visitedBoundaries=[];
  const boundaryRuntime={...runtime,fetchImpl:async (_url,options) => {
    const payload=JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nCorrect the previous')[0]);
    if (payload.boundariesToReview) visitedBoundaries.push(...payload.boundariesToReview);
    const value=editorialResult(payload) || (payload.source ? initialBoundaryPlan : payload.boundariesToReview && !payload.maxSectionSourceBytes ? {
      ...initialBoundaryPlan,pages:[topic('Introduction',0,0),topic('Third-party code',1,1),topic('Formatting',2,2)],
      boundaryReviews:payload.boundariesToReview.map(at => ({at,decision:at===1?'move':'keep',reason:'Separate the third-party topic from the following formatting rules.'}))
    } : payload.maxSectionSourceBytes ? {sections:[{title:payload.wiki.title,sourceRanges:payload.wiki.sourceRanges}]} :
      {body:'## Source topic\n\n'+payload.original.map(([,text]) => text).join('\n'),uncertainties:[],findings:[]});
    return mockResponse(value,payload);
  }};
  const boundaryResult=await composeWikis({body:boundaryBody,ir:boundaryIr,runtime:boundaryRuntime});
  assert.equal(boundaryResult.items.length,3,'a model boundary review can separate a new topic while retaining the old starting ordinal');
  assert(visitedBoundaries.includes(2),'a newly introduced boundary is reviewed against actual source too');

  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-compose-'));
  let service;
  try {
    // Explicitly retain the v3 persistence/upgrade regression. New automatic
    // generation and storage are exercised by smoke-wiki-workspace.
    service=await createImportService(root,{semanticSearchEnabled:false,searchSyncMode:'manual'},{parseDocument,composeWikis:require('../src/knowledge/wikiComposerV3').composeWikisV3});
    const file=path.join(root,'input.txt');
    const original='A complete rule.\n\nAdvertisement.\n\nException to the rule.\n\nA separate useful topic.';
    fs.writeFileSync(file,original);
    let session=service.create({requestId:require('node:crypto').randomUUID(),title:'Source name',capture:{file,name:'input.txt',kind:'text',size:Buffer.byteLength(original)},attachments:[]});
    session=markLegacyImportSession(service,session);
    session=await service.extract({sessionId:session.id});
    const canonical=session.draft.body,sourceIr=documentIr(canonical);
    assert.equal(sourceIr.blocks.length,4);
    session=service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
    const plan={pages:[{title:'Rule and exception',summary:'Connected explanation',reason:'Rule and exception belong together',tags:[],sourceRanges:[{first:0,last:0},{first:2,last:2}]},
      {title:'Separate topic',summary:'Independent subject',reason:'Different topic',tags:[],sourceRanges:[{first:3,last:3}]}],excludedSources:[{first:1,last:1,reason:'Advertisement'}],imageIds:[]};
    const v3Fixture=require('./knowledge-composition-v3-fixture').createV3Fixture();
    const serviceRuntime={...runtime,model:'qwen3.8-27b',fetchImpl:async (_url,options) => {
      const request=JSON.parse(options.body);
      assert.equal(request.reasoning_effort,'none','bounded Qwen JSON composition uses direct responses');
      const payload=JSON.parse(request.messages.at(-1).content.split('\nCorrect the previous')[0]);
      if (payload.stage) {
        let value=v3Fixture.reply(payload);
        if (payload.stage==='plan') value={pages:[
          {title:'Rule and exception',purpose:'Rules',headings:[],primaryIds:[payload.primary[0].id,payload.primary[2].id],contextIds:[]},
          {title:'Separate topic',purpose:'Other',headings:[],primaryIds:[payload.primary[1].id,payload.primary[3].id],contextIds:[]}
        ]};
        if (payload.stage==='boundary') value={merge:false,reason:'Different topics'};
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
      }
      assert.equal(request.response_format?.type,'json_schema','use the server-supported structured response format first');
      assert(request.response_format.json_schema.strict);
      if (payload.previousBody!==undefined && !payload.edits) assert(request.response_format.json_schema.schema.required.includes('edits'));
      const value=payload.source || payload.boundariesToReview && !payload.maxSectionSourceBytes ? {...plan,boundaryReviews:(payload.boundariesToReview || []).map((at) => ({at,decision:'keep',reason:'The source block is a complete independently useful topic.'}))} : payload.maxSectionSourceBytes ? {sections:[{title:payload.wiki.title,sourceRanges:payload.wiki.sourceRanges}]} :
        {body:'## Source topic\n\n'+(payload.original?.some(([,text])=>text.includes('A complete rule'))?'A complete rule with its exception.':'A separate useful topic.'),uncertainties:[],findings:[]};
      return mockResponse(value,payload);
    }};
    await service.plan({sessionId:session.id,expectedRevision:session.revision},serviceRuntime);
    let review=service.review({sessionId:session.id});
    assert(review.activity.entries.some(entry=>entry.prompt?.includes('system:')),'requests reach the service API');
    assert.equal(review.activity.phase,'초안 검증 완료');
    const progressOnly=service.get({sessionId:session.id,progressOnly:true});
    assert.equal(progressOnly.draft,undefined,'polling does not transfer the entire long draft');
    assert(progressOnly.activity.entries.length>0);
    assert.equal(review.draft.compositionVersion,3);
    assert(review.draft.compositionPromptVersion);
    assert.equal(review.draft.items.length,2,'model owns final count even for a short source');
    assert.equal(review.coverage.excluded,0);
    assert.equal(review.coverage.valid,false,'AI rewrites and omissions require review through the normal UI');
    const first=review.draft.items[0];
    assert.equal(service.sourcePreview({sessionId:session.id,itemId:first.id}).body,sourceText(canonical,sourceIr,first));
    assert(!service.sourcePreview({sessionId:session.id,itemId:first.id}).body.includes('Advertisement'));
    review=service.patchDraft({sessionId:session.id,expectedDraftRevision:review.draft.draftRevision,operations:review.draft.items.map((item) => ({type:'confirm',itemId:item.id}))});
    assert(review.coverage.valid);
    const tampered=structuredClone(review.draft);tampered.items[0].body+='\nChanged after review';
    assert.equal(validateDraft(tampered,canonical,sourceIr).valid,false,'body changes invalidate legacy confirmations');
    const receipt=service.apply({requestId:require('node:crypto').randomUUID(),sessionId:session.id,expectedDraftRevision:review.draft.draftRevision,
      expectedPlanRevision:review.draft.planRevision,expectedSnapshotDigest:review.draft.snapshotDigest,includedItemIds:review.draft.items.map((item) => item.id),reviewDigest:review.coverage.digest});
    assert.equal(receipt.wikiIds.length,2);
    assert.equal(service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(receipt.sourceId).body_markdown,canonical);
    assert.equal(service.db.prepare('SELECT COUNT(*) AS n FROM wiki_source_spans WHERE doc_id=?').get(receipt.wikiIds[0]).n,2,'both disjoint source ranges are persisted');
    const details=service.db.prepare('SELECT details_json FROM wiki_source_spans WHERE doc_id=? ORDER BY start_block').all(receipt.wikiIds[0]).map((r) => JSON.parse(r.details_json));
    assert(details.every((d) => d.version===3 && d.spans.length));
    assert(details[0].qualityReport.coverage[0].facts.length,'atomic source evidence survives save');
    assert.equal(details[0].qualityReport.reviewProtocol,2);
    assert(details[0].qualityReport.sourceChecklist[0].facts.length,'source-only checklist survives save');
    assert.equal(details[0].qualityReport.editorial.status,'clear','the independent editorial judgement survives save');
    const wikiOnlyBefore=service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n;
    let wikiOnly=service.create({requestId:require('node:crypto').randomUUID(),wikiOnly:true,title:'Wiki only',capture:{file,name:'input.txt',kind:'text',size:Buffer.byteLength(original)},attachments:[]});
    wikiOnly=await service.extract({sessionId:wikiOnly.id});
    wikiOnly=service.prepareImportSnapshot({sessionId:wikiOnly.id,expectedRevision:wikiOnly.revision,acceptExtraction:true});
    await service.plan({sessionId:wikiOnly.id,expectedRevision:wikiOnly.revision},serviceRuntime);
    const wikiReview=service.review({sessionId:wikiOnly.id});
    assert(wikiReview.coverage.valid,'Wiki-only composition can be saved without a legacy confirmation');
    service.apply({requestId:require('node:crypto').randomUUID(),sessionId:wikiOnly.id,expectedDraftRevision:wikiReview.draft.draftRevision,
      expectedPlanRevision:wikiReview.draft.planRevision,expectedSnapshotDigest:wikiReview.draft.snapshotDigest,includedItemIds:wikiReview.draft.items.map((item) => item.id),reviewDigest:wikiReview.coverage.digest});
    assert.equal(service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n,wikiOnlyBefore,'Wiki-only imports must not create a source document');
    const archive=path.join(root,'v3.zip'),restoredRoot=path.join(root,'restored');
    const wiki=require('../src/wikiStore');
    await wiki.exportKbZip(root,{zipPath:archive},{semanticSearchEnabled:false,searchSyncMode:'manual'});
    await wiki.importKbZip(restoredRoot,{zipPath:archive},{semanticSearchEnabled:false,searchSyncMode:'manual'});
    const restoredDb=wiki.knowledgeStoreInternals.openWikiDb(restoredRoot,{semanticSearchEnabled:false,searchSyncMode:'manual'});
    const restoredDoc=restoredDb.prepare('SELECT id FROM wiki_docs WHERE path=?').get(review.draft.items[0].path);
    assert.deepEqual(restoredDb.prepare('SELECT details_json FROM wiki_source_spans WHERE doc_id=? ORDER BY start_block').all(restoredDoc.id).map((r) => JSON.parse(r.details_json)),details,'backup/restore retains exact element provenance and reports');
    let sourceOnly=service.create({requestId:require('node:crypto').randomUUID(),title:'Source only',capture:{file,name:'input.txt',kind:'text',size:Buffer.byteLength(original)},attachments:[]});
    sourceOnly=markLegacyImportSession(service,sourceOnly);
    sourceOnly=await service.extract({sessionId:sourceOnly.id});
    sourceOnly=service.prepareImportSnapshot({sessionId:sourceOnly.id,expectedRevision:sourceOnly.revision,organization:'source_only',acceptExtraction:true});
    assert.equal(sourceOnly.state,'committed');
    assert.equal(sourceOnly.receipt.wikiIds.length,0);
    const activityBeforeRestart=service.get({sessionId:session.id}).activity;
    await service.shutdown(); closeAllAppDbs();
    service=await createImportService(root,{semanticSearchEnabled:false,searchSyncMode:'manual'},{parseDocument,composeWikis:require('../src/knowledge/wikiComposerSimple').composeWikisSimple});
    assert.deepEqual(service.get({sessionId:session.id}).activity,activityBeforeRestart,'completed transcript survives reopening the service');
    console.log(JSON.stringify({ok:true,suite:'knowledge-llm-compose',readCalls,calls,saved:receipt.wikiIds.length}));
  } finally {
    await service?.shutdown();closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep) && path.basename(root).startsWith('knowledge-compose-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
module.exports={runComposerSmoke};
if (require.main===module) runComposerSmoke().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
