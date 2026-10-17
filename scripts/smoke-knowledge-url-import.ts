const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {EventEmitter} = require('node:events');
const assert = require('node:assert/strict');
const downloadModule = require('../src/knowledge/documentDownload');
const {downloadDocument,publicAddress,parseUrl} = downloadModule;
const {createPdfFixture} = require('./knowledge-pdf-fixture');
const {LIMITS,hash,id} = require('../src/knowledge/contracts');
const {loadRendererModule} = require('./renderer-module-runtime');
const {readableError} = loadRendererModule(path.resolve(__dirname, '../..'), 'renderer/features/knowledge/rich-import.ts');

function downloadDetails(error) {
  return JSON.parse(error.message.slice(error.message.indexOf(':') + 1));
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-url-smoke-'));
  const pdf = createPdfFixture({pages:202,leadingTextPages:200});
  const hits = [], lookups = [];
  let service, ipc, server;
  const config = {semanticSearchEnabled:false,searchSyncMode:'manual'};
  try {
    server = http.createServer((request,response) => {
      hits.push(request.url);
      const route = request.url.split('?')[0];
      if (route === '/redirect') {response.writeHead(302,{location:'/document?token=secret'}); response.end();}
      else if (route === '/private') {response.writeHead(302,{location:'https://127.0.0.1/internal.pdf'}); response.end();}
      else if (route === '/downgrade') {response.writeHead(302,{location:'http://documents.example.test/document'}); response.end();}
      else if (route === '/loop') {response.writeHead(302,{location:'/loop'}); response.end();}
      else if (route === '/large') {response.writeHead(200,{'content-length':LIMITS.documentBytes+1}); response.end();}
      else if (route === '/wrong.pdf') {response.writeHead(200,{'content-type':'text/html'}); response.end('<html>Login</html>');}
      else if (route === '/missing') {response.writeHead(404); response.end();}
      else if (route === '/unavailable') {response.writeHead(503, {'content-type':'text/html'}); response.end('<html>Private server response</html>');}
      else if (route === '/limited') {response.writeHead(429); response.end();}
      else if (route === '/compressed') {response.writeHead(200,{'content-encoding':'gzip'}); response.end('gzip');}
      else if (route === '/stall') {response.writeHead(200); response.write(pdf.subarray(0,10));}
      else if (route === '/plain.txt') {response.writeHead(200,{'content-type':'text/plain;charset=utf-8'}); response.end('URL에서 가져온 텍스트');}
      else if (route === '/page.html') {response.writeHead(200,{'content-type':'text/html'}); response.end('<h1>Web article</h1><p>Article body</p><img src="https://external.invalid/picture.png">');}
      else if (route === '/incomplete') {response.writeHead(200,{'content-length':pdf.length+100}); response.write(pdf); response.destroy();}
      else {response.writeHead(200,{'content-type':'application/pdf','content-disposition':'attachment; filename="../fixture.pdf"'}); response.write(pdf.subarray(0,600)); response.end(pdf.subarray(600));}
    });
    await new Promise<void>((resolve) => server.listen(0,'127.0.0.1',resolve));
    const dependencies = {
      lookup: async (hostname,options) => {lookups.push(hostname); assert.equal(options.all,true); return [{address:'93.184.216.34',family:4}];},
      // Only this test transport redirects the connection to a local fixture.
      // Production DNS validation and the pinned lookup are still exercised.
      request: (url,options,callback) => {
        assert.equal(options.agent,false);
        assert.equal(options.headers.Cookie,undefined);
        assert.equal(options.headers.Authorization,undefined);
        options.lookup(url.hostname,{all:true},(error,addresses) => {assert.equal(error,null); assert.equal(addresses[0].address,'93.184.216.34');});
        options.lookup(url.hostname,{},(error,address,family) => {assert.equal(error,null); assert.equal(address,'93.184.216.34'); assert.equal(family,4);});
        return http.request(new URL(url.pathname+url.search,'http://127.0.0.1:' + server.address().port),{...options,lookup:undefined},callback);
      }
    };
    const url = (route) => 'https://documents.example.test' + route;
    const download = (route,extra = {}) => downloadDocument(root,{url:url(route),...extra},dependencies);
    let progress = 0;
    const result = await download('/redirect?access_token=secret',{onProgress:({received}) => {progress = received;}});
    assert.equal(result.kind,'pdf'); assert.equal(result.name,'fixture.pdf');
    assert.equal(progress,pdf.length); assert.deepEqual(fs.readFileSync(result.file),pdf,'complete chunked body');
    assert.deepEqual(result.source.requestedUrl,url('/redirect'));
    assert.equal(result.source.resolvedUrl,url('/document')); assert.equal(result.source.queryOmitted,true);
    assert.ok(lookups.length >= 2,'DNS checked on every redirect');
    for (const address of ['127.0.0.1','10.0.0.1','192.168.1.1','169.254.169.254','0.0.0.0','100.64.0.1','224.0.0.1','::1','::ffff:127.0.0.1','fe80::1','fc00::1','2002:7f00:1::']) assert.equal(publicAddress(address),false,address);
    assert.equal(publicAddress('93.184.216.34'),true); assert.equal(publicAddress('2606:4700:4700::1111'),true);
    for (const value of ['file:///etc/passwd','ftp://example.com/x','https://user:pass@example.com/x','invalid']) assert.throws(() => parseUrl(value),/knowledge_download_url/);
    for (const route of ['http://127.1/x','http://0x7f000001/x','http://[::ffff:127.0.0.1]/x','http://localhost/x']) await assert.rejects(downloadDocument(root,{url:route},dependencies),/knowledge_download_private_address/);
    const beforePrivate = hits.length;
    await assert.rejects(downloadDocument(root,{url:url('/document')},{...dependencies,lookup:async () => [{address:'93.184.216.34',family:4},{address:'10.0.0.1',family:4}]}),/knowledge_download_private_address/);
    assert.equal(hits.length,beforePrivate,'mixed DNS answers rejected before connecting');
    for (const [route,code] of [['/private','private_address'],['/downgrade','redirect'],['/loop','redirect_limit'],['/large','size_limit'],['/wrong.pdf','format_mismatch'],['/missing','http_404'],['/compressed','encoding'],['/incomplete','network']]) {
      await assert.rejects(download(route),new RegExp('knowledge_download_' + code));
    }
    for (const [route,status] of [['/missing',404],['/unavailable',503],['/limited',429]]) {
      await assert.rejects(download(route + '?access_token=secret'), (error) => {
        const details = downloadDetails(error);
        assert.equal(details.httpStatus,status);
        assert.equal(details.stage,'response');
        assert.equal(details.requestedUrl,url(route));
        assert.ok(!error.message.includes('secret') && !error.message.includes('Private server response'));
        // Match Electron's error serialization, which only transports the message.
        const label = readableError(new Error("Error invoking remote method 'knowledge:download-document': Error: " + error.message));
        assert.ok(label.includes('HTTP 상태: ' + status) && label.includes('실패 단계: 서버 응답 확인'));
        assert.ok(label.includes('오류 코드: knowledge_download_http_' + status));
        return true;
      });
    }
    for (const [code,message] of [['ENOTFOUND','getaddrinfo ENOTFOUND documents.example.test'],['CERT_HAS_EXPIRED','certificate has expired']]) {
      await assert.rejects(downloadDocument(root,{url:url('/document?token=secret')},{...dependencies,
        lookup:async () => {throw Object.assign(new Error(message),{code});}}), (error) => {
        const details = downloadDetails(error);
        assert.equal(details.networkCode,code);
        assert.equal(details.message,message);
        assert.equal(details.stage,'connection');
        const label = readableError(error);
        assert.ok(label.includes('연결 오류: ' + code) && label.includes('상세 원인: ' + message));
        assert.ok(!error.message.includes('secret'));
        return true;
      });
    }
    await assert.rejects(downloadDocument(root,{url:url('/document')},{...dependencies,
      lookup:async () => {throw Object.assign(new Error('Request failed: https://user:password@example.test/path?token=secret#fragment'),{code:'ECONNRESET'});}}), (error) => {
      assert.ok(!/password|secret|fragment/.test(error.message), 'diagnostics must redact credentials, query and fragment');
      assert.ok(error.message.includes('https://example.test/path'));
      return true;
    });
    const controller = new AbortController();
    await assert.rejects(download('/stall',{signal:controller.signal,onProgress:() => controller.abort()}),/knowledge_canceled/);
    const stalledDns = new AbortController();
    const dnsPending = downloadDocument(root,{url:url('/document'),signal:stalledDns.signal},{...dependencies,lookup:() => new Promise(() => {})});
    stalledDns.abort(); await assert.rejects(dnsPending,/knowledge_canceled/);
    assert.equal(fs.readdirSync(path.dirname(result.file)).length,1,'failed/canceled downloads remove partial files');
    const plain = await download('/plain.txt'); assert.equal(plain.kind,'text'); assert.match(fs.readFileSync(plain.file,'utf8'),/가져온/);
    const page = await download('/page.html'); assert.equal(page.kind,'html');
    const parsedPage = await require('../src/knowledge/documentParser').parseDocument({...page,outputDir:path.join(root,'html')});
    assert.match(parsedPage.body,/Article body/); assert.equal(parsedPage.extraction.unresolved.length,1,'external HTML images not fetched');

    // Exercise the actual IPC handlers without adding a production bypass flag.
    const originalDownload = downloadModule.downloadDocument;
    downloadModule.downloadDocument = (dataRoot,input) => downloadDocument(dataRoot,input,dependencies);
    const register = require('../src/ipc/registerKnowledgeImportIpc').registerKnowledgeImportIpc;
    downloadModule.downloadDocument = originalDownload;
    const handlers = new Map();
    ipc = register({ipcMain:{handle:(name,handler) => handlers.set(name,handler)},dataRoot:root,getConfig:() => config,getRuntime:() => ({}),dialog:{}});
    const event = {sender:Object.assign(new EventEmitter(),{id:1})}, other = {sender:Object.assign(new EventEmitter(),{id:2})};
    const call = (name,input,owner = event) => handlers.get('knowledge:' + name)(owner,input);
    await assert.rejects(call('download-document',{requestId:id(),url:url('/missing?token=secret')}), (error) => {
      assert.equal(downloadDetails(error).httpStatus,404, 'IPC preserves download diagnostics');
      return true;
    });
    const input = {requestId:id(),url:url('/document')};
    const promise = call('download-document',input);
    assert.equal(call('download-document',input),promise,'request replay shares download');
    assert.throws(() => call('download-document',{...input,url:url('/plain.txt')}),/knowledge_request_conflict/);
    assert.throws(() => call('download-status',input,other),/knowledge_download_not_found/);
    assert.throws(() => call('cancel-download',input,other),/knowledge_download_not_found/);
    const capture = await promise;
    assert.equal(capture.kind,'pdf'); assert.equal(call('download-status',input).state,'completed');
    assert.throws(() => call('create-import',{requestId:id(),captureId:capture.captureId},other),/knowledge_capture_not_found/);
    const cancelInput = {requestId:id(),url:url('/stall')};
    const pending = call('download-document',cancelInput);
    const pendingResult = assert.rejects(pending,/knowledge_canceled/);
    call('cancel-download',cancelInput); await pendingResult;
    assert.equal(call('download-status',cancelInput).state,'failed');
    event.sender.emit('destroyed');
    await ipc.shutdown(); ipc = null;

    // Actual child parser, SQLite storage, Source links, split/apply and v3 ZIP.
    const {createImportService} = require('../src/knowledge/importService');
    const {readBlob} = require('../src/knowledge/assetStore');
    const wiki = require('../src/wikiStore');
    service = await createImportService(root,config);
    let session = service.create({requestId:id(),title:'Downloaded PDF',capture:result,attachments:[]});
    session = await service.extract({sessionId:session.id});
    assert.equal(session.state,'input_review','isolated PDF parser supports Electron runtime');
    assert.equal(session.draft.extraction.figures.length,4);
    assert.equal(session.draft.extraction.pageCount,202);
    assert.deepEqual(session.draft.extraction.figures.map((figure) => figure.page),[201,201,201,202]);
    assert.equal(session.draft.extraction.source.requestedUrl,url('/redirect'));
    assert.equal(hash(readBlob(root,service.db,session.original.blobId)),hash(pdf),'original PDF byte-preserved');
    const originalBody = session.draft.body;
    session = service.prepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true,organization:'wiki_draft'});
    session = await service.plan({sessionId:session.id,expectedRevision:session.revision,mode:'structure',granularity:'fine'},{});
    session = service.review({sessionId:session.id}); assert.equal(session.coverage.valid,true);
    assert.equal(session.draft.items.map((item) => item.body).join(''),originalBody,'split retains every text/figure block');
    const receipt = service.apply({requestId:id(),sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,expectedPlanRevision:session.draft.planRevision,
      expectedSnapshotDigest:session.draft.snapshotDigest,includedItemIds:session.draft.items.map((item) => item.id),reviewDigest:session.coverage.digest});
    assert.ok(receipt.wikiIds.length);
    assert.equal(session.sourceDocId,null);
    const snapshot = service.db.prepare('SELECT extraction_json FROM wiki_source_snapshots WHERE id=?').get(session.snapshotId);
    assert.equal(JSON.parse(snapshot.extraction_json).source.requestedUrl,url('/redirect'));
    assert.equal(service.listAssets({}).length,4);
    const zipPath = path.join(root,'pdf-backup.zip');
    await wiki.exportKbZip(root,{zipPath},config);
    const restoredRoot = path.join(root,'restored');
    await wiki.importKbZip(restoredRoot,{zipPath},config);
    const restoredDb = wiki.knowledgeStoreInternals.openWikiDb(restoredRoot,config);
    assert.equal(hash(readBlob(restoredRoot,restoredDb,session.original.blobId)),hash(pdf));
    assert.equal(restoredDb.prepare("SELECT COUNT(*) AS n FROM wiki_docs WHERE layer='raw'").get().n,0);
    assert.equal(JSON.parse(restoredDb.prepare('SELECT extraction_json FROM wiki_source_snapshots').get().extraction_json).source.requestedUrl,url('/redirect'));
    const restoredImages = restoredDb.prepare("SELECT * FROM wiki_blob_objects WHERE detected_mime='image/png'").all();
    assert.equal(restoredImages.length,4);
    for (const image of restoredImages) {
      assert.equal(hash(readBlob(restoredRoot,restoredDb,image.id)),image.id);
      assert.equal(JSON.parse(image.metadata_json).provenance.format,'pdf','figure provenance survives backup');
    }
    assert.deepEqual(restoredImages.map((image) => JSON.parse(image.metadata_json).provenance.page).sort((a,b) => a-b),[201,201,201,202],
      'figure locations after page 200 survive import, Wiki generation and backup restore');
    console.log(JSON.stringify({ok:true,suite:'knowledge-url-import',checks:['stream-download','redirect-DNS-pinning','SSRF','size-limit','format-sniff','cancel-cleanup','HTML-no-fetch','IPC-owner-replay-cancel','isolated-PDF-parser','original-and-figures','source-URL-redaction','split-coverage','v3-backup-restore','figures-after-page-200']}));
  } finally {
    if (ipc) await ipc.shutdown();
    if (service) await service.shutdown();
    require('../src/wikiStore').stopBackgroundSearchProjectionDrains(root,config);
    require('../src/sqliteDb').closeAllAppDbs();
    if (server) {server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));}
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'knowledge-url-smoke-'));
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch((error) => {console.error('SMOKE FAIL:',error.stack || error); process.exitCode = 1;});
