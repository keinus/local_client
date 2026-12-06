/* Renderer event/service integration. Rendered layout and native input are verified separately in Chrome. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {loadRendererModule}=require('./renderer-module-runtime');
const {createProductFixture}=require('./smoke-knowledge-product-flow');
const {closeAllAppDbs}=require('../src/sqliteDb');
const {hash}=require('../src/knowledge/contracts');
const {createCaptureStore}=require('../src/knowledge/captureStore');

async function main() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-lifecycle-'));
  let service,editor,captures;
  try {
    const setup=await createProductFixture(root);service=setup.service;
    const {runtime,session:initial,control}=setup;
    const handlers:any={},storage=new Map(),elements=new Map(),receipts=[];
    const document:any={activeElement:null,querySelector:()=>null,body:{appendChild(){}}};
    const element=selector=>{
      if(!elements.has(selector)) elements.set(selector,{innerHTML:'',textContent:'',dataset:{},focus(){document.activeElement=this;},closest:()=>null,querySelector:()=>null,getAttributeNames:()=>[],setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}});
      return elements.get(selector);
    };
    const dialog={open:false,innerHTML:'',addEventListener:(name,fn)=>{handlers[name]=fn;},setAttribute(){},
      contains:node=>[...elements.values()].includes(node),querySelectorAll:()=>[],
      querySelector:selector=>selector==='[data-rich-activity]' || selector.startsWith('[data-rich-source-preview]') ? null : element(selector),
      showModal(){this.open=true;},close(){this.open=false;}};
    document.createElement=()=>dialog;
    let rejectPatch=false;
    captures=createCaptureStore(root);
    const api={knowledgeListImports:async p=>service.list(p),knowledgeGetImport:async p=>service.get(p),knowledgeReview:async p=>service.review(p),
      knowledgePatchDraft:async p=>{if(rejectPatch)throw new Error('knowledge_revision_conflict');return service.patchDraft(p);},knowledgeRecheck:async p=>service.recheck(p,runtime),knowledgeSourcePreview:async p=>service.sourcePreview(p),
      knowledgeCreateWikiDraft:async p=>service.createWikiDraft(p),knowledgePrepareImportSnapshot:async p=>service.prepareImportSnapshot(p),knowledgePlan:async p=>service.plan(p,runtime),
      knowledgeApply:async p=>service.apply(p),knowledgeCancelImport:async p=>service.cancel(p),
      knowledgeCaptureBegin:p=>captures.begin(1,p),knowledgeCaptureAppend:p=>captures.append(1,p),knowledgeCaptureFinish:p=>captures.finish(1,p),
      knowledgeCaptureRelease:p=>captures.remove(1,p.captureId),
      knowledgeCreateImport:p=>service.create({...p,capture:captures.get(1,p.captureId,true)}),
      knowledgeGenerateImport:p=>service.generateImport(p,runtime)};
    const {createKnowledgeRichImport}=loadRendererModule(path.resolve(__dirname,'../..'),'renderer/features/knowledge/rich-import.ts',{
      window:{appApi:api},document,crypto:require('node:crypto').webcrypto,
      localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}});
    let collectionPath='wiki';
    editor=createKnowledgeRichImport({getAppApi:()=>api,getCollectionPath:()=>collectionPath,slugify:s=>s,refresh:async r=>receipts.push(r)});
    const click=(action,extra={})=>handlers.click({target:{closest:selector=>selector==='button'?{dataset:{richAction:action,...extra}}:null}});
    const input=(dataset,value)=>handlers.input({target:{dataset,value,matches:()=>false,removeAttribute(){},closest:()=>null}});
    const until=async(predicate,label)=>{const deadline=Date.now()+10000;while(!predicate()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert(predicate(),label+': '+dialog.innerHTML.slice(0,500));};
    await editor.openWiki();click('save-manual');
    await until(()=>dialog.innerHTML.includes('aria-invalid="true"'),'required fields have inline errors');
    assert.equal(document.activeElement,element('[data-wiki-draft-field="title"]'),'first invalid field receives focus');
    click('import-entry');await until(()=>dialog.innerHTML.includes('자료 가져오기'),'import opens');
    assert(!dialog.innerHTML.includes('제목을 입력하세요.'),'previous step errors are cleared');
    click('import-back');await until(()=>dialog.innerHTML.includes('id="wiki-writing-options"'),'return to editor tools');
    click('entry');await until(()=>dialog.innerHTML.includes('data-rich-session='),'draft list opens with the resumable import');
    click('',{richSession:initial.id});await until(()=>dialog.innerHTML.includes('data-rich-field="body"'),'review opens in the single editor');
    click('toggle-quality');await until(()=>dialog.innerHTML.includes('이 Wiki 다시 검수'),'quality lives in an optional panel');
    const first=initial.draft.items[0],second=initial.draft.items[1],body=first.body+'\n사용자 편집';
    rejectPatch=true;
    input({richField:'body'},body);
    assert(element('[data-wiki-quality-summary]').innerHTML.includes('편집 후 재검수 필요'),'status changes synchronously, before autosave');
    await until(()=>element('[data-rich-status]').textContent.includes('변경'),'autosave failure must be visible even while pending edits are retained');
    assert(!element('[data-rich-status]').textContent.includes('초안 저장 중'),'failed autosave must not claim to be still saving');
    rejectPatch=false;handlers.focusout();
    await until(()=>service.review({sessionId:initial.id}).draft.items[0].body===body,'autosave persists the edited body');
    assert(element('[data-wiki-quality-summary]').innerHTML.includes('편집 후 재검수 필요'),'autosave response updates quality without replacing the editor');
    click('',{richItem:second.id});await until(()=>dialog.innerHTML.includes(second.body),'second Wiki opens');
    assert(dialog.innerHTML.includes('내용 검수 · 전 구간 대조 완료'),'clean Wiki must not inherit another Wiki warning');
    click('',{richItem:first.id});await until(()=>dialog.innerHTML.includes('사용자 편집'),'edited Wiki reopens');
    click('toggle-quality');await until(()=>dialog.innerHTML.includes('이 Wiki 다시 검수'),'quality panel reopens');
    click('recheck');await until(()=>!dialog.innerHTML.includes('작업 중지')&&service.review({sessionId:initial.id}).draft.items[0].qualityReport.bodyHash===hash(body),'recheck completes');
    assert.equal(service.review({sessionId:initial.id}).draft.items[0].body,body);
    assert.equal(document.activeElement,element('[data-rich-action="recheck"]'),'recheck restores keyboard focus');
    control.uncertain=true;click('recheck');
    await until(()=>!dialog.innerHTML.includes('작업 중지')&&dialog.innerHTML.includes('출처 개정 조건'),'warning can be inspected');
    control.uncertain=false;click('',{richQualitySource:'0'});
    await until(()=>element('[data-wiki-quality-panel]').innerHTML.includes('원문 구간'),'source excerpt is fetched');
    click('',{richQualityJump:'0'});await until(()=>Number.isInteger(element('[data-rich-field="body"]').selectionStart),'source evidence jumps to the quoted text');
    click('apply');await until(()=>receipts.length===1,'warning does not prevent a structural-valid save');
    assert(dialog.innerHTML.includes('Wiki를 저장했습니다'));
    const history=service.reviewHistory({docId:receipts[0].wikiIds[0]});
    assert.equal(history.entries[0].quality.status,'needs_review');
    const importFile = (title) => ({title, file: new File([`# ${title}\n\nKeep the lantern maintenance notes.`], title + '.md')});
    async function saveImport() {
      const nextReceipt = receipts.length + 1;
      click('apply');
      await until(() => receipts.length === nextReceipt, 'reviewed import saves');
      return receipts.at(-1).paths.map((value) => path.posix.dirname(value));
    }
    for (const destination of ['wiki', 'wiki/research']) {
      collectionPath = destination;
      await editor.openWiki();
      click('import-entry');
      await until(() => dialog.innerHTML.includes('자료 가져오기'), 'file import opens');
      await editor.openFiles([importFile('lantern-notes')]);
      const folders = await saveImport();
      assert(folders.length && folders.every((folder) => folder === destination),
        `a single file saves directly under ${destination}, got ${folders.join(', ')}`);
    }
    const files = Array.from({length: 201}, (_, index) => importFile('batch-' + (index + 1)));
    // Deliver fixture replies asynchronously like the real model transport.
    control.delay = 1;
    await editor.openFiles(files);
    const batch = service.list().find(row => row.importBatch)?.importBatch;
    assert(batch, 'the large selection creates one resumable batch');
    const members = service.list({batchId: batch.id});
    assert.deepEqual(members.map(row => row.title), files.map(row => row.title), 'every selected file is available in selection order');
    for (const row of members) assert.equal(row.state, 'reviewing', 'draft generation for ' + row.title);
    assert.deepEqual(fs.readdirSync(path.join(root,'wiki_assets','staging','captures')), [], 'finished file uploads release their temporary captures');
    const batchFolder = (await saveImport())[0];
    assert.match(batchFolder, /^wiki\/research\/import-[^/]+$/);
    click('next-document');
    await until(() => dialog.innerHTML.includes('data-rich-field="body"'), 'next batch document opens');
    const secondFolders = await saveImport();
    assert(secondFolders.length && secondFolders.every((folder) => folder === batchFolder), 'multiple files share one batch folder');
    const {createKnowledgeImport} = loadRendererModule(path.resolve(__dirname,'../..'),'renderer/features/knowledge/import.ts');
    const imports = createKnowledgeImport({esc:String,escAttr:String,formatNumber:String,terminalJobStatuses:new Set(['completed'])});
    const status = imports.renderImportStatusHtml({status:'completed',result:{sessionIds:members.map(row => row.id)}});
    assert(status.includes('data-rich-session="' + members.at(-1).id + '"'), 'the folder job offers its last draft');
    const {renderWikiWorkspace}=loadRendererModule(path.resolve(__dirname,'../..'),'renderer/features/knowledge/wiki-workspace-view.ts');
    const progress=renderWikiWorkspace({esc:String,session:{state:'planning',snapshotId:'s',completedCount:1},busy:true});
    assert(progress.includes('완료한 초안 1개 보관') && !progress.includes('data-rich-open='),'unfinished generation shows drafts and no saved document links');
    const {renderGenerationActivity}=loadRendererModule(path.resolve(__dirname,'../..'),'renderer/features/knowledge/generation-activity-view.ts');
    const activity=renderGenerationActivity({calls:1,startedAt:Date.now(),entries:[{id:'a',status:'running',phase:'검수',prompt:'raw prompt'}]},true);
    assert(activity.includes('data-rich-activity-key="all"')&&!/<details[^>]*data-rich-activity-key="all"[^>]*\bopen\b/.test(activity),'raw request details stay collapsed by default');
    console.log(JSON.stringify({ok:true,suite:'knowledge-kb-lifecycle-ui',mode:'renderer-handler-integration',checks:['inline validation','error reset','single editor','immediate and persisted quality','per-Wiki navigation','recheck focus','source jump','warning save','history','single-file collection','multi-file grouping','released uploads','folder job draft links','progress disclosure'],selectedFileCount:members.length}));
  } finally {
    await editor?.close();captures?.close();await service?.shutdown();closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'knowledge-lifecycle-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
if(require.main===module) main().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});

module.exports = {main};
