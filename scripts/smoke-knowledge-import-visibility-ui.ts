/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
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
    while (Date.now() - started < 30000) {
      if (${expression}) return true;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('import_visibility_timeout: ' + ${JSON.stringify(expression)});
  })()`);
}

async function main() {
  const isolated = await createIsolatedElectronEnv('local-rag-knowledge-living-catalog-import-');
  const config = loadRuntimeConfig(isolated.dataRoot);
  config.wiki.searchSyncMode = 'manual';
  saveRuntimeConfig(isolated.dataRoot, config);
  const sourceRoot = path.join(isolated.portableDir, 'markdown');
  fs.mkdirSync(path.join(sourceRoot, 'a-small'), { recursive: true });
  fs.mkdirSync(path.join(sourceRoot, 'a-small', 'deeper'), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'a-small', 'deeper', 'nested.md'), '# Nested document\n\nDepth two.', 'utf8');
  fs.mkdirSync(path.join(sourceRoot, 'z-large'), { recursive: true });
  const targetPath = 'wiki/import-visibility/a-small/한글 문서 [초안] #1 100%.md';
  fs.writeFileSync(path.join(sourceRoot, 'a-small', path.posix.basename(targetPath)), '# Z imported document\n\nVisible before indexing.', 'utf8');
  for (let index = 0; index < 2005; index += 1) {
    const number = String(index).padStart(4, '0');
    fs.writeFileSync(path.join(sourceRoot, 'z-large', `page-${number}.md`), `# A page ${number}\n\nImported content.`, 'utf8');
  }
  // This suite measures catalog pagination over already saved documents. Import
  // generation and explicit save are covered by smoke-knowledge-import-generation-ui.
  const seeded=spawnSync(process.execPath,[path.join(__dirname,'run-electron-node.js'),__filename,'--seed-catalog',isolated.dataRoot,sourceRoot],{cwd:repoRoot,windowsHide:true,encoding:'utf8'});
  assert(seeded.status===0,'catalog fixture failed: '+seeded.stderr);
  const evidenceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-import-visibility-qa-'));
  const port = await findFreePort();
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: repoRoot, env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let client;
  const errors = [];
  const screenshots = [];
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-4000); });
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
    await setViewport(client, 1586, 992);
    await evaluate(client, `document.querySelector('#menu [data-view="knowledge"]').click()`);
    assert(await evaluate(client, `window.appApi.wikiStats().then(stats => stats.searchPending >= 2007)`), 'fixture must remain pending search indexing');
    await client.send('Page.reload');
    await waitForReady(client);
    await evaluate(client, `document.querySelector('#menu [data-view="knowledge"]').click()`);
    const identity = await evaluate(client, `({ url: location.href, title: document.title })`);
    assert(identity.url.includes('index.html') && identity.title === '개인 기록', 'expected Private Archive page');
    const capture = async (name) => {
      const result = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      const filePath = path.join(evidenceDir, name);
      fs.writeFileSync(filePath, Buffer.from(result.data, 'base64'));
      screenshots.push(filePath);
    };
    await waitFor(client, `document.querySelector('[data-knowledge-collection="wiki/import-visibility"]')`);
    assert(await evaluate(client, `!document.querySelector('[data-knowledge-collection="wiki/import-visibility/a-small"]')`), 'collections must start collapsed');
    await evaluate(client, `document.querySelector('[data-knowledge-toggle-collection="wiki/import-visibility"]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-collection="wiki/import-visibility/a-small"]')`);
    assert(await evaluate(client, `!document.querySelector('[data-knowledge-collection="wiki/import-visibility/a-small/deeper"]')`), 'expansion must reveal only one depth');
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki/import-visibility/a-small"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 1`);
    assert(await evaluate(client, `document.querySelector('.knowledge-catalog-row')?.dataset.wikiCatalogOpen === ${JSON.stringify(targetPath)}`), 'older imported collection must contain its document');
    for (const sort of ['title', 'updated', 'source', 'collection']) {
      await evaluate(client, `(() => {
        const select = document.querySelector('#wikiSortMode');
        select.value = ${JSON.stringify(sort)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(client, `document.querySelector('.knowledge-catalog-row')?.dataset.wikiCatalogOpen === ${JSON.stringify(targetPath)}`);
    }
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki/import-visibility/z-large"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 300`);
    await evaluate(client, `document.querySelector('[data-wiki-filter-load-more="wiki"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 600`);
    assert(await evaluate(client, `new Set([...document.querySelectorAll('.knowledge-catalog-row')].map(row => row.dataset.wikiCatalogOpen)).size === 600`), 'successive pages must not duplicate documents');
    await evaluate(client, `document.querySelector('[data-knowledge-collection="wiki/import-visibility/a-small"]').click()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 1`);
    await capture('imported-collection-desktop.png');
    await setViewport(client, 390, 844);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 1`);
    await capture('imported-collection-mobile.png');
    await evaluate(client, `document.querySelector('.knowledge-catalog-row').click()`);
    await waitFor(client, `document.querySelector('.wiki-reader-content')?.textContent.includes('Visible before indexing.')`);
    assert(errors.length === 0, `renderer errors: ${JSON.stringify(errors)}`);
    console.log(JSON.stringify({ ok: true, identity, imported: 2007, indexing: 'manual', checks: ['initially collapsed', 'depth one', 'older collection', 'four sort modes', 'pagination', 'reader'], screenshots }));
  } catch (err) {
    console.error(JSON.stringify({ screenshots, stderr }));
    throw err;
  } finally {
    client?.close();
    await stopElectron(child);
    await cleanupPortableDir(isolated.portableDir);
  }
}

if(process.argv.includes('--seed-catalog')) {
  const at=process.argv.indexOf('--seed-catalog'),root=process.argv[at+1],folderPath=process.argv[at+2];
  try {require('../src/wikiStore').importMarkdownFolder(root,{folderPath,targetMode:'custom',targetPath:'wiki/import-visibility',conflictPolicy:'skip'},loadRuntimeConfig(root));}
  finally {require('../src/sqliteDb').closeAllAppDbs();}
} else main().catch((err) => { console.error(`SMOKE FAIL: ${err.message || err}`); process.exitCode = 1; });
