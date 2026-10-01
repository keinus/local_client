const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {spawn, spawnSync} = require('node:child_process');
const {assert, sleep, findFreePort, createIsolatedElectronEnv, configureIsolatedProviderPort, waitForDebugger, pickPageTarget, CdpClient} = require('./cdp-smoke-utils');
const {createPdfFixture} = require('./knowledge-pdf-fixture');
const {createWordClipboardFixture} = require('./knowledge-word-fixture');
const repoRoot = path.resolve(__dirname, '..', '..');
const outputDir = process.env.KNOWLEDGE_RICH_QA_DIR || path.join(repoRoot, 'output', 'knowledge-rich-import');
const prefix = 'knowledge-rich-ui-';
const {createCompositionFixture} = require('./knowledge-composition-smoke');

async function main() {
  let calls = 0, visionCalls = 0;
  let rejectPlans = false;
  let releaseLongRequest = null;
  let streamedLongRequest = false;
  let narrowedLongBoundary = false;
  const visionContexts = [];
  const composition = createCompositionFixture();
  const mockErrors = [];
  const handleRequest = async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    if (!request.url.includes('chat/completions')) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({data: [{id: 'knowledge-test-model', object: 'model'}]})); return;
    }
    calls++;
    const body = JSON.parse(text);
    if (Array.isArray(body.messages.at(-1).content)) {
      await sleep(750);
      visionCalls++;
      const content = body.messages.at(-1).content;
      const context = JSON.parse(content.find((part) => part.type === 'text').text);
      visionContexts.push(context);
      assert(content.some((part) => part.type === 'image_url' && part.image_url.url.startsWith('data:image/jpeg;base64,')),'actual VLM image payload');
      response.setHeader('Content-Type','application/json');
      response.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({schemaVersion:1,occurrenceId:context.occurrenceId,
        description:'검증 이미지의 파란색 영역입니다.',visibleText:'테스트 이미지 판독 결과',uncertainties:['실제 모델의 판독 품질은 별도 확인이 필요합니다.']})},finish_reason:'stop'}]}));
      return;
    }
    const prompt = JSON.parse(body.messages.at(-1).content.split('\nCorrect the previous invalid result:')[0]);
    if (prompt.title === '시스템 운영 매뉴얼' && prompt.boundaryEvidence) {
      const at = prompt.boundariesToReview[0];
      assert(prompt.boundaryEvidence.some(([ordinal])=>ordinal===at-1) && prompt.boundaryEvidence.some(([ordinal])=>ordinal===at), 'bounded boundary evidence retains both adjacent blocks');
      if (prompt.boundaryEvidence.length < Math.min(prompt.totalBlocks,40)) narrowedLongBoundary = true;
    }
    const result = composition.reply(prompt, {rejectPlans});
    if (prompt.title === '시스템 운영 매뉴얼' && !streamedLongRequest) {
      streamedLongRequest = true;
      response.writeHead(200, {'Content-Type':'text/event-stream'});
      const send = (delta) => response.write('data: ' + JSON.stringify({choices:[{delta}]}) + '\n\n');
      const content = JSON.stringify(result);
      send({role:'assistant',reasoning_content:'검증용 reasoning: 원문의 주제와 범위를 확인합니다.'});
      send({content:content.slice(0,30)});
      await new Promise<void>((resolve) => {releaseLongRequest = resolve;});
      send({content:content.slice(30)});
      response.end('data: ' + JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]}) + '\n\ndata: [DONE]\n\n');
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({choices: [{message: {role: 'assistant', content: JSON.stringify(result)}, finish_reason: 'stop'}], usage: {prompt_tokens: 100, completion_tokens: 80}}));
  };
  const llm = http.createServer((request, response) => {
    void handleRequest(request, response).catch((error) => {
      mockErrors.push(error.message || String(error));
      response.writeHead(400, {'Content-Type': 'application/json'});
      response.end(JSON.stringify({error: 'smoke_fixture_error: ' + (error.message || error)}));
    });
  });
  await new Promise<void>((resolve) => llm.listen(0, '127.0.0.1', resolve));
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv(prefix);
  await configureIsolatedProviderPort(isolated.dataRoot, {upstreamBaseUrl: 'http://127.0.0.1:' + llm.address().port + '/v1', upstreamModel: 'knowledge-test-model'});
  const png = await require('sharp')({create: {width: 240, height: 120, channels: 3, background: '#468ac4'}}).png().toBuffer();
  const html = '<h1>시스템 운영 가이드</h1><p>배포 전에 저장 상태를 확인합니다.</p><p><img alt="시스템 구성도" src="data:image/png;base64,' + png.toString('base64') + '"></p><p>Figure 1 시스템 구성도</p><h2>복구 절차</h2><p>백업을 복원한 뒤 무결성을 확인합니다.</p><h2>점검</h2><p>오류 로그와 검색 반영 상태를 확인합니다.</p>';
  const child = spawn(require('electron'), ['--remote-debugging-port=' + port, '--disable-gpu', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '.'], {
    cwd: repoRoot, env: {...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1'}, windowsHide: true, stdio: ['ignore','pipe','pipe']
  });
  let stderr = '', client;
  child.stderr.on('data', (chunk) => {stderr = (stderr + chunk).slice(-15000);});
  fs.mkdirSync(outputDir, {recursive: true});
  const exceptions = [], consoleErrors = [];
  async function waitFor(expression, label, timeoutMs = 30000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await client.evaluate(expression).catch(() => false)) return;
      await sleep(150);
    }
    const details = await client.evaluate("document.querySelector('dialog[open]')?.innerText || document.body.innerText.slice(-1000)").catch(() => '');
    throw new Error(label + ':' + details);
  }
  async function capture(name) {
    const shot = await client.send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
    fs.writeFileSync(path.join(outputDir, name), Buffer.from(shot.data, 'base64'));
  }
  async function advanceSelectedFiles() {
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-next]:not(:disabled)'))", 'files ready');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-candidate]'))", 'file selection review');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click()");
  }
  async function saveReviewedDraft(label) {
    const count = await client.evaluate("document.querySelectorAll('[data-rich-item]').length");
    for (let index = 0; index < count; index++) {
      if (await client.evaluate("Boolean(document.querySelector('[data-rich-action=apply]:not(:disabled)'))")) break;
      if (await client.evaluate("Boolean(document.querySelector('[data-rich-action=next-review]'))")) {
        await client.evaluate("document.querySelector('[data-rich-action=next-review]').click()");
      }
      await waitFor("Boolean(document.querySelector('[data-rich-action=confirm-edit]:not(:disabled)'))", label + ' confirmation ready');
      const before = await client.evaluate("document.querySelector('.knowledge-rich-footer').innerText");
      await client.evaluate("document.querySelector('[data-rich-action=confirm-edit]').click()");
      await waitFor("document.querySelector('.knowledge-rich-footer').innerText !== " + JSON.stringify(before), label + ' confirmation persisted');
    }
    assert(await client.evaluate("Boolean(document.querySelector('[data-rich-action=apply]:not(:disabled)'))"), label + ' saves only after every required review');
    await client.evaluate("document.querySelector('[data-rich-action=apply]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-open]'))", label + ' saved');
  }
  async function checkLazyImages(selector, expected) {
    await waitFor('document.querySelectorAll(' + JSON.stringify(selector) + ').length === ' + expected,'image occurrence count');
    for (let i = 0; i < expected; i++) {
      const host = 'document.querySelectorAll(' + JSON.stringify(selector) + ')[' + i + ']';
      await client.evaluate(host + '.scrollIntoView({block:"center"})');
      await waitFor('Boolean(' + host + '.querySelector("img")?.naturalWidth)','lazy image ' + i);
    }
    await client.evaluate('document.querySelector(' + JSON.stringify(selector) + ').scrollIntoView({block:"center"})');
    await waitFor('Boolean(document.querySelector(' + JSON.stringify(selector) + ').querySelector("img")?.naturalWidth)','first image revisit');
  }
  try {
    await waitForDebugger(port);
    const page = await pickPageTarget(port); client = new CdpClient(page.webSocketDebuggerUrl); await client.connect();
    client.ws.addEventListener('message', (event) => {
      const value = JSON.parse(String(event.data));
      if (value.method === 'Runtime.exceptionThrown') exceptions.push(value.params.exceptionDetails?.text || 'exception');
      if (value.method === 'Runtime.consoleAPICalled' && value.params.type === 'error') consoleErrors.push(value.params.args.map((arg) => arg.value || arg.description).join(' '));
    });
    await client.send('Runtime.enable'); await client.send('Page.enable');
    await client.send('Page.bringToFront');
    await waitFor("Boolean(window.appApi && document.querySelector('#menu [data-view=\"knowledge\"]'))", 'startup');
    assert(await client.evaluate("location.href.includes('/renderer/index.html') && document.title === '개인 기록'"), 'expected Electron renderer page');
    await client.send('Emulation.setDeviceMetricsOverride', {width: 1488, height: 1058, deviceScaleFactor: 1, mobile: false});
    await client.evaluate("document.querySelector('#menu [data-view=\"knowledge\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data]'))", 'knowledge');
    await client.evaluate("window.appApi.wikiCreateFolder({layer:'wiki',path:'wiki/운영 가이드'})");
    await client.evaluate("document.querySelector('[data-wiki-refresh]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-collection=\"wiki/운영 가이드\"]'))", 'new empty collection visible');
    await client.evaluate("document.querySelector('[data-knowledge-collection=\"wiki/운영 가이드\"]').click()");
    await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'import dialog');
    assert(await client.evaluate("document.querySelectorAll('[data-knowledge-add-data]').length === 1 && !document.querySelector('[data-knowledge-rich-import]') && document.querySelectorAll('[data-knowledge-add-data-mode]').length === 6"), 'one entry with all six input methods');
    assert(await client.evaluate("(() => {const last = document.querySelector('[data-knowledge-add-data-mode=blank_wiki]').getBoundingClientRect(); const panel = document.querySelector('.knowledge-add-data-methods').getBoundingClientRect(); return last.bottom <= panel.bottom;})()"), 'six input methods fit desktop without scrolling');
    await capture('redesign-import-entry.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click()");
    await capture('unified-entry-light.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click()");
    await client.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=url]').click()");
    assert(await client.evaluate("document.querySelector('.knowledge-add-data-workspace').scrollWidth <= document.querySelector('.knowledge-add-data-workspace').clientWidth + 1 && document.querySelector('[data-rich-action=url]').getBoundingClientRect().bottom <= innerHeight"), 'mobile entry and primary action fit');
    assert(await client.evaluate("Boolean(document.elementFromPoint(5,5)?.closest('.knowledge-add-data-workspace'))"), 'mobile entry covers shell navigation');
    await capture('unified-entry-mobile.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=paste]').click()");
    await client.evaluate(`(() => {
      const transfer = new DataTransfer(); transfer.setData('text/html', ${JSON.stringify(html)}); transfer.setData('text/plain', '시스템 운영 가이드');
      const field = document.querySelector('[data-rich-paste]'); field.focus();
      field.dispatchEvent(new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true}));
      document.querySelector('[data-rich-action="paste"]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"save-source\"]'))", 'input extraction', 60000);
    assert(await client.evaluate("document.querySelector('[data-rich-collection]').textContent.includes('운영 가이드')"), 'selected collection shown before generation');
    await capture('input-review-initial.png');
    await waitFor("Boolean(document.querySelector('[data-rich-preview] img')?.naturalWidth)", 'stored image preview');
    assert(calls === 0,'initial settings appear before any model call');
    assert(await client.evaluate("Boolean(document.querySelector('.knowledge-rich-settings-pane') && document.querySelector('[data-rich-source-preview] img')?.naturalWidth)"),'source beside generation settings');
    await capture('redesign-generation-settings.png');
    await capture('input-review-desktop.png');
    await client.evaluate("document.querySelector('[data-rich-action=\"save-source\"]').click()");
    await waitFor("Boolean(document.querySelector('.knowledge-rich-progress') && document.querySelector('[data-rich-source-preview]'))",'source remains during generation');
    assert(await client.evaluate("/[가-힣]/.test(document.querySelector('[data-rich-progress]').textContent)"),'readable generation phase');
    await waitFor("Boolean(document.querySelector('[data-rich-source-preview] img')?.naturalWidth)",'source image remains visible during generation');
    await capture('redesign-generation-progress.png');
    await waitFor("document.querySelectorAll('[data-rich-item]').length === 1", 'short document creates one Wiki', 60000);
    assert(await client.evaluate("!document.querySelector('[data-rich-mode], [data-rich-granularity]')"), 'manual split controls removed');
    assert(calls > 0, 'configured LLM must be called');
    await waitFor("Boolean(document.querySelector('[data-rich-source-preview] img')?.naturalWidth && document.querySelector('[data-rich-preview] img')?.naturalWidth)",'source and generated Wiki both rendered');
    assert(await client.evaluate("!document.querySelector('.knowledge-rich-settings-pane') && document.querySelector('[data-rich-preview]').innerText.includes('AI 생성') && !document.querySelector('[data-rich-source-preview]').innerText.includes('AI 생성')"),'settings become side-by-side review; source unchanged');
    await capture('redesign-review-desktop.png');
    await waitFor("document.querySelector('[data-rich-source-preview]')?.innerText.includes('복구 절차') && document.querySelector('[data-rich-source-preview]')?.innerText.includes('배포 전에')",'short Wiki retains the whole original');
    await client.evaluate("(() => { const scope = document.querySelector('[data-rich-source-scope]'); scope.value = 'all'; scope.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await waitFor("document.querySelector('[data-rich-source-preview]')?.innerText.includes('배포 전에')",'full source remains accessible');
    await client.evaluate("(() => { const scope = document.querySelector('[data-rich-source-scope]'); scope.value = 'item'; scope.dispatchEvent(new Event('change',{bubbles:true})); document.querySelectorAll('[data-rich-item]')[0].click(); })()");
    await waitFor("Boolean(document.querySelector('[data-rich-source-preview] img')?.naturalWidth)",'first source image revisited');
    await client.evaluate("document.querySelector('[data-rich-divider]').focus(); document.querySelector('[data-rich-divider]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
    assert(await client.evaluate("document.querySelector('[data-rich-divider]').getAttribute('aria-valuenow') === '45'"),'keyboard divider resizes source');
    await client.evaluate("document.querySelector('[data-rich-divider]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
    await capture('split-review-desktop.png');
    await client.evaluate("document.querySelector('[data-rich-action=edit]').click()");
    await client.evaluate(`(() => {
      const field = document.querySelector('[data-rich-field="body"]');
      field.value += '\\n\\n검토 후 보충한 설명입니다.';
      field.dispatchEvent(new Event('input', {bubbles: true}));
      document.querySelector('[data-rich-action="preview"]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"confirm-edit\"]:not(:disabled)'))", 'edit confirmation ready');
    await client.evaluate("document.querySelector('[data-rich-action=\"confirm-edit\"]').click()");
    await waitFor("!document.querySelector('[data-rich-action=\"confirm-edit\"]')", 'confirmation saved');
    await waitFor("document.querySelector('.knowledge-rich-footer').textContent.includes('저장 준비 1 / 1') && !document.querySelector('[data-rich-action=apply]').disabled",'footer readiness reflects saved confirmation');
    await client.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    await capture('split-review-mobile.png');
    const overflow = await client.evaluate("document.querySelector('dialog[open]').scrollWidth - document.querySelector('dialog[open]').clientWidth");
    assert(overflow <= 2, 'mobile horizontal overflow');
    await client.evaluate("document.querySelector('[data-rich-action=mobile-source]').click()");
    assert(await client.evaluate("document.querySelector('.knowledge-rich-source-pane').getBoundingClientRect().width > 0 && document.querySelector('.knowledge-rich-wiki-pane').getBoundingClientRect().width === 0"),'mobile source tab');
    await client.evaluate("document.querySelector('[data-rich-action=mobile-wiki]').click()");
    await client.send('Emulation.setDeviceMetricsOverride', {width: 1488, height: 1058, deviceScaleFactor: 1, mobile: false});
    await client.evaluate("document.querySelector('[data-rich-action=\"apply\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-open]'))", 'atomic save');
    const results = await client.evaluate("window.appApi.knowledgeListImports()");
    assert(results[0].state === 'committed' && results[0].receipt.wikiIds.length === 1, 'short committed receipt');
    assert(results[0].collectionPath === 'wiki/운영 가이드' && results[0].receipt.paths.every((value) => path.posix.dirname(value) === 'wiki/운영 가이드'), 'IPC and worker retain selected collection');
    await client.evaluate("document.querySelector('[data-rich-action=\"close\"]').click()");
    await waitFor("document.querySelector('[data-knowledge-collection=\"wiki/운영 가이드\"]')?.getAttribute('aria-current') === 'page' && document.querySelectorAll('[data-wiki-catalog-open]').length === 1", 'saved Wiki immediately visible in selected collection');
    await capture('collection-saved-wiki.png');
    await client.evaluate(`(async () => {
      await window.appApi.wikiCreateFolder({layer:'wiki',path:'wiki/삭제 확인/하위'});
      await window.appApi.wikiCreateDoc({layer:'wiki',path:'wiki/삭제 확인/하위/test.md',title:'삭제 확인 문서',bodyMarkdown:'# 삭제 확인 문서'});
      document.querySelector('[data-wiki-refresh]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-knowledge-collection=\"wiki/삭제 확인\"]'))", 'deletion fixture parent');
    await client.evaluate("document.querySelector('[data-knowledge-toggle-collection=\"wiki/삭제 확인\"][aria-expanded=false]')?.click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-collection=\"wiki/삭제 확인/하위\"]'))", 'deletion fixture');
    await client.evaluate("document.querySelector('[data-knowledge-collection=\"wiki/삭제 확인/하위\"]').click(); document.querySelector('[data-knowledge-organize=\"wiki/삭제 확인\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-organizer-dialog][open] [data-knowledge-organizer-delete]:not(:disabled)'))", 'collection deletion exposed');
    await capture('collection-management.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert(await client.evaluate("(() => {const dialog=document.querySelector('[data-knowledge-organizer-dialog]');const button=dialog.querySelector('[data-knowledge-organizer-delete]').getBoundingClientRect();return dialog.scrollWidth <= dialog.clientWidth + 1 && button.left >= 0 && button.right <= innerWidth && button.bottom <= innerHeight;})()"), 'collection delete action fits narrow viewport');
    await capture('collection-management-mobile.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    await client.evaluate("window.__collectionOriginalConfirm=window.confirm;window.confirm=(text)=>{window.__collectionConfirmText=text;return false;};document.querySelector('[data-knowledge-organizer-delete]').click()");
    await waitFor("Boolean(window.__collectionConfirmText) && Boolean(document.querySelector('[data-knowledge-organizer-delete]:not(:disabled)'))", 'delete canceled');
    assert(await client.evaluate("Boolean(document.querySelector('[data-knowledge-collection=\"wiki/삭제 확인\"]')) && window.__collectionConfirmText.includes('1개')"), 'cancel preserves collection and confirmation includes descendant count');
    await client.evaluate("window.confirm=()=>true;document.querySelector('[data-knowledge-organizer-delete]').click()");
    await waitFor("!document.querySelector('[data-knowledge-organizer-dialog]') && !document.querySelector('[data-knowledge-collection=\"wiki/삭제 확인\"]') && document.querySelector('[data-knowledge-nav=all]')?.getAttribute('aria-current') === 'page'", 'delete removes selected descendant and returns to catalog');
    await client.evaluate("window.confirm=window.__collectionOriginalConfirm");
    assert(await client.evaluate("window.appApi.wikiGetDoc({path:'wiki/삭제 확인/하위/test.md'}).then(doc=>!doc)"), 'descendant Wiki deleted in database');
    await capture('collection-deleted.png');
    await client.evaluate("document.querySelector('[data-knowledge-asset-library]').click()");
    await waitFor("Boolean(document.querySelector('[data-asset-preview]'))", 'asset cards');
    await capture('image-library-initial.png');
    await waitFor("Boolean(document.querySelector('[data-asset-preview] img')?.naturalWidth)", 'asset library');
    await capture('image-library-desktop.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click()");
    await sleep(250);
    await capture('image-library-light.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click()");
    await client.evaluate("document.querySelector('[data-asset-action=\"close\"]').click()");
    await waitFor("document.querySelector('#knowledgeHeaderMeta')?.textContent.includes('1 Wiki')", 'saved document count refresh');
    await client.evaluate('window.__knowledgeSmokeBeforeReload = true');
    await client.send('Page.reload');
    await waitFor("window.__knowledgeSmokeBeforeReload !== true && Boolean(window.appApi && document.querySelector('#menu [data-view=\"knowledge\"]'))", 'restart renderer');
    const persisted = await client.evaluate("window.appApi.knowledgeListImports()");
    assert(persisted[0].receipt.wikiIds.length === results[0].receipt.wikiIds.length, 'durable session receipt');
    await client.evaluate("document.querySelector('#menu [data-view=\"knowledge\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data]'))", 'reload knowledge');
    await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'separate clipboard input');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=paste]').click()");
    await client.evaluate(`(() => {
      const transfer = new DataTransfer();
      transfer.setData('text/plain', '이미지와 함께 보존할 텍스트');
      transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(png.toString('base64'))}), c => c.charCodeAt(0))], 'clipboard.png', {type: 'image/png'}));
      document.querySelector('[data-rich-paste]').dispatchEvent(new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true}));
      document.querySelector('[data-rich-action="paste"]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"save-source\"]'))", 'clipboard text and image extraction');
    await capture('clipboard-separate-payloads.png');
    await waitFor("Boolean(document.querySelector('[data-rich-preview] img')?.naturalWidth)", 'separate clipboard image');
    await client.evaluate("document.querySelector('.knowledge-rich-warning-details').open = true");
    const separate = await client.evaluate("document.querySelector('dialog[open]').innerText");
    assert(separate.includes('이미지와 함께 보존할 텍스트') && separate.includes('이미지 위치 정보가 없어'), 'separate payload text retained with position warning');
    await client.evaluate("document.querySelector('[data-rich-action=\"entry\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=url]'))",'URL entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=url]').click()");
    await capture('pdf-url-input.png');
    await client.evaluate(`(() => {
      const field = document.querySelector('[data-rich-url]');
      field.value = 'http://127.0.0.1/private.pdf'; field.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[data-rich-action="url"]').click();
    })()`);
    await waitFor("document.querySelector('dialog[open] [role=alert]')?.textContent.includes('사설 네트워크')",'URL failure recovery');
    const urlError = await client.evaluate("document.querySelector('dialog[open] [role=alert]').textContent");
    assert(urlError.includes('실패 단계: 서버 연결') && urlError.includes('요청 주소: http://127.0.0.1/private.pdf')
      && urlError.includes('오류 코드: knowledge_download_private_address'), 'URL failure includes stage, address and diagnostic code');
    assert(await client.evaluate("document.querySelectorAll('dialog[open] [role=alert]').length") === 1, 'URL error should appear once');
    await capture('url-error-recovery.png');
    await client.evaluate("document.querySelector('[data-rich-action=\"entry\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=files]'))", 'file entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=files]').click()");
    await client.evaluate(`(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(createPdfFixture().toString('base64'))}), c => c.charCodeAt(0))], 'pdf-fixture.pdf', {type:'application/pdf'}));
      const field = document.querySelector('[data-knowledge-add-data-files]'); field.files = transfer.files; field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await advanceSelectedFiles();
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"save-source\"]'))",'PDF UI extraction',60000);
    await checkLazyImages('[data-rich-preview] .knowledge-managed-image',4);
    await client.evaluate("document.querySelector('.knowledge-rich-warning-details').open = true");
    const pdfReview = await client.evaluate("document.querySelector('dialog[open]').innerText");
    assert(pdfReview.includes('PDF 2페이지') && pdfReview.includes('OCR') && pdfReview.includes('PDF import fixture'),'PDF page/text/OCR notice');
    await capture('pdf-input-review-desktop.png');
    await client.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await capture('pdf-input-review-mobile.png');
    assert(await client.evaluate("document.querySelector('dialog[open]').scrollWidth - document.querySelector('dialog[open]').clientWidth") <= 2,'PDF mobile overflow');
    await client.send('Emulation.setDeviceMetricsOverride',{width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    await client.evaluate(`(() => {
      document.querySelector('[data-rich-extraction-accept]').click();
      if (document.querySelector('[data-rich-image-mode]').checked) document.querySelector('[data-rich-image-mode]').click();
      document.querySelector('[data-rich-action="save-source"]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"apply\"]'))",'PDF split review',60000);
    assert(await client.evaluate("document.querySelector('[data-rich-action=apply]').disabled"), 'authored PDF Wiki requires review');
    await saveReviewedDraft('PDF Wiki');
    await client.evaluate("document.querySelector('[data-rich-action=\"close\"]').click(); document.querySelector('[data-knowledge-asset-library]').click()");
    await waitFor("Array.from(document.querySelectorAll('.knowledge-asset-card')).filter(card => card.innerText.includes('영역 추출')).length === 4",'PDF asset provenance');
    await checkLazyImages('[data-asset-preview] .knowledge-managed-image',5);
    await capture('pdf-image-library.png');
    await client.evaluate("document.querySelector('[data-asset-action=\"close\"]').click(); document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"entry\"]'))",'open after PDF');
    await client.evaluate("document.querySelector('[data-rich-action=\"entry\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=files]'))", 'image file entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=files]').click(); document.querySelectorAll('[data-knowledge-remove-add-data-file]').forEach(button => button.click())");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-files]'))",'image Source input');
    await client.evaluate(`(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(png.toString('base64'))}),c => c.charCodeAt(0))],'source-image.png',{type:'image/png'}));
      const field = document.querySelector('[data-knowledge-add-data-files]'); field.files = transfer.files; field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await advanceSelectedFiles();
    await waitFor("Boolean(document.querySelector('[data-rich-source-tags]'))",'image Source review',60000);
    const callsBeforeSource = visionCalls;
    await client.evaluate(`(() => {
      const tags = document.querySelector('[data-rich-source-tags]'); tags.value = 'UI 검증, 시스템'; tags.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[data-rich-organization][value=source_only]').click();
      document.querySelector('[data-rich-action="save-source"]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"from-source\"]'))",'image Source saved');
    assert(visionCalls === callsBeforeSource,'Source-only storage must not call VLM');
    await client.evaluate("document.querySelector('[data-rich-open]').click()");
    await waitFor("Boolean(document.querySelector('[data-wiki-materialize], [data-wiki-save-and-materialize]'))",'Source Wiki action');
    await capture('image-source-before-wiki.png');
    await client.evaluate("document.querySelector('[data-wiki-materialize], [data-wiki-save-and-materialize]').click()");
    await waitFor("Boolean(document.querySelector('dialog[open] [data-rich-action=\"resume\"]'))",'existing image Source generation');
    await client.evaluate("document.querySelector('[data-rich-action=\"resume\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"apply\"]'))",'VLM Wiki draft',60000);
    assert(visionCalls === callsBeforeSource+1,'image read only during Wiki generation');
    assert(visionContexts.at(-1).tags.includes('UI 검증'),'Source tags sent to VLM');
    assert(await client.evaluate("document.querySelector('[data-rich-field=\"body\"]').value.includes('검증 이미지의 파란색')"),'generated image description in Wiki body');
    await client.evaluate("document.querySelector('[data-rich-action=\"preview\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-preview] .knowledge-managed-image'))",'VLM Wiki image retained');
    await capture('image-wiki-review.png');
    await client.evaluate("document.querySelector('[data-rich-action=\"apply\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=\"confirm-edit\"]:not(:disabled)'))",'AI content review ready');
    await client.evaluate("document.querySelector('[data-rich-action=\"confirm-edit\"]').click()");
    await waitFor("!document.querySelector('[data-rich-action=\"confirm-edit\"]')",'AI review accepted');
    await client.evaluate("document.querySelector('[data-rich-action=\"apply\"]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-open]'))",'image Wiki saved');
    // Word exposes RTF pictures and file:// HTML references without File items.
    // No OS clipboard modification is needed for this renderer/IPC regression.
    const word = await createWordClipboardFixture();
    await client.evaluate("document.querySelector('[data-rich-action=new]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'Word paste entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=paste]').click()");
    await client.evaluate(`(() => {
      const transfer = new DataTransfer(); transfer.setData('text/html', ${JSON.stringify(word.html)});
      transfer.setData('text/plain', ${JSON.stringify(word.text)}); transfer.setData('text/rtf', ${JSON.stringify(word.rtf)});
      document.querySelector('[data-rich-paste]').dispatchEvent(new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true}));
      document.querySelector('[data-rich-action=paste]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=save-source]'))", 'Word RTF extraction', 60000);
    await checkLazyImages('[data-rich-source-preview] .knowledge-managed-image', 2);
    const wordSource = await client.evaluate("window.appApi.knowledgeListImports().then(rows => window.appApi.knowledgeGetImport({sessionId:rows[0].id}))");
    assert(wordSource.draft.extraction.unresolved.length === 0, 'Word pictures resolve without manual file selection');
    await capture('word-rtf-images-desktop.png');
    rejectPlans = true;
    await client.evaluate("if (document.querySelector('[data-rich-image-mode]').checked) document.querySelector('[data-rich-image-mode]').click(); document.querySelector('[data-rich-action=save-source]').click()");
    await waitFor("Boolean(document.querySelector('.knowledge-rich-error') && document.querySelector('[data-rich-action=resume]'))", 'invalid composition plan stops visibly', 60000);
    assert(await client.evaluate("!document.querySelector('[data-rich-action=apply], [data-rich-item], [data-rich-plan-recovery]')"), 'invalid plan cannot silently become a mechanical draft');
    const failedWord = await client.evaluate("window.appApi.knowledgeGetImport({sessionId:" + JSON.stringify(wordSource.id) + "})");
    assert(failedWord.sourceDocId && failedWord.error, 'failed generation retains its Source and diagnostic');
    await capture('word-plan-error-desktop.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
    assert(await client.evaluate("document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth + 1"), 'Word error notice fits mobile');
    await capture('word-plan-error-mobile.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width: 1488, height: 1058, deviceScaleFactor: 1, mobile: false});
    rejectPlans = false;
    await client.evaluate("document.querySelector('[data-rich-action=resume]').click()");
    await waitFor("document.querySelectorAll('[data-rich-item]').length === 1", 'Word composition retries using the saved Source', 60000);
    await checkLazyImages('[data-rich-preview] .knowledge-managed-image', 2);
    await client.evaluate("document.querySelector('[data-rich-metadata]').open = true");
    assert(await client.evaluate("!document.querySelector('[data-rich-action=split]')"), 'authored composition does not expose legacy raw-block splitting');
    await saveReviewedDraft('Word retry');
    const wordSaved = await client.evaluate("window.appApi.knowledgeGetImport({sessionId:" + JSON.stringify(wordSource.id) + "})");
    assert(wordSaved.draft.items[0].body === composition.expectedBody(wordSource.title, wordSaved.draft.items[0]), 'Word Wiki retains authored model output');
    const savedWordSource = await client.evaluate("window.appApi.wikiGetDoc({id:" + JSON.stringify(wordSaved.sourceDocId) + "})");
    assert(savedWordSource.body_markdown === wordSource.draft.body, 'Word Source and both original images survive generation and retry');
    await capture('word-retry-saved.png');
    await client.evaluate("document.querySelector('[data-rich-action=new]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'Word paste edit entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=paste]').click()");
    await client.evaluate(`(() => {
      const transfer = new DataTransfer(); transfer.setData('text/html', ${JSON.stringify(word.html)});
      transfer.setData('text/plain', ${JSON.stringify(word.text)}); transfer.setData('text/rtf', ${JSON.stringify(word.rtf)});
      document.querySelector('[data-rich-paste]').dispatchEvent(new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true}));
      const field = document.querySelector('[data-rich-paste]'); field.value = '붙여넣은 뒤 수정한 Word 본문'; field.dispatchEvent(new Event('input', {bubbles:true}));
      document.querySelector('[data-rich-action=paste]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-rich-action=save-source]'))", 'edited Word paste extraction');
    await checkLazyImages('[data-rich-source-preview] .knowledge-managed-image', 2);
    assert(await client.evaluate("document.querySelector('[data-rich-source-preview]').innerText.includes('수정한 Word 본문')"), 'edited text and image bytes retained together');
    await capture('word-edited-paste-images.png');
    // Mixed inputs are captured as separate durable sessions before the first review.
    await client.evaluate("document.querySelector('[data-rich-action=entry]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=files]'))", 'batch entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=files]').click()");
    await client.evaluate(`(() => {
      document.querySelector('[data-knowledge-remove-add-data-file]')?.click();
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(png.toString('base64'))}), c => c.charCodeAt(0))], 'batch-image.png', {type:'image/png'}));
      transfer.items.add(new File(['# Batch text\\nMixed input text stays intact.'], 'batch-text.md', {type:'text/markdown'}));
      const field = document.querySelector('[data-knowledge-add-data-files]'); field.files = transfer.files; field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await advanceSelectedFiles();
    await waitFor("Boolean(document.querySelector('[data-rich-action=save-source]'))", 'batch first document');
    const batch = await client.evaluate("window.appApi.knowledgeListImports().then(rows => rows.filter(row => row.title.startsWith('batch-')))");
    assert(batch.length === 2, 'both mixed files have durable import sessions');
    assert(await client.evaluate("document.querySelectorAll('[aria-modal=true], dialog[open]').length === 1"), 'entry is replaced by one review dialog');
    const beforeBatchCalls = calls;
    await client.evaluate("document.querySelector('[data-rich-organization][value=source_only]').click(); document.querySelector('[data-rich-action=save-source]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=next-document]'))", 'next document after Source save');
    await client.evaluate("document.querySelector('[data-rich-action=close]').click()");
    await waitFor("!document.querySelector('dialog[open]')", 'batch close');
    await client.evaluate("document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=next-document]'))", 'batch resume');
    await client.evaluate("document.querySelector('[data-rich-action=next-document]').click()");
    await waitFor("document.querySelector('[data-rich-source-preview]')?.innerText.includes('Mixed input text stays intact.')", 'batch second original');
    await client.evaluate("document.querySelector('[data-rich-organization][value=source_only]').click(); document.querySelector('[data-rich-action=save-source]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-open]')) && !document.querySelector('[data-rich-action=next-document]')", 'batch complete');
    assert(calls === beforeBatchCalls, 'Source-only batch must not invoke a model');
    assert((await client.evaluate("window.appApi.knowledgeListImports().then(rows => rows.filter(row => row.title.startsWith('batch-') && row.state === 'committed'))")).length === 2, 'both mixed documents are saved');
    // Text grouping uses the same automatic generation path, with no split settings.
    rejectPlans = false;
    await client.evaluate("document.querySelector('[data-rich-action=new]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=files]'))", 'text grouping entry');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=files]').click()");
    await client.evaluate(`(() => {
      while (document.querySelector('[data-knowledge-remove-add-data-file]')) document.querySelector('[data-knowledge-remove-add-data-file]').click();
      const transfer = new DataTransfer();
      transfer.items.add(new File(['# Alpha\\nFirst source retained.'], 'combined-alpha.md', {type:'text/markdown'}));
      transfer.items.add(new File(['# Beta\\nSecond source retained.'], 'combined-beta.md', {type:'text/markdown'}));
      const field = document.querySelector('[data-knowledge-add-data-files]'); field.files = transfer.files; field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await advanceSelectedFiles();
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-grouping]'))", 'grouping within add knowledge');
    assert(await client.evaluate("!document.querySelector('[data-knowledge-add-data-generation]')"), 'generation choice removed');
    await client.evaluate(`(() => {
      document.querySelector('[data-knowledge-add-data-grouping][value=combined]').click();
      const title = document.querySelector('[data-knowledge-add-data-combined-title]'); title.value = 'Combined text split'; title.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await capture('unified-text-split-settings.png');
    await client.evaluate("document.querySelector('[data-knowledge-submit-add-data]').click()");
    await waitFor("(() => { const text = document.querySelector('[data-rich-source-preview]')?.innerText || ''; return text.includes('First source retained.') && text.includes('Second source retained.'); })()", 'grouping preserves both originals after loading');
    await waitFor("document.querySelectorAll('[data-rich-item]').length === 1", 'combined short automatic draft');
    await saveReviewedDraft('combined authored Wiki');
    assert(calls > beforeBatchCalls, 'automatic Wiki generation uses the configured model');
    // Plain paste keeps the simple text flow; changing methods and reopening keeps the draft.
    await client.evaluate("document.querySelector('[data-rich-action=new]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'plain paste entry');
    await client.evaluate(`(() => {
      document.querySelector('[data-knowledge-add-data-mode=paste]').click();
      const field = document.querySelector('[data-rich-paste]'); field.value = '# Plain note\\nPlain paste body'; field.dispatchEvent(new Event('input',{bubbles:true}));
      const title = document.querySelector('[data-rich-title]'); title.value = 'Plain note'; title.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[data-knowledge-add-data-mode=url]').click();
    })()`);
    assert(await client.evaluate("document.querySelector('[data-rich-title]').value === ''"), 'paste title does not leak into URL draft');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-mode=paste]').click(); document.querySelector('[data-knowledge-close-add-data]').click(); document.querySelector('[data-knowledge-add-data]').click()");
    await waitFor("document.querySelector('[data-rich-paste]')?.value.includes('Plain paste body')", 'closed paste draft restored');
    await client.evaluate("document.querySelector('[data-rich-action=paste]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-candidate]'))", 'plain paste review');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click(); document.querySelector('[data-knowledge-add-data-organization][value=source_only]').click(); document.querySelector('[data-knowledge-submit-add-data]').click()");
    await waitFor("Boolean(document.querySelector('[data-rich-open]'))", 'plain paste Source saved');
    // Long plain paste automatically produces a navigable, editable Wiki bundle.
    await client.evaluate("document.querySelector('[data-rich-action=new]').click()");
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-mode=paste]'))", 'long paste entry');
    const longText = Array.from({length:24},(_,index) => '## 운영 절차 ' + (index+1) + '\n\n' + '문서의 순서와 내용을 유지하면서 각 절차를 확인합니다. '.repeat(60)).join('\n\n');
    await client.evaluate(`(() => {
      document.querySelector('[data-knowledge-add-data-mode=paste]').click();
      const field = document.querySelector('[data-rich-paste]'); field.value = ${JSON.stringify(longText)}; field.dispatchEvent(new Event('input',{bubbles:true}));
      const title = document.querySelector('[data-rich-title]'); title.value = '시스템 운영 매뉴얼'; title.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[data-rich-action=paste]').click();
    })()`);
    await waitFor("Boolean(document.querySelector('[data-knowledge-add-data-candidate]'))", 'long paste review');
    await client.evaluate("document.querySelector('[data-knowledge-add-data-next]').click(); document.querySelector('[data-knowledge-submit-add-data]').click()");
    await waitFor("document.querySelector('[data-rich-activity]')?.innerText.includes('검증용 reasoning')", 'reasoning appears before completion');
    assert(await client.evaluate("document.querySelector('.knowledge-generation-message.is-request')?.innerText.includes('system:') && document.querySelector('.knowledge-generation-message.is-response pre')?.textContent.length > 0"), 'actual request and partial response visible');
    await waitFor("Boolean(document.querySelector('[data-rich-action=source-next]:not(:disabled)'))", 'long source pagination available while generating');
    const firstSourcePage = await client.evaluate("document.querySelector('[data-rich-source-preview]').innerText");
    await client.evaluate("document.querySelector('[data-rich-action=source-next]').click()");
    await waitFor("document.querySelector('[data-rich-source-page]')?.textContent.startsWith('2 /')", 'next source works while busy');
    assert(await client.evaluate("document.querySelector('[data-rich-source-preview]').innerText") !== firstSourcePage, 'source body changes with page');
    await client.evaluate("document.querySelector('[data-rich-action=source-prev]').click()");
    await waitFor("document.querySelector('[data-rich-source-page]')?.textContent.startsWith('1 /')", 'previous source works while busy');
    assert(await client.evaluate("document.querySelector('[data-rich-source-preview]').innerText") === firstSourcePage, 'previous restores exact source page');
    await capture('generation-stream-desktop.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    await client.evaluate("document.querySelector('[data-rich-action=mobile-source]').click()");
    assert(await client.evaluate("!document.querySelector('.knowledge-rich-source-pane').hasAttribute('data-mobile-hidden')"), 'mobile source accessible during generation');
    await client.evaluate("document.querySelector('[data-rich-action=mobile-wiki]').click()");
    assert(await client.evaluate("document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth + 1"), 'streaming transcript fits mobile');
    await capture('generation-stream-mobile.png');
    await client.send('Emulation.setDeviceMetricsOverride', {width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    releaseLongRequest(); releaseLongRequest = null;
    await waitFor("document.querySelectorAll('[data-rich-item]').length > 2", 'long paste model-planned bundle', 60000);
    await waitFor("Boolean(document.querySelector('[data-rich-preview]')?.innerText.trim())", 'long Wiki rendered');
    assert(await client.evaluate("Boolean(document.querySelector('[data-rich-activity-details]:not([open])'))"), 'completed transcript folds above rendered Wiki');
    await client.evaluate("document.querySelector('[data-rich-activity-details] summary').click()");
    assert(await client.evaluate("Boolean(document.querySelector('[data-rich-activity-details][open] .knowledge-generation-turn'))"), 'completed requests remain inspectable');
    await client.evaluate("(() => {document.querySelector('[data-rich-activity-details] summary').click(); const scope = document.querySelector('[data-rich-source-scope]'); scope.value = 'all'; scope.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await waitFor("Boolean(document.querySelector('[data-rich-action=source-next]:not(:disabled)'))", 'all original pagination after generation');
    await client.evaluate("document.querySelector('[data-rich-action=source-next]').click()");
    await waitFor("document.querySelector('[data-rich-source-page]')?.textContent.startsWith('2 /')", 'next original after completion');
    await client.evaluate("document.querySelector('[data-rich-action=source-prev]').click()");
    await waitFor("document.querySelector('[data-rich-source-page]')?.textContent.startsWith('1 /')", 'previous original after completion');
    await client.evaluate("(() => {const scope = document.querySelector('[data-rich-source-scope]'); scope.value = 'item'; scope.dispatchEvent(new Event('change',{bubbles:true}));})()");
    const longSession = await client.evaluate("window.appApi.knowledgeListImports().then(rows => window.appApi.knowledgeReview({sessionId:rows[0].id}))");
    const plannedPages = composition.plans.get('시스템 운영 매뉴얼');
    assert(plannedPages.length === 3 && longSession.draft.items.length === plannedPages.length, 'Wiki count follows the model plan');
    assert(JSON.stringify(longSession.draft.items.map(item => item.sourceRanges)) === JSON.stringify(plannedPages.map(page => page.sourceRanges)), 'every planned source range is retained');
    assert(longSession.draft.items.every(item => item.body === composition.expectedBody('시스템 운영 매뉴얼', item)), 'every Wiki retains the authored model body');
    const savedLongSource = await client.evaluate("window.appApi.wikiGetDoc({id:" + JSON.stringify(longSession.sourceDocId) + "})");
    assert(savedLongSource.body_markdown.trim() === longText.trim(), 'original long paste remains intact');
    assert(longSession.draft.generationOptions.mode === 'auto', 'text flow requests automatic generation');
    assert(narrowedLongBoundary,'long source boundary context is reduced within the request budget');
    assert(await client.evaluate("document.querySelector('.knowledge-rich-wiki-index').getBoundingClientRect().right <= document.querySelector('.knowledge-rich-source-pane').getBoundingClientRect().left"), 'Wiki list sits left of original and Wiki comparison');
    await capture('auto-wiki-review-desktop.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click()");
    await sleep(250);
    await capture('auto-wiki-review-light.png');
    await client.evaluate("document.querySelector('[data-theme-toggle]').click(); document.querySelector('[data-rich-action=wiki-next]').click()");
    await waitFor("document.querySelectorAll('[data-rich-item]')[1]?.getAttribute('aria-current') === 'page'", 'next Wiki navigation');
    await waitFor("Boolean(document.querySelector('[data-rich-source-preview]')?.innerText.trim())", 'next Wiki original loaded');
    assert(await client.evaluate("!document.querySelector('[data-rich-source-preview]').innerText.includes('운영 절차 1\\n')"), 'selected Wiki shows its original segment');
    await client.evaluate("document.querySelectorAll('[data-rich-item]')[1].focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
    await waitFor("document.querySelectorAll('[data-rich-item]')[2]?.getAttribute('aria-current') === 'page'", 'Wiki list keyboard navigation');
    await client.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert(await client.evaluate("document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth + 1"), 'automatic bundle fits mobile');
    await capture('auto-wiki-review-mobile.png');
    await client.evaluate("document.querySelector('[data-rich-action=wiki-list]').click()");
    assert(await client.evaluate("document.querySelector('[data-rich-action=wiki-list]').getAttribute('aria-expanded') === 'true' && document.querySelector('.knowledge-rich-wiki-index').getBoundingClientRect().width > 0"), 'mobile Wiki list expands');
    await capture('auto-wiki-list-mobile.png');
    await client.evaluate("document.querySelectorAll('[data-rich-item]')[0].click()");
    await waitFor("!document.querySelector('.knowledge-rich-wiki-index.is-open')", 'mobile selection returns to document');
    await client.send('Emulation.setDeviceMetricsOverride', {width:1488,height:1058,deviceScaleFactor:1,mobile:false});
    await saveReviewedDraft('model-planned bundle');
    await waitFor("Boolean(document.querySelector('[data-rich-open-source]'))", 'saved bundle links to Source');
    assert(await client.evaluate("document.querySelectorAll('.knowledge-rich-saved-list li').length") === longSession.draft.items.length, 'saved list includes every Wiki in order');
    await capture('auto-wiki-saved-desktop.png');
    assert(mockErrors.length === 0, 'mock server errors:' + mockErrors.join(','));
    for (const phase of ['plan','outline','write','review','metadata']) assert(composition.phases[phase] > 0, 'current composition phase exercised:' + phase);
    assert(exceptions.length === 0, 'renderer exceptions:' + exceptions.join(','));
    assert(consoleErrors.length === 0, 'renderer console errors:' + consoleErrors.join(','));
    fs.writeFileSync(path.join(outputDir, 'evidence.json'), JSON.stringify({ok: true, browserPlugin: 'Browser plugin not available; existing Electron CDP harness used', llm: 'local composition contract fixture', compositionPhases:composition.phases, calls,visionCalls,imageSourceToWiki:true, exceptions, consoleErrors, images: 1, pdfPages:2, pdfFigures:4, urlErrorRecovery:true, wikiPages: results[0].receipt.wikiIds.length, mobileOverflow: overflow,
      wordRtfImages:2, wordRetrySavedPages:wordSaved.receipt.wikiIds.length, wordEditedImages:2, wordSourcePreserved:true,
      unifiedEntry:true,mixedBatch:true,textGroupingAndSplit:true,plainPaste:true,automaticLongWikiCount:longSession.draft.items.length,automaticShortWikiCount:1,
      pageIdentity:'file:///D:/study/local_client/build/renderer/index.html', viewports:[[1488,1058],[390,844]]}, null, 2));
    console.log(JSON.stringify({ok: true, suite: 'knowledge-rich-import-ui', calls, pages: results[0].receipt.wikiIds.length, exceptions, consoleErrors, outputDir}));
  } catch (error) {
    if (client) await capture('failure.png').catch(() => {});
    console.error(stderr);
    throw error;
  } finally {
    releaseLongRequest?.();
    client?.close();
    if (child.exitCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'});
      else child.kill('SIGTERM');
    }
    await new Promise<void>((resolve) => llm.close(() => resolve()));
    const resolved = path.resolve(isolated.portableDir);
    assert(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith(prefix), 'cleanup containment');
    for (let attempt = 0; attempt < 10; attempt++) {
      try {fs.rmSync(resolved, {recursive: true, force: true}); break;} catch {await sleep(300);}
    }
  }
}
main().catch((error) => {console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1;});
