/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
const { chromium } = require('playwright');

async function checkFocus(page) {
  const emptyPicker = '.agentic-empty-state [data-agentic-workspace-picker]';
  const canvasPicker = '[data-agentic-workspace-actions="canvas"] [data-agentic-workspace-picker]';
  const projectMenu = '#agenticProjectMenuToggle';
  const action = (name) => `[data-agentic-ssh-action="${name}"]`;
  const focused = (selector) => page.evaluate(selector => document.activeElement.matches(selector), selector);
  const press = (key) => page.keyboard.press(key);
  async function open(selector) {
    if (selector === canvasPicker) await page.locator(projectMenu).click();
    await page.locator(selector).focus();
    assert.ok(await focused(selector), 'Opener was not focusable: ' + selector);
    await press('Enter');
    assert.ok(await focused(action('local')), 'Project picker must initially focus the local folder action');
  }
  async function cycle(first, last) {
    await page.locator(last).focus();
    await press('Tab');
    assert.ok(await focused(first), 'Tab must wrap to ' + first);
    await press('Shift+Tab');
    assert.ok(await focused(last), 'Shift+Tab must wrap to ' + last);
  }

  await open(emptyPicker);
  await page.locator('[data-agentic-ssh-sheet]').evaluate(dialog => dialog.focus());
  await press('Shift+Tab');
  assert.ok(await focused(action('refresh')), 'Shift+Tab from the dialog surface must stay inside');
  await cycle(action('close'), action('refresh'));
  const newTask = page.locator('#newAgenticConversationBtn');
  await page.locator(emptyPicker).evaluate(button => button.focus());
  assert.ok(await focused(action('refresh')), 'The open picker must block focus on the background');
  const quick = page.locator('#agenticSshQuickConnect');
  await quick.fill('dev@example');
  await quick.evaluate(input => input.setSelectionRange(1, 5, 'backward'));
  await page.evaluate(() => (window as any).pickerBridge.finishTargets({ targets: [{ id: 'dev', label: 'Development' }] }));
  await page.locator(action('connect-target')).waitFor();
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  const noTransitions = await page.addStyleTag({ content: '.agentic-ssh-sheet * { transition: none !important; }' });
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    for (const selector of ['.agentic-ssh-save-profile', '.agentic-ssh-row-copy strong', '.agentic-ssh-row-copy small',
      '.agentic-workspace-entry-copy small', '.agentic-ssh-refresh-btn']) {
      for (const state of ['normal', 'hover']) {
        if (state === 'hover') await page.locator(selector).first().hover();
        else await page.mouse.move(0, 0);
        const ratio = await contrast(page, selector);
        assert.ok(ratio >= 4.5, `${theme} ${selector} ${state} contrast: ${ratio.toFixed(2)}`);
      }
    }
  }
  await noTransitions.evaluate(style => style.remove());
  await page.evaluate(theme => {
    if (theme === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
  }, originalTheme);
  assert.ok(await focused('#agenticSshQuickConnect'), 'Delayed target loading must preserve the active field');
  assert.deepEqual(await quick.evaluate(input => [input.value, input.selectionStart, input.selectionEnd, input.selectionDirection]),
    ['dev@example', 1, 5, 'backward'], 'Delayed target loading discarded an edit or selection');
  await press('Escape');
  assert.ok(await focused(emptyPicker), 'Escape must restore the empty-state opener');

  await open(emptyPicker);
  await press('Enter');
  await page.locator(projectMenu).waitFor({ state: 'visible' });
  assert.ok(await focused(projectMenu), 'Successful local selection must focus the new project menu');
  await open(canvasPicker);
  await quick.fill('development');
  await press('Enter');
  await page.evaluate(() => (window as any).pickerBridge.host({ challengeId: 'host', connectionAttemptId: 'one', host: 'example', port: 22, keyType: 'key', fingerprint: 'test' }));
  await page.locator(action('close')).evaluate(button => button.focus());
  assert.ok(await focused(action('host-cancel')), 'Host verification must initially focus cancel');
  await cycle(action('host-cancel'), action('host-trust'));
  await page.evaluate(() => (window as any).pickerBridge.host({ challengeId: 'next-host', connectionAttemptId: 'one', host: 'another', port: 22, keyType: 'key', fingerprint: 'another-test' }));
  assert.ok(await focused(action('host-cancel')), 'A new host challenge must return to cancel');
  await press('Tab');
  await press('Enter');
  await page.evaluate(() => (window as any).pickerBridge.auth({ challengeId: 'auth', connectionAttemptId: 'one', prompts: [{ text: 'User', echo: true }, { text: 'Code', echo: false }] }));
  const answers = page.locator('[data-agentic-ssh-auth-answer]');
  assert.ok(await answers.first().evaluate(input => input === document.activeElement), 'Authentication must initially focus the first answer');
  await answers.first().fill('user');
  await answers.last().fill('test-code');
  await page.evaluate(() => (window as any).__agenticSmokeRender.refreshView());
  assert.equal(await answers.first().inputValue(), 'user');
  assert.equal(await answers.last().inputValue(), 'test-code');
  assert.ok(await answers.last().evaluate(input => input === document.activeElement), 'Rerender must retain the active authentication field');
  await press('Tab');
  await press('Tab');
  assert.ok(await answers.first().evaluate(input => input === document.activeElement), 'Authentication tab cycle escaped the prompt');
  await press('Escape');
  assert.ok(await focused(projectMenu), 'Closing must restore the project menu trigger');
  await newTask.focus();
  await page.evaluate(() => (window as any).pickerBridge.rejectConnect(new Error('canceled')));
  assert.ok(await focused('#newAgenticConversationBtn'), 'Late connection cancellation must leave the new keyboard focus alone');

  const historyPicker = '[data-agentic-workspace-actions="history"] [data-agentic-workspace-picker]';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#agenticTaskInboxToggle').click();
  await page.locator('.agentic-history-project summary').click();
  await open(historyPicker);
  await page.locator(action('close')).click();
  assert.ok(await focused(historyPicker), 'Closing must restore the history opener');
  await press('Escape');

  await open(canvasPicker);
  await quick.fill('development');
  await press('Enter');
  await page.evaluate(() => (window as any).pickerBridge.finishConnect({ connectionAttemptId: 'two', home: '/home/test' }));
  const remotePath = page.locator('#agenticSshRemotePath');
  await remotePath.fill('/draft');
  await page.evaluate(() => (window as any).pickerBridge.finishDirectory('/home/actual', '/home'));
  assert.equal(await remotePath.inputValue(), '/draft', 'Loading a directory must preserve edits made during the request');
  await page.locator(action('parent')).click();
  await page.evaluate(() => (window as any).pickerBridge.finishDirectory('/home', '/'));
  assert.equal(await remotePath.inputValue(), '/home', 'Explicit navigation must show the newly loaded parent path');
  await press('Escape');
  assert.ok(await focused(projectMenu));
}

async function contrast(page, selector) {
  return page.locator(selector).first().evaluate(element => {
    const ctx = document.createElement('canvas').getContext('2d');
    const backgrounds = [];
    for (let node = element; node; node = node.parentElement) backgrounds.push(getComputedStyle(node).backgroundColor);
    for (const color of backgrounds.reverse()) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); }
    const luminance = () => Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (byte: number) => {
      const value = byte / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const background = luminance();
    ctx.fillStyle = getComputedStyle(element).color;
    ctx.fillRect(0, 0, 1, 1);
    const foreground = luminance();
    return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
  });
}

async function checkWikiReview(page) {
  const panel = page.locator('[data-agentic-wiki-review]');
  await page.locator('[data-agentic-review-tab="wiki"]').click();
  const search = panel.getByRole('searchbox');
  await search.fill('키보드');
  await search.press('Enter');
  const file = panel.locator('[data-wiki-path="wiki/keys.md"]');
  await file.click();
  assert.equal(await panel.locator('mark').innerText(), '키보드');
  assert.equal(await panel.locator('img').count(), 0, 'Wiki source must remain text');
  await page.evaluate(() => (window as any).__agenticSmokeRender.refreshView({ preserveMessages: true }));
  assert.equal(await search.inputValue(), '키보드');
  assert.equal(await panel.locator('mark').innerText(), '키보드');
  await search.fill('no-match');
  await search.press('Enter');
  await panel.getByText('일치하는 문서가 없습니다.').waitFor();
  assert.equal(await panel.locator('article').isVisible(), false, 'Previous source must not remain visible after a new search');
  assert.equal(await page.locator('#agenticConversationPanel').isVisible(), true);
}

async function main() {
  const renderer = path.resolve('renderer');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(pathToFileURL(path.join(renderer, 'index.html')).href);
    const styleDir = path.join(renderer, 'styles-v3');
    const styles = [path.join(renderer, 'styles.css'), ...(await fs.readdir(styleDir)).filter(file => file.endsWith('.css')).sort().map(file => path.join(styleDir, file))];
    await page.addStyleTag({ content: (await Promise.all(styles.map(file => fs.readFile(file, 'utf8')))).join('\n') });
    await page.evaluate(() => {
      localStorage.setItem('personal-archive:agentic-smoke-render-hook', '1');
      const bridge: any = {};
      (window as any).pickerBridge = bridge;
      (window as any).appApi = {
        listAgenticWorkspaces: async () => ({ workspaces: [] }),
        wikiListDocs: async ({ query }) => query === '키보드' ? [{ path: 'wiki/keys.md', title: '키보드 탐색' }] : [],
        wikiGetDoc: async ({ path }) => ({ path, title: '키보드 탐색', body_markdown: '검색 결과는 키보드로 이동합니다. <img src="missing">' }),
        selectAgenticWorkspace: async () => ({ workspace: { id: 'selected', kind: 'local', displayName: 'Test project', rootLabel: '/test' } }),
        readAgenticDrafts: async () => ({ activeThreadId: '', drafts: [] }),
        saveAgenticDraft: async () => ({}),
        listAgenticSshTargets: () => new Promise(resolve => { bridge.finishTargets = resolve; }),
        connectAgenticSshTarget: () => new Promise((resolve, reject) => { bridge.finishConnect = resolve; bridge.rejectConnect = reject; }),
        listAgenticSshRemoteDirectory: request => new Promise(resolve => {
          bridge.finishDirectory = (path, parent) => resolve({ ...request, path, parent, entries: [] });
        }),
        trustAgenticSshHost: async () => ({}),
        cancelAgenticSshConnection: async () => ({}),
        onAgenticSshAuthPrompt: handler => { bridge.auth = handler; },
        onAgenticSshHostVerificationRequired: handler => { bridge.host = handler; }
      };
    });
    const bundle = await esbuild.build({ entryPoints: [path.join(renderer, 'app.ts')], platform: 'browser', bundle: true, loader: { '.css': 'text' }, write: false });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.locator('[data-view="agentic"]').evaluate(button => button.click());
    await checkFocus(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const historyRatio = await contrast(page, '.agentic-history-empty');
    assert.ok(historyRatio >= 4.5, `Dark history text contrast: ${historyRatio.toFixed(2)}`);
    await page.evaluate(() => (window as any).__agenticSmokeRender.renderRun({ runId: 'empty-plan', status: 'completed', events: [] }));
    assert.equal(await page.locator('#agenticInspectorToggle').getAttribute('aria-expanded'), 'true');
    await page.locator('[data-agentic-review-tab="activity"]').click();
    const planRatio = await contrast(page, '#agenticTodoInspectorMount .empty-note');
    assert.ok(planRatio >= 4.5, `Dark plan text contrast: ${planRatio.toFixed(2)}`);
    await checkWikiReview(page);
    console.log(JSON.stringify({ ok: true, historyRatio, planRatio }));
  } finally { await browser.close(); }
}

main().catch(err => { console.error(`SMOKE FAIL: ${err.message || err}`); process.exitCode = 1; });
