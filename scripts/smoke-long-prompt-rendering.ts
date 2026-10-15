/* eslint-disable no-console */
const { createHarness, waitFor, click, input, key, viewport, assert, sleep } = require('./chat-usability-smoke-utils');

// Many hard line breaks reproduced the IME stall; a single long line did not.
const longText = Array.from({ length: 4000 }, (_, index) => (
  `${String(index).padStart(4, '0')} 긴 본문 입력 검증 abc 123 `.padEnd(24, 'x').slice(0, 24)
)).join('\n');

async function main() {
  const h = await createHarness('long-prompt-rendering');
  const c = h.client;
  const measurements = [];
  try {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('personal-archive:agentic-smoke-render-hook','1');" });
    await c.send('Page.reload');
    await waitFor(c, "window.__chatSmokeRender && window.__agenticSmokeRender && document.getElementById('chatPrompt')?.shadowRoot?.querySelector('textarea')");
    await viewport(c, 1440, 1000);
    await sleep(1200);
    const identity = await c.evaluate('({url:location.href,title:document.title,content:document.body.innerText.length})');
    assert(identity.url.includes('index.html') && identity.title && identity.content > 100, 'Renderer page identity / content missing');

    for (const surface of ['chat', 'agentic']) {
      if (surface === 'chat') await h.seed({ threadId: 'long-chat', messages: [] });
      else await c.evaluate("window.__agenticSmokeRender.renderRuns({threadId:'long-agentic',runs:[]});true;");
      const id = surface === 'chat' ? 'chatPrompt' : 'agenticTaskPrompt';
      const selector = '#' + id;
      await input(c, selector, longText);
      await c.evaluate(`(() => {const p=document.getElementById('${id}');p.setSelectionRange(p.value.length,p.value.length);p.focus();return true;})()`);
      const before = await c.evaluate(`(() => {
        const p=document.getElementById('${id}'), buffer=p.shadowRoot.querySelector('textarea');
        return {chars:p.value.length,bufferChars:buffer.value.length,lines:p.shadowRoot.querySelectorAll('.CodeMirror-line').length,height:p.getBoundingClientRect().height};
      })()`);
      assert(before.chars === longText.length && before.bufferChars < 1000, surface + ': full document remained in the native IME buffer');
      assert(before.lines < 100, surface + ': offscreen lines were not virtualized');
      assert(before.height <= (surface === 'chat' ? 240 : 120), surface + ': compact height cap regressed');

      const timings = [];
      for (const text of ['ㅎ', '하', '한']) {
        const started = performance.now();
        await c.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
        timings.push(Math.round((performance.now() - started) * 10) / 10);
        await sleep(25);
      }
      assert(await c.evaluate(`document.getElementById('${id}').dataset.composing==='true'`), surface + ': composition state missing');
      await key(c, 'Enter');
      assert(h.requests.length === 0, surface + ': IME confirmation submitted the prompt');
      await c.send('Input.insertText', { text: '한글' });
      await waitFor(c, `document.getElementById('${id}').dataset.composing!=='true'`);
      assert(await c.evaluate(`document.getElementById('${id}').value===${JSON.stringify(longText + '한글')}`), surface + ': long document changed during IME');
      const median = [...timings].sort((a, b) => a - b)[1];
      // A generous budget tolerates CI variance but catches the seconds-long regression.
      assert(median < 500, surface + ': IME latency budget exceeded: ' + JSON.stringify(timings));
      measurements.push({ surface, ...before, imeMs: timings });
      await h.capture(surface + '-long-ime');

      // Edit in the middle, including a newline, then exercise the editor's real undo/redo.
      await c.evaluate(`(() => {const p=document.getElementById('${id}');p.value=${JSON.stringify(longText)};p.setSelectionRange(49996,50004,'backward');p.focus();return true;})()`);
      await c.send('Input.insertText', { text: '중간 수정\n' });
      const edited = longText.slice(0, 49996) + '중간 수정\n' + longText.slice(50004);
      assert(await c.evaluate(`document.getElementById('${id}').value===${JSON.stringify(edited)}`), surface + ': selection replacement corrupted the document');
      await key(c, 'z', 2);
      assert(await c.evaluate(`document.getElementById('${id}').value===${JSON.stringify(longText)}`), surface + ': Undo lost pasted content');
      await key(c, 'y', 2);
      assert(await c.evaluate(`document.getElementById('${id}').value===${JSON.stringify(edited)}`), surface + ': Redo lost the middle edit');

      // Exercise clipboard handling as well as Chromium's native insertion/IME path above.
      await c.evaluate(`(() => {
        const p=document.getElementById('${id}');p.value='';p.focus();
        const clipboardData=new DataTransfer();clipboardData.setData('text/plain',${JSON.stringify(longText)});
        p.shadowRoot.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true,composed:true}));
        return true;
      })()`);
      assert(await c.evaluate(`document.getElementById('${id}').value===${JSON.stringify(longText)}`), surface + ': clipboard paste lost content');
      assert(await c.evaluate(`document.getElementById('${id}').shadowRoot.querySelector('textarea').value.length<1000`), surface + ': paste left a large native buffer');

      // Long -> short must shrink again, and both themes must fit a narrow window.
      await input(c, selector, '짧은 질문');
      await sleep(150);
      assert(await c.evaluate(`document.getElementById('${id}').getBoundingClientRect().height<=80`), surface + ': short editor did not shrink');
      await click(c, '[data-theme-choice="light"]');
      await viewport(c, 480, 800);
      assert(await c.evaluate('document.documentElement.scrollWidth<=innerWidth+1'), surface + ': narrow layout overflow');
      await h.capture(surface + '-short-narrow');
      await viewport(c, 1440, 1000);
      await click(c, '[data-theme-choice="dark"]');
    }
    const errors = await c.evaluate('window.__usabilityErrors');
    assert(!errors.length, 'Renderer errors: ' + JSON.stringify(errors));
    console.log(JSON.stringify({ ok: true, identity, measurements, checks: ['100k chars / 4000 lines', 'bounded IME buffer and visible DOM', 'native Korean composition without submission', 'middle selection / undo / redo', 'clipboard paste', 'short autosize', 'desktop and narrow themes'], outputDir: h.outputDir }));
  } catch (error) {
    await h.capture('failure');
    console.error('UI evidence: ' + h.outputDir);
    throw error;
  } finally { await h.close(); }
}

main().catch((error) => { console.error('SMOKE FAIL: ' + error.stack); process.exitCode = 1; });
