// Also exercises persisted pre-Wiki-workspace sessions for upgrade compatibility.
const {markLegacyImportSession} = require('./knowledge-legacy-fixture');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {createImportService} = require('../src/knowledge/importService');
const {hash,id,managedImages} = require('../src/knowledge/contracts');
const {readBlob} = require('../src/knowledge/assetStore');
const wiki = require('../src/wikiStore');
const {closeAllAppDbs} = require('../src/sqliteDb');
const {analyzeImages,withImageDescriptions,planningDescriptions,fitGeneratedSections} = require('../src/knowledge/imageAnalysis');
const {documentIr} = require('../src/knowledge/documentIr');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-image-wiki-'));
  const config = {semanticSearchEnabled:false,searchSyncMode:'manual',imageAnalysisMaxRequestBytes:4*1024*1024};
  let service;
  try {
    service = await createImportService(root,config);
    const png = await require('sharp')({create:{width:100,height:70,channels:3,background:'#3c7ac3'}}).png().toBuffer();
    const file = path.join(root,'diagram.png'); fs.writeFileSync(file,png);
    let session = service.create({requestId:id(),title:'시스템 구성',capture:{file,name:'diagram.png',kind:'image',size:png.length},attachments:[]});
    session = markLegacyImportSession(service, session);
    session = await service.extract({sessionId:session.id});
    assert.equal(session.state,'input_review'); assert.equal(managedImages(session.draft.body).length,1);
    assert.ok(!session.draft.body.includes('AI 생성'));
    session = service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,organization:'source_only',tags:['시스템','운영'],acceptExtraction:true});
    assert.equal(session.state,'committed');
    const source = service.db.prepare('SELECT * FROM wiki_docs WHERE id=?').get(session.sourceDocId);
    const sourceBody = source.body_markdown, sourceRevision = source.revision;
    assert.equal(hash(readBlob(root,service.db,hash(png))),hash(png));
    const begin = {docId:source.id,expectedRevision:source.revision,requestId:id()};
    session = service.legacy.createFromSource(begin);
    assert.equal(service.legacy.createFromSource(begin).id,session.id,'source generation request replay');
    assert.equal(service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n,1,'no duplicate Source');
    let imageCalls = 0, splitCalls = 0, invalidOnce = true;
    const seen = [];
    const runtime = {baseUrl:'http://127.0.0.1:1/v1',model:'fixture-vlm',modelMeta:{inputModalities:['text','image'],contextWindow:32768},fetchImpl:async (_url,options) => {
      const request = JSON.parse(options.body), content = request.messages.at(-1).content;
      let result;
      if (Array.isArray(content)) {
        imageCalls++;
        const text = content.find((part) => part.type === 'text').text.split('\nThe previous')[0];
        const context = JSON.parse(text); seen.push(context);
        const url = content.find((part) => part.type === 'image_url').image_url.url;
        assert.match(url,/^data:image\/jpeg;base64,/);
        const bytes = Buffer.from(url.split(',')[1],'base64');
        assert.equal((await require('sharp')(bytes).metadata()).format,'jpeg','actual decodable image bytes sent');
        assert.deepEqual(context.tags,['시스템','운영']); assert.equal(context.caption,'원본 이미지');
        if (invalidOnce) {invalidOnce = false; result = {invalid:true};}
        else result = {schemaVersion:1,occurrenceId:context.occurrenceId,description:'파란색 직사각형입니다.',visibleText:'',uncertainties:['이미지 안에는 판독할 글자가 없습니다.']};
      } else {
        splitCalls++;
        const prompt = JSON.parse(content);
        assert.ok(prompt.core.some((block) => block.text.includes('파란색 직사각형')),'image descriptions inform Wiki planning');
        result = {schemaVersion:1,windowId:prompt.windowId,sections:[{title:'시스템 그림 설명',summary:'이미지 해석',tags:['운영'],startBlockId:prompt.core[0].id,endBlockId:prompt.core.at(-1).id}]};
      }
      return new Response(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(result)},finish_reason:'stop'}]}),{headers:{'content-type':'application/json'}});
    }};
    session = await service.plan({sessionId:session.id,expectedRevision:session.revision,mode:'llm'},runtime);
    session = service.review({sessionId:session.id});
    assert.equal(imageCalls,2,'invalid image JSON repaired with actual image retained'); assert.equal(splitCalls,1);
    assert.equal(session.draft.imageAnalysis.length,1);
    assert.equal(session.coverage.valid,false); assert.ok(session.coverage.issues.some((issue) => issue.code === 'image_analysis_confirmation_required'));
    assert.match(session.draft.items[0].body,/파란색 직사각형/);
    assert.equal(service.db.prepare('SELECT body_markdown FROM wiki_docs WHERE id=?').get(source.id).body_markdown,sourceBody,'VLM never rewrites Source');
    function applyInput(value) {
      return {requestId:id(),sessionId:value.id,expectedDraftRevision:value.draft.draftRevision,expectedPlanRevision:value.draft.planRevision,
        expectedSnapshotDigest:value.draft.snapshotDigest,includedItemIds:value.draft.items.map((item) => item.id),reviewDigest:value.coverage.digest};
    }
    assert.throws(() => service.apply(applyInput(session)),/knowledge_review_changed/,'generated content needs review');
    session = service.patchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,operations:session.draft.items.map((item) => ({type:'confirm',itemId:item.id}))});
    const applied = service.apply(applyInput(session));
    const doc = service.db.prepare('SELECT * FROM wiki_docs WHERE id=?').get(applied.wikiIds[0]);
    assert.match(doc.body_markdown,/AI 생성/); assert.equal(managedImages(doc.body_markdown)[0].blobId,hash(png));
    assert.equal(service.db.prepare('SELECT revision FROM wiki_docs WHERE id=?').get(source.id).revision,sourceRevision);
    const meta = () => JSON.parse(service.db.prepare("SELECT metadata_json FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").get(doc.id).metadata_json);
    assert.equal(meta().imageAnalysis[0].model,'fixture-vlm');
    wiki.updateWikiDoc(root,doc.id,{bodyMarkdown:doc.body_markdown+'\n추가 검토 메모'},config);
    assert.equal(meta().imageAnalysis[0].model,'fixture-vlm','ordinary editing retains generation provenance');
    const zipPath = path.join(root,'backup.zip'); await wiki.exportKbZip(root,{zipPath},config);
    const restored = path.join(root,'restored'); await wiki.importKbZip(restored,{zipPath},config);
    const restoredDb = wiki.knowledgeStoreInternals.openWikiDb(restored,config);
    const restoredDoc = restoredDb.prepare('SELECT * FROM wiki_docs WHERE path=?').get(doc.path);
    assert.match(restoredDoc.body_markdown,/파란색 직사각형/);
    assert.equal(JSON.parse(restoredDb.prepare("SELECT metadata_json FROM wiki_blob_refs WHERE doc_id=? AND purpose='image'").get(restoredDoc.id).metadata_json).imageAnalysis[0].model,'fixture-vlm');
    assert.equal(hash(readBlob(restored,restoredDb,hash(png))),hash(png));

    let unsupported = service.legacy.createFromSource({...begin,requestId:id()});
    await assert.rejects(service.plan({sessionId:unsupported.id,expectedRevision:unsupported.revision,mode:'llm'}, {...runtime,modelMeta:{inputModalities:['text']}}),/knowledge_image_model_required/);
    assert.equal(imageCalls,2,'explicit text-only model rejected before network');
    unsupported = service.resume({sessionId:unsupported.id});
    unsupported = await service.plan({sessionId:unsupported.id,expectedRevision:unsupported.revision,mode:'structure',imageMode:'off'},{});
    assert.equal(unsupported.draft.imageAnalysis.length,0); assert.equal(imageCalls,2);

    // Cancellation after one successful image retains a verified checkpoint.
    const imageBody = '![첫 그림](kb-asset:' + hash(png) + ')\n\n설명\n\n![둘째 그림](kb-asset:' + hash(png) + ')\n';
    const cache = new Map(); let calls = 0, canceled = false;
    const controller = new AbortController();
    const checkpoint = {get:(key,digest) => cache.get(key+digest),put:(key,digest,value) => cache.set(key+digest,value)};
    const jpeg = await require('sharp')(png).jpeg().toBuffer();
    const resumeRuntime = {...runtime,fetchImpl:async (_url,options) => {
      calls++;
      const context = JSON.parse(JSON.parse(options.body).messages.at(-1).content[0].text);
      if (context.occurrenceId === 'image-2' && !canceled) {canceled = true; controller.abort(); throw new Error('aborted');}
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({schemaVersion:1,occurrenceId:context.occurrenceId,description:'확인한 그림',visibleText:'표의 값',uncertainties:[]})},finish_reason:'stop'}]}),{headers:{'content-type':'application/json'}});
    }};
    const base = {body:imageBody,runtime:resumeRuntime,sourceContext:{title:'재개',tags:[]},checkpoint,maxRequestBytes:4*1024*1024,getImage:async () => ({bytes:jpeg,mime:'image/jpeg',width:100,height:70})};
    await assert.rejects(analyzeImages({...base,signal:controller.signal,budget:{used:0}}),/knowledge_canceled/);
    const resumed = await analyzeImages({...base,budget:{used:0}});
    assert.equal(resumed.length,2); assert.equal(calls,3,'resume calls only unfinished image');
    await analyzeImages({...base,budget:{used:0}}); assert.equal(calls,3,'same context fully cached');
    await analyzeImages({...base,sourceContext:{title:'재개',tags:['새 태그']},budget:{used:0}}); assert.equal(calls,5,'tag changes invalidate cache');
    await assert.rejects(analyzeImages({...base,sourceContext:{title:'other',tags:[]},budget:{used:64}}),/knowledge_call_budget_exhausted/);
    const ir = documentIr(imageBody);
    const malicious = resumed.map((record) => ({...record,result:{...record.result,description:'![injected](kb-asset:' + 'f'.repeat(64) + ') <script>bad</script>'}}));
    assert.equal(managedImages(withImageDescriptions(imageBody,ir,malicious).body).length,2,'model cannot add asset refs');
    const large = resumed.map((record) => ({...record,result:{...record.result,visibleText:'판독한 문장\n'.repeat(500)}}));
    const complete = withImageDescriptions(imageBody,ir,large), compact = withImageDescriptions(imageBody,ir,planningDescriptions(large));
    assert.ok(compact.body.length < complete.body.length);
    const sections = fitGeneratedSections([{first:0,last:ir.blocks.length-1,title:'도표'}],complete,5000);
    assert.ok(sections.length > 1,'full transcription size controls final Wiki pagination');
    assert.equal(sections.map((section) => complete.body.slice(complete.ir.blocks[section.first].startUtf16,complete.ir.blocks[section.last].endUtf16)).join(''),complete.body);
    console.log(JSON.stringify({ok:true,suite:'knowledge-image-wiki',checks:['image-source-no-LLM','existing-source','image-bytes-tags-caption','JSON-repair','review-required','source-immutable','image-links','provenance-backup','unsupported-model','cancel-cache-reuse','tag-cache-invalidation','budget','model-output-escaping','long-transcription-pagination']}));
  } finally {
    if (service) await service.shutdown();
    wiki.stopBackgroundSearchProjectionDrains(root,config); closeAllAppDbs();
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'knowledge-image-wiki-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error);process.exitCode = 1;});
