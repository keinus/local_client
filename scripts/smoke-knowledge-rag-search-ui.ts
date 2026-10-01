const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');
const { assert, findFreePort, createIsolatedElectronEnv, waitForDebugger, pickPageTarget, CdpClient } = require('./cdp-smoke-utils');
const { waitForReady, setViewport, stopElectron, cleanupPortableDir } = require('./smoke-knowledge-living-catalog-ui');

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
async function waitFor(client, expression) {
  return evaluate(client, `(async () => {
    const started = Date.now();
    while (Date.now() - started < 20000) {
      if (${expression}) return true;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw new Error('rag_ui_timeout: ' + ${JSON.stringify(expression)});
  })()`);
}
async function main() {
  const isolated = await createIsolatedElectronEnv('local-rag-knowledge-living-catalog-rag-search-');
  const config = loadRuntimeConfig(isolated.dataRoot);
  Object.assign(config.wiki, { annEnabled: false, semanticSearchEnabled: false, embeddingProvider: 'disabled', searchSyncMode: 'manual' });
  Object.assign(config.rag, { docTopKDefault: 20, mcpSearchEnabled: false });
  saveRuntimeConfig(isolated.dataRoot, config);
  const evidenceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knowledge-rag-search-qa-'));
  const port = await findFreePort();
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: path.resolve(__dirname, '../..'), env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let client;
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-6000); });
  const errors = [], warnings = [], screenshots = [];
  try {
    await waitForDebugger(port);
    const page = await pickPageTarget(port);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    client.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'warning') warnings.push(msg.params.args);
    });
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await waitForReady(client);
    await evaluate(client, `(async () => {
      await window.appApi.wikiInit();
      await window.appApi.wikiCreateFolder({ layer: 'wiki', path: 'wiki/other', name: '다른 컬렉션' });
      for (let i = 0; i < 24; i++) await window.appApi.wikiCreateDoc({
        layer: 'wiki', path: (i % 2 ? 'wiki/other/' : 'wiki/') + 'rag-' + i + '.md',
        title: (i === 0 ? 'uniqueordinary ' : '') + 'RAG 검색 검증 문서 ' + i, type: 'concept', managementMode: 'human_curated',
        bodyMarkdown: '# 검색 근거 ' + i + '\\n\\nragfixture 검색 근거를 확인합니다. ' + (i === 0 ? 'uniqueordinary' : '')
      });
      await window.appApi.wikiAddRawSource({ path: 'raw/rag.md', title: '제외할 원본', bodyMarkdown: '# ragfixture' });
      const result = await window.appApi.wikiRebuildSearchIndex({});
      if (!result.ok) throw new Error('fixture index rebuild failed');
    })()`);
    await client.send('Page.reload');
    await waitForReady(client);
    await setViewport(client, 1586, 992);
    // The same live tuning value used by chat must be sent by the new search.
    await evaluate(client, `(() => {
      const tuning = document.querySelector('#sessionDocTopK');
      tuning.value = '12'; tuning.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#menu [data-view="knowledge"]').click();
    })()`);
    await waitFor(client, `document.querySelector('#wikiDocSearch')`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 24`);
    await evaluate(client, `(() => {
      const input = document.querySelector('#wikiDocSearch'); input.value = 'uniqueordinary';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await waitFor(client, `document.querySelectorAll('.knowledge-catalog-row').length === 1`);
    const setMode = (mode) => evaluate(client, `(() => {
      const options = document.querySelector('.knowledge-search-options'); options.open = true;
      const select = options.querySelector('select'); select.value = ${JSON.stringify(mode)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await setMode('rag');
    assert(await evaluate(client, `Boolean(document.querySelector('#knowledgeRagResults'))`), 'RAG entry must render');
    const submit = (query) => evaluate(client, `(() => {
      const input = document.querySelector('#knowledgeRagQuery'); input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await submit('ragfixture');
    await waitFor(client, `document.querySelector('#knowledgeRagResults')?.getAttribute('aria-busy') === 'false'`);
    const text = await evaluate(client, `document.querySelector('#knowledgeRagResults').textContent`);
    assert(text.includes('검색 결과 12개 · 최대 12개'), `chat limit not reflected: ${text.slice(0, 400)}`);
    assert(await evaluate(client, `document.querySelectorAll('[data-knowledge-rag-result]').length === 10`), 'first page must show ten hits');
    const identity = await evaluate(client, `({ url: location.href, title: document.title, heading: document.querySelector('#knowledgeRagTitle').textContent })`);
    assert(identity.url.includes('index.html') && identity.title && identity.heading === 'RAG 검색', 'page identity and meaningful content');
    const capture = async (name) => {
      const result = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      const file = path.join(evidenceDir, name);
      fs.writeFileSync(file, Buffer.from(result.data, 'base64')); screenshots.push(file);
    };
    await capture('rag-desktop.png');
    await evaluate(client, `document.querySelector('[data-knowledge-rag-page="1"]').click()`);
    assert(await evaluate(client, `document.querySelectorAll('[data-knowledge-rag-result]').length === 2`), 'second page must show remaining two hits');
    await evaluate(client, `document.querySelector('[data-knowledge-rag-open]').click()`);
    await waitFor(client, `document.querySelector('[data-knowledge-back-catalog]') && document.querySelector('.wiki-page-detail-layout')?.textContent.includes('ragfixture')`);
    assert(await evaluate(client, `document.querySelector('[data-knowledge-back-catalog]').textContent.includes('RAG 검색 결과로')`), 'reader must identify its RAG return destination');
    await evaluate(client, `document.querySelector('[data-knowledge-back-catalog]').click()`);
    await waitFor(client, `document.querySelectorAll('[data-knowledge-rag-result]').length === 2`);
    await setMode('normal');
    assert(await evaluate(client, `document.querySelector('#wikiDocSearch').value === 'uniqueordinary' && document.querySelectorAll('.knowledge-catalog-row').length === 1`), 'ordinary query and results must survive');
    await setMode('rag');
    assert(await evaluate(client, `document.querySelectorAll('[data-knowledge-rag-result]').length === 2`), 'RAG page must survive mode switching');
    await setViewport(client, 390, 844);
    await capture('rag-mobile.png');
    assert(await evaluate(client, `document.documentElement.scrollWidth <= window.innerWidth + 1`), 'mobile horizontal overflow');
    await setViewport(client, 1586, 992);
    await submit('nothingmatchesuniqueragfixture');
    await waitFor(client, `document.querySelector('#knowledgeRagResults')?.getAttribute('aria-busy') === 'false'`);
    assert(await evaluate(client, `document.querySelector('#knowledgeRagResults').textContent.includes('검색 결과가 없습니다')`), 'empty state');
    await evaluate(client, `(() => {
      const input = document.querySelector('#knowledgeRagQuery'); input.value = 'ragfixture';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-knowledge-rag-submit]').click();
      document.querySelector('[data-knowledge-rag-cancel]').click();
    })()`);
    assert(await evaluate(client, `document.querySelector('#knowledgeRagResults').textContent.includes('검색을 취소했습니다')`), 'cancel state');
    assert(errors.length === 0, `renderer errors: ${JSON.stringify(errors)}`);
    console.log(JSON.stringify({ ok: true, identity, viewports: ['1586x992', '390x844'], errors, warnings,
      checks: ['ordinary search', 'chat Top K', 'RAG paging', 'open Wiki', 'return to results', 'mode restoration', 'empty', 'cancel', 'no horizontal overflow'], screenshots }));
  } catch (err) {
    console.error(`UI check failed: ${err.stack || err}`);
    if (client) console.error(await evaluate(client, `({ text: document.querySelector('#view-knowledge')?.innerText.slice(0, 2000), input: document.querySelector('#wikiDocSearch')?.value })`).catch(() => ({})));
    if (stderr) console.error(stderr);
    throw err;
  } finally {
    client?.close();
    await stopElectron(child);
    await cleanupPortableDir(isolated.portableDir);
  }
}
main().catch((err) => { console.error(`SMOKE FAIL: ${err.stack || err}`); process.exitCode = 1; });
