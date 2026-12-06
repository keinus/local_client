/* Chrome drives the real import workspace and service; only native pickers,
 * URL transport and model replies use deterministic fixtures. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn}=require('node:child_process');
const {createImportService}=require('../src/knowledge/importService');
const {createCaptureStore}=require('../src/knowledge/captureStore');
const {parseDocument}=require('../src/knowledge/documentParser');
const {simpleReply}=require('./knowledge-composition-simple-fixture');
const {closeAllAppDbs}=require('../src/sqliteDb');
const {findFreePort,waitForDebugger,pickPageTarget,waitForEvaluation,CdpClient}=require('./cdp-smoke-utils');

async function main() {
  const repo=path.resolve(__dirname,'../..');
  const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(file=>fs.existsSync(file));
  assert(chrome,'Chrome is required; no browser fallback');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-import-ui-'));
  const evidence=fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-import-ui-evidence-'));
  const screenshots=[],errors=[],calls=[],generations=[],receipts=[];
  let service,captures,server,child,client,active=0,maxActive=0,hold=false,releaseHold;
  const runtime={baseUrl:'http://fixture.invalid/v1',model:'import-ui-fixture',maxBodyBytes:200000,
    fetchImpl:async(_url,options)=>{
      const payload=JSON.parse(JSON.parse(options.body).messages.at(-1).content.split('\nCorrect the previous')[0]);calls.push(payload);
      if(hold)await new Promise((resolve,reject)=>{releaseHold=resolve;options.signal.addEventListener('abort',()=>reject(new Error('canceled')),{once:true});});
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(simpleReply(payload))},finish_reason:'stop'}]}));
    }};
  const evaluate=async expression=>{
    const result=await client.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  };
  const wait=expression=>waitForEvaluation(client,`Boolean(${expression})`,15000);
  const click=selector=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el?.checkVisibility() || el.disabled)throw new Error('Unavailable control: '+${JSON.stringify(selector)});el.click();})()`);
  const fill=(selector,value)=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const capture=async name=>{
    const result=await client.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    const file=path.join(evidence,name+'.png');fs.writeFileSync(file,Buffer.from(result.data,'base64'));screenshots.push(file);
  };
  const ready=()=>wait(`document.querySelector('[data-rich-field="body"]') && !document.querySelector('[data-rich-action="cancel"]')`);
  try {
    const folder=path.join(root,'source');fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder,'first.md'),'# First source\n\nThe control condition must be retained.');
    fs.writeFileSync(path.join(folder,'second.txt'),'# Second source\n\nThe failed experiment must be retained.');
    service=await createImportService(root,{semanticSearchEnabled:false,searchSyncMode:'manual'},{parseDocument,composeWikis:require('./wiki-agent-fixture').createWikiAgentFixture({beforeTurn:async({input,signal})=>{calls.push(input);if(hold)await new Promise((resolve,reject)=>{releaseHold=resolve;signal.addEventListener('abort',()=>reject(new Error('canceled')),{once:true});});}})});
    captures=createCaptureStore(root);
    const api={
      knowledgeCaptureBegin:p=>captures.begin(1,p),knowledgeCaptureAppend:p=>captures.append(1,{...p,bytes:new Uint8Array(p.bytes)}),knowledgeCaptureFinish:p=>captures.finish(1,p),
      knowledgeCaptureRelease:p=>captures.remove(1,p.captureId),
      knowledgeCreateImport:p=>service.create({...p,capture:captures.get(1,p.captureId,true)}),
      knowledgeListImports:p=>service.list(p),knowledgeGetImport:p=>service.get(p),knowledgeReview:p=>service.review(p),
      knowledgeSourcePreview:p=>service.sourcePreview(p),knowledgePatchInput:p=>service.patchInput(p),knowledgePatchDraft:p=>service.patchDraft(p,runtime),
      knowledgeCancelImport:p=>service.cancel(p),
      knowledgeCreateWikiDraft:p=>service.createWikiDraft(p),knowledgePrepareImportSnapshot:p=>service.prepareImportSnapshot(p),
      knowledgePlan:p=>service.plan({...p,imageMode:'off'},runtime),knowledgeRecheck:p=>service.recheck(p,runtime),
      knowledgeApply:p=>{const receipt=service.apply(p);receipts.push(receipt);return receipt;},
      knowledgeGenerateImport:async p=>{active++;maxActive=Math.max(maxActive,active);generations.push(p);try{return await service.generateImport({...p,imageMode:'off'},runtime);}finally{active--;}},
      knowledgeChooseImportSource:async p=>{
        assert.equal(p.kind,'folder');
        return service.stageSources({...p,path:folder});
      },
      knowledgeDownloadDocument:async p=>{
        assert.equal(p.url,'https://example.test/source.txt');
        const bytes=Buffer.from('# URL source\n\nPreserve the complete document.');
        const {captureId}=await captures.begin(1,{name:'source.txt',kind:'text',size:bytes.length});
        await captures.append(1,{captureId,sequence:0,bytes});return captures.finish(1,{captureId});
      }
    };
    const entry=`const {createKnowledgeRichImport}=require('./renderer/features/knowledge/rich-import');
      window.appApi=new Proxy({}, {get:(_target,name)=>async(input={})=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({name,input},(_key,value)=>value instanceof Uint8Array?Array.from(value):value)});const out=await response.json();if(out.error)throw new Error(out.error);return out.result;}});
      window.editor=createKnowledgeRichImport({getAppApi:()=>window.appApi,getCollectionPath:()=> 'wiki/tests',refresh:async()=>{}});
      window.confirmRestore=require('./renderer/features/knowledge/restore-preview').confirmRestore;
      document.querySelector('#start').onclick=()=>window.editor.openWiki();window.testReady=true;`;
    const bundle=await require('esbuild').build({stdin:{contents:entry,resolveDir:repo,sourcefile:'import-ui-test.js'},bundle:true,write:false,platform:'browser'});
    const css=fs.readdirSync(path.join(repo,'renderer/styles-v3')).filter(file=>file.endsWith('.css')).map(file=>fs.readFileSync(path.join(repo,'renderer/styles-v3',file),'utf8')).join('\n');
    server=http.createServer(async(req,res)=>{
      try {
        if(req.url==='/rpc') {
          const chunks=[];for await(const chunk of req)chunks.push(chunk);
          const {name,input}=JSON.parse(Buffer.concat(chunks).toString());assert(Object.hasOwn(api,name),'unexpected API '+name);
          const result=await api[name](input);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({result}));
        } else if(req.url==='/app.js') {res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
        else {res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="ko" data-theme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Wiki 가져오기 검증</title><style>'+css+'</style><main><h1>Wiki 가져오기 검증</h1><button id="start">Wiki 작성</button></main><script src="/app.js"></script></html>');}
      } catch(error) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:String(error.message)}));}
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const port=await findFreePort(),url='http://127.0.0.1:'+server.address().port+'/index.html';
    child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port='+port,'--user-data-dir='+path.join(root,'chrome'),url],{windowsHide:true,stdio:'ignore'});
    await waitForDebugger(port);const page=await pickPageTarget(port);client=new CdpClient(page.webSocketDebuggerUrl);await client.connect();
    client.ws.addEventListener('message',event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails);if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error')errors.push(message.params.args);});
    await client.send('Runtime.enable');await client.send('Page.enable');await wait('window.testReady');
    assert.equal(await evaluate('document.title'),'Wiki 가져오기 검증');
    await client.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await click('#start');await wait('document.querySelector(\'[data-wiki-draft-field="body"]\')');
    assert.equal(await evaluate(`document.querySelector('[data-rich-action="toggle-metadata"]').checkVisibility()`),false);
    assert.equal(await evaluate(`document.querySelector('[data-rich-action="generate-manual"]').checkVisibility()`),false);
    await click('[data-rich-action="import-entry"]');
    await wait('document.querySelector(\'[data-rich-action="markdown-folder"]\')');
    assert.equal(await evaluate('Boolean(document.querySelector(\'[data-rich-action="import-archive"]\'))'),false,'ZIP has no generation entry');await capture('entry-desktop');
    await client.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert(await evaluate('document.querySelector("dialog").getBoundingClientRect().width <= innerWidth'),'mobile dialog fits viewport');await capture('entry-mobile');
    await client.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await evaluate(`window.editor.openFiles([{file:new File(['backup fixture'],'backup.zip')}])`);
    await wait('document.body.textContent.includes("KB ZIP은 관리")');assert.equal(calls.length,0,'dropping a ZIP must not call the LLM');
    await click('[data-rich-method="paste"]');
    assert.equal(await evaluate(`document.querySelector('[data-rich-action="paste"]').disabled`),true);
    assert.equal(await evaluate(`Boolean(document.querySelector('[data-rich-action="markdown-folder"]'))`),false);
    assert.equal(await evaluate(`document.querySelector('[data-rich-entry-tags]').checkVisibility()`),false);
    await fill('[data-rich-paste]','# Paste source\n\nPreserve the design rationale.');await click('[data-rich-paste-options] summary');await fill('[data-rich-entry-tags]','retained-tag');
    await click('[data-rich-action="paste"]');await ready();
    assert.equal(calls.length,1,'one agent task and no automatic source review for a short source');assert.equal(receipts.length,0,'no implicit save');
    assert(generations.at(-1).tags.includes('retained-tag'),'pasted source tags survive');await capture('generated-desktop');
    await click('[data-rich-action="apply"]');await wait('document.body.textContent.includes("Wiki를 저장했습니다")');assert.equal(receipts.length,1);
    await evaluate(`window.editor.openFiles([{file:new File(['# File source\\n\\nFull content.'],'first.txt')},{file:new File(['<h1>HTML source</h1><p>Full conditions.</p>'],'second.html')}])`);
    await ready();assert.equal(generations.length,3);assert.equal(maxActive,1,'batch generation is sequential');
    const beforeNext=calls.length;await click('[data-rich-action="next-document"]');await ready();await wait('document.querySelector(\'[data-rich-field="body"]\')?.value.includes("HTML source")');assert.equal(calls.length,beforeNext,'next prepared document reuses generated work');
    await evaluate('window.editor.openSource("folder")');await ready();assert.equal(generations.length,5);assert.equal(receipts.length,1);
    await evaluate('window.editor.openWiki()');await click('[data-rich-action="import-entry"]');await click('[data-rich-method="url"]');await fill('[data-rich-url]','https://example.test/source.txt');await click('[data-rich-action="url"]');await ready();assert.equal(generations.length,6);
    await evaluate('window.editor.openWiki()');
    await fill('[data-wiki-draft-field="body"]',('조건과 예제는 모두 보존합니다.\n\n').repeat(500));
    const beforeAgentManual=calls.length;
    await click('[data-rich-action="generate-manual"]');await ready();
    assert.equal(calls.length,beforeAgentManual+1,'one click starts one agent task without an extra prompt');
    assert(await evaluate("Boolean(document.querySelector('.wiki-composer-pages'))"),'long source produces several Wiki drafts');
    assert.equal(await evaluate(`document.querySelector('[data-rich-action="toggle-quality"]').checkVisibility()`),false,'optional source comparison starts in writing tools');
    await capture('agent-one-click-desktop');
    await client.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await capture('generated-mobile');
    await client.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await click('[data-rich-action="apply"]');await wait('document.body.textContent.includes("Wiki를 저장했습니다")');
    const savedDoc=require('../src/wikiStore').getWikiDoc(root,receipts.at(-1).wikiIds[0],{semanticSearchEnabled:false,searchSyncMode:'manual'});
    await evaluate(`window.editor.openWiki(${JSON.stringify(savedDoc)})`);
    await fill('[data-wiki-draft-field="body"]',savedDoc.body_markdown+'\n저장한 문서를 대조 전에 편집합니다.');
    await click('[popovertarget="wiki-writing-options"]');await click('[data-rich-action="toggle-quality"]');
    await wait('document.querySelector("[data-wiki-quality-panel]")?.innerText.includes("원문 대조 미실행")');
    const beforeSavedReview=generations.length;
    hold=true;await click('[data-rich-action="recheck"]');await ready();
    assert.equal(await evaluate('document.querySelector(\'[data-rich-action="recheck"]\').disabled'),true,'comparison button prevents duplicate requests');
    assert.equal(await evaluate('document.querySelector(\'[data-rich-field="body"]\').disabled'),false,'source comparison leaves the editor available');
    assert.equal(await evaluate('document.querySelector(\'[data-rich-action="apply"]\').disabled'),false,'source comparison leaves saving available');
    const editedDuringReview=savedDoc.body_markdown+'\n원문 대조 중에도 편집하고 저장합니다.';
    await fill('[data-rich-field="body"]',editedDuringReview);
    const beforeReviewSave=receipts.length;
    await click('[data-rich-action="apply"]');await wait('document.body.textContent.includes("Wiki를 저장했습니다")');
    assert.equal(receipts.length,beforeReviewSave+1);assert.equal(generations.length,beforeSavedReview,'saved source comparison does not regenerate');
    assert.equal(require('../src/wikiStore').getWikiDoc(root,savedDoc.id,{semanticSearchEnabled:false,searchSyncMode:'manual'}).body_markdown,editedDuringReview);
    hold=false;releaseHold?.();
    hold=true;await evaluate('window.editor.openWiki()');await click('[data-rich-action="import-entry"]');await click('[data-rich-method="paste"]');await fill('[data-rich-paste]','# Cancel source\n\nKeep this original.');await click('[data-rich-action="paste"]');await wait('document.querySelector(\'[data-rich-action="cancel"]\')');
    await click('[data-rich-action="cancel"]');await wait('document.querySelector(\'[data-rich-action="resume"]\')');hold=false;releaseHold?.();
    await click('[data-rich-action="resume"]');await ready();
    const beforeWarning=calls.length;
    await evaluate(`window.editor.openFiles([{file:new File(['<p>원문</p><img src="https://example.test/missing.png">'],'warning.html')}])`);
    await wait(`document.querySelector('[data-rich-extraction-accept]')?.checkVisibility()`);
    assert.equal(calls.length,beforeWarning);
    assert.equal(await evaluate(`document.querySelector('[data-rich-action="save-input"]').disabled`),true);
    await click('[data-rich-extraction-accept]');await click('[data-rich-action="save-input"]');await ready();
    await click('[data-rich-action="close"]');await wait('!document.querySelector("dialog[open]")');
    for (const conflictCount of [0,1]) {
      await evaluate(`void (window.restoreResult=window.confirmRestore({newCount:2,conflictCount:${conflictCount},conflictPaths:['wiki/a.md']},'KB.zip'))`);
      const policy='[data-restore-policy]',warning='[data-restore-warning]';
      assert.equal(await evaluate(`Boolean(document.querySelector('${policy}'))`),Boolean(conflictCount));
      if (conflictCount) {
        assert.equal(await evaluate(`document.querySelector('${warning}').checkVisibility()`),false);
        await evaluate(`{const el=document.querySelector('${policy}');el.value='overwrite';el.dispatchEvent(new Event('change'));}`);
        assert.equal(await evaluate(`document.querySelector('${warning}').checkVisibility()`),true);
      }
      await click('[data-restore-confirm]');
      assert.equal(await evaluate('window.restoreResult'),conflictCount ? 'overwrite' : 'skip');
    }
    assert.equal(errors.length,0,JSON.stringify(errors));
    console.log(JSON.stringify({ok:true,suite:'knowledge-import-generation-ui',browser:'Chrome',checks:['conditional writing tools','paste tags','file and HTML batch','folder','ZIP restore guidance, no LLM','URL','sequential generation','no implicit save','prepared draft navigation','one-click long source','saved source comparison','edit/save during comparison','cancel and resume','extraction confirmation','conditional restore policy','desktop/mobile'],llmFixtureCalls:calls.length,screenshots}));
  } finally {
    hold=false;releaseHold?.();
    if(client){await client.send('Browser.close').catch(()=>{});client.close();}
    if(child && child.exitCode===null)await new Promise<void>(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},3000);child.once('exit',()=>{clearTimeout(timer);resolve();});});
    if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
    captures?.close();await service?.shutdown();closeAllAppDbs();
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'knowledge-import-ui-'));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
main().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
