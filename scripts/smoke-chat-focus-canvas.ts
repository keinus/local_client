/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { assert, sleep, findFreePort, createIsolatedElectronEnv, waitForDebugger, pickPageTarget, CdpClient } = require('./cdp-smoke-utils');
const { key, viewport } = require('./chat-usability-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');
const outputDir = process.env.CHAT_CANVAS_QA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'chat-focus-canvas-qa-'));
const keepOpen = process.argv.includes('--keep-open');
const fixture = {
  threadId: 'chat-focus-canvas-qa',
  messages: [
    { role: 'user', content: '지난 분기 고객 인터뷰에서 반복된 문제와 다음 행동을 정리해줘.', created_at: '2026-09-03T05:10:00Z' },
    {
      id: 'canvas-answer', role: 'assistant', created_at: '2026-09-03T05:11:00Z',
      content: [
        '## 핵심 요약', '',
        '반복적으로 언급된 문제는 검색 결과의 신뢰도, 반복 정리 작업, 팀 내 근거 공유입니다. [D1]', '',
        '## 우선순위와 다음 행동', '',
        '1. **검색 결과의 신뢰도**\n\n   답변마다 출처와 최신성을 함께 표시해, 사용자가 근거를 바로 확인할 수 있게 합니다. [D1]', '',
        '2. **반복 정리 작업**\n\n   자주 쓰는 정리 형식을 저장하고 다시 사용할 수 있게 합니다. [D2]', '',
        '3. **팀 내 근거 공유**\n\n   문서 링크와 요약을 함께 내보내 공유 맥락을 유지합니다. [D3]'
      ].join('\n'),
      rag_trace: { included_hits: [
        { citation_id: 'D1', title: '고객 인터뷰 종합 노트', source_uri: 'wiki:research/customer-interviews.md' },
        { citation_id: 'D2', title: '반복 업무 관찰 기록', source_uri: 'wiki:research/workflow.md', packed_excerpt: '## 관찰 기록\n\n반복 작업을 줄이는 방법' },
        { citation_id: 'D3', title: '팀 협업 인터뷰', source_uri: 'wiki:research/collaboration.md' },
        { citation_id: 'D4', title: '인용하지 않은 검색 결과', source_uri: 'wiki:unused.md' }
      ] }
    }
  ]
};

async function waitFor(client, expression, message = expression, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { if (await client.evaluate(expression)) return; } catch { /* renderer may be reloading */ }
    await sleep(100);
  }
  throw new Error(`Timeout: ${message}`);
}

async function click(client, selector) {
  await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'nearest',inline:'nearest'});true;`);
  await sleep(80);
  const box = await client.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? {x:r.x+r.width/2,y:r.y+r.height/2} : null; })()`);
  assert(box, `missing control: ${selector}`);
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 });
  await sleep(120);
}

async function screenshot(client, name) {
  const result = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const file = path.join(outputDir, name + '.png');
  fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
  return file;
}

async function seed(client, input = fixture) {
  await client.evaluate(`window.__chatSmokeRender.renderConversation(${JSON.stringify(input)}); true;`);
  await waitFor(client, `document.querySelectorAll('#chatMessages article.message').length === ${input.messages.length}`);
  if (input.messages.length) {
    try { await waitFor(client, "document.querySelector('[data-chat-source-strip]')"); }
    catch (error) {
      const debug = await client.evaluate("({errors:window.__canvasErrors,snapshot:window.__chatSmokeRender.snapshot(),html:document.getElementById('chatMessages').innerHTML.slice(-1500)})");
      throw new Error(`${error.message}: ${JSON.stringify(debug)}`);
    }
  }
  await sleep(250);
  await client.evaluate("document.getElementById('chatMessages').scrollTop=0; true;");
}

async function captureComparison(client) {
  const reference = process.env.CHAT_CANVAS_REFERENCE;
  if (!reference) return;
  const toUrl = (file) => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
  const source = toUrl(reference);
  const implementation = toUrl(path.join(outputDir, 'conversation-1586.png'));
  const board = `<!doctype html><html><body style="margin:0;background:#111416;display:flex"><img style="width:50%;height:auto;align-self:flex-start" src="${source}"><img style="width:50%;height:auto;align-self:flex-start" src="${implementation}"></body></html>`;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 752, deviceScaleFactor: 1, mobile: false });
  await client.evaluate(`document.open();document.write(${JSON.stringify(board)});document.close();true;`);
  await waitFor(client, "document.images.length===2 && Array.from(document.images).every(image=>image.complete)");
  await screenshot(client, 'comparison-full');
  const detail = `<html><body style="margin:0;display:flex;background:#111416">${[source,implementation].map(url=>`<div style="width:1200px;height:290px;overflow:hidden;flex:none"><img style="width:1586px;max-width:none;transform:translate(-224px,-120px)" src="${url}"></div>`).join('')}</body></html>`;
  await client.send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 290, deviceScaleFactor: 1, mobile: false });
  await client.evaluate(`document.open();document.write(${JSON.stringify(detail)});document.close();true;`);
  await waitFor(client, "document.images.length===2 && Array.from(document.images).every(image=>image.complete)");
  await screenshot(client, 'comparison-detail');
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.send('Page.reload');
  await waitFor(client, 'window.__chatSmokeRender');
  await seed(client);
}

async function main() {
  fs.mkdirSync(outputDir, { recursive: true });
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('chat-canvas-smoke-');
  const child = spawn(require('electron'), [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: rootDir, env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }, windowsHide: true, stdio: 'ignore'
  });
  let client;
  const checks = [];
  try {
    await waitForDebugger(port, 45000);
    const target = await pickPageTarget(port, 45000);
    client = new CdpClient(target.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('private-archive:chat-smoke-render-hook','1');
      window.__canvasErrors=[];
      addEventListener('error',e=>window.__canvasErrors.push(String(e.message)));
      addEventListener('unhandledrejection',e=>window.__canvasErrors.push(String(e.reason)));
      const error=console.error; console.error=(...args)=>{window.__canvasErrors.push(args.join(' ')); error.apply(console,args);};
    ` });
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.send('Page.reload');
    await waitFor(client, "window.__chatSmokeRender && document.querySelector('[data-view=workspace]')");
    await click(client, '[data-view="workspace"]');
    await sleep(1500);
    await seed(client);
    const identity = await client.evaluate("({title:document.title,url:location.href})");
    assert(identity.title === '개인 기록' && identity.url.includes('index.html'), 'wrong page');
    checks.push('Electron page identity and nonblank renderer');
    const shell = await client.evaluate(`(async () => {
      await document.fonts.ready;
      const nav = document.getElementById('sideNav').getBoundingClientRect();
      const menu = [...document.querySelectorAll('#menu button')].map(button => button.getBoundingClientRect());
      const rail = document.querySelector('.workspace-sources-drawer').getBoundingClientRect();
      return {
        title: document.querySelector('#workspaceSourcesHeading').textContent,
        theme: document.documentElement.dataset.theme,
        font: Array.from(document.fonts).some(face => face.family.includes('Pretendard') && face.status === 'loaded'),
        topBar: nav.height === 48 && nav.width === innerWidth && menu.length === 4 &&
          menu.every((box, i) => box.height >= 40 && (!i || box.left >= menu[i - 1].right)),
        sources: rail.top === nav.bottom && rail.right === innerWidth && rail.width >= 345
      };
    })()`);
    assert(shell.theme === 'light' && shell.font && shell.topBar && shell.sources && shell.title === '답변 근거',
      'Desktop shell or source alignment changed: ' + JSON.stringify(shell));
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    await waitFor(client, "document.getElementById('workspaceSourcesPanel').hidden", 'automatic panel closed on resize');
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor(client, "!document.getElementById('workspaceSourcesPanel').hidden", 'automatic panel redocked');
    await waitFor(client, "document.querySelectorAll('#chatMessages [data-rag-citation-id=D1][aria-current=true]').length === 2", 'both occurrences of the active reference');
    await click(client, '[data-source-pick="D2"]');
    await waitFor(client, "document.querySelector('#chatMessages [data-rag-citation-id=D2][aria-current=true]') && !document.querySelector('#chatMessages [data-rag-citation-id=D1][aria-current]')", 'inline reference follows panel selection');
    await waitFor(client, "document.querySelector('.source-excerpt h2')?.textContent.includes('관찰 기록')", 'saved Markdown excerpt');
    assert(await client.evaluate("document.querySelector('[data-source-pick=D2]').getAttribute('aria-pressed')==='true' && document.querySelector('[data-source-wiki]') && !document.getElementById('chatCitationModal')"), 'source selection opened a modal or lost its Wiki action');
    const underlyingScroll = await client.evaluate("document.getElementById('chatMessages').scrollTop");
    await click(client, '[data-source-detail]');
    await waitFor(client, "!!document.querySelector('dialog#chatCitationModal:modal .markdown-anchor')", 'source dialog with a keyboard-accessible heading');
    assert(await client.evaluate("document.activeElement.matches('[data-chat-citation-close]')"), 'source dialog did not focus Close');
    await key(client, 'Tab');
    await waitFor(client, "document.activeElement.matches('.markdown-anchor:focus-visible') && getComputedStyle(document.activeElement).opacity === '1' && document.activeElement.getAttribute('aria-label').includes('관찰 기록')", 'heading link needs a visible focus ring and a title');
    await key(client, 'Tab');
    await key(client, 'Tab');
    assert(await client.evaluate("document.activeElement.matches('[data-chat-citation-open-doc]')"), 'Tab escaped the source dialog');
    await key(client, 'Tab', 8);
    assert(await client.evaluate("document.activeElement.matches('.chat-citation-details summary')"), 'Shift+Tab escaped the source dialog');
    await key(client, 'Escape');
    await waitFor(client, "!document.getElementById('chatCitationModal') && document.activeElement.matches('[data-source-detail]')", 'closing sources did not restore focus');
    assert(await client.evaluate("document.getElementById('chatMessages').scrollTop") === underlyingScroll, 'opening a citation dialog must preserve the underlying reading position');
    checks.push('Source dialog cycles focus in both directions and reveals heading links');
    const secondAnswer = { ...fixture.messages[1], id: 'second-answer', rag_trace: fixture.messages[1].rag_trace };
    await seed(client, { ...fixture, messages: [...fixture.messages, secondAnswer] });
    await click(client, '[data-group="0"][data-source-pick="D2"]');
    await waitFor(client, "Array.from(document.querySelectorAll('#chatMessages [data-rag-citation-id=D2]')).map(el => el.getAttribute('aria-current')).join(',') === 'true,'", 'D2 must be scoped to its answer');
    await click(client, '[data-workspace-close-sources]');
    await waitFor(client, "!document.querySelector('#chatMessages [data-rag-citation-id][aria-current]')", 'hidden panel cleared inline selection');
    await seed(client);
    assert(await client.evaluate("document.getElementById('workspaceSourcesPanel').hidden"), 'Rerender reopened a dismissed source panel');
    checks.push('Horizontal menu, local Pretendard, docked evidence, saved Markdown and per-thread dismissal');
    await screenshot(client, 'conversation-1440');
    const widthBefore = await client.evaluate("document.querySelector('.workspace-main-canvas').getBoundingClientRect().width");
    assert(widthBefore >= 1100, `main canvas too narrow: ${widthBefore}`);
    assert(await client.evaluate("Math.abs(document.getElementById('workspaceConversationRail').getBoundingClientRect().width-Math.max(248,Math.min(302,innerWidth*.183)))<1 && !document.getElementById('workspaceConversationRail').inert"), 'Desktop history was not docked');
    assert(await client.evaluate("!document.querySelector('#newThreadBtn').getClientRects().length && !document.querySelector('#openConversationRailBtn').getClientRects().length && document.querySelector('#newConversationBtn').getClientRects().length && document.querySelector('#attachChatImageBtn').offsetWidth>=32"), 'duplicate history actions or small file attachment target');
    await click(client, '#toggleConversationRailBtn');
    assert(await client.evaluate("document.querySelector('#newThreadBtn').getBoundingClientRect().width > 0"), 'Collapsed history lost new chat action');
    assert(await client.evaluate("document.getElementById('workspaceConversationRail').inert"), 'Collapsed history is not inert');
    await click(client, '#openConversationRailBtn');
    assert(await client.evaluate("document.querySelector('.workspace-shell').dataset.railCollapsed==='false' && document.activeElement.id==='threadSearch'"), 'history not open/focused');
    assert(await client.evaluate("document.querySelector('.workspace-main-canvas').getBoundingClientRect().width") === widthBefore, 'history did not return to its docked size');
    await screenshot(client, 'history-open');
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert(await client.evaluate("document.querySelector('.workspace-shell').dataset.railCollapsed==='true' && document.activeElement.id==='openConversationRailBtn'"), 'history Escape/focus return failed');
    checks.push('Docked history has the requested width, can be collapsed, and returns keyboard focus');
    await click(client, '#workspaceSourcesTab');
    assert(await client.evaluate("!document.getElementById('workspaceSourcesPanel').hidden && !document.getElementById('workspaceConversationPanel').hidden && document.getElementById('workspaceSourcesCount').textContent==='3'"), 'source panel or used-only count failed');
    await viewport(client, 1299, 800);
    await waitFor(client, "document.querySelector('.workspace-chat-layout').inert && document.activeElement.matches('[data-workspace-close-sources]')", 'overlapping sources did not isolate chat');
    await key(client, 'Escape');
    await waitFor(client, "!document.querySelector('.workspace-chat-layout').inert && document.activeElement.id==='workspaceSourcesTab'", 'closing source panel did not restore focus');
    await click(client, '#workspaceSourcesTab');
    await viewport(client, 1300, 800);
    await waitFor(client, "!document.querySelector('.workspace-chat-layout').inert && !document.querySelector('#workspaceSourcesPanel').hidden", 'docked sources kept conversation inert');
    await viewport(client, 1440, 900);
    await screenshot(client, 'sources-tab');
    await click(client, '[data-source-index="0"]');
    await waitFor(client, "document.querySelector('#workspaceSourcesPanel .chat-source-feedback:not([hidden])')", 'missing document feedback visible in sources tab');
    checks.push('Sources show only cited records; missing original has visible feedback');
    await click(client, '#workspaceConversationTab');
    const sourceExpanded = await client.evaluate("document.querySelector('[data-chat-source-toggle]').getAttribute('aria-expanded')");
    await click(client, '[data-chat-source-toggle]');
    const sourceExpandedAfter = await client.evaluate("document.querySelector('[data-chat-source-toggle]').getAttribute('aria-expanded')");
    assert(sourceExpandedAfter !== sourceExpanded, 'inline citations failed');
    if (sourceExpandedAfter === 'true') await click(client, '[data-chat-source-toggle]');
    await click(client, '[data-conversation-find-open="workspace"]');
    await waitFor(client, "document.activeElement?.matches('[data-conversation-find-input=workspace]')", 'conversation find input focused');
    await client.send('Input.insertText', { text: '신뢰도' });
    await waitFor(client, "!document.querySelector('[data-conversation-find-count=workspace]').textContent.includes('0/0')");
    await click(client, '[data-conversation-find-close="workspace"]');
    checks.push('Inline source expansion and conversation find');
    await client.evaluate("const preset=document.getElementById('workspacePresetSelect');preset.value=preset.options[1].value;preset.dispatchEvent(new Event('change',{bubbles:true}));true;");
    await click(client, '#toggleWorkspaceChatControlsBtn');
    assert(await client.evaluate("!document.getElementById('workspaceChatControlsPanel').hidden"), 'context settings lost');
    await click(client, '#toggleWorkspaceChatControlsBtn');
    await click(client, '#toggleWorkspaceChatControlsBtn');
    assert(await client.evaluate("!document.querySelector('.chat-advanced-settings').open"), 'technical settings must start collapsed');
    await click(client, '.chat-advanced-settings > summary');
    await click(client, '#closeChatSettingsBtn');
    await click(client, '#sessionRagEnabled');
    assert(await client.evaluate("!document.getElementById('sessionRagEnabled').checked && document.getElementById('chatSourceModeHint').textContent.includes('지식 검색 없이') && document.getElementById('chatRetrievalSettings').disabled"), 'conversation mode must disable irrelevant retrieval controls');
    await click(client, '#sessionRagEnabled');
    assert(await client.evaluate("document.getElementById('sessionRagEnabled').checked && !document.getElementById('chatRetrievalSettings').disabled"), 'knowledge mode must restore retrieval controls');
    checks.push('Knowledge toggle, advanced disclosure, range disable/restore and settings close');
    await client.evaluate("const p=document.getElementById('chatPrompt');p.value='긴 입력 테스트\\n'.repeat(100);p.dispatchEvent(new Event('input',{bubbles:true}));true;");
    await sleep(150);
    assert(await client.evaluate("document.getElementById('chatPrompt').clientHeight<=240 && document.getElementById('sendChatBtn').getBoundingClientRect().bottom<=innerHeight"), 'long draft hides send');
    await screenshot(client, 'long-draft');
    await client.evaluate("(() => {const prompt=document.getElementById('chatPrompt');prompt.value='';prompt.dispatchEvent(new Event('input',{bubbles:true}));return true;})()");
    checks.push('Long draft bounded; send button remains in view');
    for (const [width,height] of [[1586,992],[1180,900],[1024,900],[760,900],[390,844]]) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      await seed(client);
      const metrics = await client.evaluate(`(() => {
        const send=document.getElementById('sendChatBtn').getBoundingClientRect();
        const stage=document.getElementById('workspaceConversationPanel').getBoundingClientRect();
        return {overflow:document.documentElement.scrollWidth>innerWidth+1,sendVisible:send.right<=innerWidth && send.bottom<=innerHeight,bodyHeight:stage.height};
      })()`);
      assert(!metrics.overflow && metrics.sendVisible && metrics.bodyHeight>250, `responsive layout ${width}: ${JSON.stringify(metrics)}`);
      await screenshot(client, `conversation-${width}`);
      checks.push(`Responsive ${width}x${height}: controls visible, no page overflow`);
    }
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await click(client, '[data-theme-choice="light"]');
    await seed(client);
    const sendContrast = await client.evaluate(`(() => {
      const style = getComputedStyle(document.getElementById('sendChatBtn'));
      const luminance = (rgb) => rgb.match(/[\\d.]+/g).slice(0,3).map(Number).map(value => {
        const channel=value/255; return channel<=0.04045 ? channel/12.92 : ((channel+0.055)/1.055)**2.4;
      }).reduce((total,channel,index)=>total+channel*[0.2126,0.7152,0.0722][index],0);
      const a=luminance(style.color), b=luminance(style.backgroundColor);
      return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    })()`);
    assert(sendContrast >= 4.5, `light composer send contrast too low: ${sendContrast}`);
    checks.push('Light composer send text contrast meets 4.5:1');
    await screenshot(client, 'conversation-light');
    await click(client, '[data-theme-choice="dark"]');
    await click(client, '#newThreadBtn');
    await waitFor(client, "document.querySelector('.chat-empty-state') && document.getElementById('workspaceSourcesCount').textContent==='0'");
    assert(await client.evaluate("document.querySelector('.workspace-chat-tabs-row').hidden && !document.getElementById('workspaceChatControlsPanel').getClientRects().length"), 'empty screen should hide source tabs and settings');
    await screenshot(client, 'empty');
    checks.push('New conversation clears sources and renders empty state');
    await seed(client);
    const errors = await client.evaluate('window.__canvasErrors');
    assert(errors.length === 0, `renderer errors: ${JSON.stringify(errors)}`);
    checks.push('No renderer errors, unhandled rejections or error overlay');
    await captureComparison(client);
    console.log(JSON.stringify({ ok: true, outputDir, port, pid: child.pid, checks }, null, 2));
  } finally {
    if (client) client.close();
    if (!keepOpen) {
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGTERM');
    } else child.unref();
  }
}

main().catch((error) => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
