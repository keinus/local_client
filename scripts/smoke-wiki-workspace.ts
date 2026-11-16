const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createImportService } = require('../src/knowledge/importService');
const { parseDocument } = require('../src/knowledge/documentParser');
const { createCompositionFixture } = require('./knowledge-composition-smoke');
const { id, hash } = require('../src/knowledge/contracts');
const { readBlob } = require('../src/knowledge/assetStore');
const wiki = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { loadRendererModule } = require('./renderer-module-runtime');

async function checkEditorSaveSequence(service, root, config, runtime) {
  const handlers = {}, drafts = new Map(), receipts = [];
  let providerErrorCode = '';
  const dialog = {open:false,innerHTML:'',addEventListener:(name,handler) => {handlers[name] = handler;},setAttribute() {},
    querySelector:()=>null,querySelectorAll:()=>[],contains:()=>false,showModal(){this.open=true;},close(){this.open=false;}};
  const api = {
    knowledgeListImports:async()=>service.list(),
    knowledgeCreateWikiDraft:async(input)=>service.createWikiDraft(input),
    knowledgePrepareImportSnapshot:async(input)=>service.prepareImportSnapshot(input),
    knowledgePlan:async(input)=>{if(providerErrorCode)throw new Error(providerErrorCode);return service.plan(input,runtime);},
    knowledgeReview:async(input)=>service.review(input),
    knowledgeGetImport:async(input)=>service.get(input),
    knowledgeApply:async(input)=>service.apply(input),
    knowledgePatchDraft:async(input)=>service.patchDraft(input),
    wikiCreateDoc:async(input)=>wiki.createWikiDoc(root,input,config)
  };
  const {createKnowledgeRichImport} = loadRendererModule(path.resolve(__dirname,'../..'),'renderer/features/knowledge/rich-import.ts',{
    window:{appApi:api},document:{querySelector:()=>null,activeElement:null,body:{appendChild(){}},createElement:()=>dialog},
    localStorage:{getItem:(key)=>drafts.get(key),setItem:(key,value)=>drafts.set(key,value)},
    crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,setInterval,clearInterval
  });
  const editor = createKnowledgeRichImport({getAppApi:()=>api,getCollectionPath:()=> 'wiki',slugify:wiki.slugify,refresh:async(receipt)=>{if(receipt?.paths)receipts.push(receipt);}});
  const edit = (field,value) => handlers['input']({target:{dataset:{wikiDraftField:field},value,matches:()=>false,removeAttribute(){},closest:()=>null}});
  const click = (action) => {
    const button = {dataset:{richAction:action}};
    handlers['click']({target:{closest:(selector)=>selector === 'button' ? button : null}});
  };
  const until = async (predicate,label) => {
    const deadline = Date.now()+10000;
    while (!predicate() && Date.now()<deadline) await new Promise((resolve)=>setTimeout(resolve,10));
    assert(predicate(),label+': '+dialog.innerHTML.slice(0,800));
  };
  for (let i=1;i<=2;i++) {
    await editor.openAddData();
    assert(dialog.innerHTML.includes('data-wiki-draft-field="body"'), 'new Wiki opens the editor immediately');
    edit('title','연속 Wiki '+i); edit('body','# 연속 작성 '+i+'\n\n검토할 본문입니다.');
    click('import-entry');
    await until(()=>dialog.innerHTML.includes('data-rich-action="import-back"'),'import can be opened from the editor');
    click('import-back');
    await until(()=>dialog.innerHTML.includes('검토할 본문입니다.'),'returning from import preserves the draft');
    click('toggle-ai');
    await until(()=>dialog.innerHTML.includes('data-wiki-instructions'),'AI tools can be opened without leaving the editor');
    click('generate-manual');
    await until(()=>dialog.innerHTML.includes('data-rich-action="apply"'),'AI draft enters the common editor');
    click('apply');
    await until(()=>receipts.length===i,'each sequential save commits its own Wiki draft');
    assert(dialog.innerHTML.includes('Wiki를 저장했습니다'));
  }
  assert.notEqual(receipts[0].wikiIds[0],receipts[1].wikiIds[0],'save request replay must not leak between editor sessions');
  assert.equal(Object.keys(JSON.parse(drafts.get('knowledge.wikiComposerDrafts.v1') || '{}')).length,0,'saved manual drafts are removed from the resume list');
  await editor.openWiki(); edit('title','실패해도 남는 초안'); edit('body','작성 중인 소중한 내용'); providerErrorCode = 'knowledge_llm_not_configured';
  click('generate-manual');
  await until(()=>dialog.innerHTML.includes('LLM 서버와 모델') && dialog.innerHTML.includes('data-wiki-draft-field="body"'),'generation failure returns to the editable draft');
  assert(dialog.innerHTML.includes('작성 중인 소중한 내용') && receipts.length === 2,'failed AI generation must not lose edits or commit a Wiki');
  providerErrorCode = 'Error invoking remote method \'knowledge:plan\': Error: knowledge_llm_connection_failed';
  click('generate-manual');
  await until(()=>dialog.innerHTML.includes('모델 서버 연결에 실패했습니다'),'connection failure has a dedicated notice');
  assert(dialog.innerHTML.includes('작성 중인 소중한 내용'),'connection failure preserves the editable draft');
  await editor.close();
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-workspace-'));
  const config = {semanticSearchEnabled:false, searchSyncMode:'manual'};
  let service;
  const fixture = createCompositionFixture();
  let instructionSeen = false, writingInstructionSeen = false;
  const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'wiki-workspace-fixture',maxBodyBytes:200000,
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      const payload = JSON.parse(request.messages.at(-1).content.split('\nCorrect the previous')[0]);
      if (payload.userInstructions === '예제를 유지해줘') instructionSeen = true;
      if (payload.userInstructions === '예제를 유지해줘' && (['generate','write'].includes(payload.stage) || payload.original && payload.review === false)) writingInstructionSeen = true;
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(fixture.reply(payload))},finish_reason:'stop'}]}),{status:200});
    }};
  const receiptInput = (session) => ({requestId:id(),sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
    expectedPlanRevision:session.draft.planRevision,expectedSnapshotDigest:session.draft.snapshotDigest,
    includedItemIds:session.draft.items.filter((item) => item.included !== false).map((item) => item.id),reviewDigest:session.coverage.digest});
  try {
    service = await createImportService(root,config,{parseDocument,composeWikis:require('../src/knowledge/wikiComposerSimple').composeWikisSimple});
    const legacy = wiki.addRawSource(root,{title:'기존 보관 자료',bodyMarkdown:'기존 원문',path:'raw/legacy.md'},config);
    const existing = wiki.createWikiDoc(root,{path:'wiki/existing.md',title:'기존 Wiki',bodyMarkdown:'# 기존 Wiki\n\n보존할 본문'},config);
    const rawBefore = service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n;
    const png = await require('sharp')({create:{width:8,height:6,channels:3,background:'#447799'}}).png().toBuffer();
    const html = '<h1>가져온 안내</h1><p>절차와 예제를 보존합니다.</p><img alt="구성도" src="data:image/png;base64,' + png.toString('base64') + '"><p>구성도 설명입니다.</p>';
    const file = path.join(root,'input.html'); fs.writeFileSync(file,html);
    let session = service.create({requestId:id(),title:'가져온 안내',wikiOnly:false,collectionPath:'wiki',capture:{file,name:'input.html',kind:'html',size:Buffer.byteLength(html)},attachments:[]});
    assert.equal(session.wikiOnly,true,'new imports ignore retired raw mode even when explicitly requested');
    session = await service.extract({sessionId:session.id});
    session = service.patchInput({sessionId:session.id,expectedRevision:session.revision,title:'편집한 안내',body:session.draft.body+'\n사용자 추가 내용',tags:['안내']});
    const sessionId = session.id;
    await service.shutdown(); closeAllAppDbs();
    service = await createImportService(root,config,{parseDocument,composeWikis:require('../src/knowledge/wikiComposerSimple').composeWikisSimple});
    session = service.get({sessionId});
    assert.match(session.draft.body,/사용자 추가 내용/,'input edits survive a restart');
    session = service.prepareImportSnapshot({sessionId,expectedRevision:session.revision,acceptExtraction:true,organization:'source_only'});
    assert.equal(session.sourceDocId,null,'preparing an import does not create a Source');
    assert.equal(session.state,'paused','retired source-only option must not bypass Wiki authoring');
    session = await service.plan({sessionId,expectedRevision:session.revision,mode:'auto',imageMode:'off',instructions:'예제를 유지해줘'},runtime);
    session = service.review({sessionId});
    assert(instructionSeen,'the optional editing request reaches the LLM');
    assert(writingInstructionSeen,'the editing request must reach the actual writer as well as the planner');
    assert.equal(session.coverage.valid,true,'AI drafts can be saved without confirming every page');
    assert.equal(session.draft.compositionVersion,4);assert.equal(session.coverage.qualityReport.status,'reviewed');
    const first = session.draft.items[0];
    session = service.patchDraft({sessionId,expectedDraftRevision:session.draft.draftRevision,operations:[
      {type:'body',itemId:first.id,body:first.body+'\n사용자 최종 수정',expectedBodyHash:hash(first.body)}]});
    assert.equal(session.coverage.valid,true,'editing an AI result does not add a second confirmation step');
    assert.equal(session.coverage.qualityReport.status,'unreviewed','editing invalidates the source comparison');
    session=await service.recheck({sessionId,itemId:first.id,expectedDraftRevision:session.draft.draftRevision},runtime);
    assert.equal(session.coverage.qualityReport.status,'reviewed','recheck uses the new read-only reviewer');
    const apply = receiptInput(session), receipt = service.apply(apply);
    assert.deepEqual(service.apply(apply),receipt,'save retries do not duplicate Wiki documents');
    assert.equal(service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n,rawBefore);
    for (const docId of receipt.wikiIds) assert.equal(service.db.prepare('SELECT COUNT(*) AS n FROM wiki_source_links WHERE wiki_doc_id=?').get(docId).n,0);
    let imageDoc = receipt.wikiIds.map((docId) => wiki.getWikiDoc(root,docId,config)).find((doc) => doc.body_markdown.includes('kb-asset:'));
    assert(imageDoc,'the composed Wiki retains the imported image');
    const blobId = imageDoc.body_markdown.match(/kb-asset:([a-f0-9]{64})/)[1];
    assert.equal(hash(readBlob(root,service.db,blobId)),hash(png));
    assert.equal(service.previewAsset({owner:{docId:imageDoc.id},blobId}).mime,'image/webp');
    const history=service.reviewHistory({docId:imageDoc.id});
    assert.equal(history.entries[0].quality.version,4);assert.equal(history.entries[0].quality.status,'reviewed','saved review remains visible');
    const savedSpans=service.db.prepare('SELECT details_json FROM wiki_source_spans WHERE doc_id=?').all(imageDoc.id).map(row=>JSON.parse(row.details_json));
    assert(savedSpans.some(row=>row.version===4 && row.qualityReport.complete));
    assert.equal(wiki.getWikiDoc(root,existing.id,config).body_markdown,existing.body_markdown,'unrelated Wiki is unchanged');
    assert.equal(wiki.getWikiDoc(root,legacy.id,config).body_markdown,legacy.body_markdown,'legacy original data is preserved');

    // Handwritten input uses the same source-free draft/save pipeline, without any LLM.
    let direct = service.createWikiDraft({requestId:id(),title:'직접 작성',bodyMarkdown:'# 직접 작성\n\n검색할 본문'});
    direct = service.prepareImportSnapshot({sessionId:direct.id,expectedRevision:direct.revision,acceptExtraction:true});
    direct = await service.plan({sessionId:direct.id,expectedRevision:direct.revision,mode:'structure',imageMode:'off'},{});
    direct = service.review({sessionId:direct.id});
    const directReceipt = service.apply(receiptInput(direct));
    const directDoc = wiki.getWikiDoc(root,directReceipt.paths[0],config);
    assert.equal(directDoc.title,'직접 작성'); assert.equal(directDoc.freshness_status,'current');
    assert.equal(path.posix.dirname(directDoc.path),'wiki','new Wikis default to the basic collection');

    imageDoc = wiki.updateWikiDoc(root,imageDoc.id,{type:'source_summary',category:'운영',sortOrder:7},config);
    let editing = service.createWikiDraft({requestId:id(),title:imageDoc.title,bodyMarkdown:imageDoc.body_markdown+'\n추가 편집',docId:imageDoc.id,expectedRevision:imageDoc.revision,collectionPath:'wiki'});
    editing = service.prepareImportSnapshot({sessionId:editing.id,expectedRevision:editing.revision,acceptExtraction:true});
    editing = await service.plan({sessionId:editing.id,expectedRevision:editing.revision,mode:'structure',imageMode:'off'},{});
    editing = service.review({sessionId:editing.id});
    const editReceipt = service.apply(receiptInput(editing));
    assert.equal(editReceipt.wikiIds[0],imageDoc.id,'editing preserves Wiki identity and links');
    const editedDoc = wiki.getWikiDoc(root,imageDoc.id,config);
    assert.equal(editedDoc.type,'source_summary'); assert.equal(editedDoc.category,'운영'); assert.equal(editedDoc.sort_order,7);
    assert.equal(service.previewAsset({owner:{docId:imageDoc.id},blobId}).mime,'image/webp');
    // Removing an inline occurrence must not destroy the attachment or its backup ownership.
    wiki.updateWikiDoc(root,imageDoc.id,{bodyMarkdown:'# 그림 없는 본문\n\n편집한 내용'},config);
    assert.equal(service.previewAsset({owner:{docId:imageDoc.id},blobId}).mime,'image/webp');
    const archive = path.join(root,'wiki-backup.zip');
    const exported = await wiki.exportKbZip(root,{zipPath:archive},config);
    assert.equal(exported.schemaVersion,3);
    const restoredRoot = path.join(root,'restored');
    await wiki.importKbZip(restoredRoot,{zipPath:archive},config);
    const restoredDoc = wiki.getWikiDoc(restoredRoot,imageDoc.path,config);
    const restoredDb = wiki.knowledgeStoreInternals.openWikiDb(restoredRoot,config);
    assert(restoredDb.prepare('SELECT details_json FROM wiki_source_spans WHERE doc_id=?').all(restoredDoc.id).some(row=>JSON.parse(row.details_json).version===4),'backup preserves the summary comparison and original spans');
    assert.equal(require('../src/knowledge/assetStore').previewAsset(restoredRoot,restoredDb,{docId:restoredDoc.id},blobId).mime,'image/webp',
      'Wiki-only attachments remain accessible after backup and restore');

    let conflict = service.createWikiDraft({requestId:id(),title:'수정 충돌',bodyMarkdown:'초안',docId:existing.id,expectedRevision:existing.revision,collectionPath:'wiki'});
    conflict = service.prepareImportSnapshot({sessionId:conflict.id,expectedRevision:conflict.revision,acceptExtraction:true});
    conflict = await service.plan({sessionId:conflict.id,expectedRevision:conflict.revision,mode:'structure',imageMode:'off'},{});
    conflict = service.review({sessionId:conflict.id});
    wiki.updateWikiDoc(root,existing.id,{bodyMarkdown:'다른 창의 수정'},config);
    assert.throws(() => service.apply(receiptInput(conflict)),/knowledge_revision_conflict/,'stale drafts cannot overwrite newer edits');
    await checkEditorSaveSequence(service,root,config,runtime);
    console.log('SMOKE PASS: common Wiki authoring, AI editing, source-free imports, restart recovery, attachment preservation and save conflicts');
  } finally {
    await service?.shutdown(); closeAllAppDbs();
    const resolved = path.resolve(root);
    if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('wiki-workspace-')) fs.rmSync(resolved,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error);process.exitCode=1;});
