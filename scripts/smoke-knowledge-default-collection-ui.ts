/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const { seedLegacyRawDocs } = require('./knowledge-legacy-fixture');
const { assert, findFreePort, createIsolatedElectronEnv, waitForDebugger, pickPageTarget, CdpClient } = require('./cdp-smoke-utils');
const { waitForReady, setViewport, stopElectron, cleanupPortableDir } = require('./smoke-knowledge-living-catalog-ui');

const repoRoot = path.resolve(__dirname, '..', '..');

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function waitFor(client, expression) {
  return evaluate(client, `(async () => {
    const started = Date.now();
    while (Date.now() - started < 15000) {
      const value = (${expression});
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw new Error('default_collection_ui_timeout: ' + ${JSON.stringify(expression)});
  })()`);
}

async function openOrganizer(client, selector) {
  await evaluate(client, `document.querySelector(${JSON.stringify(selector)}).click()`);
  await waitFor(client, `document.querySelector('[data-knowledge-organizer-dialog]')?.open`);
}

async function chooseTarget(client, target) {
  await evaluate(client, `(() => {
    const select = document.querySelector('[data-knowledge-organizer-target]');
    select.value = ${JSON.stringify(target)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-knowledge-living-catalog-default-');
  seedLegacyRawDocs(isolated.dataRoot, [{"path":"raw/keep.md","title":"원본 보관","bodyMarkdown":"# 원본 보관"}]);
  const evidenceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-default-collection-qa-'));
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: repoRoot, env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let client;
  const errors = [];
  const screenshots = [];
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-8000); });
  try {
    await waitForDebugger(port);
    const page = await pickPageTarget(port);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    client.ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args);
    });
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await waitForReady(client);
    await evaluate(client, `(async () => {
      await window.appApi.wikiInit();
      await window.appApi.wikiCreateFolder({ layer: 'wiki', path: 'wiki/team', name: 'team' });
      await window.appApi.wikiCreateFolder({ layer: 'wiki', path: 'wiki/team/archive', name: 'archive' });
      for (const [path, title, bodyMarkdown] of [
        ['wiki/first.md', '최상위 지식 하나', '# 첫 문서'],
        ['wiki/second.md', '최상위 지식 둘', '# 둘째 문서'],
        ['wiki/team/keep.md', '다른 컬렉션 문서', '# 유지 문서\\n\\n[[wiki/first.md]]'],
        ['wiki/team/archive/keep.md', '하위 컬렉션 문서', '# 유지 문서']
      ]) await window.appApi.wikiCreateDoc({ layer: 'wiki', path, title, bodyMarkdown, type: 'concept', managementMode: 'human_curated' });
    })()`);
    await client.send('Page.reload');
    await waitForReady(client);
    await setViewport(client, 1586, 992);
    await evaluate(client, `document.querySelector('#menu [data-view="knowledge"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 4`);
    const identity = await evaluate(client, `({ url: location.href, title: document.title, heading: document.querySelector('#knowledgeCatalogTitle')?.textContent })`);
    assert(identity.url.includes('index.html') && identity.title && identity.heading, 'the Knowledge page must render meaningful content');
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 2`);
    const rootPaths = await evaluate(client, `[...document.querySelectorAll('.knowledge-catalog-row')].map(row => row.dataset.wikiCatalogOpen)`);
    assert(rootPaths.every((value) => ['wiki/first.md', 'wiki/second.md'].includes(value)), 'default collection must exclude nested documents');
    const capture = async (name) => {
      const result = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      const filePath = path.join(evidenceDir, name);
      fs.writeFileSync(filePath, Buffer.from(result.data, 'base64'));
      screenshots.push(filePath);
    };
    await capture('default-collection-desktop.png');
    await openOrganizer(client, '[data-knowledge-organize="wiki"]');
    await capture('default-collection-management.png');
    await evaluate(client, `window.confirm = () => false; document.querySelector('[data-knowledge-organizer-delete]').click()`);
    await waitFor(client, `!document.querySelector('[data-knowledge-organizer-dialog] fieldset')?.disabled`);
    assert((await evaluate(client, `window.appApi.wikiListDocs({ layer: 'wiki' })`)).length === 4, 'canceling deletion must preserve documents');
    await chooseTarget(client, 'wiki/team/archive');
    await evaluate(client, `document.querySelector('[data-knowledge-organizer-move]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-organizer-dialog]')?.textContent.includes('이동했습니다.')`);
    const moved = await evaluate(client, `(async () => ({
      roots: (await window.appApi.wikiListTreeChildren({ layer: 'wiki', parentPath: 'wiki' })).direct_doc_count,
      first: await window.appApi.wikiGetDoc({ path: 'wiki/team/archive/first.md' }),
      second: await window.appApi.wikiGetDoc({ path: 'wiki/team/archive/second.md' }),
      reference: await window.appApi.wikiGetDoc({ path: 'wiki/team/keep.md' })
    }))()`);
    assert(moved.roots === 0 && moved.first && moved.second, 'move all must move both root documents');
    assert(moved.reference.body_markdown.includes('[[wiki/team/archive/first.md]]'), 'moving root documents must preserve backlinks');
    await evaluate(client, `document.querySelector('[data-knowledge-organizer-close]').click(); document.querySelector('[data-knowledge-toggle-collection="wiki/team"]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-collection="wiki/team/archive"]')`);
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki/team/archive"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 3`);
    await openOrganizer(client, '.knowledge-catalog-row [data-knowledge-organize="wiki/team/archive/first.md"]');
    await chooseTarget(client, 'wiki');
    await evaluate(client, `document.querySelector('[data-knowledge-organizer-move]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-organizer-dialog]')?.textContent.includes('이동했습니다.')`);
    await evaluate(client, `document.querySelector('[data-knowledge-organizer-close]').click()`);
    assert(await evaluate(client, `document.querySelector('#knowledgeCatalogTitle')?.textContent.includes('기본 컬렉션') && document.querySelectorAll('.knowledge-catalog-row').length === 1`), 'moving back to default must select its catalog');
    await setViewport(client, 390, 844);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 1`);
    assert(await evaluate(client, `document.documentElement.scrollWidth <= innerWidth + 1`), 'mobile default catalog must not overflow');
    await capture('default-collection-mobile.png');
    await setViewport(client, 1586, 992);
    await openOrganizer(client, '[data-knowledge-organize="wiki"]');
    await evaluate(client, `window.confirm = () => true; document.querySelector('[data-knowledge-organizer-delete]').click()`);
    await waitFor(client, `!document.querySelector('[data-knowledge-organizer-dialog]') && document.querySelectorAll('.knowledge-catalog-row').length === 0`);
    const preserved = await evaluate(client, `(async () => ({
      paths: (await window.appApi.wikiListDocs({ layer: 'wiki' })).map(doc => doc.path),
      raw: await window.appApi.wikiGetDoc({ path: 'raw/keep.md' }),
      system: await window.appApi.wikiGetDoc({ path: 'index.md' })
    }))()`);
    assert(preserved.paths.length === 3 && preserved.paths.includes('wiki/team/keep.md') && preserved.paths.includes('wiki/team/archive/keep.md') && preserved.paths.includes('wiki/team/archive/second.md'), 'default deletion must preserve every other collection document');
    assert(preserved.raw && preserved.system, 'default deletion must preserve Source and system documents');
    await openOrganizer(client, '[data-knowledge-organize="wiki"]');
    assert(await evaluate(client, `document.querySelector('[data-knowledge-organizer-delete]').disabled && document.querySelector('[data-knowledge-organizer-move]').disabled`), 'empty default collection must disable its document actions');
    await evaluate(client, `document.querySelector('[data-knowledge-organizer-close]').click(); window.appApi.wikiCreateDoc({ layer: 'wiki', path: 'wiki/new.md', title: '새 최상위 지식', bodyMarkdown: '# 새 지식' })`);
    await client.send('Page.reload');
    await waitForReady(client);
    await evaluate(client, `document.querySelector('#menu [data-view="knowledge"]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-collection="wiki"]')`);
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki"]').click()`);
    await waitFor(client, `document.querySelector('.knowledge-catalog-row')?.dataset.wikiCatalogOpen === 'wiki/new.md'`);
    assert(errors.length === 0, `renderer errors: ${JSON.stringify(errors)}`);
    console.log(JSON.stringify({ ok: true, identity, viewports: ['1586x992', '390x844'], checks: ['root membership', 'cancel delete', 'move all', 'backlinks', 'move back', 'delete scope', 'empty collection', 'new document after reload'], screenshots }));
  } catch (err) {
    if (stderr) console.error(stderr);
    throw err;
  } finally {
    client?.close();
    await stopElectron(child);
    await cleanupPortableDir(isolated.portableDir);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message || err}`);
  process.exit(1);
});
