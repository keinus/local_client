const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { replyCodexText, replyIfWorkspaceMemorySummary } = require('./fixtures/codex-responses');
const { assert, sleep, findFreePort, createIsolatedElectronEnv, configureIsolatedApp, waitForDebugger, pickPageTarget, CdpClient, ELECTRON_UI_SMOKE_FLAGS } = require('./cdp-smoke-utils');

async function waitFor(client, expression, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await client.evaluate(expression)) return;
    await sleep(80);
  }
  throw Error('Timeout: ' + expression);
}

async function click(client, selector) {
  await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'nearest'});true;`);
  const started = Date.now();
  let previous = null, stableSamples = 0, result;
  // Poll from Node: requestAnimationFrame can pause in a hidden Electron window.
  while (Date.now() - started < 5000) {
    result = await client.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return { error: 'Missing control' };
      const rect = element.getBoundingClientRect();
      let left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
      let top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
      // A control can be inside the viewport but clipped by a modal's scrolling body.
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
        if (style.overflowX !== 'visible') { left = Math.max(left, clip.left); right = Math.min(right, clip.right); }
        if (style.overflowY !== 'visible') { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom); }
      }
      const point = { x: (left + right) / 2, y: (top + bottom) / 2 };
      const hit = document.elementFromPoint(point.x, point.y);
      const bounds = [left, top, right - left, bottom - top];
      const ready = right > left && bottom > top && !element.disabled && element.contains(hit);
      return { point, bounds, ready };
    })()`);
    if (result.error) break;
    const stable = previous && result.bounds.every((value, index) => Math.abs(value - previous[index]) < 0.5);
    stableSamples = result.ready && stable ? stableSamples + 1 : 0;
    if (stableSamples >= 2) break;
    previous = result.bounds;
    await sleep(40);
  }
  assert(stableSamples >= 2,
    `${result?.error || 'Control remained hidden, covered, disabled or moving'}: ${selector} ${JSON.stringify(result?.bounds)}`);
  const point = result.point;
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  await sleep(100);
}

async function openAgenticCenterView(client, view) {
  if (await client.evaluate("document.querySelector('.agentic-center-bar').hidden")) {
    const review = view === 'document' ? 'activity' : view;
    await click(client, `[data-agentic-review-tab="${review}"]`);
    await click(client, `.agentic-review-header [data-agentic-center-view="${view}"]`);
  } else {
    await click(client, '#agenticCenterTab-' + view);
  }
}

async function input(client, selector, text) {
  await click(client, selector);
  await waitFor(client, `document.activeElement?.matches(${JSON.stringify(selector)})`, 5000);
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  // A single huge multiline IME commit can leave Electron's CDP request unanswered.
  // Keep native input events while inserting the complete fixture in bounded chunks.
  let offset = 0;
  do {
    let end = Math.min(offset + 4096, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && ((last >= 0xd800 && last <= 0xdbff)
      || (last === 13 && text.charCodeAt(end) === 10))) end -= 1;
    await client.send('Input.insertText', { text: text.slice(offset, end) });
    offset = end;
  } while (offset < text.length);
  await sleep(100);
  const value = await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`);
  assert(value === text, 'Native input was not retained in ' + selector + ': ' + JSON.stringify(String(value).slice(0,300)));
}

async function key(client, value, modifiers = 0) {
  const windowsVirtualKeyCode = ({ Escape: 27, Tab: 9, Enter: 13, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 })[value] || value.toUpperCase().charCodeAt(0);
  const code = value.length === 1 ? 'Key' + value.toUpperCase() : value;
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code, windowsVirtualKeyCode, modifiers });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code, windowsVirtualKeyCode, modifiers });
  await sleep(80);
}

async function viewport(client, width, height) {
  await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(250);
}

async function createHarness(name, { inspectMain = false, modelRows = [{ id: 'gpt-4o-mini' }] }: any = {}) {
  const outputDir = process.env.CHAT_USABILITY_QA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), name + '-qa-'));
  fs.mkdirSync(outputDir, { recursive: true });
  const requests = [];
  const held = [];
  let responseMode = 'hold';
  const finish = (res) => { if (!res.destroyed && !res.writableEnded) replyCodexText(res, '검증용 응답입니다.'); };
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: modelRows }));
      return;
    }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      if (replyIfWorkspaceMemorySummary(body, res)) return;
      requests.push(body);
      if (responseMode === 'error') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: '의도한 검증 오류' } }));
        return;
      }
      if (responseMode === 'hold') held.push(res); else finish(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const isolated = await createIsolatedElectronEnv(name + '-');
  await configureIsolatedApp(isolated.dataRoot, { upstreamBaseUrl: 'http://127.0.0.1:' + server.address().port, upstreamModel: 'gpt-4o-mini' });
  const port = await findFreePort();
  const mainPort = inspectMain ? await findFreePort() : 0;
  const child = spawn(require('electron'), [...(inspectMain ? [`--inspect=${mainPort}`] : []), `--remote-debugging-port=${port}`, ...ELECTRON_UI_SMOKE_FLAGS, '.'], {
    cwd: path.resolve(__dirname, '..', '..'), env: isolated.env, windowsHide: true, stdio: 'ignore'
  });
  let client;
  let mainClient;
  async function close() {
    client?.close();
    mainClient?.close();
    for (const res of held.splice(0)) res.destroy();
    server.closeAllConnections();
    server.close();
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else child.kill();
  }
  try {
    await waitForDebugger(port, 45000);
    client = new CdpClient((await pickPageTarget(port)).webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      localStorage.setItem('private-archive:chat-smoke-render-hook','1');
      window.__usabilityErrors=[];
      addEventListener('error',e=>window.__usabilityErrors.push(String(e.message)));
      addEventListener('unhandledrejection',e=>window.__usabilityErrors.push(String(e.reason)));
    ` });
    await viewport(client, 1440, 900);
    await client.send('Page.reload');
    await waitFor(client, "window.__chatSmokeRender && document.querySelector('#workspaceModelSelect option[value=\"gpt-4o-mini\"]')");
    await click(client, '[data-view="workspace"]');
    await sleep(1200);
    if (inspectMain) {
      const targets = await (await fetch('http://127.0.0.1:' + mainPort + '/json/list')).json();
      mainClient = new CdpClient(targets[0].webSocketDebuggerUrl);
      await mainClient.connect();
    }
  } catch (error) { await close(); throw error; }
  return {
    client, mainClient, outputDir, isolated, close, requests,
    responseMode(mode) { responseMode = mode; },
    async zoom(factor) {
      assert(mainClient, 'Main inspector is required for real Electron zoom');
      const result = await mainClient.evaluate(`(() => {try {process.mainModule.require('electron').BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().includes('index.html')).webContents.setZoomFactor(${Number(factor)});return true;} catch(error) {return {error:error.stack};}})()`);
      assert(result === true, 'Electron zoom failed: ' + JSON.stringify(result));
      await sleep(250);
    },
    release(reply = finish) { held.splice(0).forEach(reply); },
    async capture(file) {
      const result = await client.send('Page.captureScreenshot', { format: 'png' });
      const target = path.join(outputDir, file + '.png');
      fs.writeFileSync(target, Buffer.from(result.data, 'base64'));
      return target;
    },
    async seed(fixture) {
      await client.evaluate(`window.__chatSmokeRender.renderConversation(${JSON.stringify(fixture)});true;`);
      await waitFor(client, `document.querySelectorAll('#chatMessages article.message').length===${fixture.messages.length}`);
      await sleep(250);
    },
    async attach(files) {
      await client.send('DOM.enable');
      const root = await client.send('DOM.getDocument');
      const node = await client.send('DOM.querySelector', { nodeId: root.root.nodeId, selector: '#chatFileInput' });
      await client.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
      await waitFor(client, "!document.getElementById('sendChatBtn').disabled");
      await sleep(120);
    }
  };
}

module.exports = { createHarness, waitFor, click, openAgenticCenterView, input, key, viewport, assert, sleep };
