/* Exercise the shipped Electron UI, IPC, parser worker and live configured LLM.
 * No parser, model, prompt or response is replaced by this harness. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawn, spawnSync} = require('node:child_process');
const {assert, sleep, findFreePort, waitForDebugger, pickPageTarget, CdpClient} = require('./cdp-smoke-utils');
const {loadRuntimeConfig, saveRuntimeConfig} = require('../src/config');
const {createRuntimeState} = require('../src/runtimeState');
const {saveOpenWebUiToken} = require('../src/secretStore');
const {ensureDataLayout} = require('../src/paths');
const repoRoot = path.resolve(__dirname,'../..');
const output = path.resolve(process.env.KNOWLEDGE_REAL_PDF_OUTPUT || path.join(repoRoot,'output','knowledge-real-pdf-20260912'));
const phase = process.argv[2] || 'extract';
const mode = process.argv[3] || 'auto';
const files = [
  {key:'pope',file:'D:/study/C++ 코딩 표준 _ 포프의 문서창고.pdf'},
  {key:'epic',file:'D:/study/Epic C++ Coding Standard for Unreal Engine _ Unreal Engine 5.4 Documentation _ Epic Developer Community.pdf'}
];

async function main() {
  fs.mkdirSync(output,{recursive:true});
  const manifestPath = path.join(output,'run.json');
  let run;
  if (fs.existsSync(manifestPath)) run = JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  else {
    const portableDir = fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-real-pdf-'));
    const dataRoot = path.join(portableDir,'data'); ensureDataLayout(dataRoot);
    const sourceRoot = path.join(repoRoot,'node_modules','electron','dist','data');
    const config = loadRuntimeConfig(sourceRoot), runtime = createRuntimeState(sourceRoot,config);
    assert(config.upstream?.baseUrl && config.upstream?.model,'configured upstream required');
    config.provider.port = await findFreePort();
    saveRuntimeConfig(dataRoot,config);
    if (runtime.upstreamToken) saveOpenWebUiToken(dataRoot,config.upstream.profileId,runtime.upstreamToken);
    run = {portableDir,dataRoot,model:config.upstream.model,startedAt:new Date().toISOString(),
      sourceConfig:sourceRoot,gitHead:require('node:child_process').execFileSync('git',['rev-parse','HEAD'],{cwd:repoRoot,encoding:'utf8'}).trim(),
      path:'Electron UI → preload → knowledge IPC → import worker → project PDF parser → project LLM planner',
      browser:'Browser plugin not available; existing Electron CDP harness used',documents:[]};
    fs.writeFileSync(manifestPath,JSON.stringify(run,null,2));
  }
  const port = await findFreePort();
  const child = spawn(require('electron'),['--remote-debugging-port='+port,'--disable-gpu','--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','.'],{
    cwd:repoRoot,env:{...process.env,PORTABLE_EXECUTABLE_DIR:run.portableDir,PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE:'1'},windowsHide:true,stdio:['ignore','ignore','pipe']
  });
  let client, stderr = '';
  child.stderr.on('data',(chunk) => {stderr = (stderr + chunk).slice(-16000);});
  const exceptions = [], consoleErrors = [];
  const write = (name,data) => fs.writeFileSync(path.join(output,name),typeof data === 'string' ? data : JSON.stringify(data,null,2));
  async function screenshot(name) {
    const shot = await client.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(shot.data,'base64'));
  }
  async function waitFor(expression,label,ms=120000) {
    const deadline = Date.now()+ms;
    while (Date.now()<deadline) {if (await client.evaluate(expression)) return; await sleep(250);}
    throw new Error(label + ': ' + await client.evaluate("document.querySelector('dialog[open]')?.innerText.slice(-1200) || document.body.innerText.slice(-1200)"));
  }
  const api = (method,input={}) => client.evaluate('window.appApi['+JSON.stringify(method)+']('+JSON.stringify(input)+')');
  async function recordSession(record,stage) {
    const session = await api('knowledgeGetImport',{sessionId:record.sessionId});
    write(record.key+'-'+stage+'.json',session);
    if (session.draft?.body) write(record.key+'-source.md',session.draft.body);
    if (session.draft?.items) {
      const dir = path.join(output,record.key+'-'+stage+'-wiki'); fs.mkdirSync(dir,{recursive:true});
      session.draft.items.forEach((item,index) => fs.writeFileSync(path.join(dir,String(index+1).padStart(3,'0')+'.md'),
        '---\ntitle: '+JSON.stringify(item.title)+'\nsummary: '+JSON.stringify(item.summary)+'\ntags: '+JSON.stringify(item.tags)+'\n---\n\n'+item.body));
    }
    return session;
  }
  async function openSession(record) {
    await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor('Boolean(document.querySelector(\'[data-rich-session="'+record.sessionId+'"]\'))','saved session');
    await client.evaluate('document.querySelector(\'[data-rich-session="'+record.sessionId+'"]\').click()');
  }
  try {
    await waitForDebugger(port); const page = await pickPageTarget(port); client = new CdpClient(page.webSocketDebuggerUrl); await client.connect();
    client.ws.addEventListener('message',(event) => {
      const value = JSON.parse(String(event.data));
      if (value.method==='Runtime.exceptionThrown') exceptions.push(value.params.exceptionDetails?.text);
      if (value.method==='Runtime.consoleAPICalled' && value.params.type==='error') consoleErrors.push(value.params.args.map((arg) => arg.value || arg.description).join(' '));
    });
    await client.send('Runtime.enable'); await client.send('Page.enable');
    await client.send('Emulation.setDeviceMetricsOverride',{width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    await waitFor("Boolean(window.appApi && document.querySelector('#menu [data-view=knowledge]'))",'startup');
    assert(await client.evaluate("document.title==='개인 기록' && location.href.includes('/build/renderer/index.html')"),'project renderer identity');
    await client.evaluate("document.querySelector('#menu [data-view=knowledge]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data]'))",'KB');
    for (const source of files) {
      if (process.env.KNOWLEDGE_REAL_PDF_ONLY && process.env.KNOWLEDGE_REAL_PDF_ONLY !== source.key) continue;
      let record = run.documents.find((row) => row.key===source.key);
      if (phase==='extract') {
        if (record) continue;
        await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
        await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-files]'))",'file input');
        const dom = await client.send('DOM.getDocument',{depth:0});
        const field = await client.send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'[data-knowledge-add-data-files]'});
        await client.send('DOM.setFileInputFiles',{nodeId:field.nodeId,files:[source.file]});
        await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-next]:not(:disabled)'))",'file accepted');
        await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click()");
        await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-candidate]'))",'candidate');
        await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click()");
        await waitFor("Boolean(document.querySelector('[data-rich-action=save-source]')) || Boolean(document.querySelector('dialog[open] [role=alert]'))",'project PDF extraction',180000);
        const sessions = await api('knowledgeListImports');
        const current = sessions.find((row) => !run.documents.some((doc) => doc.sessionId===row.id));
        assert(current,'import session exists');
        record = {...source,sessionId:current.id,bytes:fs.statSync(source.file).size}; run.documents.push(record);
        const parsed = await recordSession(record,'extracted');
        record.extraction = {state:parsed.state,error:parsed.error,pages:parsed.draft?.extraction?.pageCount,images:parsed.draft?.extraction?.imageCount,chars:parsed.draft?.body?.length,autoSizing:parsed.draft?.autoSizing};
        await screenshot(record.key+'-extraction');
        write('run.json',run); console.log(JSON.stringify({stage:'extracted',key:record.key,...record.extraction}));
        await client.evaluate("document.querySelector('[data-rich-action=entry]').click()");
        await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-files]'))",'return to files');
        await client.evaluate("while(document.querySelector('[data-knowledge-remove-add-data-file]')) document.querySelector('[data-knowledge-remove-add-data-file]').click(); document.querySelector('[data-knowledge-close-add-data]').click()");
      } else if (phase==='generate') {
        assert(record,'extract first');
        await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
        await waitFor('Boolean(document.querySelector(\'[data-rich-session="'+record.sessionId+'"]\'))','saved session');
        await client.evaluate('document.querySelector(\'[data-rich-session="'+record.sessionId+'"]\').click()');
        await waitFor("Boolean(document.querySelector('[data-rich-action=save-source], [data-rich-action=resume], [data-rich-item]'))",'session open');
        let before = await api('knowledgeGetImport',{sessionId:record.sessionId});
        if (before.state !== 'reviewing' && before.state !== 'committed') {
          if (mode==='off') await client.evaluate("if(document.querySelector('[data-rich-image-mode]')?.checked) document.querySelector('[data-rich-image-mode]').click()");
          await client.evaluate("(()=>{const accept=document.querySelector('[data-rich-extraction-accept]'); if(accept && !accept.checked) accept.click(); document.querySelector('[data-rich-action=save-source], [data-rich-action=resume]').click()})()");
          const started = Date.now(); let lastProgress = '';
          while (Date.now()-started<45*60000) {
            await sleep(2000);
            const current = await api('knowledgeGetImport',{sessionId:record.sessionId});
            const progress = JSON.stringify({state:current.state,phase:current.phase,progress:current.progress,error:current.error});
            if (progress!==lastProgress) {console.log(JSON.stringify({key:record.key,elapsedSeconds:Math.round((Date.now()-started)/1000),...JSON.parse(progress)})); lastProgress=progress; write(record.key+'-progress.json',current);}
            if (['reviewing','committed','failed','canceled'].includes(current.state) || current.error && current.state==='paused') break;
          }
          const current = await api('knowledgeGetImport',{sessionId:record.sessionId});
          if (current.state==='planning') await api('knowledgeCancelImport',{sessionId:record.sessionId});
        }
        const result = await recordSession(record,'generated-'+mode);
        record['generation_'+mode] = {state:result.state,error:result.error,count:result.draft?.items?.length,calls:result.draft?.calls,model:result.draft?.model,warnings:result.draft?.planningWarnings};
        await sleep(500); await screenshot(record.key+'-generated-'+mode);
        write('run.json',run);
        console.log(JSON.stringify({stage:'generated',key:record.key,...record['generation_'+mode]}));
        await client.evaluate("document.querySelector('[data-rich-action=entry]').click()");
        await waitFor("Boolean(document.querySelector('[data-knowledge-close-add-data]'))",'entry');
        await client.evaluate("document.querySelector('[data-knowledge-close-add-data]').click()");
      } else if (phase==='save') {
        assert(record,'extract and generate first');
        let review = await api('knowledgeReview',{sessionId:record.sessionId});
        assert(['reviewing','committed'].includes(review.state),'generation must succeed before saving');
        if (review.state==='reviewing') {
          await openSession(record);
          await waitFor("Boolean(document.querySelector('[data-rich-item]'))",'review UI');
          write(record.key+'-review-before-save.json',review);
          // Run only after inspecting exported drafts. These confirmations save
          // the unedited output to the isolated test KB, even if quality fails.
          for (let i=0;i<review.draft.items.length+1 && !review.coverage.valid;i++) {
            assert(review.coverage.issues.every((issue)=>issue.code==='image_analysis_confirmation_required'),'unexpected review issue');
            await waitFor("Boolean(document.querySelector('[data-rich-action=confirm-edit]:not(:disabled),[data-rich-action=next-review]:not(:disabled)'))",'review confirmation');
            await client.evaluate("document.querySelector('[data-rich-action=next-review]:not(:disabled)')?.click()");
            await waitFor("Boolean(document.querySelector('[data-rich-action=confirm-edit]:not(:disabled)'))",'item confirmation');
            const revision = review.draft.draftRevision;
            await client.evaluate("document.querySelector('[data-rich-action=confirm-edit]:not(:disabled)').click()");
            await waitFor('(async()=> (await window.appApi.knowledgeReview({sessionId:'+JSON.stringify(record.sessionId)+'})).draft.draftRevision>'+revision+')()','confirmation persisted');
            review = await api('knowledgeReview',{sessionId:record.sessionId});
          }
          assert(review.coverage.valid,'coverage must be valid');
          await waitFor("Boolean(document.querySelector('[data-rich-action=apply]:not(:disabled)'))",'save enabled');
          await client.evaluate("document.querySelector('[data-rich-action=apply]').click()");
          await waitFor('(async()=> (await window.appApi.knowledgeGetImport({sessionId:'+JSON.stringify(record.sessionId)+'})).state===\'committed\')()','atomic Wiki save',180000);
          await sleep(500); await screenshot(record.key+'-saved');
          await client.evaluate("document.querySelector('[data-rich-action=close]').click()");
        }
        const saved = await recordSession(record,'saved');
        assert(saved.receipt.wikiIds.length===saved.draft.items.length,'all generated Wikis saved');
        const docs = [];
        for (const id of saved.receipt.wikiIds) docs.push(await api('wikiGetDoc',{id}));
        write(record.key+'-saved-documents.json',docs);
        record.saved = {count:saved.receipt.wikiIds.length,coverage:saved.receipt.coverage,appliedAt:saved.receipt.appliedAt};
        write('run.json',run); console.log(JSON.stringify({stage:'saved',key:record.key,count:record.saved.count}));
      }
    }
    if (phase==='save' || phase==='search') {
      const queries = [
        ['pope-public-private','public private 멤버 함수 이름 Pascal camel'],
        ['epic-prefix','UObject AActor prefix U A F naming convention'],
        ['epic-const-move','const return value move semantics'],
        ['epic-uobject-pointer','UObjects pointers references'],
        ['epic-platform','PLATFORM_USE_PTHREADS platform code'],
        ['epic-library','C++ standard library std atomic'],
        ['epic-enum','strongly typed enums enum class'],
        ['pope-noise','POCU 답글 Disqus']
      ];
      const searches = [];
      for (const [key,query] of queries) {
        const started = Date.now();
        const result = await api('wikiSearch',{query,limit:5,includeRaw:false,debug:true});
        searches.push({key,query,elapsedMs:Date.now()-started,result});
        write('search-results.json',searches);
        console.log(JSON.stringify({stage:'search',key,elapsedMs:Date.now()-started}));
      }
    }
    write('ui-'+phase+'-'+mode+'.json',{exceptions,consoleErrors});
    console.log(JSON.stringify({ok:true,phase,mode,output,dataRoot:run.dataRoot}));
  } catch (error) {
    if (client) await screenshot('failure-'+phase).catch(()=>{});
    write('failure-'+phase+'.txt',String(error.stack||error)+'\n'+stderr);
    throw error;
  } finally {
    if (client) await client.evaluate('window.close()').catch(()=>{});
    for (let i=0;i<40 && child.exitCode===null;i++) await sleep(250);
    client?.close();
    if (child.exitCode===null) {
      if (process.platform==='win32') spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
      else child.kill('SIGTERM');
    }
  }
}
main().catch((error)=>{console.error('SMOKE FAIL:',error.message);process.exitCode=1;});
