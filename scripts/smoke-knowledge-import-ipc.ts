const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {EventEmitter}=require('node:events');
const {registerKnowledgeImportIpc}=require('../src/ipc/registerKnowledgeImportIpc');
const {buildKnowledgeRuntime}=require('../src/knowledge/compositionRuntime');
const {replyCodexCall,replyCodexText}=require('./fixtures/codex-responses');
const {id}=require('../src/knowledge/contracts');
const {createLogger}=require('../src/logger');

async function main() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-import-ipc-'));
  let bridge,server,selected,config,providerFailure,canceled=false,disconnectProvider=false;
  const logger=createLogger(root,{level:'ERROR'});
  const handlers=new Map(),requests=[];
  const event={sender:Object.assign(new EventEmitter(),{id:1})};
  const call=(name,input={})=>handlers.get('knowledge:'+name)(event,input);
  try {
    const folder=path.join(root,'input');
    fs.mkdirSync(folder);
    const names=Array.from({length:201},(_,index)=>'source-'+String(index+1).padStart(3,'0')+'.txt');
    for (const name of names) fs.writeFileSync(path.join(folder,name),'# First source\n\nKeep every condition in '+name+'.');
    const folderEntryCount = 10001;
    for (let index = names.length; index < folderEntryCount; index++) {
      fs.writeFileSync(path.join(folder,'ignored-' + index + '.tmp'), '');
    }
    selected=folder;
    server=http.createServer(async(req,res)=>{
      if(req.method!=='POST'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[]}));return;}
      if(disconnectProvider){req.socket.destroy();return;}
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      try {
        assert(req.url.endsWith('/responses'),'new Wiki generation uses the Responses provider');
        const wire=JSON.parse(Buffer.concat(chunks).toString());requests.push(wire);
        assert.deepEqual(wire.tools.map(tool=>tool.name).sort(),['finish_wikis','read_document','write_wiki']);
        const output=callId=>{
          const item=wire.input.find(row=>row.type==='function_call_output' && row.call_id===callId);
          assert(item,`missing tool output for ${callId}`);
          return JSON.parse(Array.isArray(item.output)?item.output[0].text:item.output);
        };
        if(requests.length===1) replyCodexCall(res,'read_document',{target:'source'},'ipc-source');
        else if(requests.length===2) {
          const source=output('ipc-source');assert(source.eof);
          replyCodexCall(res,'write_wiki',{draftId:'ipc-wiki',sequence:1,title:'First source',tags:[],body:source.text,endCursor:source.endCursor,final:true},'ipc-write');
        } else if(requests.length===3) {
          assert(output('ipc-write').ok);replyCodexCall(res,'finish_wikis',{},'ipc-finish');
        } else {
          assert.equal(requests.length,4);assert(output('ipc-finish').ok);replyCodexText(res,'완료했습니다.');
        }
      } catch(error) {
        providerFailure=error;res.writeHead(400).end(JSON.stringify({error:{message:error.message}}));
      }
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    config={wiki:{richImportEnabled:true,semanticSearchEnabled:false,searchSyncMode:'manual',databaseMode:'file'},upstream:{baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',model:'ipc-import-fixture'}};
    bridge=registerKnowledgeImportIpc({ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},dataRoot:root,getConfig:()=>config,getRuntime:()=>buildKnowledgeRuntime(config),onErrorLog:logger.error,
      dialog:{showOpenDialog:async(_parent,options)=>{assert(options.properties.includes('openDirectory') || options.properties.includes('openFile'));return {canceled,filePaths:canceled?[]:[selected]};}}});
    const upload=await call('capture-begin',{name:'selected.txt',kind:'text',size:1});
    await call('capture-append',{...upload,sequence:0,bytes:Uint8Array.of(65)});
    const otherWindow={sender:Object.assign(new EventEmitter(),{id:2})};
    await handlers.get('knowledge:capture-release')(otherWindow,upload);
    assert.equal((await call('capture-finish',upload)).captureId,upload.captureId);
    await call('capture-release',upload);
    await assert.rejects(call('capture-finish',upload),/knowledge_capture_not_found/);
    const batch=await call('choose-import-source',{requestId:id(),kind:'folder',collectionPath:'wiki/ipc'});
    assert.equal(batch.sessions.length,names.length);assert.equal(requests.length,0);
    const listed=await call('list-imports',{batchId:batch.batchId});
    assert.deepEqual(listed.map(row=>row.original.name),names,'resuming the batch returns every file in order');
    let session=await call('get-import',{sessionId:batch.sessions.at(-1).id});
    assert.equal(session.original.name,names.at(-1));
    session=await call('generate-import',{sessionId:session.id,expectedRevision:session.revision,imageMode:'off'}).catch(error=>{throw providerFailure || error;});
    if(providerFailure)throw providerFailure;
    assert.equal(session.state,'reviewing');assert.equal(session.draft.compositionVersion,5);assert.equal(requests.length,4);assert(requests.every(row=>row.model===config.upstream.model),'IPC uses current app model');
    assert.equal(session.coverage?.qualityReport?.status || session.draft.qualityReport?.status,'unreviewed','source review is optional');
    assert.equal((await call('generate-import',{sessionId:session.id,expectedRevision:session.revision})).state,'reviewing');assert.equal(requests.length,4);
    const reviewed=await call('review',{sessionId:session.id});
    const receipt=await call('apply',{requestId:id(),sessionId:session.id,expectedDraftRevision:reviewed.draft.draftRevision,expectedPlanRevision:reviewed.draft.planRevision,
      expectedSnapshotDigest:reviewed.draft.snapshotDigest,includedItemIds:reviewed.draft.items.map(item=>item.id),reviewDigest:reviewed.coverage.digest});
    assert.equal(receipt.wikiIds.length,1);assert.equal(requests.length,4);
    disconnectProvider=true;
    const original='Private source text retained after a disconnected provider.';
    for (const [mode,causeCode] of [['auto','ECONNRESET'],['llm','UND_ERR_SOCKET']]) {
      let failed=await call('create-wiki-draft',{requestId:id(),title:'Connection test',bodyMarkdown:original});
      failed=await call('prepare-import-snapshot',{sessionId:failed.id,expectedRevision:failed.revision,acceptExtraction:true});
      await assert.rejects(call('plan',{sessionId:failed.id,expectedRevision:failed.revision,mode,imageMode:'off'}),error=>{
        assert.equal(error.message,'knowledge_llm_connection_failed');
        return true;
      });
      failed=await call('get-import',{sessionId:failed.id});
      assert.equal(failed.state,'paused');
      assert.equal(failed.error,'knowledge_llm_connection_failed');
      assert.equal((await call('source-preview',{sessionId:failed.id})).body,original);
      const log=fs.readFileSync(logger.getLogFile(),'utf8');
      assert(log.includes('knowledge:plan code=knowledge_llm_connection_failed causeCode='+causeCode));
      assert(!log.includes(original));
    }
    disconnectProvider=false;
    selected=path.join(root,'backup.zip');await bridge.exportKbZip({zipPath:selected});
    const beforeArchive=requests.length;
    await assert.rejects(call('choose-import-source',{requestId:id(),kind:'archive',collectionPath:'wiki/archive'}),/knowledge_archive_restore_required/);
    assert.equal(requests.length,beforeArchive,'ZIP is rejected before generation');
    canceled=true;assert.deepEqual(await call('choose-import-source',{requestId:id(),kind:'folder'}),{canceled:true});
    config.wiki.richImportEnabled=false;
    await assert.rejects(call('generate-import',{sessionId:session.id,expectedRevision:session.revision}),/knowledge_feature_disabled/);
    await assert.rejects(call('choose-import-source',{requestId:id(),kind:'folder'}),/knowledge_feature_disabled/);
    assert.equal((await call('get-import',{sessionId:session.id})).state,'committed','feature switch does not prevent reading saved work');
    console.log(JSON.stringify({ok:true,suite:'knowledge-import-ipc',checks:['native picker adapter','ordered folder batch','sender-owned capture release','real isolated service','app runtime','V5 restricted authoring','optional source review','idempotency','explicit apply','connection failure and cause log','ZIP generation blocked','canceled picker','feature switch'],folderEntryCount,folderFileCount:listed.length,modelCalls:requests.length}));
  } finally {
    await require('../src/wikiStore').stopBackgroundSearchProjectionDrains(root,config || {});
    await require('../src/wikiSearchProjectionHost').closeWikiSearchProjectionHost();
    await bridge?.shutdown();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));require('../src/sqliteDb').closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'knowledge-import-ipc-'));await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
}
main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
