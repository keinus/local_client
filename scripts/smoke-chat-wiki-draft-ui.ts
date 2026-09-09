/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { createHarness, waitFor, click, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');
const { fixture, answer } = require('./fixtures/chat-usability');

const modalSnapshot = `(() => {
  const rect = selector => {const e=document.querySelector(selector);const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};};
  return {card:rect('.chat-wiki-draft-card'),body:rect('.chat-wiki-draft-body'),footer:rect('.chat-wiki-draft-actions'),save:rect('[data-chat-wiki-draft-save]'),
    focus:document.activeElement.id || document.activeElement.textContent,overflow:document.documentElement.scrollWidth>innerWidth+1};
})()`;

async function checkDeferredLifecycle(client) {
  // Exercise the same dialog factory with deferred ports in the real browser DOM.
  const bundle = esbuild.buildSync({absWorkingDir:path.resolve(__dirname,'..','..'),entryPoints:['renderer/features/chat/wiki-draft-modal.ts'],bundle:true,platform:'browser',format:'cjs',write:false,logLevel:'silent'}).outputFiles[0].text;
  await client.evaluate(`(() => {
    const module={exports:{}};
    ${bundle}
    const draft={title:'지연 저장',path:'wiki/chat/deferred.md',bodyMarkdown:'# 검토 본문',summary:'요약',tags:['chat-filing'],managementMode:'hybrid',sources:[{key:'raw:one',path:'raw/one.md',title:'원본',kind:'raw',sourceRevision:7,sourceHash:'source-hash',citationId:'D1',wikiPath:'wiki/one.md'}]};
    const state={view:'workspace',threadId:'lifecycle'};
    const test={state,draft,hold:true,loads:[],saves:[],saved:[],notices:[]};
    test.modal=module.exports.createChatWikiDraftModal({state,
      buildDraft:message=>test.hold?new Promise(resolve=>test.loads.push(resolve)):Promise.resolve({...draft,title:message.id}),
      createWikiDoc:payload=>new Promise((resolve,reject)=>test.saves.push({payload,resolve,reject})),
      onWikiDraftSaved:result=>test.saved.push(result),wikiTypeFromPath:()=> 'chat',showNotice:(...args)=>test.notices.push(args)});
    window.__deferredWiki=test;
    void test.modal.show({id:'old-load'});
    return true;
  })()`);
  await key(client,'Escape');
  await client.evaluate("window.__deferredWiki.loads.shift()(window.__deferredWiki.draft);true;");
  await sleep(100);
  assert(await client.evaluate("!document.getElementById('chatWikiDraftModal')"),'Closed loading dialog reopened after lookup');
  await client.evaluate("window.__deferredWiki.hold=false;void window.__deferredWiki.modal.show({id:'delayed-save'});true;");
  await waitFor(client,"document.getElementById('chatWikiDraftBody')");
  await click(client,'[data-chat-wiki-draft-save]');
  assert(await client.evaluate("document.querySelector('[data-chat-wiki-draft-save]').disabled"), 'Pending save must disable the button');
  // Deliberately reach the handler to verify its guard as well as the disabled UI.
  await client.evaluate("document.querySelector('[data-chat-wiki-draft-save]').dispatchEvent(new MouseEvent('click', { bubbles: true })); true;");
  assert(await client.evaluate("window.__deferredWiki.saves.length===1"),'Duplicate save escaped the guard');
  const payload=await client.evaluate('window.__deferredWiki.saves[0].payload');
  assert(payload.sourceLinks[0].sourceRevision===7 && payload.sourceLinks[0].sourceHash==='source-hash' && payload.citationSources[0].citationId==='D1','Selected source metadata changed');
  await client.evaluate("window.__deferredWiki.saves[0].resolve({status:'split_required'});true;");
  await waitFor(client,"!document.getElementById('chatWikiDraftError').hidden");
  assert(await client.evaluate("document.getElementById('chatWikiDraftBody').value==='# 검토 본문' && document.getElementById('chatWikiDraftError').textContent.includes('나누어')"),'Split-required response lost content or visible guidance');
  await click(client,'[data-chat-wiki-draft-save]');
  await key(client,'Escape');
  await client.evaluate("void window.__deferredWiki.modal.show({id:'delayed-save'});true;");
  await waitFor(client,"document.getElementById('chatWikiDraftBody')");
  assert(await client.evaluate("document.querySelector('[data-chat-wiki-draft-save]').disabled"),'Reopening allowed a duplicate in-flight save');
  await key(client,'Escape');
  await client.evaluate("void window.__deferredWiki.modal.show({id:'new-answer'});true;");
  await waitFor(client,"document.getElementById('chatWikiDraftTitle')?.value==='new-answer'");
  await client.evaluate("window.__deferredWiki.saves[1].resolve({path:'wiki/chat/deferred.md'});true;");
  await sleep(100);
  assert(await client.evaluate("document.getElementById('chatWikiDraftTitle')?.value==='new-answer' && window.__deferredWiki.saved.length===0"),'Old save closed or navigated away from the new dialog');
  await client.evaluate("window.__deferredWiki.state.view='knowledge';document.body.dataset.activeView='knowledge';true;");
  await waitFor(client,"!document.getElementById('chatWikiDraftModal')");
  await client.evaluate("document.body.dataset.activeView='workspace';delete window.__deferredWiki;true;");
}

async function main() {
  const h = await createHarness('chat-wiki-draft', { inspectMain: true });
  const { client } = h;
  const checks = [];
  const measurements = [];
  const sourcePath = 'wiki/research/usability-source.md';
  const savedPath = 'wiki/chat/usability-reviewed.md';
  const edited = '# 검토한 답변\n\n**수정한 문장**과 [안전한 링크](https://example.com).\n\n- 다음 행동\n- 확인할 사항\n\n' + answer;
  async function open() {
    await click(client, '[data-chat-save-wiki]');
    await waitFor(client, "document.getElementById('chatWikiDraftBody') && !document.querySelector('[data-chat-wiki-draft-save]').disabled");
  }
  try {
    await client.evaluate(`window.appApi.wikiCreateDoc(${JSON.stringify({ layer: 'wiki', path: sourcePath, title: '검증 근거 문서', bodyMarkdown: '# 검증 근거\n\n연결할 출처입니다.', managementMode: 'human_curated' })})`);
    const seeded = JSON.parse(JSON.stringify(fixture));
    seeded.messages[1].content += '\n\n참고한 근거입니다. [D1]';
    seeded.messages[1].rag_trace = { included_hits: [{ citation_id: 'D1', title: '검증 근거 문서', source_uri: 'wiki:research/usability-source.md', wiki_path: sourcePath }] };
    await h.seed(seeded);
    await waitFor(client, "document.querySelector('[data-chat-save-wiki]')");
    for (const theme of ['dark', 'light']) {
      await viewport(client,1440,900);
      await click(client, '[data-theme-choice="' + theme + '"]');
      assert(await client.evaluate('document.documentElement.dataset.theme') === theme, 'Wiki draft theme did not change');
      for (const [width,height] of [[1440,900],[1280,720],[1920,1080],[390,844]]) {
        await viewport(client,width,height);
        await open();
        const result = await client.evaluate(modalSnapshot);
        measurements.push({theme,width,height,...result});
        assert(result.card.y>=0 && result.card.bottom<=height+1 && result.save.bottom<=result.card.bottom && result.save.right<=width && !result.overflow,'Modal layout: '+JSON.stringify(result));
        assert(result.focus==='chatWikiDraftHeading','Initial focus is not the heading');
        assert(await client.evaluate("document.querySelector('#chatWikiDraftPreview h2') && document.getElementById('chatWikiDraftEditor').hidden"),'Rendered preview is not the default');
        await h.capture('wiki-preview-'+theme+'-'+width);
        await client.evaluate("document.querySelector('[data-chat-wiki-draft-save]').focus();true;");
        await key(client,'Tab');
        assert(await client.evaluate("document.activeElement===document.querySelector('[data-chat-wiki-draft-close]')"),'Tab escaped the modal');
        await key(client,'Tab',8);
        assert(await client.evaluate("document.activeElement===document.querySelector('[data-chat-wiki-draft-save]')"),'Shift+Tab escaped the modal');
        await key(client,'Escape');
        assert(await client.evaluate("!document.getElementById('chatWikiDraftModal') && document.activeElement.matches('[data-chat-save-wiki]') && !document.getElementById('view-workspace').inert"),'Close did not restore focus/inert state');
      }
    }
    checks.push('Two themes × four viewports: visible footer, preview, focus entry, Tab cycle and Escape restoration');
    for (const [width,height] of [[1440,900],[1280,720]]) {
      await viewport(client,width,height);
      for (const factor of [1.25,1.5]) {
        await h.zoom(factor);
        await open();
        const result = await client.evaluate(modalSnapshot);
        const viewportSize = await client.evaluate('({width:innerWidth,height:innerHeight,ratio:devicePixelRatio})');
        assert(result.save.bottom<=viewportSize.height && result.save.right<=viewportSize.width && result.body.height>60 && !result.overflow,'Zoomed modal layout: '+JSON.stringify({factor,result,viewportSize}));
        measurements.push({zoom:factor,width,height,viewportSize,...result});
        await h.capture('wiki-zoom-'+width+'-'+factor);
        await key(client,'Escape');
      }
    }
    await h.zoom(1);
    checks.push('Real Electron zoom at 125% and 150%: visible footer and scrollable fields at 1440×900 and 1280×720');
    await viewport(client,1280,720);
    await open();
    const sourceCount = await client.evaluate("document.querySelectorAll('[data-chat-wiki-source]').length");
    assert(sourceCount===1,'Expected a real linked Wiki source');
    await click(client,'[data-chat-wiki-mode="markdown"]');
    await input(client,'#chatWikiDraftBody',edited);
    await click(client,'[data-chat-wiki-mode="preview"]');
    assert(await client.evaluate("document.getElementById('chatWikiDraftPreview').textContent.includes('수정한 문장')"),'Preview lost edited Markdown');
    await click(client,'[data-chat-wiki-source]');
    await input(client,'#chatWikiDraftTitle','');
    await click(client,'[data-chat-wiki-draft-save]');
    assert(await client.evaluate("!document.getElementById('chatWikiDraftError').hidden && document.activeElement.id==='chatWikiDraftTitle'"),'Title validation was hidden or unfocused');
    await input(client,'#chatWikiDraftTitle','직접 검토한 답변');
    await input(client,'#chatWikiDraftPath','wiki/../invalid.md');
    await click(client,'[data-chat-wiki-draft-save]');
    await waitFor(client,"!document.getElementById('chatWikiDraftError').hidden && !document.querySelector('[data-chat-wiki-draft-save]').disabled");
    assert(await client.evaluate("document.getElementById('chatWikiDraftBody').value")===edited,'Backend failure lost edited body');
    assert(await client.evaluate("!document.querySelector('[data-chat-wiki-source]').checked"),'Backend failure lost source selection');
    await h.capture('wiki-save-error');
    await input(client,'#chatWikiDraftPath',savedPath);
    await input(client,'#chatWikiDraftSummary','실제 저장 검증');
    await client.evaluate("document.getElementById('chatWikiDraftManagement').value='human_curated';document.getElementById('chatWikiDraftManagement').dispatchEvent(new Event('input',{bubbles:true}));true;");
    await click(client,'[data-chat-wiki-mode="markdown"]');
    await h.capture('wiki-markdown-edit');
    await click(client,'[data-chat-wiki-mode="preview"]');
    await click(client,'[data-chat-wiki-draft-save]');
    await waitFor(client,"!document.getElementById('chatWikiDraftModal') && document.body.dataset.activeView==='knowledge'",30000);
    const saved = await client.evaluate(`window.appApi.wikiGetDoc({path:${JSON.stringify(savedPath)}})`);
    assert(saved && saved.title==='직접 검토한 답변','Real Wiki save did not preserve title');
    assert(String(saved.body_markdown || saved.bodyMarkdown || '').includes('수정한 문장'),'Real Wiki save did not preserve edited body');
    assert((saved.management_mode || saved.managementMode)==='human_curated','Real Wiki save lost management mode');
    measurements.push({saved:{path:saved.path,title:saved.title,managementMode:saved.management_mode||saved.managementMode,sourceLinks:saved.source_links||[],metadata:saved.metadata_json}});
    await h.capture('wiki-saved-reader');
    checks.push('Real isolated Wiki source, Markdown/preview sync, field validation, failed-save retention, retry and persisted document');
    await click(client,'[data-view="workspace"]');
    await h.seed(seeded);
    for (let count=0;count<10;count++) {
      await open();
      await key(client,'Escape');
    }
    assert(await client.evaluate("document.querySelectorAll('#chatWikiDraftModal').length===0 && !Array.from(document.body.children).some(node=>node.inert)"),'Repeated open/close left modal or inert nodes');
    await checkDeferredLifecycle(client);
    const errors=await client.evaluate('window.__usabilityErrors');
    assert(!errors.length,'Renderer errors: '+JSON.stringify(errors));
    checks.push('Ten further open/close cycles leave no dialog, inert background or renderer errors');
    checks.push('Deferred dialog ports: stale lookup/save, duplicate save, selected source metadata, split-required retention and navigation cleanup');
    fs.writeFileSync(path.join(h.outputDir,'wiki-usability-measurements.json'),JSON.stringify({checks,measurements},null,2));
    console.log(JSON.stringify({ok:true,checks,outputDir:h.outputDir}));
  } catch(error) {
    await h.capture('wiki-usability-failure');
    fs.writeFileSync(path.join(h.outputDir,'wiki-usability-partial.json'),JSON.stringify({checks,measurements,error:error.message},null,2));
    throw error;
  } finally { await h.close(); }
}

main().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
