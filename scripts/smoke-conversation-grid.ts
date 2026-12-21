/* eslint-disable no-console */
const { createHarness, waitFor, click, openAgenticCenterView, viewport, assert, sleep } = require('./chat-usability-smoke-utils');
const { fixture: agenticFixture } = require('./fixtures/agentic-usability');
const { fixture: chatFixture } = require('./fixtures/chat-usability');

async function main() {
  const h = await createHarness('conversation-grid');
  const c = h.client;
  const failures = [];
  const checks = [];
  const check = (condition, message) => { if (!condition) failures.push(message); };
  const seed = async (data = agenticFixture) => {
    await c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify(data)});true`);
    await sleep(180);
  };
  const aligned = async (owner, selectors, label, contentBox = false) => {
    const result = await c.evaluate(`(() => {
      const owner=document.querySelector(${JSON.stringify(owner)}), r=owner.getBoundingClientRect();
      const style=getComputedStyle(owner), w=owner.clientWidth;
      const chatWidth=owner.closest('.workspace-focus-canvas[data-empty="true"]:not([data-composer-expanded="true"])') ? 680 : 760;
      const inset=owner.matches('.agentic-run-canvas') ? Math.max(16, Math.min(innerWidth * .03, w * .06, 44), (w - 760) / 2) : Math.max(parseFloat(style.getPropertyValue('--conversation-inset')), (w - chatWidth) / 2);
      const leftInset=${contentBox} ? parseFloat(style.paddingLeft) : inset, rightInset=${contentBox} ? parseFloat(style.paddingRight) : inset;
      return {left:r.left+owner.clientLeft+leftInset,right:r.left+owner.clientLeft+owner.clientWidth-rightInset,
        rows:${JSON.stringify(selectors)}.map(selector=>{const e=(${contentBox} ? owner : document).querySelector(selector),b=e?.getBoundingClientRect();return {selector,left:b?.left,right:b?.right,width:b?.width};}),
        overflow:document.documentElement.scrollWidth>innerWidth+1};
    })()`);
    check(!result.overflow && result.rows.every(row => row.width > 0 && Math.abs(row.left - result.left) <= 1 && Math.abs(row.right - result.right) <= 1), label + ': ' + JSON.stringify(result));
  };
  const contrast = async (selector, backgroundSelector = selector) => c.evaluate(`(() => {
    const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
    const background=getComputedStyle(document.querySelector(${JSON.stringify(backgroundSelector)})).backgroundColor;
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    const lum=color=>{ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);};
    const a=lum(s.color),b=lum(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  })()`);
  const headerAligned = async (header, leadingSelectors, actions, label) => {
    const result = await c.evaluate(`(() => {
      const h=document.querySelector(${JSON.stringify(header)}),hr=h.getBoundingClientRect();
      const inset=parseFloat(getComputedStyle(h).getPropertyValue('--conversation-inset'));
      const leadingOffsets=${JSON.stringify(leadingSelectors)}.map(selector=>document.querySelector(selector).getBoundingClientRect().left-(hr.left+inset));
      const buttons=[...document.querySelectorAll(${JSON.stringify(actions)})].filter(e=>e.getBoundingClientRect().height && getComputedStyle(e).visibility==='visible');
      return {leadingOffsets,right:buttons.at(-1).getBoundingClientRect().right-(hr.right-inset),
        buttons:buttons.map(e=>{
          const b=e.getBoundingClientRect(),range=document.createRange(),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),rects=[];
          for(let node=walker.nextNode();node;node=walker.nextNode()){
            if(!node.textContent.trim() || node.parentElement.closest('.sr-only,.chat-sr-only,[hidden]')) continue;
            range.selectNodeContents(node);const r=range.getBoundingClientRect();if(r.width && r.height) rects.push(r);
          }
          const center=rects.length ? (Math.min(...rects.map(r=>r.top))+Math.max(...rects.map(r=>r.bottom)))/2 : b.top+b.height/2;
          return {text:e.innerText,height:b.height,textOffset:center-b.top-b.height/2};
        })};
    })()`);
    check(result.leadingOffsets.every(offset => Math.abs(offset) <= 1) && Math.abs(result.right) <= 1 && result.buttons.every(button => Math.abs(button.height - 32) <= 1 && Math.abs(button.textOffset) <= 1.5), label + ': ' + JSON.stringify(result));
  };
  try {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('private-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await click(c, '[data-view="agentic"]');
    check(await c.evaluate(`(() => {const visible=s=>[...document.querySelectorAll(s)].some(e=>e.getBoundingClientRect().height>0);return !visible('.agentic-run-state, #agenticCenterTab-verification, [data-agentic-composer]') && visible('#agenticCenterTab-changes') && [...document.querySelectorAll('[data-agentic-workspace-picker]')].filter(e=>e.getBoundingClientRect().height>0).length===1;})()`), 'No-project state should have one project action and no inactive execution chrome');
    for (const theme of ['dark', 'light']) {
      await click(c, `[data-theme-choice="${theme}"]`);
      check(await contrast('.agentic-empty-state .primary') >= 4.5, theme + ' project action contrast');
    }
    await seed({ ...agenticFixture, activeRunId: '', selectedRunId: '', runs: [] });
    check(await c.evaluate(`document.querySelector('[data-agentic-ready-state]').innerText.trim()==='어떤 작업을 할까요?' && document.querySelector('[data-agentic-composer]').getBoundingClientRect().height>0 && document.querySelector('#agenticCenterTab-changes').getBoundingClientRect().height>0 && !document.querySelector('#agenticCenterTab-verification')`), 'Ready state should present the first instruction and composer together');

    for (const theme of ['dark', 'light']) {
      await viewport(c, 1440, 900);
      await click(c, `[data-theme-choice="${theme}"]`);
      for (const width of [900, 1280, 1920, 3440]) {
        await viewport(c, width, 900);
        await seed();
        const agentButton = await c.evaluate("document.querySelector('.agentic-task-inbox.is-docked #newAgenticConversationBtn')?.getBoundingClientRect().toJSON() || null");
        await headerAligned('.agentic-context-bar', ['.agentic-run-identity'], '.agentic-run-toolbar button', `Agentic header ${theme} ${width}`);
        const centerBarHeight = await c.evaluate(`document.querySelector('.agentic-center-bar').getBoundingClientRect().height`);
        const centerButtons = await c.evaluate(`(() => {
          const buttons=[...document.querySelectorAll('.agentic-center-tools button')].filter(e=>e.getBoundingClientRect().height);
          return buttons.map(e=>({text:e.innerText,height:e.getBoundingClientRect().height}));
        })()`);
        check(centerButtons.every(button => Math.abs(button.height - 32) <= 1), `Agentic center tools ${theme} ${width}: ` + JSON.stringify(centerButtons));
        if (width >= 1300) {
          if (await c.evaluate("document.getElementById('agenticWorkInspector').inert")) await click(c, '#agenticInspectorToggle');
          check(await c.evaluate("document.querySelector('.agentic-center-bar').hidden && !!document.querySelector('.agentic-context-bar .conversation-find-open')"),
            'Docked review should share its tabs with the conversation and retain search');
          await click(c, '[data-agentic-review-tab="changes"]');
          const fileContrast = await contrast('.agentic-review-file-name', '.agentic-work-inspector');
          check(fileContrast >= 4.5, `Agentic ${theme} ${width} inspector filename contrast: ${fileContrast}`);
        }
        await aligned('.agentic-run-canvas', ['#agenticMessages > .message.assistant', '[data-agentic-composer]', '.agentic-outcome'], `Agentic ${theme} ${width}`);
        await aligned('[data-agentic-composer]', ['.composer-field'], `Agentic editor ${theme} ${width}`, true);
        for (const [tab, content] of [
          ['document', '.agentic-document-lead'], ['changes', '#agenticChangesPanel'],
          ['verification', '#agenticVerificationPanel .agentic-verification-view > header'],
          ['logs', '.agentic-command-log-scroll > [data-agentic-execution-log]']
        ]) {
          await openAgenticCenterView(c, tab);
          check(await c.evaluate(`Math.abs(document.querySelector('.agentic-center-bar').getBoundingClientRect().height-${centerBarHeight || 37})<=1`), `Agentic tab bar height changed on ${tab} ${theme} ${width}`);
          // The execution log has its own shell; use the visible legacy log if it has no records.
          const selector = tab === 'logs' ? '.agentic-command-log-scroll > .agentic-legacy-log' : content;
          if (tab === 'changes') {
            await waitFor(c, "Boolean(document.getElementById('agenticChangesPanel')?.shadowRoot?.querySelector('.app'))");
            await aligned('.agentic-center-stage', [selector], `Git workbench ${theme} ${width}`, true);
            await aligned('.agentic-run-canvas', ['[data-agentic-composer]'], `Agentic changes ${theme} ${width}`);
          } else {
            await aligned('.agentic-run-canvas', [selector, '[data-agentic-composer]'], `Agentic ${tab} ${theme} ${width}`);
          }
          if (['changes', 'verification'].includes(tab)) check(await c.evaluate(`!document.querySelector('[data-agentic-review-tab="${tab}"]')`), 'Inspector duplicates central ' + tab);
        }
        await h.seed(chatFixture);
        await click(c, '[data-view="workspace"]');
        if (agentButton) {
          const chatButton = await c.evaluate("document.querySelector('#workspaceConversationRail #newConversationBtn').getBoundingClientRect().toJSON()");
          check(['x', 'y', 'width', 'height'].every(key => Math.abs(agentButton[key] - chatButton[key]) <= 1),
            'New conversation button alignment ' + JSON.stringify({ width, agentButton, chatButton }));
        }
        await headerAligned('.conversation-stage-head', ['.conversation-title-block'], '.conversation-head-actions button', `Chat header ${theme} ${width}`);
        await aligned('#workspaceConversationPanel', ['#chatMessages > .message.assistant', '.chat-composer-area', '.chat-composer-area .composer-shell'], `Chat ${theme} ${width}`);
        await click(c, '#expandChatComposerBtn');
        await aligned('#workspaceConversationPanel', ['.chat-composer-area', '.chat-composer-area .composer-shell'], `Chat expanded ${theme} ${width}`);
        await click(c, '#expandChatComposerBtn');
        await click(c, '#newConversationBtn');
        await aligned('#workspaceConversationPanel', ['.chat-composer-area', '.chat-composer-area .composer-shell'], `Chat empty ${theme} ${width}`);
      }
    }
    checks.push('Both themes and 900/1280/1920/3440px: content, visible composer shell, project bar and all tab rails align; empty and expanded Chat preserve the grid');

    await viewport(c, 1920, 900);
    await h.seed(chatFixture);
    await click(c, '[data-workspace-chat-tab="sources"]');
    await aligned('#workspaceConversationPanel', ['#chatMessages > .message.assistant', '.chat-composer-area', '.chat-composer-area .composer-shell'], 'Chat sources docked');
    await click(c, '#expandChatComposerBtn');
    await aligned('#workspaceConversationPanel', ['.chat-composer-area', '.chat-composer-area .composer-shell'], 'Chat expanded with source track');
    await click(c, '#expandChatComposerBtn');
    await click(c, '[data-workspace-chat-tab="sources"]');
    await click(c, '#toggleConversationRailBtn');
    check(await c.evaluate("document.getElementById('workspaceConversationRail').inert && !document.getElementById('openConversationRailBtn').hidden"), 'History toggle lost its listener after switching from Agentic');
    await aligned('#workspaceConversationPanel', ['#chatMessages > .message.assistant', '.chat-composer-area', '.chat-composer-area .composer-shell'], 'Chat history collapsed');
    await click(c, '#openConversationRailBtn');
    await seed();
    await click(c, '#agenticTaskInboxToggle');
    await click(c, '#agenticInspectorToggle');
    await aligned('.agentic-run-canvas', ['#agenticMessages > .message.assistant', '[data-agentic-composer]'], 'Agentic both sidebars collapsed');
    await click(c, '#agenticTaskInboxToggle');
    await click(c, '#agenticInspectorToggle');
    checks.push('History/review/source panel toggles and expanded Chat with a docked source panel preserve the grid');

    await viewport(c, 1280, 900);
    const commandEvents = [0, 1, null].map(exitCode => ({
      type: 'tool_result', tool: 'terminal', output: {
        type: 'commandExecution', command: 'npm.cmd run build:node && npm.cmd run smoke:agentic-project-layout',
        cwd: 'D:/study/local_client', aggregatedOutput: 'Build output with a long path: ' + 'path/'.repeat(40),
        exitCode, status: exitCode == null ? 'inProgress' : 'completed'
      }
    }));
    const codexRun = {
      runId: 'grid-codex-run', threadId: 'grid-codex', status: 'running',
      agenticEvents: [{ type: 'codex_thread', output: { engine: 'codex', threadId: 'grid-codex' } }, ...commandEvents]
    };
    await seed({ ...agenticFixture, threadId: codexRun.threadId, activeRunId: codexRun.runId,
      selectedRunId: codexRun.runId, running: true, runs: [codexRun] });
    await click(c, '#agenticCenterTab-verification');
    const rows = await c.evaluate(`[...document.querySelectorAll('#agenticVerificationPanel .agentic-verification-list article')].map(e=>({status:e.dataset.agenticVerificationStatus,width:e.querySelector('div').getBoundingClientRect().width,overflow:e.scrollWidth>e.clientWidth+1}))`);
    check(rows.length === 3 && rows.every(row => row.width > 200 && !row.overflow) && rows.map(row => row.status).join() === 'passed,failed,pending', 'Codex verification rows: ' + JSON.stringify(rows));
    checks.push('Codex successful, failed and unfinished commands have readable wrapped bodies and correct status');

    const pending = { ...agenticFixture, running: true, selectedRunId: agenticFixture.runs[1].runId,
      runs: agenticFixture.runs.map((run, i) => i ? run : { ...run, status: 'waiting_approval', finalText: '' }),
      approvals: [{ id: 'grid-approval', runId: agenticFixture.activeRunId, status: 'pending', operation: 'terminal', request: { tool: 'terminal', input: { command: 'npm.cmd run build:node', cwd: 'D:/study/local_client' } } }] };
    await seed(pending);
    await click(c, '#agenticCenterTab-changes');
    const shortcut = await c.evaluate(`document.querySelector('[data-agentic-show-approvals]')?.getBoundingClientRect().height>0`);
    check(shortcut, 'Pending approval must be reachable while reviewing another run and tab');
    if (shortcut) {
      await click(c, '[data-agentic-show-approvals]');
      const focused = await c.evaluate(`(() => {const card=document.querySelector('[data-agentic-approval-id="grid-approval"]'),r=card?.getBoundingClientRect(),stage=document.getElementById('agenticMessages').getBoundingClientRect();return card?.contains(document.activeElement) && r.top>=stage.top-1 && r.bottom<=stage.bottom+1 && window.__agenticSmokeRender.snapshot().draft.selectedRunId===${JSON.stringify(agenticFixture.activeRunId)} && !document.querySelector('#agenticConversationPanel').hidden;})()`);
      check(focused, 'Approval shortcut must select the active run, reveal and focus the request');
      for (const theme of ['dark', 'light']) {
        await click(c, `[data-theme-choice="${theme}"]`);
        check(await contrast('[data-agentic-decision="approve"]') >= 4.5, theme + ' approval action contrast');
      }
      check(await c.evaluate(`document.querySelector('[data-agentic-approval="grid-approval"][data-agentic-decision="approve"]') && window.__agenticSmokeRender.snapshot().workspace.runStatus==='waiting_approval'`), 'Navigation must not approve the request');
    }
    checks.push('Pending approval navigation restores the active run and focuses the existing card without making a decision; primary action contrast >=4.5');
    const errors = await c.evaluate('window.__usabilityErrors');
    check(errors.length === 0, 'Renderer errors: ' + JSON.stringify(errors));
    assert(failures.length === 0, failures.join('\n'));
    console.log(JSON.stringify({ ok: true, checks }));
  } finally { await h.close(); }
}

main().catch(error => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
