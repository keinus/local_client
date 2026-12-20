/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  ELECTRON_UI_SMOKE_FLAGS,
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
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const visible = el => Boolean(el?.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true }));
      const rect = el => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      async function waitFor(label, predicate) {
        const started = Date.now();
        while (Date.now() - started < 15000) {
          const result = predicate();
          if (result) return result;
          await wait(70);
        }
        throw new Error('mcp_timeout:' + label + ' at ' + innerWidth + 'px, menu open: ' + document.querySelector('#adminMcpAddBtn')?.closest('details')?.open);
      }
      async function click(selector) {
        const button = await waitFor(selector, () => {
          const current = document.querySelector(selector);
          return visible(current) && !current.disabled ? current : null;
        });
        button.scrollIntoView({ block: 'center', inline: 'nearest' });
        button.click();
      }

      await click('[data-view="admin"]');
      await click('[data-admin-page="tools"]');
      const root = document.getElementById('view-admin');
      const section = await waitFor('installed_servers', () => {
        const panel = document.getElementById('adminMcpManagement');
        return visible(panel) && panel.getAttribute('aria-busy') === 'false'
          && panel.querySelector('[data-admin-mcp-row="documentation-smoke"]') ? panel : null;
      });
      const rowSelector = '[data-admin-mcp-row="documentation-smoke"]';
      const row = () => section.querySelector(rowSelector);
      const title = row().querySelector('.admin-row-copy strong');
      const add = section.querySelector('#adminMcpAddBtn');
      const addMenu = add.closest('details');
      const rowRect = rect(row());
      const titleRect = rect(title);
      const lineHeight = Number.parseFloat(getComputedStyle(title).lineHeight);
      await click('#adminMcpAddBtn');
      const availableAddActions = await waitFor('add_menu_open', () => addMenu.open && ['import-zip', 'toggle-manual', 'toggle-manifest'].every(action =>
        visible(addMenu.querySelector('[data-admin-mcp-action="' + action + '"]'))));
      await click('#adminMcpAddBtn');
      const addClosed = await waitFor('add_menu_closed', () => !addMenu.open && !visible(addMenu.querySelector('[data-admin-mcp-action="toggle-manifest"]')));

      const detailsButton = rowSelector + ' [data-admin-mcp-action="details"]';
      const removeSelector = '#adminMcpDialog [data-admin-mcp-action="remove"]';
      const noListRemoval = !visible(section.querySelector('[data-admin-mcp-action="remove"]'));
      await click(detailsButton);
      const dialog = await waitFor('details', () => document.querySelector('#adminMcpDialog[open]'));
      await click('#adminMcpDialog [data-admin-mcp-action="test"]');
      await waitFor('server_version', () => row().querySelector('.admin-mcp-version')?.textContent.includes('서버 버전 1.2.3')
        && !document.querySelector('#adminMcpDialog [data-admin-mcp-action="test"]')?.disabled);
      const actionsVisible = ['test', 'toggle-server', 'toggle-rag-search', 'remove'].every(action =>
        visible(dialog.querySelector('[data-admin-mcp-action="' + action + '"][data-admin-mcp-server-id="documentation-smoke"]')));
      const detailsVersions = Array.from(dialog.querySelectorAll('.admin-mcp-detail-grid .admin-mcp-version')).map(el => el.textContent.trim());
      const detailsSelected = dialog.querySelector('h2')?.textContent.trim() || '';
      const dialogRect = rect(dialog);
      const versionText = row().querySelector('.admin-mcp-version').textContent.trim();
      await click(removeSelector);
      const confirmation = await waitFor('remove_confirmation', () => document.querySelector('dialog.admin-confirm-dialog[open]'));
      const namesServer = confirmation.textContent.includes('Local Documentation MCP Test Server') || confirmation.textContent.includes('documentation-smoke');
      await click('dialog.admin-confirm-dialog[open] button[value="cancel"]');
      await waitFor('remove_cancelled', () => !confirmation.open && dialog.open && visible(row()));
      await click('#adminMcpDialog [data-admin-mcp-action="close-details"]');
      await waitFor('details_closed', () => !dialog.open && !visible(document.querySelector(removeSelector)));

      const runtime = section.querySelector('details.admin-mcp-runtime-status');
      const reload = runtime.querySelector('[data-admin-mcp-action="reload"]');
      const closedStatus = await waitFor('status_initially_closed', () => !runtime.open && !visible(reload));
      runtime.querySelector('summary').click();
      const openStatus = await waitFor('status_open', () => runtime.open && visible(reload));
      runtime.querySelector('summary').click();

      return {
        url: location.href, title: document.title, width: innerWidth, height: innerHeight,
        fit: [document.documentElement, root, section].every(el => el.scrollWidth <= el.clientWidth + 1),
        headerHeight: rect(root.querySelector('.admin-command-bar')).height,
        row: rowRect, titleRect, titleLines: Math.round(titleRect.height / lineHeight), dialog: dialogRect,
        addButtonHeight: rect(add).height, detailsButtonHeight: rect(document.querySelector(detailsButton)).height,
        versionText, detailsSelected, detailsVersions, actionsVisible, namesServer,
        availableAddActions, addClosed, noListRemoval, closedStatus, openStatus,
        globalDraftHidden: !visible(root.querySelector('#saveConfigBtn')) && !visible(root.querySelector('#resetConfigDraftBtn')),
        jsonLinkVisible: visible(section.querySelector('[data-admin-view="tools/json"]'))
      };
    })()
  `;
}

function assertSnapshot(snapshot, viewport) {
  const context = ' at ' + viewport.width + 'px';
  assert(snapshot.url.includes('/renderer/index.html') && snapshot.title === '개인 기록', 'MCP smoke should target the app renderer');
  assert(snapshot.width === viewport.width && snapshot.height === viewport.height, 'viewport mismatch' + context);
  if (viewport.width > 720) assert(snapshot.headerHeight === 48, 'Admin header height changed' + context);
  assert(snapshot.fit && snapshot.dialog.left >= 0 && snapshot.dialog.right <= viewport.width + 1
    && snapshot.dialog.top >= 0 && snapshot.dialog.bottom <= viewport.height + 1, 'server details overflowed' + context);
  assert(snapshot.detailsSelected === 'Local Documentation MCP Test Server', 'wrong selected server' + context);
  assert(snapshot.versionText.includes('서버 버전 1.2.3 · 패키지 버전 2.0.0'), 'server test did not update installed row' + context);
  assert(snapshot.detailsVersions.join('|') === '서버 버전1.2.3|패키지 버전2.0.0', 'MCP version details missing' + context);
  assert(snapshot.actionsVisible && snapshot.noListRemoval && snapshot.namesServer, 'server actions or deletion confirmation missing' + context);
  assert(snapshot.closedStatus && snapshot.openStatus, 'runtime status disclosure inaccessible' + context);
  assert(snapshot.availableAddActions && snapshot.addClosed, 'MCP installation menu failed' + context);
  assert(snapshot.globalDraftHidden && snapshot.jsonLinkVisible, 'MCP actions interrupted the config draft' + context);
  assert(snapshot.addButtonHeight >= 24 && snapshot.detailsButtonHeight >= 24, 'MCP action targets collapsed' + context);
  assert(snapshot.titleLines > 0 && snapshot.titleLines <= 2 && snapshot.titleRect.left >= snapshot.row.left - 1
    && snapshot.titleRect.right <= snapshot.row.right + 1, 'MCP server title clipped' + context);
}
async function main() {
  const isolated = await createIsolatedElectronEnv('local-rag-admin-mcp-responsive-');
  configureMcpFixture(isolated.dataRoot);
  const port = await findFreePort();
  const electronPath = require('electron');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, ...ELECTRON_UI_SMOKE_FLAGS, '.'], {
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
