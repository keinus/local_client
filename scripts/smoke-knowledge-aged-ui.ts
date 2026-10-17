/* eslint-disable no-console */
// Render the real KB in installed Chrome with IPC bridged to an isolated SQLite DB.
// Browser plugin not available; reuse the repository's CDP interaction helpers.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const wiki = require('../src/wikiStore');
const { closeAllAppDbs } = require('../src/sqliteDb');
const { registerKnowledgeAgingIpc } = require('../src/ipc/registerKnowledgeAgingIpc');
const { findFreePort, waitForDebugger, pickPageTarget, CdpClient } = require('./cdp-smoke-utils');
const { waitFor, click, input, key, viewport, assert } = require('./chat-usability-smoke-utils');

async function main() {
  const repo = path.resolve(__dirname, '../..');
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
  assert(chrome, 'Chrome is required. No browser fallback is permitted.');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-aged-ui-'));
  const root = path.join(output, 'data');
  const config = { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  const db = wiki.knowledgeStoreInternals.openWikiDb(root, config);
  for (const [name, title, age] of [
    ['network', 'TCP 기본 개념', 240], ['deploy', '서비스 배포 절차', 150],
    ['project', '이전 프로젝트 메모', 110], ['guide', '최근 작성한 안내', 10]
  ]) {
    const doc = wiki.createWikiDoc(root, { path: `wiki/운영/${name}.md`, title, bodyMarkdown: `# ${title}\n\n검토할 지식의 본문입니다.`, type: 'concept' }, config);
    db.prepare('UPDATE wiki_docs SET updated_at=? WHERE id=?').run(new Date(Date.now() - Number(age) * 86400000).toISOString(), doc.id);
  }
  const ipc = new Map();
  registerKnowledgeAgingIpc({ ipcMain: { handle: (name, handler) => ipc.set(name, handler) }, dataRoot: root, getConfig: () => config, ensureInitialized: () => {} });
  const operations: any = {
    wikiInit: () => ({ ok: true }), wikiStats: () => wiki.wikiStats(root, config),
    wikiListTreeChildren: (arg) => wiki.listWikiTreeChildren(root, arg, config),
    wikiListDocs: (arg) => wiki.listWikiDocs(root, arg, config),
    wikiGetDoc: (arg) => wiki.getWikiDoc(root, arg.path || arg.id, config),
    wikiListChangeSets: () => [], knowledgeListImports: () => ({ sessions: [] }),
    listJobs: () => [], listHistory: () => [], listHistoryThreads: () => [],
    knowledgeListAged: (arg) => ipc.get('knowledge:list-aged')({}, arg),
    knowledgeReviewAged: (arg) => ipc.get('knowledge:review-aged')({}, arg),
    knowledgeDeleteAged: (arg) => ipc.get('knowledge:delete-aged')({}, arg)
  };
  const source = fs.readFileSync(path.join(repo, 'renderer/app.ts'), 'utf8');
  const fixture = `
    window.__agedErrors = [];
    window.__agedConsoleErrors = [];
    for (const level of ['error', 'warn']) {
      const original = console[level].bind(console);
      console[level] = (...args) => { window.__agedConsoleErrors.push([level, ...args.map(String)]); original(...args); };
    }
    addEventListener('error', event => window.__agedErrors.push(event.message));
    addEventListener('unhandledrejection', event => window.__agedErrors.push(String(event.reason)));
    window.appApi = Object.fromEntries(${JSON.stringify(Object.keys(operations))}.map(name => [name, async (input = {}) => {
      const response = await fetch('/api', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,input})});
      const result = await response.json(); if (!response.ok) throw new Error(result.error); return result;
    }]));
    (async () => {
      shellFeature.mount(); shellFeature.render(); shellFeature.bindNavigationEvents();
      shellFeature.bindGlobalEvents(); knowledgeFeature.bindEvents();
      document.querySelector('[data-view="knowledge"]').click();
      await knowledgeFeature.refreshStats();
      document.querySelector('[data-knowledge-nav="aged"]').click();
      window.__agedReady = true;
    })().catch(error => window.__agedErrors.push(error.stack));`;
  const bundle = await require('esbuild').build({ stdin: { contents: source.slice(0, source.lastIndexOf('bootstrap().catch')) + fixture,
    resolveDir: path.join(repo, 'renderer'), loader: 'ts' }, loader: { '.css': 'text' }, bundle: true, platform: 'browser', format: 'iife', target: 'chrome130', write: false });
  const css = ['renderer/styles.css', ...fs.readdirSync(path.join(repo, 'renderer/styles-v3')).filter((name) => name.endsWith('.css')).sort().map((name) => 'renderer/styles-v3/' + name)]
    .map((file) => fs.readFileSync(path.join(repo, file), 'utf8')).join('\n');
  const html = fs.readFileSync(path.join(repo, 'renderer/index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/styles.css"></head>')
    .replace('</body>', '<script src="/markdown.js"></script><script src="/app.js"></script></body>');
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/api' && req.method === 'POST') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const { name, input } = JSON.parse(Buffer.concat(chunks).toString());
        if (!Object.prototype.hasOwnProperty.call(operations, name)) throw new Error('unsupported_test_api');
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify(await operations[name](input)));
      }
      if (req.url === '/index.html') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(html); }
      if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
      if (req.url === '/styles.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
      if (req.url === '/markdown.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(fs.readFileSync(path.join(repo, 'build/renderer/chat-markdown-viewer.bundle.js'))); }
      res.writeHead(204); res.end();
    } catch (error) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: error.message })); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const port = await findFreePort();
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + path.join(output, 'chrome-profile'), '--remote-debugging-port=' + port, '--window-size=1440,1000', url],
    { windowsHide: true, stdio: 'ignore' });
  let client;
  const screenshots = [];
  const capture = async (name) => {
    const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(output, name + '.png'); fs.writeFileSync(file, Buffer.from(screenshot.data, 'base64')); screenshots.push(file);
  };
  try {
    await waitForDebugger(port);
    client = new CdpClient((await pickPageTarget(port)).webSocketDebuggerUrl); await client.connect();
    await client.send('Page.enable'); await client.send('Runtime.enable');
    await waitFor(client, 'window.__agedReady || window.__agedErrors?.length', 20000);
    assert((await client.evaluate('window.__agedErrors')).length === 0, 'Bootstrap errors: ' + JSON.stringify(await client.evaluate('window.__agedErrors')));
    await viewport(client, 1440, 1000);
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 3');
    await client.evaluate("(() => { const select=document.querySelector('[data-aged-days]'); select.value='180'; select.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 1 && !document.querySelector("[data-aged-refresh]").disabled');
    await client.evaluate("(() => { const select=document.querySelector('[data-aged-days]'); select.value='90'; select.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 3 && !document.querySelector("[data-aged-refresh]").disabled');
    await capture('aged-list-desktop');
    await click(client, '[data-aged-select]');
    await click(client, '[data-aged-open]');
    await waitFor(client, 'document.querySelector(".knowledge-reader-back")?.textContent.includes("오래된 지식")');
    await click(client, '[data-knowledge-back-catalog]');
    assert(await client.evaluate('document.querySelectorAll("[data-aged-select]:checked").length === 1'), 'reader return preserves selection');
    await click(client, '[data-aged-select-all]');
    await click(client, '[data-aged-review]');
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 0 && document.querySelector(".knowledge-aged-message")?.textContent.includes("3개")');
    assert(db.prepare('SELECT COUNT(*) AS n FROM wiki_doc_reviews').get().n === 3, 'bulk review reaches SQLite');
    await capture('aged-list-reviewed');
    // Re-age the reviewed records and test delete cancellation, confirmation, and errors.
    db.prepare('UPDATE wiki_doc_reviews SET last_reviewed_at=?').run(new Date(Date.now() - 100 * 86400000).toISOString());
    await click(client, '[data-aged-refresh]');
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 3');
    await input(client, '[data-aged-query]', '배포'); await key(client, 'Enter');
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 1');
    await click(client, '[data-aged-select-all]'); await click(client, '[data-aged-delete]');
    await waitFor(client, 'document.querySelector("dialog.wiki-confirm-dialog")?.open');
    await click(client, '[data-delete-cancel]');
    assert(wiki.getWikiDoc(root, 'wiki/운영/deploy.md', config), 'cancel preserves selected document');
    await click(client, '[data-aged-delete]');
    await waitFor(client, 'document.querySelector("dialog.wiki-confirm-dialog")?.open');
    await capture('aged-list-delete-confirmation');
    await click(client, '[data-delete-confirm]');
    await waitFor(client, 'document.querySelector(".knowledge-aged-message")?.textContent.includes("1개 문서를 삭제")');
    assert(!wiki.getWikiDoc(root, 'wiki/운영/deploy.md', config), 'confirmed deletion reaches SQLite');
    assert(wiki.getWikiDoc(root, 'wiki/운영/guide.md', config), 'unselected document survives');
    await input(client, '[data-aged-query]', ''); await key(client, 'Enter');
    await waitFor(client, 'document.querySelectorAll("[data-aged-select]").length === 2');
    await click(client, '[data-aged-select-all]');
    db.prepare("UPDATE wiki_docs SET revision=revision+1 WHERE path='wiki/운영/network.md'").run();
    await click(client, '[data-aged-review]');
    await waitFor(client, 'document.querySelector(".knowledge-aged-error")?.textContent.includes("다시 선택")');
    assert(await client.evaluate('document.querySelectorAll("[data-aged-select]:checked").length === 0'), 'conflicting selection is cleared');
    await client.evaluate("document.documentElement.dataset.theme = 'light'");
    await viewport(client, 760, 900); await capture('aged-list-narrow');
    assert(await client.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'no whole-page horizontal overflow');
    const health = await client.evaluate('({url:location.href,title:document.title,errors:window.__agedErrors,consoleErrors:window.__agedConsoleErrors,text:document.querySelector(".knowledge-aged")?.textContent.length})');
    assert(health.url === url && health.title && health.text > 50 && health.errors.length === 0, 'page identity, nonblank content and runtime health');
    assert(health.consoleErrors.length === 0, 'console health: ' + JSON.stringify(health.consoleErrors));
    await viewport(client, 1440, 1000);
    await click(client, '[data-aged-select-all]'); await click(client, '[data-aged-delete]');
    await waitFor(client, 'document.querySelector("#wiki-delete-title")?.textContent.includes("2개")');
    await capture('aged-list-bulk-delete');
    await click(client, '[data-delete-confirm]');
    await waitFor(client, 'document.querySelector(".knowledge-aged-message")?.textContent.includes("2개 문서를 삭제")');
    assert(wiki.listWikiDocs(root, { layer: 'wiki' }, config).length === 1, 'bulk deletion preserves only the unselected recent document');
    await click(client, '[data-knowledge-nav="all"]');
    await waitFor(client, '!document.querySelector(".knowledge-aged") && !document.querySelector("#knowledgeGlobalSearch").classList.contains("hidden")');
    await click(client, '[data-knowledge-nav="aged"]');
    await waitFor(client, 'document.querySelector(".knowledge-aged") && document.querySelectorAll("[data-aged-select]").length === 0');
  } catch (error) {
    if (client) {
      await capture('aged-list-failure').catch(() => {});
      console.error(await client.evaluate('({errors:window.__agedErrors,text:document.querySelector(".knowledge-aged")?.innerText})').catch(() => null));
    }
    throw error;
  } finally {
    const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, 'exit').catch(() => {});
    const forceExit = setTimeout(() => child.kill(), 5000);
    try {
      if (client) await client.send('Browser.close').catch(() => {});
      else child.kill();
      await exited;
    } finally { clearTimeout(forceExit); client?.close(); }
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAllAppDbs();
    for (const directory of [root, path.join(output, 'chrome-profile')]) {
      assert(path.resolve(directory).startsWith(path.resolve(output) + path.sep), 'cleanup must stay in test directory');
      await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
  console.log(JSON.stringify({ ok: true, browser: chrome, url, viewports: ['1440x1000', '760x900'], checks: ['list', 'period filter', 'reader return', 'select all', 'bulk review', 'search', 'cancel delete', 'bulk delete', 'concurrent edit', 'navigation', 'console health'], screenshots }));
}

main().catch((error) => { console.error('SMOKE FAIL:', error.stack || error); process.exitCode = 1; });
