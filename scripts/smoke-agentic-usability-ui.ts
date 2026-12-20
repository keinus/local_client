/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHarness, waitFor, click, openAgenticCenterView, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');
const { fixture, longDraft } = require('./fixtures/agentic-usability');

async function main() {
  const h = await createHarness('agentic-usability', { inspectMain: true });
  const c = h.client;
  const measurements = [];
  const checks = [];
  const seed = async (data = fixture) => {
    await c.evaluate(`window.__agenticSmokeRender.renderRuns(${JSON.stringify(data)});true;`);
    await sleep(180);
  };
  const snapshot = () => c.evaluate('window.__agenticSmokeRender.snapshot().draft');
  const openHistory = async () => {
    if (await c.evaluate("document.querySelector('#agenticTaskInbox').inert")) await click(c,'#agenticTaskInboxToggle');
  };
  const metrics = () => c.evaluate(`(() => {
    const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();
    const p=document.getElementById('agenticTaskPrompt');
    return {stage:rect('.agentic-center-stage'),composer:rect('[data-agentic-composer]'),prompt:rect('#agenticTaskPrompt'),attachments:rect('#agenticAttachmentPreview'),selection:[p.selectionStart,p.selectionEnd,p.selectionDirection],scroll:p.scrollTop,overflow:document.documentElement.scrollWidth>innerWidth+1};
  })()`);
  try {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('private-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, 'window.__agenticSmokeRender && window.ChatMarkdownViewer');
    await seed({ runs: [] });
    for (const width of [1024, 1280]) {
      await viewport(c, width, 720);
      const height = await c.evaluate("document.querySelector('.agentic-center-bar').getBoundingClientRect().height");
      assert(height >= 36 && height <= 46, 'Empty conversation tab height: ' + height);
    }
    const codeAnswer = '[controller.ts](renderer/controller.ts#L26)\n\n```ts\nconst result = true;\n```';
    await seed({ activeRunId: 'code', selectedRunId: 'code', runs: [{ runId: 'code', status: 'completed', finalText: codeAnswer }] });
    await waitFor(c, "Boolean(document.querySelector('#agenticMessages .markdown-code-actions'))");
    assert(await c.evaluate(`(() => {
      const doc = document.querySelector('#agenticMessages .markdown-document');
      const link = doc.querySelector('.markdown-file-link');
      const toolbar = doc.querySelector('.markdown-code-actions');
      return link?.getAttribute('href') === 'renderer/controller.ts#L26' && link.textContent.includes('26행')
        && toolbar.textContent.includes('코드 복사') && !doc.querySelector('.markdown-code-footer')
        && getComputedStyle(doc.querySelector('.markdown-pre code')).lineHeight === '20px';
    })()`), 'Agentic file links must preserve the target and code actions belong above the code');
    await click(c, '#agenticMessages .markdown-code-actions button[aria-pressed]');
    assert(await c.evaluate("!!document.querySelector('#agenticMessages .markdown-code-shell.is-wrapped')"), 'Wrap code action failed');
    checks.push('File link line, code toolbar, wrap action');
    await seed();
    await click(c, '#agenticCenterTab-document');
    assert(await c.evaluate("document.querySelector('#agenticDocumentPanel').innerText.includes('3/3 완료') && document.querySelectorAll('[data-agentic-document-file]').length === 3"), 'Plan progress and file links');
    await click(c, '#agenticCenterTab-verification');
    assert(await c.evaluate("!document.querySelector('#agenticVerificationPanel').innerText.includes('종료 평가 대기') && !!document.querySelector('#agenticVerificationPanel [data-agentic-center-view=logs]')"), 'Finished run without evidence must not be waiting');
    await click(c, '#agenticCenterTab-conversation');
    for (const theme of ['dark', 'light']) {
      await viewport(c,1440,900);
      await click(c, `[data-theme-choice="${theme}"]`);
      await waitFor(c, `document.documentElement.dataset.theme === '${theme}'`);
      await waitFor(c, "document.getElementById('startAgenticRunBtn').getAnimations().length === 0");
      const contrast = await c.evaluate(`(() => {
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');
        const lum=value=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);};
        const ratio=(fg,bg)=>(Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05);
        const button=getComputedStyle(document.getElementById('startAgenticRunBtn'));const prompt=document.getElementById('agenticTaskPrompt');
        return {send:ratio(button.color,button.backgroundColor),placeholder:ratio(getComputedStyle(prompt,'::placeholder').color,getComputedStyle(prompt).backgroundColor)};
      })()`);
      assert(contrast.send>=4.5 && contrast.placeholder>=4.5, 'Composer contrast: '+JSON.stringify({theme,...contrast}));
      for (const [w, height] of [
        [1280, 720], [1440, 900], [1920, 1080], [2560, 1080], [3440, 1080], [900, 900]
      ]) {
        await viewport(c,w,height);
        await click(c,'[data-agentic-jump-result]');
        await sleep(450);
        await waitFor(c, `(() => {const rows=document.querySelectorAll('[data-agentic-segment-kind="assistant_text"]');const result=rows[rows.length-1];return Math.abs(result.getBoundingClientRect().top-document.getElementById('agenticMessages').getBoundingClientRect().top)<=2;})()`);
        const m = await metrics();
        const reading = await c.evaluate(`(() => {const e=[...document.querySelectorAll('.agentic-live-output .markdown-document > p')].pop();return {size:getComputedStyle(e).fontSize,line:getComputedStyle(e).lineHeight,width:e.getBoundingClientRect().width};})()`);
        const expectedInset = Math.max(16, Math.min(w * .03, m.stage.width * .06, 44), (m.stage.width - 760) / 2);
        const expectedWidth = m.stage.width - 2 * expectedInset;
        assert(reading.size === '15px' && reading.line === '24px' && reading.width <= expectedWidth + 1 && m.composer.width <= expectedWidth + 1 && !m.overflow,
          `Reading width at ${w}px: ` + JSON.stringify({m,reading}));
        assert(Math.abs(m.composer.width - expectedWidth) <= 1 && Math.abs(reading.width - expectedWidth) <= 2
          && Math.abs(m.composer.left - m.stage.left - expectedInset) <= 1,
        `Reading/composer width at ${w}px: ${reading.width}/${m.composer.width}, expected ${expectedWidth}px`);
        measurements.push({theme,width:w,...m,reading});
        await h.capture(`reading-${theme}-${w}`);
      }
    }
    checks.push('Both themes: 15px/24px body and aligned prose/composer with a 760px width limit and no page overflow');
    await viewport(c,1280,720);
    const initialWidth = (await metrics()).prompt.width;
    await input(c,'#agenticTaskPrompt','x'.repeat(1500));
    const typed = await metrics();
    assert(initialWidth > 0 && Math.abs(typed.prompt.width - initialWidth) <= 1 && typed.prompt.right <= typed.composer.right + 1, 'Long input widened the Agentic prompt');
    await input(c,'#agenticTaskPrompt',longDraft);
    const files = ['review.txt','sample.ts','notes.md','extra.txt'].map((name,i) => {
      const file = path.join(h.isolated.portableDir,name); fs.writeFileSync(file,'검토 자료 '+i); return file;
    });
    await c.send('DOM.enable');
    const doc = await c.send('DOM.getDocument');
    const fileInput = await c.send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#agenticFileInput'});
    await c.send('DOM.setFileInputFiles',{nodeId:fileInput.nodeId,files});
    await waitFor(c,"window.__agenticSmokeRender.snapshot().draft.attachments.length===4 && !document.getElementById('startAgenticRunBtn').disabled");
    const combined = await metrics();
    measurements.push({combined:true,...combined});
    assert(combined.stage.height >= 240 && combined.attachments.height <= 44 && combined.composer.bottom <= 720, 'Combined writing layout: '+JSON.stringify(combined));
    await h.capture('writing-four-attachments');
    await c.evaluate(`(()=>{const p=document.getElementById('agenticTaskPrompt');window.__sameAgenticPrompt=p;p.setSelectionRange(8,26,'backward');p.scrollTop=50;p.dispatchEvent(new Event('select'));return true;})()`);
    const before = await metrics();
    await openAgenticCenterView(c, 'verification');
    await click(c,'#agenticCenterTab-conversation');
    const after = await metrics();
    assert(await c.evaluate('window.__sameAgenticPrompt===document.getElementById("agenticTaskPrompt")'), 'Tab switch replaced the input node');
    assert(JSON.stringify(before.selection) === JSON.stringify(after.selection) && before.scroll === after.scroll, 'Tab switch lost editing position');
    const continuation = await c.evaluate(`(() => {
      const button = document.querySelector('[data-agentic-continue-run]');
      if (!button) return null;
      const r = button.getBoundingClientRect();
      return { label: button.textContent.trim(), enabled: !button.disabled,
        hit: button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)), bottom: r.bottom };
    })()`);
    assert(continuation?.label === '이어가기' && continuation.enabled && continuation.hit && continuation.bottom <= 720,
      'Continue button unavailable or covered: ' + JSON.stringify(continuation));
    await h.capture('continue-control');
    checks.push('16-line draft plus four native file attachments; selection, scroll and node retained; continue action fits beside send');

    await openHistory();
    await click(c,'[data-agentic-run-id="audit-run-b"]');
    assert((await snapshot()).threadId === 'audit-thread-b' && (await snapshot()).text === '' && !(await snapshot()).attachments.length, 'Idle history mixed task drafts');
    assert(await c.evaluate("document.querySelector('[data-agentic-run-header] h2').textContent.includes('자료 가져오기')"), 'History header not updated');
    await input(c,'#agenticTaskPrompt','작업 B에만 남길 초안');
    await openHistory();
    await click(c,'[data-agentic-run-id="audit-run-a"]');
    assert((await snapshot()).text === longDraft && (await snapshot()).attachments.length === 4, 'Task A draft not restored');
    await openHistory();
    await click(c,'#newAgenticConversationBtn');
    await sleep(250);
    assert((await snapshot()).text === '' && !(await snapshot()).attachments.length, 'New task inherited old input');
    assert(await c.evaluate("!document.querySelector('[data-agentic-continue-run]:enabled')"), 'New tasks cannot be continued');
    await input(c,'#agenticTaskPrompt','실행 전 보관할 새 작업 초안');
    const draftId = (await snapshot()).threadId;
    await openHistory();
    await click(c,'#newAgenticConversationBtn');
    await sleep(250);
    await openHistory();
    await click(c,`[data-agentic-draft-thread-id="${draftId}"]`);
    assert((await snapshot()).text === '실행 전 보관할 새 작업 초안', 'Draft-only history did not restore input');
    checks.push('History target switches with its own draft; new tasks retain draft-only history');

    const liveA = { ...fixture.runs[0], runId: 'audit-live-a', status: 'running', startedAt: new Date().toISOString(),
      completedAt: '', finalText: '', agenticEvents: [] };
    await seed({ ...fixture, activeRunId: liveA.runId, selectedRunId: liveA.runId, runs: [liveA, ...fixture.runs] });
    await openHistory();
    await click(c,'[data-agentic-run-id="audit-run-b"]');
    const selected = await snapshot();
    assert(selected.threadId === 'audit-thread-b' && selected.activeRunId === 'audit-run-b' && selected.selectedRunId === 'audit-run-b',
      'A conversation selected during another run must own the composer and its actions');
    const conversationActions = await c.evaluate(`(() => {
      const action = document.getElementById('startAgenticRunBtn');
      return { label: action?.textContent.trim(), canContinue: !document.querySelector('[data-agentic-continue-run]').disabled,
        backgroundStatus: document.querySelector('[data-agentic-run-id="audit-live-a"]').dataset.agenticHistoryStatus };
    })()`);
    assert(conversationActions.label === '실행' && conversationActions.canContinue && conversationActions.backgroundStatus === 'running',
      'The selected conversation must be able to continue while the original run stays active: ' + JSON.stringify(conversationActions));
    await h.capture('background-conversation');
    await openHistory();
    await click(c,'[data-agentic-run-id="audit-live-a"]');
    assert(await c.evaluate("document.getElementById('startAgenticRunBtn').textContent.trim()==='중지'"), 'Returning to the running conversation must expose Stop');
    checks.push('Selection during a background run switches the composer and restores Stop on return');

    await seed();
    await input(c,'#agenticTaskPrompt','Undo 검사 ');
    await key(c,'ArrowLeft');
    await key(c,'End');
    await c.send('Input.insertText',{text:'보존할 입력'});
    await openAgenticCenterView(c, 'verification');
    await click(c,'#agenticCenterTab-conversation');
    await click(c,'#agenticTaskPrompt');
    await key(c,'z',2);
    assert((await snapshot()).text === 'Undo 검사 ', 'Native undo was reset by a tab switch');
    await c.send('Input.imeSetComposition',{text:'한',selectionStart:1,selectionEnd:1});
    await c.evaluate('window.__compositionNode=document.getElementById("agenticTaskPrompt");true;');
    await seed({...fixture,preserveMessages:true});
    assert(await c.evaluate('document.getElementById("agenticTaskPrompt")===window.__compositionNode && window.__compositionNode.dataset.composing==="true"'), 'Progress render interrupted IME');
    await c.send('Input.insertText',{text:'한글'});
    await waitFor(c,"document.getElementById('agenticTaskPrompt').dataset.composing!=='true'");
    assert((await snapshot()).text.includes('한글'), 'IME commit was lost');
    checks.push('Native Undo and Korean IME composition survive view/progress updates');

    await viewport(c,1440,900);
    const gitRoot = path.join(h.isolated.portableDir, 'git-review');
    fs.mkdirSync(gitRoot);
    const git = (...args) => execFileSync('git', args, { cwd: gitRoot, windowsHide: true, stdio: 'pipe' });
    git('init', '-q');
    fs.appendFileSync(path.join(gitRoot, '.git', 'info', 'exclude'), '\n.agentic/\n');
    const file = path.join(gitRoot, 'review.txt');
    fs.writeFileSync(file, 'before\n');
    git('add', '--', 'review.txt');
    git('-c', 'user.name=Agentic Smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'commit.gpgSign=false',
      '-c', 'core.hooksPath=' + path.join(gitRoot, '.git', 'no-hooks'), 'commit', '-q', '-m', 'Git review fixture');
    fs.writeFileSync(file, 'after\n');
    git('add', '--', 'review.txt');
    const registry = path.resolve(__dirname, '../src/agentic/workspaceRegistry.js');
    const workspace = await h.mainClient.evaluate(`process.mainModule.require(${JSON.stringify(registry)}).ensureAgenticWorkspace(${JSON.stringify(h.isolated.dataRoot)}, ${JSON.stringify(gitRoot)})`);
    await seed({ ...fixture, workspaceId: workspace.id, workspaceRootLabel: workspace.root, workspaceDisplayName: workspace.displayName });
    await openAgenticCenterView(c, 'changes');
    const reviewRoot = "document.getElementById('agenticChangesPanel')?.shadowRoot";
    await waitFor(c, `Boolean(${reviewRoot}?.querySelector('.file-main'))`);
    await waitFor(c, `Boolean(${reviewRoot}.querySelector('.code-cell.add'))`);
    await c.evaluate(`${reviewRoot}.querySelector('textarea').focus(); true;`);
    await c.send('Input.insertText', { text: '검토용 커밋 메시지' });
    await c.evaluate(`${reviewRoot}.querySelector('.file-main').click(); true;`);
    await waitFor(c, `Boolean(${reviewRoot}.querySelector('.code-cell.add'))`);
    const hit = await c.evaluate(`(() => {
      const root = ${reviewRoot}, e = root.querySelector('.primary-commit'), r = e.getBoundingClientRect();
      return {hit: !e.disabled && e.contains(root.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
        added: root.querySelectorAll('.code-cell.add code').length, removed: root.querySelectorAll('.code-cell.del code').length};
    })()`);
    assert(hit.hit && hit.added && hit.removed,'Git commit overlap/diff rendering: '+JSON.stringify(hit));
    const detailContrast = await c.evaluate(`(() => {
      const lum=rgb=>rgb.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');
      const pixel=(base,overlay)=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=base;ctx.fillRect(0,0,1,1);if(overlay){ctx.fillStyle=overlay;ctx.fillRect(0,0,1,1);}return [...ctx.getImageData(0,0,1,1).data];};
      const root = ${reviewRoot};
      return [...root.querySelectorAll('.code-cell.add code, .code-cell.del code')].map(e=>{
        const fg=lum(pixel(getComputedStyle(e).color));const bg=lum(pixel(getComputedStyle(e.parentElement).backgroundColor));
        return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
      });
    })()`);
    assert(detailContrast.every(value=>value>=4.5),'Light diff contrast: '+JSON.stringify(detailContrast));
    await h.capture('git-review');
    assert(await c.evaluate("!document.getElementById('agenticWorkInspector').inert"), 'Desktop inspector should be open by default');
    await click(c,'#agenticInspectorToggle');
    assert(await c.evaluate("document.getElementById('agenticWorkInspector').inert"), 'Desktop inspector did not collapse with its header toggle');
    await click(c,'#agenticInspectorToggle');
    assert(await c.evaluate("!document.getElementById('agenticWorkInspector').inert"), 'Desktop inspector did not open');
    await click(c,'#agenticWorkInspector [data-agentic-inspector-toggle]');
    assert(await c.evaluate("document.getElementById('agenticWorkInspector').inert"), 'Desktop inspector did not collapse');
    checks.push('Git commit field and button hit targets, diff colors, collapsible desktop inspector');
    await viewport(c,1280,720);
    await seed({...fixture,approvals:[{id:'usability-approval',runId:'audit-run-a',status:'pending',operation:'terminal',request:{tool:'terminal',input:{command:'npm.cmd run build'}}}],runs:fixture.runs.map(r=>r.runId==='audit-run-a'?{...r,status:'waiting_approval'}:r)});
    await waitFor(c,"document.activeElement?.getAttribute('data-agentic-approval-id')==='usability-approval'");
    const approval = await c.evaluate(`Array.from(document.querySelectorAll('[data-agentic-approval]')).map(e=>{const r=e.getBoundingClientRect();return {height:r.height,bottom:r.bottom,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};})`);
    assert(approval.length===2 && approval.every(row=>row.height>=40 && row.bottom<=720 && row.hit),'Approval actions: '+JSON.stringify(approval));
    await h.capture('approval-1280');
    checks.push('Approval arrival focuses its interrupt and exposes both 40px actions at 1280×720');
    const errors = await c.evaluate('window.__usabilityErrors');
    assert(errors.length===0,'Renderer exception: '+JSON.stringify(errors));
    fs.writeFileSync(path.join(h.outputDir,'results.json'),JSON.stringify({ok:true,checks,measurements},null,2));
    console.log(JSON.stringify({ok:true,checks,output:h.outputDir}));
  } finally { await h.close(); }
}
main().catch((error)=>{console.error('SMOKE FAIL: '+error.stack);process.exitCode=1;});
