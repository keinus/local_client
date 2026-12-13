/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { assert, sleep, findFreePort, createIsolatedElectronEnv, waitForDebugger, pickPageTarget, waitForEvaluation, CdpClient, ELECTRON_UI_SMOKE_FLAGS } = require('./cdp-smoke-utils');
const fixture = require('./smoke-knowledge-living-catalog-ui');
const { click, key } = require('./chat-usability-smoke-utils');
const root = path.resolve(__dirname, '..', '..');
const outputDir = path.resolve(process.env.KNOWLEDGE_UI_CAPTURE_DIR || path.join(os.tmpdir(), 'personal-archive-knowledge-ui'));
const baseline = process.argv.includes('--baseline');
const snapshots = [];

const inspectExpression = `(() => {
  const visible = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const rect = el => {const r=el.getBoundingClientRect();return Object.fromEntries(['x','y','width','height','right','bottom'].map(k=>[k,Math.round(r[k]*100)/100]));};
  const properties = ['color','backgroundColor','fontSize','fontFamily','fontWeight','lineHeight','padding','margin','border','borderRadius','display','gridTemplateColumns','boxShadow','outline','overflow'];
  const root = document.querySelector('#view-' + document.body.dataset.activeView);
  const elements = [...root.querySelectorAll('*')].filter(visible).map(el=>({tag:el.tagName,id:el.id,className:el.getAttribute('class'),rect:rect(el),styles:Object.fromEntries(properties.map(k=>[k,getComputedStyle(el)[k]]))}));
  const info = selector => {const el=document.querySelector(selector);return el ? {...rect(el),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor,fontSize:getComputedStyle(el).fontSize,display:getComputedStyle(el).display,clip:getComputedStyle(el).clip,outline:getComputedStyle(el).outline}:null;};
  return {view:document.body.dataset.activeView,theme:document.documentElement.dataset.theme,width:innerWidth,height:innerHeight,title:document.title,bodyLength:root.innerText.length,overflow:document.documentElement.scrollWidth-innerWidth,elements,
    header:info('.knowledge-shell-header'),toolbar:info('.knowledge-shell-toolbar'),stage:info('.knowledge-stage-body'),table:info('.knowledge-catalog-table'),scroll:info('.knowledge-catalog-scroll'),options:info('.knowledge-catalog-options'),row:info('.knowledge-catalog-row'),rowTitle:info('.knowledge-catalog-title-copy strong'),summary:info('.knowledge-catalog-title-copy > span'),searchIcon:info('.knowledge-global-search-icon'),
    columns:[...document.querySelectorAll('.knowledge-catalog-table th')].map(el=>({rect:rect(el),handle:rect(el.querySelector('[data-knowledge-catalog-resize]')),after:getComputedStyle(el.querySelector('[data-knowledge-catalog-resize]'),'::after').left})),
    rawEditorCount:document.querySelectorAll('#chatCitationModal textarea, #chatCitationModal [data-wiki-save-source-body]').length,
    contextLayout:document.querySelector('.knowledge-stage-body')?.dataset.contextLayout,folder:document.querySelector('.knowledge-collection-nav-item .knowledge-icon')?.className,
    actionIcons:[...document.querySelectorAll('.knowledge-shell-action-buttons > button .knowledge-icon')].map(el=>({...rect(el),display:getComputedStyle(el).display})),
    sourceDialog:info('dialog#chatCitationModal:modal .chat-citation-modal-card'),readerHeading:info('.wiki-page-title-block h2')};
})()`;

function contrast(color, background) {
  const luminance = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => v / 255)
    .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const a = luminance(color), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function capture(client, key) {
  await sleep(100);
  const data = await client.evaluate(inspectExpression);
  const image = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  fs.writeFileSync(path.join(outputDir, `${baseline ? 'before' : 'after'}-${key}.png`), Buffer.from(image.data, 'base64'));
  assert(data.title === '개인 기록' && data.bodyLength > 20, `${key}: wrong or blank screen`);
  snapshots.push({ key, ...data });
  return data;
}

async function checkCatalogInteractions(client) {
  const rowCount = await client.evaluate("document.querySelectorAll('.knowledge-catalog-row').length");
  await client.evaluate("document.querySelector('.knowledge-catalog-options').click();true;");
  await waitForEvaluation(client, "document.activeElement?.id === 'wikiCategoryFilter'");
  const chooseCategory = (value) => client.evaluate(`(() => {
    const select = document.getElementById('wikiCategoryFilter');
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await chooseCategory('operations');
  await waitForEvaluation(client, `document.querySelector('#knowledgeCatalogFilters:popover-open') &&
    document.activeElement?.id === 'wikiCategoryFilter' && document.querySelectorAll('.knowledge-catalog-row').length > 0 &&
    document.querySelectorAll('.knowledge-catalog-row').length < ${rowCount}`);
  await chooseCategory('all');
  await waitForEvaluation(client, `document.querySelectorAll('.knowledge-catalog-row').length === ${rowCount}`);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitForEvaluation(client, "!document.querySelector('#knowledgeCatalogFilters:popover-open') && document.activeElement?.matches('.knowledge-catalog-options')");
  const missingIcons = await client.evaluate(`(async () => {
    const masks=[...new Set([...document.querySelectorAll('#view-knowledge .knowledge-icon')].map(el=>getComputedStyle(el).maskImage))];
    const results=await Promise.all(masks.map(mask=>new Promise(resolve=>{
      if (!mask.startsWith('url(')) return resolve(mask);
      const img=new Image();img.onload=()=>resolve(null);img.onerror=()=>resolve(mask);img.src=mask.slice(5,-2);
    })));
    return results.filter(Boolean);
  })()`);
  assert(!missingIcons.length, `missing icon assets: ${missingIcons.join(', ')}`);
  const folder = await client.evaluate(`(() => {
    const button=document.querySelector('.knowledge-collection-toggle');
    const row=button.closest('.knowledge-collection-row');
    return {path:button.dataset.knowledgeToggleCollection,open:row.querySelector('.knowledge-icon-folder-open')!==null};
  })()`);
  const folderButton = `document.querySelector('[data-knowledge-toggle-collection="'+CSS.escape(${JSON.stringify(folder.path)})+'"]')`;
  const folderIcon = (className) => `Boolean(${folderButton}.closest('.knowledge-collection-row').querySelector('.${className}'))`;
  const toggleFolder = () => client.evaluate(`${folderButton}.click();true;`);
  if (!folder.open) await toggleFolder();
  await waitForEvaluation(client, folderIcon('knowledge-icon-folder-open'));
  await toggleFolder();
  await waitForEvaluation(client, folderIcon('knowledge-icon-folder'));
  await toggleFolder();
  await client.evaluate(`document.querySelector('[data-knowledge-open-context]').click();true;`);
  await sleep(220);
  assert(await client.evaluate(`!document.getElementById('knowledgeUtilityRail').inert && getComputedStyle(document.getElementById('knowledgeUtilityRail')).visibility==='visible'`), 'context drawer open');
  await capture(client, 'context-drawer-1586');
  assert(await client.evaluate(`document.activeElement.matches('.knowledge-utility-drawer-head [data-knowledge-close-context]')`), 'drawer focus must move to its close control');
  await client.evaluate(`document.querySelector('.knowledge-utility-drawer-head [data-knowledge-close-context]').click();true;`);
  await sleep(220);
  assert(await client.evaluate(`document.getElementById('knowledgeUtilityRail').inert && getComputedStyle(document.getElementById('knowledgeUtilityRail')).visibility==='hidden'`), 'closed context must hide content and shadow');
  assert(await client.evaluate(`document.activeElement.matches('[data-knowledge-open-context]')`), 'drawer close restores trigger focus');
  const before = await client.evaluate(`[...document.querySelectorAll('.knowledge-catalog-table th')].map(el=>el.getBoundingClientRect().width)`);
  await client.evaluate(`const handle=document.querySelector('[data-knowledge-catalog-resize="title"]');handle.focus();handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));true;`);
  const after = await client.evaluate(`[...document.querySelectorAll('.knowledge-catalog-table th')].map(el=>el.getBoundingClientRect().width)`);
  assert(Math.abs(after[0]-before[0]-16) <= 2 && after.slice(1).every((width,index)=>Math.abs(width-before[index+1])<=2), 'first keyboard resize must preserve neighboring column widths');
  const handle = await client.evaluate(`(() => {const r=document.querySelector('[data-knowledge-catalog-resize="title"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await client.send('Input.dispatchMouseEvent', {type:'mousePressed',...handle,button:'left',clickCount:1});
  await client.send('Input.dispatchMouseEvent', {type:'mouseMoved',x:handle.x+32,y:handle.y,button:'left',buttons:1});
  await client.send('Input.dispatchMouseEvent', {type:'mouseReleased',x:handle.x+32,y:handle.y,button:'left',clickCount:1});
  const dragged = await client.evaluate(`document.querySelector('.knowledge-catalog-table th').getBoundingClientRect().width`);
  assert(Math.abs(dragged-after[0]-32)<=2, `pointer column resize: ${JSON.stringify({before:after[0],dragged,handle})}`);
  await client.evaluate(`document.querySelectorAll('[data-knowledge-catalog-resize]').forEach(el=>el.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})));document.querySelector('[data-knowledge-nav="all"]').click();true;`);
}

async function main() {
  fs.mkdirSync(outputDir, { recursive: true });
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-knowledge-living-catalog-layout-');
  fixture.seedLegacyFixture(isolated.dataRoot);
  const child = spawn(require('electron'), [`--remote-debugging-port=${port}`, ...ELECTRON_UI_SMOKE_FLAGS, '.'], { cwd: root, env: isolated.env, windowsHide: true, stdio: 'ignore' });
  let client;
  const errors = [];
  try {
    await waitForDebugger(port);
    const page = await pickPageTarget(port);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    client.ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '));
    });
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await fixture.waitForReady(client);
    await fixture.seedFixture(client);
    await client.send('Page.reload');
    await fixture.waitForReady(client);
    await client.evaluate(`window.addEventListener('error',event=>(window.__knowledgeUiErrors ||= []).push(event.message));window.addEventListener('unhandledrejection',event=>(window.__knowledgeUiErrors ||= []).push(String(event.reason)));true;`);
    for (const theme of ['dark', 'light']) {
      await client.evaluate(`document.documentElement.dataset.theme !== '${theme}' && document.querySelector('[data-theme-toggle]').click();true;`);
      for (const [width, height] of [[1586, 992], [1280, 800], [390, 844]]) {
        await fixture.setViewport(client, width, height);
        for (const view of ['workspace', 'agentic', 'admin']) {
          await client.evaluate(`document.querySelector('#menu [data-view="${view}"]').click();true;`);
          await sleep(200);
          await capture(client, `${theme}-${view}-${width}`);
        }
      }
      await fixture.setViewport(client, 1586, 992);
      await fixture.openKnowledgeCatalog(client);
      await click(client, '.knowledge-mobile-utility-actions summary');
      await key(client, 'Escape');
      await waitForEvaluation(client, "document.activeElement.matches('.knowledge-mobile-utility-actions:not([open]) summary')");
      await click(client, '.knowledge-mobile-utility-actions summary');
      await click(client, '#wikiDocSearch');
      await waitForEvaluation(client, "document.activeElement.id === 'wikiDocSearch' && !document.querySelector('.knowledge-mobile-utility-actions[open]')");
      for (const [width, height] of [[1586, 992], [1366, 900], [1280, 800], [1024, 800], [760, 900], [390, 844]]) {
        await fixture.setViewport(client, width, height);
        const data = await capture(client, `${theme}-catalog-${width}`);
        if (!baseline) {
          assert(data.overflow <= 1 && data.scroll.scrollWidth <= data.scroll.clientWidth + 1, `${theme}/${width}: catalog overflow`);
          assert(data.options.width > 0 && data.options.right <= width, `${theme}/${width}: list options must be reachable`);
          assert(data.searchIcon.width >= 16 && data.searchIcon.height >= 16, `${theme}/${width}: hidden search icon`);
          assert(data.actionIcons.every((icon) => icon.width >= 16 && icon.height >= 16 && icon.display !== 'none'), `${theme}/${width}: hidden toolbar icon`);
          assert(!data.summary && data.row.height <= (width <= 760 ? 60 : 44), `${theme}/${width}: catalog must show compact rows`);
          assert(Number.parseFloat(data.rowTitle.fontSize) >= 13, `${theme}/${width}: title too small`);
          const background = theme === 'dark' ? 'rgb(23, 27, 30)' : 'rgb(255, 255, 255)';
          assert(contrast(data.rowTitle.color, background) >= 4.5, `${theme}/${width}: title contrast`);
          assert(Math.abs(data.header.bottom - data.stage.y) <= 1, `${theme}/${width}: header seam`);
          if (width >= 1024) for (const column of data.columns) {
            assert(Math.abs(column.handle.x + Number.parseFloat(column.after) + 0.5 - column.rect.right) <= 1, `${theme}/${width}: column seam`);
          }
        }
      }
      await fixture.setViewport(client, 1586, 992);
      if (!baseline && theme === 'dark') await checkCatalogInteractions(client);
      await fixture.openSelectedReader(client);
      await capture(client, `${theme}-reader-1586`);
      await client.evaluate(`document.querySelector('[data-knowledge-open-context]').click(); document.querySelector('[data-knowledge-context-tab="outline"]').click();true;`);
      assert(await client.evaluate(`document.querySelector('[data-knowledge-context-tab="outline"]').getAttribute('aria-selected')==='true'`), 'outline tab');
      if (!baseline) {
        await fixture.setViewport(client, 390, 844);
        const reader = await capture(client, `${theme}-reader-390`);
        assert(reader.overflow <= 1, 'narrow reader overflow');
        assert(reader.readerHeading.x >= 12 && reader.readerHeading.right <= 378, 'narrow reader needs side padding');
        await fixture.setViewport(client, 1586, 992);
      }
      await waitForEvaluation(client, "Boolean(document.querySelector('.markdown-citation-btn'))");
      await client.evaluate(`document.querySelector('.markdown-citation-btn').click();true;`);
      await waitForEvaluation(client, "document.getElementById('chatCitationModal')?.textContent.includes('Private Archive 검색 근거')");
      const source = await capture(client, `${theme}-source-1586`);
      if (!baseline) {
        assert(source.rawEditorCount === 0 && source.sourceDialog?.width > 0, 'Legacy original must open in a read-only citation dialog');
        await fixture.setViewport(client, 390, 844);
        const narrowSource = await capture(client, `${theme}-source-390`);
        assert(narrowSource.overflow <= 1 && narrowSource.sourceDialog?.width <= 390, 'narrow citation dialog overflow');
        await fixture.setViewport(client, 1586, 992);
      }
      await client.evaluate(`document.querySelector('[data-chat-citation-close]').click();true;`);
      await waitForEvaluation(client, "!document.getElementById('chatCitationModal') && !!document.querySelector('.wiki-page-title-block h2')");
    }
    errors.push(...await client.evaluate('window.__knowledgeUiErrors || []'));
    assert(errors.length === 0, `renderer errors: ${errors.join('; ')}`);
    const baselinePath = path.join(outputDir, 'baseline.json');
    let unchangedSurfaces = 0;
    if (!baseline && fs.existsSync(baselinePath)) {
      const before = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      const diffs = [];
      for (const item of snapshots.filter((row) => row.view !== 'knowledge')) {
        const old = before.find((row) => row.key === item.key);
        if (JSON.stringify(old?.elements) !== JSON.stringify(item.elements)) diffs.push(item.key);
        else unchangedSurfaces++;
      }
      fs.writeFileSync(path.join(outputDir, 'cross-surface-diff.json'), JSON.stringify({ unchangedSurfaces, differences: diffs }, null, 2));
      assert(!diffs.length, `non-Knowledge computed styles/layout changed: ${diffs.join(', ')}`);
    }
    fs.writeFileSync(path.join(outputDir, baseline ? 'baseline.json' : 'verified.json'), JSON.stringify(snapshots, null, 2));
    console.log(JSON.stringify({ ok: true, baseline, captures: snapshots.length, unchangedSurfaces, errors, outputDir }));
  } catch (error) {
    if (client) {
      await capture(client, 'failure-state').catch(() => {});
      fs.writeFileSync(path.join(outputDir, 'failure-state.json'), JSON.stringify({ errors, body: await client.evaluate('document.body.innerText') }, null, 2));
    }
    throw error;
  } finally {
    if (client) client.close();
    await fixture.stopElectron(child);
    await fixture.cleanupPortableDir(isolated.portableDir);
  }
}

main().catch((error) => {
  fs.writeFileSync(path.join(outputDir, 'failure.json'), JSON.stringify({ error: String(error.stack || error), snapshots }, null, 2));
  console.error(`SMOKE FAIL: ${error.message}`);
  process.exit(1);
});
