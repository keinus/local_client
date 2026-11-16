const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createImportService} = require('../src/knowledge/importService');
const {documentIr} = require('../src/knowledge/documentIr');
const {hash,id} = require('../src/knowledge/contracts');
const {closeAllAppDbs} = require('../src/sqliteDb');
const wiki = require('../src/wikiStore');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'wiki-agent-integration-'));
  const runtime = {model:'fixture',baseUrl:'http://127.0.0.1:1/v1'};
  const config = {semanticSearchEnabled:false,searchSyncMode:'manual'};
  const stalledDetails = {tool:'write_wiki',causeCode:'knowledge_wiki_agent_invalid_arguments',attempts:3,detail:'Missing required arguments: endCursor.'};
  let service, reviewStarted, finishReview, reviews = 0,composeCalls=0,stopAfterCompleted=false;
  const composer = async ({body,ir,onWikiCompleted}) => {
    composeCalls++;
    const {createWikiSizeMeter} = require('../src/knowledge/wikiSizePolicy');
    const meter = await createWikiSizeMeter({runtime});
    try {
      const item = {title:'자동 정리',tags:[],summary:'',body:'## 자동 정리\n\n'+body,
        first:0,last:ir.blocks.length-1,sourceRanges:[{first:0,last:ir.blocks.length-1}],
        sourceSpans:[{role:'primary',startUtf16:0,endUtf16:body.length,hash:hash(body)}],sizePolicy:meter.sizePolicy};
      Object.assign(item,{sizeReceipt:(await meter.measure(item)).sizeReceipt});
      onWikiCompleted?.({items:[item],stage:'writing',completedUnits:1,processedElements:body.length,totalElements:body.length});
      if (stopAfterCompleted) throw Object.assign(new Error('knowledge_wiki_agent_no_progress'), {code:'knowledge_wiki_agent_no_progress',details:stalledDetails});
      return {compositionVersion:5,mode:'llm',model:runtime.model,promptVersion:'fixture',items:[item],
        imageAnalysis:[],excludedSources:[],sizePolicy:meter.sizePolicy,finished:true};
    } finally {await meter.close();}
  };
  const reviewFn = async ({item}) => {
    reviews++; reviewStarted?.();
    await new Promise(resolve => {finishReview=resolve;});
    return {version:4,complete:true,bodyHash:hash(item.body),metadataHash:hash(JSON.stringify([item.title,item.summary,item.tags])),issues:[]};
  };
  const create = async () => {
    let session=service.createWikiDraft({requestId:id(),title:'긴 원문',bodyMarkdown:'## 원문\n\n첫 문단과 조건을 보존합니다.\n\n두 번째 문단.',collectionPath:'wiki'});
    session=service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
    await service.plan({sessionId:session.id,expectedRevision:session.revision,mode:'auto',imageMode:'off'},runtime);
    return service.review({sessionId:session.id});
  };
  const saveInput = session => ({requestId:id(),sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
    expectedPlanRevision:session.draft.planRevision,expectedSnapshotDigest:session.draft.snapshotDigest,
    includedItemIds:session.draft.items.map(item=>item.id),reviewDigest:session.coverage.digest});
  try {
    service=await createImportService(root,config,{composeWikis:composer,recheckWiki:reviewFn});
    let session=await create();
    assert.equal(session.draft.compositionVersion,5);
    assert.equal(session.coverage.valid,true,'source review is optional for saving');
    assert.equal(session.coverage.qualityReport.status,'unreviewed');
    assert.equal(reviews,0,'generation must not call source review');
    const item=session.draft.items[0];
    const started=new Promise(resolve=>{reviewStarted=resolve;});
    const reviewing=service.recheck({sessionId:session.id,itemId:item.id,expectedDraftRevision:session.draft.draftRevision},runtime);
    await started;
    assert.equal(service.get({sessionId:session.id}).state,'reviewing','review must not lock the editor');
    session=await service.patchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
      operations:[{type:'body',itemId:item.id,expectedBodyHash:hash(item.body),body:item.body+'\n편집한 내용.'}]},runtime);
    assert.equal(session.coverage.valid,true,'edited draft receives a fresh size receipt');
    finishReview();
    const discarded=await reviewing;
    assert.equal(discarded.reviewDiscarded,true,'review of older text is discarded');
    session=service.review({sessionId:session.id});
    assert.equal(session.draft.items[0].qualityReport,undefined);
    const ready=new Promise(resolve=>{reviewStarted=resolve;});
    const pending=service.recheck({sessionId:session.id,itemId:item.id,expectedDraftRevision:session.draft.draftRevision},runtime);
    await ready;
    const receipt=service.apply(saveInput(session));
    finishReview();await pending;
    assert.equal(service.get({sessionId:session.id}).state,'committed','late review cannot reopen a saved draft');
    const doc=wiki.getWikiDoc(root,receipt.wikiIds[0],config);
    await wiki.updateWikiDoc(root,doc.id,{expectedRevision:doc.revision,bodyMarkdown:doc.body_markdown+'\n저장 후 편집.'},config,runtime);
    const updated=wiki.getWikiDoc(root,doc.id,config);
    assert(updated.sizePolicy,'saved Wiki exposes optional source-review availability');
    const beforeReopen=composeCalls;
    const reopened=service.createWikiDraft({requestId:id(),reviewExisting:true,docId:updated.id,expectedRevision:updated.revision,
      title:updated.title,bodyMarkdown:updated.body_markdown,tags:updated.tags,summary:updated.summary});
    assert.equal(reopened.state,'reviewing');assert.equal(reopened.draft.compositionVersion,5);
    assert.equal(reopened.coverage.valid,true);assert.equal(composeCalls,beforeReopen,'opening saved source review does not regenerate');
    assert(!service.sourcePreview({sessionId:reopened.id}).body.includes('저장 후 편집'),'saved comparison uses original source rather than current Wiki');
    const sourceReady=new Promise(resolve=>{reviewStarted=resolve;});
    const sourceReview=service.recheck({sessionId:reopened.id,itemId:reopened.draft.items[0].id,expectedDraftRevision:reopened.draft.draftRevision},runtime);
    await sourceReady;finishReview();
    assert.equal((await sourceReview).coverage.qualityReport.status,'reviewed');
    await assert.rejects(Promise.resolve().then(()=>wiki.updateWikiDoc(root,doc.id,{bodyMarkdown:'가'.repeat(8000)},config,runtime)),/size|token/,'v5 stored edits enforce tokens instead of the old character cap');
    assert.equal(wiki.getWikiDoc(root,doc.id,config).body_markdown,updated.body_markdown);
    const archive=path.join(root,'backup.zip');
    await wiki.exportKbZip(root,{zipPath:archive},config);
    const restoredRoot=path.join(root,'restored');
    await wiki.importKbZip(restoredRoot,{zipPath:archive,conflictPolicy:'skip'},config);
    const restored=wiki.getWikiDoc(restoredRoot,updated.path,config);
    assert.equal(restored.body_markdown,updated.body_markdown);
    await assert.rejects(Promise.resolve().then(()=>wiki.updateWikiDoc(restoredRoot,restored.id,{bodyMarkdown:'가'.repeat(8000)},config,runtime)),/size|token/,'ZIP restoration retains v5 size policy');
    session=await create();
    const latest=session.draft.items[0];
    session=await service.patchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
      operations:[{type:'body',itemId:latest.id,expectedBodyHash:hash(latest.body),body:'가'.repeat(8000)}]},runtime);
    assert.equal(session.state,'reviewing');assert.equal(session.coverage.valid,false);
    assert.throws(()=>service.apply(saveInput(session)),/knowledge_review_changed/,'unmeasured long edits stay editable but cannot be saved');
    let interrupted=service.createWikiDraft({requestId:id(),title:'중단된 원문',bodyMarkdown:'원문 일부와 완료한 초안을 보존합니다.'});
    interrupted=service.prepareImportSnapshot({sessionId:interrupted.id,expectedRevision:interrupted.revision,acceptExtraction:true});
    stopAfterCompleted=true;
    await assert.rejects(service.plan({sessionId:interrupted.id,expectedRevision:interrupted.revision,mode:'auto',imageMode:'off'},runtime),/knowledge_wiki_agent_no_progress/);
    const paused = service.get({sessionId:interrupted.id});
    assert.equal(paused.state,'paused');
    assert.equal(paused.draft.completedWikis.length,1);
    assert.deepEqual(paused.draft.lastFailure,{code:'knowledge_wiki_agent_no_progress',details:stalledDetails},'retain the actionable tool failure alongside completed drafts');
    stopAfterCompleted=false;
    const recoverInput={requestId:id(),recoverCompleted:{sessionId:interrupted.id,index:0},bodyMarkdown:'untrusted replacement'};
    const recovered=service.createWikiDraft(recoverInput);
    assert.equal(recovered.draft.compositionVersion,5);
    assert.equal(recovered.coverage.valid,true);assert.notEqual(recovered.draft.items[0].body,'untrusted replacement');
    assert.deepEqual(service.createWikiDraft(recoverInput).draft.items,recovered.draft.items,'recovery request is idempotent');
    assert.equal(service.get({sessionId:interrupted.id}).state,'paused','recovering a completed Wiki preserves original resumable task');
    service.apply(saveInput(recovered));
    const changed=service.resume({sessionId:interrupted.id});
    await service.plan({sessionId:changed.id,expectedRevision:changed.revision,mode:'auto',instructions:'새 작성 조건',imageMode:'off'},runtime);
    assert(service.get({sessionId:changed.id}).draft.previousCompletedWikis.length,'new writing conditions retain prior completed drafts');
    const active=require('../src/knowledge/wikiComposer').composeWikis;
    assert.equal(active,require('../src/knowledge/wikiAgentRunner').composeWikisAgent,'default generation must use the agent runner');
    console.log(JSON.stringify({ok:true,suite:'wiki-agent-integration',checks:['optional review','edit during review','save during review','saved source review','completed draft recovery','changed-condition recovery','size remeasurement','stored edit policy','ZIP policy','default v5 runner']}));
  } finally {
    finishReview?.();await service?.shutdown();closeAllAppDbs();
    assert(root.startsWith(path.join(os.tmpdir(),'wiki-agent-integration-')));fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
