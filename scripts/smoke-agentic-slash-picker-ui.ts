/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHarness, waitFor, click, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');

async function main() {
  const h = await createHarness('agentic-slash-picker');
  const c = h.client;
  const checks = [];
  const prompt = '#agenticTaskPrompt';
  const value = () => c.evaluate(`document.querySelector('${prompt}').value`);
  const visible = () => c.evaluate("!!document.querySelector('.agentic-slash-popup')");
  const press = async (keyName) => {
    if (!['ArrowUp', 'ArrowDown'].includes(keyName)) return key(c, keyName);
    for (const type of ['keyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key: keyName, code: keyName, windowsVirtualKeyCode: keyName === 'ArrowUp' ? 38 : 40 });
  };
  try {
    const roots = ['project-a', 'project-b'].map((name) => path.join(h.isolated.portableDir, name));
    for (let i = 0; i < roots.length; i++) {
      const dir = path.join(roots[i], '.agentic', 'skills', i ? 'project-beta' : 'project-alpha');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\ndescription: 프로젝트 ${i ? '베타' : '알파'} 검증 안내\n---\n# Project Skill\n\nSLASH_PICKER_PROJECT_${i}_INSTRUCTION\n`);
    }
    const registration = spawnSync(require('electron'), ['-e', `const {ensureAgenticWorkspace}=require('./build/src/agentic/workspaceRegistry');console.log(JSON.stringify(${JSON.stringify(roots)}.map(root=>ensureAgenticWorkspace(${JSON.stringify(h.isolated.dataRoot)},root).id)));`], {
      cwd: path.resolve(__dirname, '..', '..'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, encoding: 'utf8'
    });
    assert(registration.status === 0, 'Fixture registration failed: ' + registration.stderr);
    const workspaceIds = JSON.parse(registration.stdout.trim().split('\n').pop());
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('personal-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await sleep(1200);
    const seed = async (index = 0, extra: any = {}) => {
      await c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify({ workspaceId: workspaceIds[index], threadId: `slash-thread-${index}`, runs: [], ...extra })});true;`);
      await sleep(120);
    };
    await seed();
    const identity = await c.evaluate('({url:location.href,title:document.title,text:document.body.innerText.length})');
    assert(identity.url.includes('index.html') && identity.title && identity.text > 100, 'Page identity / content missing');
    const listSkills = () => c.evaluate(`window.appApi.listAgenticComposerSkills({workspaceId:${JSON.stringify(workspaceIds[0])}})`);
    const initialSkills = await listSkills();
    assert(initialSkills.skills.some((s) => s.name === 'project-alpha') && !initialSkills.skills.some((s) => s.name === 'project-beta'), 'IPC must scope project skills');
    const builtins = await c.evaluate('window.appApi.listAgenticSkills()');
    const builtin = builtins.skills.find((s) => s.origin === 'builtin' && s.enabled);
    assert(builtin, 'Bundled skill fixture missing');
    await c.evaluate(`window.appApi.setBuiltinAgenticSkillEnabled({name:${JSON.stringify(builtin.name)},enabled:false})`);
    assert(!(await listSkills()).skills.some((s) => s.name === builtin.name), 'Disabled builtins must not be offered');
    assert(await c.evaluate("window.appApi.listAgenticComposerSkills({workspaceId:'unknown-workspace'}).then(()=>false,error=>String(error).includes('workspace_unknown'))"), 'Unknown workspace must be rejected');
    checks.push('Real IPC: project scope, disabled builtin filtering, invalid workspace rejection');

    await input(c, prompt, '기존 요청');
    await click(c, '#attachAgenticFileBtn');
    const commandTokens = await c.evaluate("Array.from(document.querySelectorAll('#agenticCommandMenu [data-agentic-command] small'), el => el.textContent)");
    await click(c, '[data-agentic-command="implement"]');
    await waitFor(c, "document.querySelector('#agenticTaskPrompt').value==='/구현 기존 요청' && !document.getElementById('agenticCommandMenu')");
    await input(c, prompt, '/');
    await waitFor(c, "document.querySelector('.agentic-slash-options [aria-label=\"스킬\"]') && !document.querySelector('.agentic-slash-status')");
    assert(await c.evaluate("document.querySelectorAll('.agentic-slash-options [aria-label=\"명령\"] [role=option]').length===9"), 'All nine commands should be visible');
    const slashTokens = await c.evaluate("Array.from(document.querySelectorAll('.agentic-slash-options [aria-label=명령] code'), el => el.textContent)");
    assert(JSON.stringify(commandTokens) === JSON.stringify(slashTokens), 'Attachment menu and slash command order diverged');
    for (const [theme, width, height] of [['dark', 1440, 900], ['light', 900, 720], ['dark', 480, 720]]) {
      await key(c, 'Escape');
      await viewport(c, 1440, 900);
      await click(c, `[data-theme-choice="${theme}"]`);
      await viewport(c, Number(width), Number(height));
      await input(c, prompt, '/');
      await waitFor(c, "document.querySelector('.agentic-slash-popup') && !document.querySelector('.agentic-slash-status')");
      const bounds = await c.evaluate("(() => {const r=document.querySelector('.agentic-slash-popup').getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight};})()");
      assert(bounds.top >= 0 && bounds.left >= 0 && bounds.right <= bounds.width && bounds.bottom <= bounds.height, 'Popup clipping: ' + JSON.stringify(bounds));
      await h.capture(`slash-${theme}-${width}`);
    }
    await viewport(c, 1440, 900);
    await input(c, prompt, '/');
    await waitFor(c, "!document.querySelector('.agentic-slash-status')");
    for (let i = 0; i < 9; i++) await press('ArrowDown');
    const beforeRefresh = await c.evaluate("({scroll:document.querySelector('.agentic-slash-options').scrollTop,active:document.querySelector('#agenticTaskPrompt').getAttribute('aria-activedescendant')})");
    await c.evaluate("window.__slashPromptNode=document.querySelector('#agenticTaskPrompt');true;");
    await seed(0, { preserveMessages: true });
    assert(await c.evaluate(`document.querySelector('#agenticTaskPrompt')===window.__slashPromptNode && document.querySelector('.agentic-slash-options').scrollTop===${beforeRefresh.scroll} && document.querySelector('#agenticTaskPrompt').getAttribute('aria-activedescendant')===${JSON.stringify(beforeRefresh.active)}`), 'Progress render must preserve popup selection, scroll and textarea');
    await key(c, 'Escape');
    await input(c, prompt, '/');
    await waitFor(c, "!document.querySelector('.agentic-slash-status')");
    for (let i = 0; i < 3; i++) await press('ArrowDown');
    await press('Enter');
    assert(await value() === '/구현 ' && !(await visible()), 'Arrow + Enter should complete without sending');
    assert(h.requests.length === 0, 'Selecting a command sent a request');
    await key(c, 'z', 2);
    assert(await value() === '/', 'Completion must preserve native Undo');
    await input(c, prompt, '/debu');
    await press('Tab');
    assert(await value() === '/debug ', 'Tab should complete filtered commands');
    await input(c, prompt, '/리뷰');
    await press('Enter');
    assert(await value() === '/review ', 'Korean aliases should filter');
    checks.push('Desktop/narrow, dark/light: bounds, keyboard selection, Undo, no premature send, selection/scroll preserved during progress');

    await input(c, prompt, '/project-al');
    await waitFor(c, "document.querySelector('.agentic-slash-options')?.textContent.includes('project-alpha')");
    await h.capture('skill-filtered');
    await click(c, '.agentic-slash-options [role="option"]');
    assert(await value() === '/skill:project-alpha ' && !(await visible()), 'Mouse selection should insert the skill prefix');
    await input(c, prompt, '/debu keep this body\nand this line');
    await c.evaluate("document.querySelector('#agenticTaskPrompt').setSelectionRange(5,5);document.querySelector('#agenticTaskPrompt').dispatchEvent(new Event('select',{bubbles:true}));true;");
    await press('Tab');
    assert(await value() === '/debug keep this body\nand this line', 'Completion must preserve the draft body');
    await input(c, prompt, '/');
    await key(c, 'Escape');
    assert(!(await visible()) && await value() === '/', 'Escape must dismiss and retain text');
    for (const text of ['일반 텍스트를 자유롭게 입력', 'https://example.test/path', '/tmp/project/file.ts', '설명 /debug']) {
      await input(c, prompt, text);
      assert(!(await visible()) && await value() === text, 'Prose and paths should remain literal: ' + text);
    }
    await input(c, prompt, '/no-such-command');
    assert(await c.evaluate("document.querySelector('.agentic-slash-empty')?.textContent.includes('그대로')"), 'No-match state should allow literal input');
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8, text: '\r', unmodifiedText: '\r' });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
    assert((await value()).includes('\n') && !(await visible()), 'Shift+Enter should retain newline behavior');
    checks.push('Mouse skill selection, body preservation, Escape, no matches, literal text/paths, Shift+Enter');

    await input(c, prompt, '/');
    await c.send('Input.imeSetComposition', { text: '디', selectionStart: 1, selectionEnd: 1 });
    await waitFor(c, "document.querySelector('#agenticTaskPrompt').dataset.composing==='true'");
    assert(!(await visible()), 'Suggestions must pause during Korean IME composition');
    await c.send('Input.insertText', { text: '디버그' });
    await waitFor(c, "document.querySelector('.agentic-slash-options')?.textContent.includes('/debug')");
    assert(h.requests.length === 0, 'IME confirmation must not send a request');
    await press('Tab');
    assert(await value() === '/debug ', 'Suggestions must resume after IME commit');
    await input(c, prompt, '/project');
    await waitFor(c, "document.querySelector('.agentic-slash-options')?.textContent.includes('project-alpha')");
    await seed(1);
    assert(!(await visible()), 'Workspace change must dismiss the old popup');
    await input(c, prompt, '/project');
    await waitFor(c, "document.querySelector('.agentic-slash-options')?.textContent.includes('project-beta')");
    assert(!(await c.evaluate("document.querySelector('.agentic-slash-options').textContent.includes('project-alpha')")), 'Previous project skills must not leak');
    await seed(0, { workspaceId: 'unknown-workspace' });
    await input(c, prompt, '/');
    await waitFor(c, "document.querySelector('.agentic-slash-status')?.textContent.includes('불러오지 못했습니다')");
    await press('ArrowDown');
    await press('ArrowDown');
    await press('Enter');
    assert(await value() === '/plan ', 'Lookup failure must leave commands usable');
    checks.push('Korean IME, workspace switches, failed skill loading with usable commands');

    await seed(0, { threadId: 'slash-send-test' });
    h.responseMode('finish');
    await input(c, prompt, '/skill:project-alpha 선택한 스킬로 답해줘');
    assert(!(await visible()), 'Manually typed skill syntax should close the popup');
    await key(c, 'Enter');
    const deadline = Date.now() + 20000;
    while (!h.requests.length && Date.now() < deadline) await sleep(100);
    assert(h.requests.length > 0, 'Typed skill did not reach the local provider');
    assert(JSON.stringify(h.requests[0]).includes('SLASH_PICKER_PROJECT_0_INSTRUCTION'), 'Selected skill body did not reach the provider');
    await waitFor(c, "document.querySelector('#startAgenticRunBtn[data-agentic-run-action=start][data-accepts-draft=prompt]')");
    const sent = h.requests.length;
    await input(c, prompt, '그냥 텍스트로 답해줘');
    await waitFor(c, "!document.getElementById('startAgenticRunBtn').disabled");
    await key(c, 'Enter');
    const textDeadline = Date.now() + 20000;
    while (h.requests.length === sent && Date.now() < textDeadline) await sleep(100);
    assert(h.requests.length > sent && JSON.stringify(h.requests[sent]).includes('그냥 텍스트로 답해줘'), 'Plain text Enter submission regressed');
    checks.push('Real submission: typed skill loads its body into the model request; plain text Enter sends');
    const errors = await c.evaluate('window.__usabilityErrors');
    assert(errors.length === 0, 'Renderer exceptions: ' + JSON.stringify(errors));
    console.log(JSON.stringify({ ok: true, checks, identity, output: h.outputDir }));
  } catch (error) {
    await h.capture('failure');
    console.error('UI evidence: ' + h.outputDir);
    throw error;
  } finally { await h.close(); }
}

main().catch((error) => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
