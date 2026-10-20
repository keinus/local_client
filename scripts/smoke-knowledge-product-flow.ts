const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createImportService}=require('../src/knowledge/importService');
const {parseDocument}=require('../src/knowledge/documentParser');
const {id,hash}=require('../src/knowledge/contracts');
const {createV3Fixture}=require('./knowledge-composition-v3-fixture');
const {composeWikisV3}=require('../src/knowledge/wikiComposerV3');
const {closeAllAppDbs}=require('../src/sqliteDb');
const wiki=require('../src/wikiStore');

const config={semanticSearchEnabled:false,searchSyncMode:'manual'};
const original='원문을 출처와 함께 보관합니다. 출처가 개정되면 다시 확인합니다.\n\n백업 파일은 검사한 뒤 복원합니다. 같은 경로의 문서는 유지하거나 덮어쓸 수 있습니다.';
const receiptInput=session=>({requestId:id(),sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
  expectedPlanRevision:session.draft.planRevision,expectedSnapshotDigest:session.draft.snapshotDigest,
  includedItemIds:session.draft.items.filter(item=>item.included!==false).map(item=>item.id),reviewDigest:session.coverage.digest});
async function createProductFixture(root) {
  const fixture=createV3Fixture({questions:true}),requests=[];
  // Retain coverage for saved V3 checklists and independent-reading questions
  // after the public generator changes; V4 generation has its own smoke suite.
  const service=await createImportService(root,config,{parseDocument,composeWikis:composeWikisV3});
  const control={fail:false,delay:0,uncertain:false};
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'product-flow-fixture',maxBodyBytes:200000,
    fetchImpl:async(_url,options)=>{
      const payload=JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nCorrect the previous')[0]);requests.push(payload);
      if(control.fail) return new Response(JSON.stringify({error:'fixture unavailable'}),{status:401});
      if(control.delay) await new Promise((resolve,reject)=>{
        const timer=setTimeout(resolve,control.delay);
        options.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('knowledge_canceled'));},{once:true});
      });
      let value=fixture.reply(payload);
      if(payload.stage==='plan') value={pages:payload.primary.map((e,i)=>({title:'검증 Wiki '+(i+1),purpose:'독립된 업무 안내',headings:[],primaryIds:[e.id],contextIds:[]}))};
      if(payload.stage==='boundary') value={merge:false,reason:'별도 작업 안내'};
      if(control.uncertain && payload.stage==='audit') value.coverage.forEach(row=>{row.status='partial';row.reason='출처 개정 조건을 확인하세요.';row.facts.forEach(f=>{f.status='partial';f.reason=row.reason;});});
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
    }};
  let session=service.createWikiDraft({requestId:id(),title:'지식 운영 가이드',bodyMarkdown:original,collectionPath:'wiki'});
  session=service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
  await service.plan({sessionId:session.id,expectedRevision:session.revision,mode:'auto'},runtime);
  session=service.review({sessionId:session.id});
  return {service,session,runtime,requests,control};
}
async function main() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-product-flow-'));let service;
  try {
    const setup=await createProductFixture(root);service=setup.service;
    let session=setup.session;const {runtime,requests,control}=setup;
    assert.equal(session.draft.items.length,2);
    const [first,second]=session.draft.items;
    assert.equal(session.coverage.itemQuality[first.id].statuses.covered,first.primaryElementIds.length,'per-Wiki counts exclude other documents');
    const canonical=service.sourcePreview({sessionId:session.id}).body;
    const edited=first.body+'\n\n사용자가 추가한 운영 메모.';
    session=service.patchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,operations:[{type:'body',itemId:first.id,body:edited,expectedBodyHash:hash(first.body)}]});
    assert.equal(session.coverage.itemQuality[first.id].status,'unreviewed');
    assert.equal(session.coverage.itemQuality[second.id].status,'reviewed');
    await assert.rejects(service.recheck({sessionId:session.id,itemId:first.id,expectedDraftRevision:0},runtime),/knowledge_revision_conflict/);
    const previous=structuredClone(session.draft),start=requests.length;
    session=await service.recheck({sessionId:session.id,itemId:first.id,expectedDraftRevision:session.draft.draftRevision},runtime);
    assert.equal(session.coverage.itemQuality[first.id].status,'reviewed');
    assert.equal(service.sourcePreview({sessionId:session.id}).body,canonical);
    assert.equal(session.draft.items[0].body,edited,'rechecking must never rewrite user text');
    assert.equal(session.draft.snapshotDigest,previous.snapshotDigest);
    assert.equal(session.draft.planRevision,previous.planRevision);
    assert.deepEqual(session.draft.items[1],previous.items[1]);
    assert(requests.slice(start).every(p=>!['write','repair','plan','structure','metadata'].includes(p.stage)));
    assert(requests.slice(start).some(p=>p.stage==='answers'),'original independent-reading questions are rechecked');
    assert(requests.slice(start).filter(p=>p.stage==='audit').every(p=>p.primary.every(e=>canonical.includes(e.text))));
    const elementId=first.primaryElementIds[0];
    assert(service.sourcePreview({sessionId:session.id,itemId:first.id,elementId}).body.length);
    assert.throws(()=>service.sourcePreview({sessionId:session.id,itemId:first.id,elementId:second.primaryElementIds[0]}),/knowledge_item_not_found/);
    const good=structuredClone(session.draft);
    control.fail=true;
    await assert.rejects(service.recheck({sessionId:session.id,itemId:first.id,expectedDraftRevision:session.draft.draftRevision},runtime));
    assert.equal(service.get({sessionId:session.id}).state,'reviewing');
    assert.deepEqual(service.review({sessionId:session.id}).draft,good,'failed recheck retains the previous report and edits');
    control.fail=false;control.delay=10000;
    const running=service.recheck({sessionId:session.id,itemId:first.id,expectedDraftRevision:session.draft.draftRevision},runtime);
    await new Promise(resolve=>setTimeout(resolve,30));
    service.cancel({sessionId:session.id});await assert.rejects(running);
    control.delay=0;
    assert.equal(service.get({sessionId:session.id}).state,'reviewing');
    assert.deepEqual(service.review({sessionId:session.id}).draft,good);
    session=service.review({sessionId:session.id});
    const receipt=service.apply(receiptInput(session)),docId=receipt.wikiIds[0];
    let history=service.reviewHistory({docId});
    assert.equal(history.entries.length,1);assert.equal(history.entries[0].quality.status,'reviewed');
    assert(history.entries[0].reviewedAt);
    assert(service.reviewHistory({docId,snapshotId:history.entries[0].id,elementId}).body.length);
    assert.throws(()=>service.reviewHistory({docId,snapshotId:history.entries[0].id,elementId:second.primaryElementIds[0]}),/knowledge_item_not_found/);
    const archive=path.join(root,'backup.zip');await wiki.exportKbZip(root,{zipPath:archive},config);
    const before=service.db.prepare('SELECT * FROM wiki_docs ORDER BY id').all();
    const spans=service.db.prepare('SELECT * FROM wiki_source_spans ORDER BY id').all();
    const preview=await service.previewArchive({zipPath:archive});
    assert.equal(preview.conflictCount,2);assert.equal(preview.newCount,0);
    assert.equal(preview.archiveHash.length,64);
    assert.deepEqual(service.db.prepare('SELECT * FROM wiki_docs ORDER BY id').all(),before,'preview never writes documents');
    assert.deepEqual(service.db.prepare('SELECT * FROM wiki_source_spans ORDER BY id').all(),spans,'preview never writes provenance');
    const doc=wiki.getWikiDoc(root,docId,config);
    wiki.updateWikiDoc(root,docId,{bodyMarkdown:edited+'\n저장 후 수정',expectedRevision:doc.revision},config);
    history=service.reviewHistory({docId});assert.equal(history.entries[0].quality.status,'unreviewed','saved history compares the current document hash');
    await wiki.importKbZip(root,{zipPath:archive,conflictPolicy:'skip'},config);
    assert(wiki.getWikiDoc(root,docId,config).body_markdown.endsWith('저장 후 수정'));
    await wiki.importKbZip(root,{zipPath:archive,conflictPolicy:'overwrite'},config);
    assert.equal(wiki.getWikiDoc(root,docId,config).body_markdown,edited);
    assert.equal(service.reviewHistory({docId}).entries[0].quality.status,'reviewed');
    fs.appendFileSync(archive,'changed');
    await assert.rejects(require('../src/knowledge/archivePreview').verifyArchive(archive,preview.archiveHash),/knowledge_archive_changed/);
    const parent=service.createWikiDraft({requestId:id(),title:'중단 작업',bodyMarkdown:original,collectionPath:'wiki'});
    const failedDraft={completedWikis:[first],generationProgress:{totalPlanned:2,processedElements:1,totalElements:2}};
    service.db.prepare("UPDATE wiki_import_sessions SET state='failed',draft_json=? WHERE id=?").run(JSON.stringify(failedDraft),parent.id);
    assert.equal(service.get({sessionId:parent.id,progressOnly:true}).completedCount,1);
    const recovered=service.createWikiDraft({requestId:id(),title:first.title,bodyMarkdown:first.body,collectionPath:'wiki',assetOwner:{sessionId:parent.id}});
    assert.equal(recovered.state,'input_review');assert.equal(recovered.draft.body,first.body);
    assert.equal(service.get({sessionId:parent.id}).state,'failed');
    assert.deepEqual(service.get({sessionId:parent.id}).draft,failedDraft,'recovery creates a separate editable draft');
    let mergeSession=service.createWikiDraft({requestId:id(),title:'합친 Wiki 검수',bodyMarkdown:original,collectionPath:'wiki'});
    mergeSession=service.prepareImportSnapshot({sessionId:mergeSession.id,expectedRevision:mergeSession.revision,acceptExtraction:true});
    await service.plan({sessionId:mergeSession.id,expectedRevision:mergeSession.revision,mode:'auto'},runtime);
    mergeSession=service.review({sessionId:mergeSession.id});
    const mergedId=mergeSession.draft.items[0].id;
    const questions=mergeSession.draft.items.flatMap(item=>item.qualityReport.independence.questionSet);
    mergeSession=service.patchDraft({sessionId:mergeSession.id,expectedDraftRevision:mergeSession.draft.draftRevision,operations:[{type:'merge',itemId:mergedId}]});
    assert.equal(mergeSession.draft.items.length,1);
    assert.equal(mergeSession.coverage.itemQuality[mergedId].status,'unreviewed');
    assert(questions.every(q=>mergeSession.draft.items[0].qualityReport.independence.questionSet.some(saved=>saved.question===q.question && JSON.stringify(saved.sourceIds)===JSON.stringify(q.sourceIds))),'merging retains both sets of source questions');
    const mergedBody=mergeSession.draft.items[0].body;
    mergeSession=await service.recheck({sessionId:mergeSession.id,itemId:mergedId,expectedDraftRevision:mergeSession.draft.draftRevision},runtime);
    assert.equal(mergeSession.draft.items[0].body,mergedBody);
    assert.equal(mergeSession.draft.items[0].qualityReport.coverage.length,2);
    assert(!mergeSession.draft.items[0].qualityReport.independence.issues.length);
    console.log(JSON.stringify({ok:true,suite:'knowledge-product-flow',checks:['per-Wiki quality','edit invalidation','source-preserving recheck','revision guard','failure and cancellation recovery','saved review history','source access bounds','read-only archive preview','skip and overwrite','archive identity','completed draft recovery','merged source question retention']}));
  } finally {
    await service?.shutdown();closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'knowledge-product-flow-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
module.exports={createProductFixture,config,receiptInput};
if(require.main===module) main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
