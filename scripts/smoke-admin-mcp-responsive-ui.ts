/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { loadRuntimeConfig, saveRuntimeConfig } = require('../src/config');

const VIEWPORTS = Object.freeze([
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1180, height: 800 },
  { width: 1080, height: 800 },
  { width: 920, height: 800 },
  { width: 900, height: 800 },
  { width: 760, height: 900 }
]);

function configureMcpFixture(dataRoot) {
  const packageRoot = path.join(dataRoot, 'mcp', 'packages', 'version-smoke');
  fs.mkdirSync(packageRoot, { recursive: true });
  fs.writeFileSync(path.join(packageRoot, 'mcp-installation.json'), JSON.stringify({
    packageId: 'version-smoke', version: '2.0.0', serverId: 'documentation-smoke'
  }));
  const serverPath = path.join(packageRoot, 'server.js');
  fs.writeFileSync(serverPath, `
const { McpServer } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const server = new McpServer({ name: 'documentation-smoke', version: '1.2.3' });
server.registerTool('ping', { inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
server.connect(new StdioServerTransport()).catch(() => process.exit(1));
`);
  const config = loadRuntimeConfig(dataRoot);
  config.agentic.mcp = {
    enabled: true,
    discoveryTimeoutMs: 5000,
    callTimeoutMs: 300000,
    cacheTtlMs: 30000,
    servers: [
      {
        id: 'documentation-smoke',
        title: 'Local Documentation MCP Test Server',
        type: 'stdio',
        enabled: true,
        command: process.execPath,
        args: [serverPath],
        cwd: packageRoot,
        ragSearchEnabled: true,
        envFromHost: ['PATH']
      }
    ]
  };
  saveRuntimeConfig(dataRoot, config);
}

function stopElectron(child) {
  if (!child?.pid) return;
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
    stdio: 'ignore',
    windowsHide: true
  });
}

function buildSnapshotExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector('[data-view="admin"]')?.click();
      await wait(80);
      document.querySelector('[data-admin-page="mcp"]')?.click();
      await wait(140);
      document.querySelector('[data-admin-mcp-action="test"]')?.click();
      const testStarted = Date.now();
      while (Date.now() - testStarted < 10000) {
        const row = document.querySelector('.admin-mcp-row');
        if (row?.textContent?.includes('서버 버전 1.2.3') && !row.textContent.includes('테스트 중')) break;
        await wait(100);
      }
      document.querySelector('[data-admin-mcp-action="details"]')?.click();
      await wait(80);

      const view = document.getElementById('view-admin');
      const deck = document.querySelector('.admin-deck-layout');
      const pageHost = document.querySelector('.admin-page-host');
      const pageLayout = document.querySelector('[data-admin-page-panel="mcp"] .admin-page-layout');
      const pageMain = pageLayout?.querySelector('.admin-page-main');
      const statusRail = pageLayout?.querySelector('.admin-status-rail');
      const section = document.querySelector('.admin-mcp-control-panel');
      const sectionHeading = section?.querySelector('.admin-section-heading');
      const heading = section?.querySelector('h2');
      const headingToolbar = sectionHeading?.querySelector('.toolbar');
      const enabledField = section?.querySelector('.admin-mcp-enabled-field');
      const addMenu = section?.querySelector('.admin-mcp-add-menu');
      const addMenuSummary = addMenu?.querySelector('summary');
      const row = document.querySelector('.admin-mcp-row');
      const rowMain = row?.querySelector('.admin-mcp-row-main');
      const rowTitle = row?.querySelector('.admin-mcp-row-title strong');
      const rowToolbar = row?.querySelector('.toolbar');
      const rowMenu = row?.querySelector('.admin-mcp-action-menu');
      const rowMenuSummary = rowMenu?.querySelector('summary');
      const removeButton = row?.querySelector('[data-admin-mcp-action="remove"]');
      const runtimeStatus = pageLayout?.querySelector('.admin-mcp-runtime-status');
      const detailsTitle = document.querySelector('.admin-mcp-details-panel h2');
      if (!view || !deck || !pageHost || !pageLayout || !pageMain || !statusRail || !section || !sectionHeading || !heading || !headingToolbar || !enabledField || !addMenu || !addMenuSummary || !row || !rowMain || !rowTitle || !rowToolbar || !rowMenu || !rowMenuSummary || !removeButton || !runtimeStatus) {
        throw new Error('mcp_layout_target_missing');
      }

      const rect = (element) => {
        const value = element.getBoundingClientRect();
        return {
          left: Math.round(value.left),
          right: Math.round(value.right),
          top: Math.round(value.top),
          bottom: Math.round(value.bottom),
          width: Math.round(value.width),
          height: Math.round(value.height)
        };
      };
      const lineCount = (element) => {
        const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
        return lineHeight > 0 ? Math.round(element.getBoundingClientRect().height / lineHeight) : 0;
      };

      addMenuSummary.click();
      await wait(20);
      const addMenuOpened = addMenu.open === true
        && addMenu.querySelector('[data-admin-mcp-action="toggle-manifest"]')?.getBoundingClientRect().height > 0;
      addMenuSummary.click();
      await wait(20);
      rowMenuSummary.click();
      await wait(20);
      const rowMenuOpened = rowMenu.open === true && removeButton.getBoundingClientRect().height > 0;
      rowMenuSummary.click();
      await wait(20);

      return {
        url: location.href,
        title: document.title,
        width: innerWidth,
        height: innerHeight,
        feedbackVisible: document.getElementById('adminNotice')?.getBoundingClientRect().height > 0,
        recoveryActionsVisible: ['loadConfigBtn', 'resetConfigDraftBtn', 'saveConfigBtn'].every(id => document.getElementById(id)?.getBoundingClientRect().height > 0),
        documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        viewFits: view.scrollWidth <= view.clientWidth + 1,
        deck: rect(deck),
        pageHost: rect(pageHost),
        pageLayout: rect(pageLayout),
        pageMain: rect(pageMain),
        statusRail: rect(statusRail),
        statusBelow: statusRail.getBoundingClientRect().top >= pageMain.getBoundingClientRect().bottom,
        pageColumns: getComputedStyle(pageLayout).gridTemplateColumns,
        headingDirection: getComputedStyle(sectionHeading).flexDirection,
        heading: rect(heading),
        headingLines: lineCount(heading),
        headingToolbar: rect(headingToolbar),
        enabledField: rect(enabledField),
        addMenuSummary: rect(addMenuSummary),
        addMenuOpened,
        row: rect(row),
        rowMain: rect(rowMain),
        rowTitle: rect(rowTitle),
        rowTitleLines: lineCount(rowTitle),
        versionText: row.querySelector('.admin-mcp-version')?.textContent?.trim() || '',
        detailsVersions: [...document.querySelectorAll('.admin-mcp-detail-grid .admin-mcp-version')].map((el) => el.textContent?.trim()),
        rowToolbar: rect(rowToolbar),
        rowColumns: getComputedStyle(row).gridTemplateColumns,
        rowMenuOpened,
        removeButtonClosed: removeButton.getBoundingClientRect().height === 0,
        detailsSelected: detailsTitle?.textContent?.trim() || ''
      };
    })();
  `;
}

function assertSnapshot(snapshot, viewport) {
  assert(snapshot.url.includes('/renderer/index.html') && snapshot.title === '개인 기록', 'MCP smoke should target the app renderer');
  assert(snapshot.width === viewport.width && snapshot.height === viewport.height, `viewport changed at ${viewport.width}px`);
  assert(snapshot.documentFits && snapshot.viewFits, `MCP page overflowed horizontally at ${viewport.width}px`);
  assert(snapshot.feedbackVisible && snapshot.recoveryActionsVisible, `Admin feedback and recovery actions must remain visible at ${viewport.width}px`);
  assert(snapshot.detailsSelected === 'Local Documentation MCP Test Server', `MCP details interaction failed at ${viewport.width}px`);
  assert(snapshot.versionText === '서버 버전 1.2.3 · 패키지 버전 2.0.0', `MCP version missing after test at ${viewport.width}px`);
  assert(snapshot.detailsVersions.join('|') === '서버 버전1.2.3|패키지 버전2.0.0', `MCP version details missing at ${viewport.width}px`);
  assert(snapshot.pageColumns.split(' ').length === 1, `MCP page should use one content column at ${viewport.width}px`);
  assert(snapshot.statusBelow, `MCP runtime status should stay below the main content at ${viewport.width}px`);
  assert(snapshot.enabledField.height === 36, `MCP enabled control should match button height at ${viewport.width}px`);
  assert(snapshot.addMenuSummary.height === 36, `MCP add-server control should match button height at ${viewport.width}px`);
  assert(snapshot.addMenuOpened, `MCP add-server menu should open at ${viewport.width}px`);
  assert(
    snapshot.rowMenuOpened && snapshot.removeButtonClosed,
    `MCP destructive menu behavior changed at ${viewport.width}px: ${JSON.stringify({
      rowMenuOpened: snapshot.rowMenuOpened,
      removeButtonClosed: snapshot.removeButtonClosed
    })}`
  );

  const shouldStack = snapshot.pageMain.width <= 880;
  if (shouldStack) {
    assert(snapshot.headingDirection === 'column', `MCP control heading should stack at ${viewport.width}px`);
    assert(snapshot.headingLines === 1, `MCP control heading wrapped at ${viewport.width}px`);
    assert(
      snapshot.headingToolbar.top >= snapshot.heading.bottom,
      `MCP control toolbar should follow the heading at ${viewport.width}px`
    );
    assert(snapshot.rowColumns.split(' ').length === 1, `MCP server row should stack at ${viewport.width}px`);
    assert(snapshot.rowTitleLines === 1, `MCP server title wrapped vertically at ${viewport.width}px`);
    assert(snapshot.rowMain.width >= 300, `MCP server summary became too narrow at ${viewport.width}px`);
    assert(
      snapshot.rowToolbar.top >= snapshot.rowMain.bottom,
      `MCP server actions should follow the server summary at ${viewport.width}px`
    );
  } else {
    assert(snapshot.headingDirection === 'row', `MCP control heading should remain inline at ${viewport.width}px`);
    assert(snapshot.headingToolbar.height === 36, `MCP control toolbar should stay on one line at ${viewport.width}px`);
    assert(snapshot.pageMain.width >= 520, `MCP page main column collapsed at ${viewport.width}px`);
    assert(
      snapshot.rowMain.width >= 300,
      `MCP server summary collapsed at ${viewport.width}px: ${JSON.stringify({
        deck: snapshot.deck,
        pageHost: snapshot.pageHost,
        pageLayout: snapshot.pageLayout,
        pageMain: snapshot.pageMain,
        statusRail: snapshot.statusRail,
        pageColumns: snapshot.pageColumns,
        rowColumns: snapshot.rowColumns
      })}`
    );
    assert(snapshot.rowToolbar.width <= 320, `MCP row actions became too wide at ${viewport.width}px`);
    assert(snapshot.rowTitleLines <= 2, `MCP server title wrapped vertically at ${viewport.width}px`);
    assert(snapshot.rowToolbar.left >= snapshot.rowMain.right, `MCP server actions should remain inline at ${viewport.width}px`);
  }
}

async function main() {
  const isolated = await createIsolatedElectronEnv('local-rag-admin-mcp-responsive-');
  configureMcpFixture(isolated.dataRoot);
  const port = await findFreePort();
  const electronPath = require('electron');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: path.resolve(__dirname, '..', '..'),
    env: isolated.env,
    stdio: 'ignore',
    windowsHide: true
  });
  let client = null;
  const snapshots = [];
  const runtimeErrors = [];
  const screenshotDir = process.env.MCP_SMOKE_SCREENSHOT_DIR;

  try {
    await waitForDebugger(port, 30000);
    const page = await pickPageTarget(port, 30000);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    client.ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data || '{}'));
      if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params);
    });
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    const readyStarted = Date.now();
    while (Date.now() - readyStarted < 30000) {
      const ready = await client.evaluate(
        "document.readyState === 'complete' && Boolean(window.appApi) && Boolean(document.querySelector('[data-view=\"admin\"]'))"
      ).catch(() => false);
      if (ready) break;
      await sleep(120);
    }

    for (const viewport of VIEWPORTS) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false
      });
      const snapshot = await client.evaluate(buildSnapshotExpression());
      assertSnapshot(snapshot, viewport);
      snapshots.push(snapshot);
      if (screenshotDir && [1440, 760].includes(viewport.width)) {
        fs.mkdirSync(screenshotDir, { recursive: true });
        const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(screenshotDir, `mcp-versions-${viewport.width}.png`), Buffer.from(screenshot.data, 'base64'));
      }
    }

    assert(runtimeErrors.length === 0, `MCP renderer errors: ${JSON.stringify(runtimeErrors)}`);
    console.log(JSON.stringify({ ok: true, snapshots, runtimeErrors }));
  } finally {
    if (client) {
      await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
      client.close();
    }
    stopElectron(child);
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
