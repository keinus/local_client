/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, waitFor, click, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');
const { fixture, code, longDraft } = require('./fixtures/chat-usability');

const snapshotExpression = `(() => {
  const rect = selector => {const e=document.querySelector(selector);const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom};};
  const prompt=document.getElementById('chatPrompt');
  return {thread:window.__chatSmokeRender.snapshot(),text:prompt.value,selection:[prompt.selectionStart,prompt.selectionEnd,prompt.selectionDirection],inputScroll:prompt.scrollTop,
    conversationScroll:document.getElementById('chatMessages').scrollTop,prompt:rect('#chatPrompt'),composer:rect('.chat-composer-area'),answer:rect('#workspaceConversationPanel'),send:rect('#sendChatBtn'),
    prose:rect('.message.assistant .message-body > p'),attachments:rect('#chatAttachmentPreview'),
    inset:parseFloat(getComputedStyle(document.getElementById('view-workspace')).getPropertyValue('--conversation-inset')),
    bodyOverflow:document.documentElement.scrollWidth>innerWidth+1};
})()`;

async function main() {
  const h = await createHarness('chat-usability');
  const { client } = h;
  async function ensureHistoryOpen() {
    if (await client.evaluate("document.getElementById('workspaceConversationRail').inert")) {
      await click(client, '#openConversationRailBtn');
    }
  }
  const measurements = [];
  const checks = [];
  try {
    assert(longDraft.length === 327 && longDraft.split('\n').length === 16, 'baseline draft fixture changed');
    await h.seed(fixture);
    await viewport(client, 390, 844);
    await waitFor(client, "document.querySelector('#sideNav').inert");
    await click(client, '#openNavBtn');
    await key(client, 'Tab');
    assert(await client.evaluate("document.querySelector('.main-panel').inert && document.activeElement.closest('#sideNav')!==null"), 'Tab escaped the open primary navigation');
    await key(client, 'Escape');
    await waitFor(client, "document.activeElement.id==='openNavBtn' && !document.querySelector('.main-panel').inert");
    await key(client, 'Tab', 8);
    assert(await client.evaluate("!document.activeElement.closest('#sideNav')"), 'Shift+Tab reached hidden navigation');
    await viewport(client, 1440, 900);
    await waitFor(client, "!document.querySelector('#sideNav').inert");
    await click(client, '#toggleWorkspaceChatControlsBtn');
    await click(client, '.chat-advanced-settings summary');
    assert(await client.evaluate(`(() => {
      const switches=['sessionStream','sessionRagEnabled'].map(id=>document.getElementById(id));
      return switches.every(el=>el.getAttribute('role')==='switch')
        && switches[0].offsetWidth===switches[1].offsetWidth;
    })()`), 'Chat switches must share size and semantics');
    const streaming = await client.evaluate("document.querySelector('#sessionStream').checked");
    await click(client, '#sessionStream');
    assert(await client.evaluate("document.querySelector('#sessionStream').checked") !== streaming, 'Stream switch did not toggle');
    await click(client, '#sessionStream');
    await key(client, 'Escape');
    checks.push('Primary navigation isolates focus at 390px and releases it on resize; chat switches share semantics and sizing');
    for (const theme of ['dark', 'light']) {
      await click(client, '[data-theme-choice="' + theme + '"]');
      for (const [width, height] of [
        [1280, 720], [1440, 900], [1920, 1080], [2560, 1080], [3440, 1080]
      ]) {
        await viewport(client, width, height);
        await client.evaluate("document.getElementById('chatMessages').scrollTop=0;true;");
        await waitFor(client,"document.getElementById('chatMessages').scrollTop<=1 && document.querySelector('.message.user').getBoundingClientRect().height<=80",5000);
        const result = await client.evaluate(snapshotExpression);
        measurements.push({ theme, width, height, ...result });
        const expectedWidth = Math.min(760, result.answer.width - 2 * result.inset);
        assert(Math.abs(result.prose.x-result.composer.x) <= 1 && Math.abs(result.composer.x-result.answer.x-(result.answer.width-expectedWidth)/2) <= 1, 'Reading/composer axis mismatch: ' + JSON.stringify(result));
        assert(Math.abs(result.composer.width - expectedWidth) <= 1
          && result.prose.width >= expectedWidth - 40 && result.prose.width <= expectedWidth && !result.bodyOverflow,
        `Reading/composer width at ${width}px: ${result.prose.width}/${result.composer.width}, expected ${expectedWidth}px without overflow`);
        const typography = await client.evaluate(`(() => {
          const prose = getComputedStyle(document.querySelector('.message.assistant .message-body > p'));
          return {
            size: prose.fontSize, line: prose.lineHeight, box: document.querySelector('.composer-shell').offsetHeight,
            userHeight: document.querySelector('.message.user').getBoundingClientRect().height
          };
        })()`);
        assert(typography.size === '15px' && typography.line === '24px' && typography.box === 98 && typography.userHeight <= 80, 'Typography/short question: ' + JSON.stringify(typography));
        await h.capture('reading-' + theme + '-' + width);
      }
      const palette = await client.evaluate(`(() => {
        const pre=document.querySelector('.markdown-pre');
        const bg=getComputedStyle(pre).backgroundColor;
        const lum=value=>value.match(/[0-9.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
        return ['keyword','string','comment','number','type'].map(name=>{const e=pre.querySelector('.hljs-'+name);if(!e)return null;const color=getComputedStyle(e).color;return {name,color,contrast:(Math.max(lum(color),lum(bg))+.05)/(Math.min(lum(color),lum(bg))+.05)};}).filter(Boolean);
      })()`);
      assert(new Set(palette.map((row) => row.color)).size >= 3 && palette.every((row) => row.contrast >= 4.5), 'Code palette: ' + JSON.stringify(palette));
      measurements.push({ theme, palette });
    }
    checks.push('Both themes: 15px/24px body and prose/composer aligned to the central grid, compact question, syntax contrast');
    await click(client, '[data-theme-choice="dark"]');
    await viewport(client,1440,900);
    await client.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copiedCode=text;}}});true;");
    const codeRoot = '.message.assistant .markdown-code-shell';
    await click(client, codeRoot + ' .markdown-copy-btn');
    assert(await client.evaluate('window.__copiedCode') === code, 'Code copy changed the original');
    await click(client, codeRoot + ' [aria-pressed]:first-of-type');
    assert(await client.evaluate("document.querySelector('.markdown-code-shell').classList.contains('is-wrapped')"), 'Wrap did not activate');
    await click(client, codeRoot + ' [aria-pressed]:nth-of-type(2)');
    assert(await client.evaluate(`(() => {
      const code = document.querySelector('.markdown-code-shell.is-wide');
      const prose = document.querySelector('.message.assistant .message-body > p');
      return code?.offsetWidth > prose.offsetWidth && prose.offsetWidth === 760;
    })()`), 'Wide code must expand independently of the reading column');
    await viewport(client,900,900);
    assert(await client.evaluate("document.querySelector('.markdown-code-shell').classList.contains('is-wrapped')"), 'Code state lost on layout tier change');
    assert(await client.evaluate("!document.querySelectorAll('.markdown-code-shell')[1].classList.contains('is-wrapped')"), 'Code state leaked to another block');
    const liveMessage = {id:'live-code-followup',role:'assistant',streaming:true,content:'결과 생성 중',created_at:'2026-09-08T01:02:00Z'};
    await h.seed({...fixture,messages:[...fixture.messages,liveMessage]});
    assert(await client.evaluate("document.querySelector('.markdown-code-shell').classList.contains('is-wrapped')"),'Streaming a follow-up reset earlier code controls');
    await h.seed({...fixture,messages:[...fixture.messages,{...liveMessage,streaming:false,content:'- 중첩 코드\n\n    ```typescript\n    const nested = "'+'value_'.repeat(80)+'";\n    ```'}]});
    assert(await client.evaluate("document.querySelector('li .markdown-code-shell') && document.documentElement.scrollWidth<=innerWidth+1"),'Nested code escaped the reading column');
    await h.seed(fixture);
    await viewport(client,1440,900);
    await client.evaluate("document.querySelector('.markdown-code-shell').scrollIntoView({block:'start'});true;");
    await sleep(100);
    await h.capture('code-tools');
    checks.push('Code copy, wrapping and wide view retain raw content and independent block state');

    await viewport(client,1280,720);
    await input(client,'#chatPrompt',longDraft);
    const files = ['review-note.txt','sample.ts','notes.md','extra.txt'].map((name,index) => {
      const file=path.join(h.isolated.portableDir,name);fs.writeFileSync(file,'검증용 첨부 자료 '+index);return file;
    });
    const rejectedFile=path.join(h.isolated.portableDir,'unsupported.zip');
    fs.writeFileSync(rejectedFile,Buffer.from([0,1,2,0,3]));
    await h.attach([files[0],rejectedFile]);
    await waitFor(client,"window.__chatSmokeRender.snapshot().draft.attachments.length===1 && document.getElementById('chatSystemMessage').textContent.includes('unsupported.zip')");
    await h.attach(files.slice(1));
    await h.attach([files[0]]);
    await waitFor(client,"window.__chatSmokeRender.snapshot().draft.attachments.length===4 && !document.getElementById('chatSystemMessage').hidden");
    for (const [width,height,minimum] of [[1280,720,280],[390,844,240]]) {
      await viewport(client,width,height);
      const result=await client.evaluate(snapshotExpression);
      measurements.push({ combined:true,width,height,...result });
      assert(result.answer.height >= minimum && result.attachments.height <= 48 && result.send.bottom <= height && !result.bodyOverflow,'Combined writing layout: '+JSON.stringify(result));
      await h.capture('writing-attachments-'+width);
    }
    await viewport(client,1280,720);
    await client.evaluate("window.__scrollTrace=[];document.getElementById('chatMessages').addEventListener('scroll',()=>{const s=window.__chatSmokeRender.snapshot();window.__scrollTrace.push({thread:s.threadId,view:s.threadView,top:document.getElementById('chatMessages').scrollTop});});true;");
    await client.evaluate("(() => {const p=document.getElementById('chatPrompt');window.__samePrompt=p;p.setSelectionRange(7,19,'backward');p.scrollTop=50;p.dispatchEvent(new Event('select'));return true;})()");
    const before=await client.evaluate(snapshotExpression);
    await click(client,'#expandChatComposerBtn');
    assert(await client.evaluate("document.getElementById('chatPrompt')===window.__samePrompt && document.querySelector('.workspace-shell').dataset.composerExpanded==='true'"),'Expanded editor replaced textarea');
    const expanded=await client.evaluate(snapshotExpression);
    assert(expanded.prompt.height > before.prompt.height+150,'Expanded editor did not gain useful height');
    await h.capture('expanded-writing');
    await client.send('Input.insertText',{text:'추가한 문장'});
    await key(client,'z',2);
    assert(await client.evaluate("document.getElementById('chatPrompt').value")===longDraft,'Native Undo broke after expanding');
    await client.send('Input.imeSetComposition',{text:'한',selectionStart:1,selectionEnd:1});
    await key(client,'Enter');
    assert(await client.evaluate("document.getElementById('sendChatBtn').textContent==='보내기' && document.getElementById('chatPrompt').dataset.composing==='true'"),'IME Enter submitted the draft');
    await key(client,'Escape');
    assert(await client.evaluate("document.querySelector('.workspace-shell').dataset.composerExpanded==='true'"),'IME Escape collapsed the editor');
    await client.send('Input.insertText',{text:'한글'});
    await input(client,'#chatPrompt',longDraft);
    await key(client,'Escape');
    await client.evaluate("(() => {const p=document.getElementById('chatPrompt');p.setSelectionRange(7,19,'backward');p.scrollTop=50;p.dispatchEvent(new Event('select'));document.getElementById('chatMessages').scrollTop=120;return true;})()");
    await sleep(100);
    const saved=await client.evaluate(snapshotExpression);
    await ensureHistoryOpen();
    await click(client,'[data-thread-id="thread-usability-b"]');
    assert(await client.evaluate("document.getElementById('chatPrompt').value==='' && window.__chatSmokeRender.snapshot().draft.attachments.length===0 && document.getElementById('chatSystemMessage').hidden"),'Draft/notice leaked across threads');
    await input(client,'#chatPrompt','대화 B의 질문');
    await ensureHistoryOpen();
    await click(client,'[data-thread-id="thread-usability-a"]');
    const restored=await client.evaluate(snapshotExpression);
    assert(restored.text===saved.text && restored.thread.draft.attachments.length===4 && JSON.stringify(restored.selection)===JSON.stringify(saved.selection),'Thread draft restoration: '+JSON.stringify(restored));
    assert(Math.abs(restored.inputScroll-saved.inputScroll)<=2,'Input scroll not restored');
    assert(Math.abs(restored.conversationScroll-saved.conversationScroll)<=2,'Answer scroll not restored: '+JSON.stringify({saved:saved.thread.threadView,restored:restored.thread.threadView,trace:await client.evaluate('window.__scrollTrace')}));
    await click(client,'[data-workspace-chat-tab="sources"]');
    await click(client,'[data-workspace-chat-tab="conversation"]');
    assert(await client.evaluate("document.getElementById('chatPrompt').value")===longDraft,'Source tab lost draft');
    await click(client,'[data-view="knowledge"]');
    await click(client,'[data-view="workspace"]');
    const returned=await client.evaluate(snapshotExpression);
    assert(returned.text===saved.text && JSON.stringify(returned.selection)===JSON.stringify(saved.selection) && Math.abs(returned.inputScroll-saved.inputScroll)<=2,'Screen roundtrip lost draft selection or scroll: '+JSON.stringify(returned));
    await h.capture('restored-draft');
    checks.push('327-character draft, four attachments and notice fit compact view; expanded editor, native Undo, Chromium IME and thread/screen restoration');

    await click(client,'[data-view="knowledge"]');
    if (await client.evaluate("document.querySelector('[data-knowledge-open-context]').getAttribute('aria-expanded')==='false'")) await click(client,'[data-knowledge-open-context]');
    await input(client,'[data-knowledge-query-draft]','이 자료의 핵심을 설명해줘.');
    await click(client,'[data-knowledge-handoff="chat"]');
    await waitFor(client,"document.body.dataset.activeView==='workspace'");
    assert(await client.evaluate("document.getElementById('chatPrompt').value.includes('이 자료의 핵심을 설명해줘.') && window.__chatSmokeRender.snapshot().threadId!=='thread-usability-a'"),'Knowledge handoff overwrote the existing draft');
    await ensureHistoryOpen();
    await click(client,'[data-thread-id="thread-usability-a"]');
    assert(await client.evaluate("document.getElementById('chatPrompt').value")===longDraft,'Knowledge handoff lost previous draft: '+JSON.stringify(await client.evaluate('window.__chatSmokeRender.snapshot()')));
    await click(client,'#newConversationBtn');
    await ensureHistoryOpen();
    assert(await client.evaluate("document.querySelector('[data-thread-id=\"thread-usability-a\"]').textContent.includes('작성 중')"),'Draft-only navigation missing');
    await key(client,'Escape');
    await input(client,'#chatPrompt','전송할 질문');
    if (await client.evaluate("document.getElementById('sessionRagEnabled').checked")) await click(client,'#sessionRagEnabled');
    await click(client,'#sendChatBtn');
    await waitFor(client,"document.getElementById('sendChatBtn').textContent==='중지'");
    await input(client,'#chatPrompt','생성 중 작성하는 다음 질문');
    await click(client,'[data-view="knowledge"]');
    if (await client.evaluate("document.querySelector('[data-knowledge-open-context]').getAttribute('aria-expanded')==='false'")) await click(client,'[data-knowledge-open-context]');
    await input(client,'[data-knowledge-query-draft]','생성 중 보존할 검색 질문');
    await click(client,'[data-knowledge-handoff="chat"]');
    assert(await client.evaluate("document.body.dataset.activeView==='knowledge' && document.querySelector('[data-knowledge-query-draft]').value==='생성 중 보존할 검색 질문'"),'Rejected Knowledge handoff consumed the source question');
    await click(client,'[data-view="workspace"]');
    await h.capture('streaming-next-draft');
    for (let retry=0;!h.requests.length && retry<100;retry++) await sleep(80);
    assert(h.requests.length > 0, 'Mock provider did not receive the request');
    h.release();
    await waitFor(client,"document.getElementById('sendChatBtn').textContent==='보내기'",30000);
    assert(await client.evaluate("document.querySelector('#chatMessages').textContent.includes('검증용 응답입니다.')"), 'Codex response missing from conversation');
    assert(await client.evaluate("document.getElementById('chatPrompt').value") === '생성 중 작성하는 다음 질문','Completion overwrote next draft');
    h.responseMode('error');
    await click(client,'#sendChatBtn');
    await input(client,'#chatPrompt','오류 뒤에도 유지할 질문');
    await waitFor(client,"document.getElementById('sendChatBtn').textContent==='보내기'",30000);
    assert(await client.evaluate("document.getElementById('chatPrompt').value")==='오류 뒤에도 유지할 질문','Failure overwrote next draft');
    h.responseMode('hold');
    await click(client,'#sendChatBtn');
    await waitFor(client,"document.getElementById('sendChatBtn').textContent==='중지'");
    await input(client,'#chatPrompt','중지 뒤에도 유지할 질문');
    await click(client,'#sendChatBtn');
    await waitFor(client,"document.getElementById('sendChatBtn').textContent==='보내기'",30000);
    assert(await client.evaluate("document.getElementById('chatPrompt').value")==='중지 뒤에도 유지할 질문','Cancel overwrote next draft');
    checks.push('Real local mock provider: success, error and cancel preserve the next draft');
    await client.evaluate("window.__inputFrameTimes=[];document.getElementById('chatPrompt').addEventListener('input',()=>{const started=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>window.__inputFrameTimes.push(performance.now()-started)));});true;");
    await client.send('HeapProfiler.collectGarbage');
    const heapBefore = await client.send('Runtime.getHeapUsage');
    for (const length of [8192,131072]) {
      await input(client,'#chatPrompt','q'.repeat(length));
      assert(await client.evaluate("document.getElementById('chatPrompt').value.length")===length,'Large input was truncated');
      assert(await client.evaluate("document.getElementById('chatPrompt').getBoundingClientRect().height<=240 && document.getElementById('sendChatBtn').getBoundingClientRect().bottom<=innerHeight"),'Large input escaped its height budget');
    }
    const heapPeak = await client.send('Runtime.getHeapUsage');
    await input(client,'#chatPrompt','검증을 마쳤습니다.');
    await client.send('HeapProfiler.collectGarbage');
    measurements.push({largeInput:{frameTimes:await client.evaluate('window.__inputFrameTimes'),heapBefore,heapPeak,heapAfter:await client.send('Runtime.getHeapUsage')}});
    checks.push('Actual 8KiB/128KiB input with per-thread attachments retained: no text loss or layout overflow; frame timing and heap recorded');
    await ensureHistoryOpen();
    await click(client,'[data-thread-id="thread-usability-a"]');
    await waitFor(client,"document.body.dataset.activeView==='workspace' && window.__chatSmokeRender.snapshot().threadId==='thread-usability-a' && window.__chatSmokeRender.snapshot().draft.attachments.length===4");
    await click(client,'#chatAttachmentPreview [data-chat-attachments-toggle]');
    await waitFor(client,"!document.getElementById('chatAttachmentPanel').hidden && document.querySelectorAll('#chatAttachmentPanel [data-chat-attachment-remove]').length===4");
    for (let index=0;index<4;index++) await click(client,'#chatAttachmentPanel [data-chat-attachment-remove]');
    assert(await client.evaluate("window.__chatSmokeRender.snapshot().draft.attachments.length===0 && !document.getElementById('sessionRagEnabled').hidden && !document.getElementById('sessionRagEnabled').checked && document.activeElement.id==='attachChatImageBtn'"),'Removing the last attachment did not restore policy/focus');
    await click(client,'#newConversationBtn');
    await input(client,'#chatPrompt','앞 내용 / 뒤 내용');
    await client.evaluate("document.getElementById('chatPrompt').setSelectionRange(5,5);document.getElementById('chatPrompt').dispatchEvent(new Event('select'));true;");
    await click(client,'.chat-empty-suggestions summary');
    await click(client,'[data-prompt-suggestion]');
    assert(await client.evaluate("document.getElementById('chatPrompt').value.startsWith('앞 내용 ') && document.getElementById('chatPrompt').value.endsWith('/ 뒤 내용')"),'Suggested question overwrote existing text');
    checks.push('Full attachment panel removal restores policy and focus; suggested questions insert at the draft selection');
    const errors=await client.evaluate('window.__usabilityErrors');
    assert(!errors.length,'Renderer errors: '+JSON.stringify(errors));
    fs.writeFileSync(path.join(h.outputDir,'usability-measurements.json'),JSON.stringify({checks,measurements},null,2));
    console.log(JSON.stringify({ok:true,checks,outputDir:h.outputDir}));
  } catch(error) {
    await h.capture('usability-failure');
    fs.writeFileSync(path.join(h.outputDir,'usability-partial.json'),JSON.stringify({checks,measurements,error:error.message},null,2));
    throw error;
  } finally { await h.close(); }
}

main().catch(error=>{console.error('SMOKE FAIL:',error.stack||error);process.exitCode=1;});
