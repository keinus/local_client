const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createImportService}=require('../src/knowledge/importService');
const {parseDocument}=require('../src/knowledge/documentParser');
const {simpleReply}=require('./knowledge-composition-simple-fixture');
const {id,hash,managedImages}=require('../src/knowledge/contracts');
const {readBlob}=require('../src/knowledge/assetStore');
const {closeAllAppDbs}=require('../src/sqliteDb');
const wiki=require('../src/wikiStore');

async function verifyLargeFolder(root, service) {
  const folder = path.join(root, 'large-folder');
  fs.mkdirSync(folder);
  const first = path.join(folder, 'part-0.txt');
  fs.writeFileSync(first, Buffer.alloc(4 * 1024 * 1024, 'Folder notes.\n'));
  // Each hard link is a separate source, with just one 4 MiB fixture on disk.
  for (let index = 1; index < 128; index++) fs.linkSync(first, path.join(folder, 'part-' + index + '.txt'));
  fs.writeFileSync(path.join(folder, 'z-last.txt'), 'Z');

  const batch = await service.stageSources({requestId:id(), kind:'folder', path:folder});
  const members = service.list({batchId:batch.batchId});
  assert.equal(members.length, 129);
  const bytes = members.reduce((sum, row) => sum + row.original.size, 0);
  assert.equal(bytes, 512 * 1024 * 1024 + 1);
  const last = members.at(-1).original;
  assert.equal(last.name, 'z-last.txt');
  assert.equal(readBlob(root, service.db, last.blobId).toString(), 'Z');
  return bytes;
}

async function main() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-import-generation-'));
  const config={semanticSearchEnabled:false,searchSyncMode:'manual'};
  const requests=[];
  let service,failNext=false,hold=false,started;
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'import-fixture',maxBodyBytes:200000,
    fetchImpl:async(_url,options)=>{
      const payload=JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nCorrect the previous')[0]);
      requests.push(payload);
      if(failNext){failNext=false;return new Response('{}',{status:401});}
      if(hold){started?.();await new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new Error('canceled')),{once:true});});}
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(simpleReply(payload))},finish_reason:'stop'}]}));
    }};
  const generate=async session=>service.generateImport({sessionId:session.id,expectedRevision:session.revision,imageMode:'off'},runtime);
  try {
    service=await createImportService(root,config,{parseDocument,composeWikis:require('../src/knowledge/wikiComposerSimple').composeWikisSimple});
    const folder=path.join(root,'sources'),nested=path.join(folder,'nested');fs.mkdirSync(nested,{recursive:true});
    const png=await require('sharp')({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
    fs.writeFileSync(path.join(folder,'figure.png'),png);
    fs.writeFileSync(path.join(folder,'a.md'),'# Full source\n\nDo not omit the control condition.\n\n[Related](nested/b.txt)\n\n![Figure][fig]\n\n[fig]: figure.png "Figure title"\n\n[![Thumbnail](figure.png)](nested/b.txt "Related report")\n\n`![not an image](missing.png)`\n');
    fs.writeFileSync(path.join(nested,'b.txt'),'# 두 번째 원문\n\n실패 사례와 설계 근거를 보존합니다.');
    fs.writeFileSync(path.join(folder,'page.html'),'<h1>HTML source</h1><p>Keep the experimental conditions.</p>');
    const batchInput={requestId:id(),kind:'folder',path:folder,collectionPath:'wiki/research'};
    const [staged,concurrent]=await Promise.all([service.stageSources(batchInput),service.stageSources(batchInput)]);
    assert.deepEqual(staged.sessions,concurrent.sessions,'concurrent staging is idempotent');
    assert.equal(staged.sessions.length,3,'a referenced figure is an attachment, not a redundant document');
    assert.equal(requests.length,0,'staging never asks the model');
    assert.equal(service.list({batchId:staged.batchId}).length,3);
    const first=service.get({sessionId:staged.sessions[0].id});
    const image=managedImages(first.draft.body)[0];
    assert(image,'reference-style image is captured');
    assert.equal(managedImages(first.draft.body).length,2,'clickable figure and reference image are both preserved');
    assert(first.draft.body.includes('Figure title') && first.draft.body.includes('Related report'),'image/link titles are retained');
    assert.deepEqual(readBlob(root,service.db,image.blobId),png);
    assert(first.draft.body.includes('`![not an image](missing.png)`'),'code examples are not rewritten as attachments');
    assert(first.draft.body.includes('wiki:wiki/research/'),'intra-folder links target stable generated Wiki paths');
    assert.equal(service.db.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE path LIKE 'wiki/research/%'").get().n,0);
    for(const row of staged.sessions) {
      const result=await generate(service.get({sessionId:row.id}));
      assert.equal(result.state,'reviewing');assert.equal(result.draft.compositionVersion,4);
      assert.equal(result.draft.items.length,1,'small imports are not force-split');
      assert.equal(result.draft.autoSizing.maxWikiTokens,20000);
      assert(result.draft.items[0].qualityReport.complete);
    }
    assert.equal(requests.filter(row=>row.stage==='generate').length,3);
    assert.equal(requests.filter(row=>row.stage==='review').length,3);
    const before=requests.length;
    await generate(service.get({sessionId:first.id}));
    assert.equal(requests.length,before,'completed generation does not repeat LLM calls');
    const canceledReview=service.cancel({sessionId:first.id});
    assert.equal((await service.generateImport({sessionId:first.id,expectedRevision:canceledReview.revision,resume:true},runtime)).state,'reviewing');
    assert.equal(requests.length,before,'a cancel arriving after completion resumes the existing draft');
    assert.deepEqual((await service.stageSources(batchInput)).sessions,staged.sessions,'staging request is idempotent');
    const reviewed=service.review({sessionId:first.id});
    const receipt=service.apply({requestId:id(),sessionId:first.id,expectedDraftRevision:reviewed.draft.draftRevision,
      expectedPlanRevision:reviewed.draft.planRevision,expectedSnapshotDigest:reviewed.draft.snapshotDigest,
      includedItemIds:reviewed.draft.items.map(row=>row.id),reviewDigest:reviewed.coverage.digest});
    const saved=wiki.getWikiDoc(root,receipt.wikiIds[0],config);
    for(const row of staged.sessions.slice(1)) {
      const draft=service.review({sessionId:row.id});
      service.apply({requestId:id(),sessionId:row.id,expectedDraftRevision:draft.draft.draftRevision,
        expectedPlanRevision:draft.draft.planRevision,expectedSnapshotDigest:draft.draft.snapshotDigest,
        includedItemIds:draft.draft.items.map(item=>item.id),reviewDigest:draft.coverage.digest});
    }
    const archive=path.join(root,'backup.zip');await service.exportArchive({zipPath:archive});
    const beforeRestore=requests.length,sessionCount=service.list().length;
    await assert.rejects(service.stageSources({requestId:id(),kind:'archive',path:archive,collectionPath:'wiki/converted'}),/knowledge_archive_restore_required/);
    assert.throws(()=>service.create({requestId:id(),capture:{file:archive,size:fs.statSync(archive).size,name:'backup.zip',kind:'text'}}),/knowledge_archive_restore_required/);
    assert.equal(service.list().length,sessionCount,'ZIP must not create a generation session');
    const restoreRoot=path.join(root,'restored');
    await wiki.importKbZip(restoreRoot,{zipPath:archive,conflictPolicy:'skip'},config);
    const restored=wiki.getWikiDoc(restoreRoot,saved.path,config);
    assert.equal(restored.body_markdown,saved.body_markdown,'backup restores the original body without rewriting');
    assert.deepEqual(restored.tags,saved.tags);
    const restoredDb=wiki.knowledgeStoreInternals.openWikiDb(restoreRoot,config);
    assert.deepEqual(readBlob(restoreRoot,restoredDb,managedImages(restored.body_markdown)[0].blobId),png,'backup restores original image bytes');
    assert.equal(requests.length,beforeRestore,'backup restoration never calls the LLM');
    const warningFile=path.join(root,'warning.html');fs.writeFileSync(warningFile,'<h1>Warning source</h1><p>Full prose.</p><img src="https://example.test/image.png">');
    let warning=service.create({requestId:id(),title:'Warning',capture:{file:warningFile,size:fs.statSync(warningFile).size,name:'warning.html',kind:'html'}});
    const warningBefore=requests.length;warning=await generate(warning);
    assert.equal(warning.state,'input_review');assert.equal(requests.length,warningBefore,'unresolved extraction pauses before LLM calls');
    warning=await service.generateImport({sessionId:warning.id,expectedRevision:warning.revision,acceptExtraction:true,imageMode:'off'},runtime);
    assert.equal(warning.state,'reviewing');
    const createText=()=>service.create({requestId:id(),title:'Retry source',capture:{file:path.join(nested,'b.txt'),size:fs.statSync(path.join(nested,'b.txt')).size,name:'b.txt',kind:'text'}});
    let earlyCancel=createText();service.cancel({sessionId:earlyCancel.id});earlyCancel=service.get({sessionId:earlyCancel.id});
    await assert.rejects(generate(earlyCancel),/knowledge_resume_required/);
    assert.equal((await service.generateImport({sessionId:earlyCancel.id,expectedRevision:earlyCancel.revision,resume:true,imageMode:'off'},runtime)).state,'reviewing');
    const markdownFile=path.join(root,'standalone.md');fs.writeFileSync(markdownFile,'# Figure\n\n![local](figure.png)\n\n`![code](code.png)`');
    const standalone=service.create({requestId:id(),capture:{file:markdownFile,size:fs.statSync(markdownFile).size,name:'standalone.md',kind:'text'}});
    assert.equal((await generate(standalone)).state,'input_review','standalone Markdown must not silently drop image attachments');
    const jobs=require('../src/jobManager').createJobManager();
    const bridge={stageSources:p=>service.stageSources(p),getImport:p=>service.get(p),generateImport:p=>service.generateImport({...p,imageMode:'off'},runtime),cancelImport:async p=>service.cancel(p)};
    const startJob=()=>require('../src/knowledge/importBatchJob').startImportBatchJob({jobs,imports:bridge},{folderPath:nested,collectionPath:'wiki/legacy-caller'});
    const waitJob=async jobId=>{const end=Date.now()+10000;while(Date.now()<end){const job=jobs.getJob(jobId);if(['completed','canceled','failed'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('job timeout');};
    const docCount=service.db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n;
    const job=await waitJob(startJob().job_id);assert.equal(job.status,'completed',job.error);assert.equal(job.phase,'drafts_ready');assert.equal(job.result.stats.generated,1);
    assert.equal(service.db.prepare('SELECT COUNT(*) AS n FROM wiki_docs').get().n,docCount,'legacy folder API no longer saves directly');
    const beforeCanceledJob=requests.length,cancelJob=startJob();jobs.cancelJob(cancelJob.job_id);
    const stoppedJob=await waitJob(cancelJob.job_id);assert.equal(stoppedJob.status,'canceled');assert.equal(stoppedJob.result.sessionIds.length,1);assert.equal(requests.length,beforeCanceledJob);
    let failed=createText();failNext=true;await assert.rejects(generate(failed));
    failed=service.get({sessionId:failed.id});assert(failed.snapshotId,'original survives provider failure');
    await assert.rejects(generate(failed),/knowledge_resume_required/);
    const resumed=await service.generateImport({sessionId:failed.id,expectedRevision:failed.revision,resume:true,imageMode:'off'},runtime);
    assert.equal(resumed.state,'reviewing');
    let canceled=createText();hold=true;
    const ready=new Promise(resolve=>{started=resolve;});
    const running=generate(canceled);await ready;service.cancel({sessionId:canceled.id});await assert.rejects(running);
    hold=false;canceled=service.get({sessionId:canceled.id});assert.equal(canceled.state,'canceled');assert(canceled.snapshotId);
    await service.shutdown();service=null;closeAllAppDbs();
    service=await createImportService(root,config,{parseDocument,composeWikis:require('../src/knowledge/wikiComposerSimple').composeWikisSimple});
    assert.equal(service.list({batchId:staged.batchId}).length,3,'batch membership survives restart');
    const restart=await service.generateImport({sessionId:canceled.id,expectedRevision:service.get({sessionId:canceled.id}).revision,resume:true,imageMode:'off'},runtime);
    assert.equal(restart.state,'reviewing');
    const folderBytes = await verifyLargeFolder(root, service);
    console.log(JSON.stringify({ok:true,suite:'knowledge-import-generation',checks:['folder and HTML','reference images and code fences','stable folder links','V4 sequential generation','20K limit','no direct save','concurrent idempotent retry','ZIP restore only, no LLM calls','extraction gate','legacy job bridge','failure and early cancellation','restart recovery'],folderBytes,calls:requests.length}));
  } finally {
    await service?.shutdown();closeAllAppDbs();
    assert(root.startsWith(path.join(os.tmpdir(),'knowledge-import-generation-')));fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
