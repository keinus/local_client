/* eslint-disable no-console */
const { createHarness, waitFor, click, openAgenticCenterView, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');

async function main() {
  const h = await createHarness('agentic-project-layout');
  const c = h.client;
  const checks = [];
  const fixture = {
    workspaceId: 'project-layout-workspace',
    workspaceDisplayName: 'local_client',
    workspaceRootLabel: 'D:\\study\\local_client',
    threadId: 'project-layout-thread',
    activeRunId: 'project-layout-run',
    selectedRunId: 'project-layout-run',
    runs: [{
      runId: 'project-layout-run', threadId: 'project-layout-thread', status: 'completed',
      prompt: '프로젝트 정보를 명확하게 표시하고 작업 화면을 정리해줘.',
      finalText: '## 작업 화면을 정리했습니다\n\n프로젝트 정보를 상단에 항상 표시하도록 정리하고, 작업에 필요한 주요 기능을 더 직관적으로 배치했습니다.\n\n이제 프로젝트의 전체 경로를 확인하고, 탐색기와 VS Code를 바로 열 수 있습니다.\n\n---\n\n- 프로젝트 이름과 전체 경로 표시\n- 탐색기와 VS Code 바로가기\n- 안정적인 스트리밍 출력',
      agenticEvents: [{ type: 'todo_snapshot', output: { todos: [
        { id: 'read', content: '요청과 프로젝트 확인', status: 'completed', evidence: '프로젝트 경로 확인' },
        { id: 'edit', content: '화면 구성 정리', status: 'completed', evidence: '렌더러 변경' },
        { id: 'verify', content: '화면과 동작 검증', status: 'completed', evidence: '검증 완료' }
      ] } }]
    }]
  };
  const seed = async (data: any = fixture) => {
    await c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify(data)});true;`);
    await sleep(150);
  };
  try {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('private-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await seed();
    assert(await c.evaluate(`document.title==='개인 기록' && location.pathname.endsWith('/renderer/index.html') && document.getElementById('view-agentic').innerText.length>100 && !document.querySelector('vite-error-overlay, nextjs-portal')`), 'Page identity, meaningful content or framework overlay check failed');
    for (const theme of ['dark', 'light']) {
      await viewport(c, 1440, 900);
      await click(c, `[data-theme-choice="${theme}"]`);
      for (const [width, height] of [[1440, 900], [1280, 720], [900, 900], [390, 844]]) {
        await viewport(c, width, height);
        assert(await c.evaluate("document.getElementById('agenticProjectMenu').hidden && document.getElementById('agenticWorkInspector').inert === (innerWidth < 1300)"), 'Project tools should be closed and review docked only on desktop at ' + width);
        await click(c, '#agenticProjectMenuToggle');
        const result = await c.evaluate(`(() => {
          const header = document.querySelector('[data-agentic-workspace-breadcrumb]');
          const bounds = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
          const buttons = [...header.querySelectorAll('[role="menuitem"]')].map(button => {
            const r = button.getBoundingClientRect();
            return {label:button.textContent.trim(), visible:r.width>0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight, hit:button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
          });
          return {name:header.querySelector('[data-agentic-project-name]').textContent, path:header.querySelector('[data-agentic-project-path]').textContent, buttons,
            composer:bounds('[data-agentic-composer]'), stage:bounds('.agentic-center-stage'), inspector:bounds('[data-agentic-work-inspector]'),
            overflow:document.documentElement.scrollWidth>innerWidth, tabs:document.querySelectorAll('[data-agentic-center-panel]').length};
        })()`);
        assert(result.name === 'local_client' && result.path === fixture.workspaceRootLabel, 'Project identity lost at ' + width);
        assert(result.buttons.length === 3 && result.buttons.every(button => button.visible && button.hit), 'Project shortcuts obscured: ' + JSON.stringify(result.buttons));
        assert(!result.overflow && result.composer.bottom <= height && result.stage.height > 150 && result.stage.bottom <= result.composer.top, 'Layout overflow: ' + JSON.stringify(result));
        assert(result.tabs === 5, 'A feature tab was removed');
        await key(c, 'Escape');
        assert(await c.evaluate("document.activeElement.id === 'agenticProjectMenuToggle'"), 'Project menu must restore keyboard focus');
        if (width < 1300) await click(c, '#agenticInspectorToggle');
        assert(await c.evaluate("!document.getElementById('agenticWorkInspector').inert && document.getElementById('agenticWorkInspector').getBoundingClientRect().width > 0"), 'Review must open on demand');
        await click(c, '#agenticWorkInspector [data-agentic-inspector-toggle]');
        assert(await c.evaluate("document.getElementById('agenticWorkInspector').inert"), 'Review must collapse on demand');
        if (width >= 1300) await click(c, '#agenticInspectorToggle');
        await c.evaluate(`(() => {const box=document.getElementById('agenticMessages');box.dispatchEvent(new WheelEvent('wheel',{deltaY:-800,bubbles:true}));box.scrollTop=0;return true;})()`);
        await sleep(100);
        await h.capture(`${theme}-${width}`);
      }
    }
    checks.push('Project menu and review open on demand in both themes at 1440, 1280, 900 and 390px');

    await viewport(c, 1440, 900);
    await input(c, '#agenticTaskPrompt', '입력 중인 후속 작업');
    await key(c, 'k', 2);
    await waitFor(c, "document.activeElement?.matches('[data-agentic-task-search]')");
    await c.evaluate(`window.appApi.wikiCreateDoc({
      layer: 'wiki', path: 'wiki/concepts/agentic-review.md', type: 'concept', title: '검색 사용 가이드',
      bodyMarkdown: '검색 결과는 키보드로 이동합니다.', status: 'active', managementMode: 'human_curated'
    })`);
    await click(c, '[data-agentic-review-tab="wiki"]');
    await input(c, '[data-agentic-wiki-review] input', '키보드');
    await click(c, '[data-agentic-wiki-review] button[type="submit"]');
    await waitFor(c, "document.querySelector('[data-agentic-wiki-review] [data-wiki-path]') && !document.querySelector('.agentic-wiki-status').textContent");
    await click(c, '[data-agentic-wiki-review] [data-wiki-path]');
    await waitFor(c, "document.querySelector('.agentic-wiki-body mark')?.textContent === '키보드'");
    assert(await c.evaluate(`document.querySelector('.agentic-wiki-body').textContent.includes('검색 결과는 키보드로 이동합니다.')
      && document.getElementById('agenticTaskPrompt').value === '입력 중인 후속 작업'`), 'Wiki source or composer draft was lost');
    await h.capture('wiki-review');
    await click(c, '[data-agentic-review-tab="changes"]');
    checks.push('Ctrl+K and Wiki search, full-text match and reading a stored document beside a preserved draft');
    await c.evaluate(`(() => {
      window.__retainedMessages=document.getElementById('agenticMessages');
      window.__retainedPrompt=document.getElementById('agenticTaskPrompt');
      window.__removedTranscript=false;
      window.__layoutObserver=new MutationObserver(records=>{
        for(const record of records) for(const node of record.removedNodes) {
          if(node===window.__retainedMessages || node.contains?.(window.__retainedMessages)) window.__removedTranscript=true;
        }
      });
      window.__layoutObserver.observe(document.getElementById('view-agentic'),{childList:true,subtree:true});
      return true;
    })()`);
    await click(c, '#agenticTaskInboxToggle');
    await key(c, 'Escape');
    for (const tab of ['document', 'changes', 'verification', 'logs', 'conversation']) {
      await openAgenticCenterView(c, tab);
      assert(await c.evaluate(`document.querySelector('[data-agentic-center-panel="${tab}"]').hidden===false`), 'Tab did not activate: ' + tab);
    }
    assert(await c.evaluate(`!window.__removedTranscript && window.__retainedMessages===document.getElementById('agenticMessages') && window.__retainedPrompt===document.getElementById('agenticTaskPrompt') && window.__retainedPrompt.value==='입력 중인 후속 작업'`), 'A chrome update detached the transcript or replaced the draft');
    await c.evaluate('window.__layoutObserver.disconnect();true');
    checks.push('History and all five tabs preserve the connected transcript, native editor and draft');

    await seed({ ...fixture, workspaceDisplayName: '', workspaceRootLabel: 'E:\\another-project\\local_client' });
    assert(await c.evaluate(`document.querySelector('[data-agentic-project-name]').textContent==='local_client' && document.querySelector('[data-agentic-project-path]').textContent===${JSON.stringify('E:\\another-project\\local_client')}`), 'Same-name projects must show their distinct full paths');
    await seed({ ...fixture, workspaceDisplayName: '원격 작업', workspaceRootLabel: '/srv/apps/local_client', workspaceKind: 'ssh', workspaceTargetLabel: 'dev@build-host' });
    assert(await c.evaluate(`document.querySelector('.agentic-project-location').textContent.includes('dev@build-host') && document.querySelector('[data-agentic-project-path]').textContent==='/srv/apps/local_client'
      && ['reconnect', 'disconnect', 'mcp', 'logs'].every(action => document.querySelector('[data-agentic-workspace-actions="canvas"] [data-agentic-ssh-workspace-action="' + action + '"]'))`), 'Remote workspace identity/actions were lost');
    checks.push('Same-name folders on different drives and SSH projects remain distinguishable');

    await seed({ ...fixture, running: true, activeRunId: 'project-stream-run', selectedRunId: 'project-stream-run', runs: [{ ...fixture.runs[0], runId: 'project-stream-run', status: 'running', finalText: '', agenticEvents: [] }] });
    assert(await c.evaluate(`Boolean(document.querySelector('#agenticTaskInbox [aria-label="프로젝트 추가"]:enabled'))
      && Boolean(document.querySelector('#agenticProjectMenu [data-agentic-workspace-picker]:enabled'))`),
    'Project selection must remain available during another run');
    assert(await c.evaluate(`document.querySelector('[data-agentic-live-placeholder]')?.getBoundingClientRect().height === 30`),
      'Waiting for the first token should take one line');
    await c.evaluate(`window.__agenticSmokeRender.appendEvent({type:'text_delta',step:1,text:'한 줄의 출력'});true`);
    await waitFor(c, 'document.querySelector("[data-agentic-live-output]")');
    await c.evaluate(`window.__streamBox=document.getElementById('agenticMessages');window.__streamHost=document.querySelector('[data-agentic-live-output]');true`);
    const positions = [];
    // Poll from Node so a background Electron window cannot suspend the test's RAF promise.
    for (let i = 0; i < 16; i += 1) {
      await c.evaluate(`window.__agenticSmokeRender.appendEvent({type:'text_delta',step:1,text:' 내용'});${i % 4 === 0 ? 'window.__agenticSmokeRender.refreshView({preserveMessages:true});' : ''}true`);
      await sleep(60);
      positions.push(await c.evaluate('window.__streamHost.getBoundingClientRect().top'));
    }
    const samples = await c.evaluate(`({sameHost:window.__streamHost.isConnected,sameBox:window.__streamBox===document.getElementById('agenticMessages'),positions:${JSON.stringify(positions)}})`);
    assert(samples.sameBox && samples.sameHost && Math.max(...samples.positions) - Math.min(...samples.positions) <= 1, 'Short streaming output moved: ' + JSON.stringify(samples));
    checks.push('Short streaming output stays within 1px through 16 deltas and four shell refreshes');
    await seed();
    if (await c.evaluate("document.getElementById('agenticTaskInbox').inert")) await click(c, '#agenticTaskInboxToggle');
    await click(c, '#newAgenticConversationBtn');
    await waitFor(c, 'document.querySelector("[data-agentic-ready-state]")');
    assert(await c.evaluate(`document.querySelector('[data-agentic-project-name]').textContent==='local_client'
      && document.getElementById('agenticTaskPrompt').value===''
      && document.querySelector('[data-agentic-draft-thread-id][aria-current="true"]').textContent.includes('새 대화')`),
    'A new conversation must immediately appear as the selected row with an empty composer in the same project');
    await h.capture('new-task');
    checks.push('Sidebar new conversation action creates a selected row and retains the project');
    const errors = await c.evaluate('window.__usabilityErrors');
    assert(errors.length === 0, 'Renderer errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify({ ok: true, checks, output: h.outputDir }));
  } finally { await h.close(); }
}

main().catch(error => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
