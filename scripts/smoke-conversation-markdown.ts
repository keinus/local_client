/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
const { chromium } = require('playwright');
const { buildChatMarkdown } = require('./build-chat-markdown');
const { checkAgenticStreamMarkdown } = require('./fixtures/agentic-stream-markdown');

async function checkAgenticAnchors(page) {
  const filler = Array.from({ length: 45 }, (_, i) => `본문 문단 ${i + 1}`).join('\n\n');
  const answer = ['[결과로 이동](#결과)', filler, '## 결과', filler, '[위쪽 결과](#%EA%B2%B0%EA%B3%BC)'].join('\n\n');
  await page.evaluate(answer => (window as any).__agenticSmokeRender.renderRuns({
    selectedRunId: 'current', activeRunId: 'current',
    runs: [
      { runId: 'previous', startedAt: 1, status: 'completed', finalText: '## 결과' },
      { runId: 'current', startedAt: 2, status: 'completed', finalText: answer }
    ]
  }), answer);
  const transcript = page.locator('#agenticMessages');
  const heading = transcript.locator('[data-agentic-segment-run-id="current"] h2[id="결과"]');
  await heading.waitFor();
  assert.equal(await transcript.locator('h2[id="결과"]').count(), 2, 'Fixture must include duplicate headings in different answers');
  await page.waitForFunction(() => {
    const scroll = (window as any).__agenticSmokeRender.scrollSnapshot();
    return scroll.pinned && scroll.distanceFromBottom <= 1 && scroll.maxTop > scroll.clientHeight;
  });

  const position = () => heading.evaluate(el => {
    const box = el.closest('#agenticMessages');
    return { offset: Math.round(el.getBoundingClientRect().top - box.getBoundingClientRect().top), top: box.scrollTop, height: box.clientHeight };
  });
  const before = await position();
  assert.ok(before.offset < 0, 'Target must start above the pinned reader');
  await transcript.getByRole('link', { name: '위쪽 결과', exact: true }).click();
  const after = await position();
  assert.ok(after.offset >= -2 && after.offset < after.height && after.top < before.top,
    `A hash link must scroll its own answer into view: ${JSON.stringify({ before, after })}`);
  assert.ok(await heading.evaluate(el => document.activeElement === el), 'The linked heading must receive focus');
  const keptPosition = await page.evaluate(async () => {
    const hook = (window as any).__agenticSmokeRender;
    hook.refreshView({ preserveMessages: true, refreshRunId: 'current' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return hook.scrollSnapshot();
  });
  assert.ok(!keptPosition.pinned && Math.abs(keptPosition.scrollTop - after.top) <= 2,
    'Refreshing Agentic must keep the reader at the linked heading: ' + JSON.stringify(keptPosition));
  await transcript.getByRole('link', { name: '결과로 이동', exact: true }).focus();
  assert.ok((await position()).offset > after.height, 'Target must be below the top link');
  await page.keyboard.press('Enter');
  const keyboard = await position();
  assert.ok(keyboard.offset >= -2 && keyboard.offset < keyboard.height && await heading.evaluate(el => el === document.activeElement),
    'Enter must navigate down to the same heading: ' + JSON.stringify(keyboard));
  return { before, after, keyboard, retainedScrollTop: keptPosition.scrollTop };
}

async function checkChatAnchors(page) {
  await page.locator('[data-view="workspace"]').click();
  await page.evaluate(() => (window as any).__chatSmokeRender.renderConversation({ messages: [
    { role: 'assistant', content: '## 결과' },
    { role: 'assistant', thinking: '## 결과\n\n[추론 결과](#결과)', content: [
      '[답변 결과](#결과)', '## 결과', '[특수문자](#part%3A2.1)',
      '<details><summary>접힌 결과</summary><h3 id="part:2.1">세부 결과</h3></details>',
      '[없는 대상](#openNavBtn)', '[잘못된 인코딩](#%E0%A4%A)', '각주[^검증]', '[^검증]: 각주 본문'
    ].join('\n\n') }
  ] }));
  const message = page.locator('#chatMessages .message.assistant').last();
  await message.locator('.message-think-summary').click();
  await message.getByRole('link', { name: '추론 결과' }).click();
  assert.ok(await message.locator('.message-think-markdown h2').evaluate(el => el === document.activeElement));
  await message.getByRole('link', { name: '답변 결과' }).click();
  assert.ok(await message.locator('.message-body > h2').evaluate(el => el === document.activeElement),
    'The answer link must skip the same heading inside expanded thinking');
  await message.getByRole('link', { name: '특수문자' }).click();
  assert.ok(await message.locator('h3').evaluate(el => el === document.activeElement), 'Encoded punctuation must resolve to the sanitized HTML anchor');
  assert.ok(await message.locator('h3').isVisible(), 'The target inside collapsed details must become visible');
  const footnote = message.locator('a[data-footnote-ref]');
  const definition = message.locator('.footnotes li');
  await footnote.click();
  assert.ok(await definition.evaluate(el => el === document.activeElement),
    `Footnote ${await footnote.getAttribute('href')} must focus ${await definition.getAttribute('id')}`);
  await message.locator('a[data-footnote-backref]').click();
  assert.ok(await footnote.evaluate(el => el === document.activeElement), 'The footnote backlink must return to its reference');
  for (const name of ['없는 대상', '잘못된 인코딩']) {
    const link = message.getByRole('link', { name });
    await link.focus();
    await page.keyboard.press('Enter');
    assert.ok(await link.evaluate(el => el === document.activeElement), 'An unresolved link must leave focus at the link');
  }
  const popup = page.context().waitForEvent('page', { timeout: 700 }).then(tab => tab.url(), err => {
    if (err.name !== 'TimeoutError') throw err;
    return null;
  });
  await message.getByRole('link', { name: '답변 결과' }).click({ button: 'middle' });
  assert.equal(await popup, null, 'Middle-clicking a local fragment must keep the application in its current tab');
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const renderer = path.join(root, 'renderer');
  const stylesDir = path.join(renderer, 'styles-v3');
  const styles = [path.join(renderer, 'styles.css'), ...(await fs.readdir(stylesDir))
    .filter(file => file.endsWith('.css')).sort().map(file => path.join(stylesDir, file))];
  const [markdown, app, css] = await Promise.all([
    buildChatMarkdown({ rootDir: root, write: false }),
    esbuild.build({ entryPoints: [path.join(renderer, 'app.ts')], platform: 'browser', bundle: true, write: false, loader: { '.css': 'text' } }),
    Promise.all(styles.map(file => fs.readFile(file, 'utf8')))
  ]);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const url = pathToFileURL(path.join(renderer, 'index.html')).href;
    await page.goto(url);
    await page.addStyleTag({ content: css.join('\n') });
    await page.evaluate(() => {
      localStorage.setItem('personal-archive:agentic-smoke-render-hook', '1');
      localStorage.setItem('personal-archive:chat-smoke-render-hook', '1');
    });
    await page.addScriptTag({ content: markdown });
    await page.addScriptTag({ content: app.outputFiles[0].text });

    await checkChatAnchors(page);
    assert.equal(page.url(), url, 'Local fragments must keep the application URL');
    const anchors = await checkAgenticAnchors(page);
    await checkAgenticStreamMarkdown(page);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, ...anchors }));
  } finally {
    await browser.close();
  }
}

main().catch(err => {
  console.error(`SMOKE FAIL: ${err.message || err}`);
  process.exitCode = 1;
});
