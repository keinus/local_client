/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  assert,
  sleep,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const VIEW_CASES = Object.freeze([
  {
    key: 'workspace',
    root: '#view-workspace',
    surface: '.workspace-main-canvas',
    header: '.conversation-stage-head',
    focus: '#chatPrompt',
    guards: ['.workspace-conversation-rail', '.workspace-message-stage', '.composer-shell']
  },
  {
    key: 'agentic',
    root: '#view-agentic',
    surface: '.agentic-run-canvas',
    header: '.agentic-run-header',
    focus: '[data-agentic-task-inbox-toggle]',
    guards: ['.agentic-run-canvas', '.agentic-work-inspector', '.agentic-composer-shell']
  },
  {
    key: 'knowledge',
    root: '#view-knowledge',
    surface: '.knowledge-shell-panel',
    header: '.knowledge-shell-header',
    focus: '[data-knowledge-tab="wiki"]',
    guards: [
      '.knowledge-empty-state',
      '.wiki-explorer',
      '.wiki-explorer-head',
      '.wiki-explorer .wiki-navigator-tree-section',
      '.wiki-explorer-utilities',
      '.knowledge-global-search input',
      '.wiki-page-markdown-section .markdown-viewer td',
      '.wiki-document-info-drawer',
      '.knowledge-add-data-workspace'
    ]
  },
  {
    key: 'admin',
    root: '#view-admin',
    surface: '.admin-control-deck',
    header: '.admin-command-bar',
    focus: '#adminSettingsSearch',
    guards: ['.admin-control-deck', '.admin-workspace', '.admin-surface']
  }
]);

const VIEWPORTS = Object.freeze([
  { width: 1440, height: 900 },
  { width: 1024, height: 800 },
  { width: 760, height: 900 }
]);

const repoRoot = path.resolve(__dirname, '..', '..');
const allowedCaptureRoot = path.join(repoRoot, 'output');

function resolveCaptureDir(rawValue) {
  if (!rawValue) return '';
  const resolved = path.resolve(repoRoot, String(rawValue));
  const relative = path.relative(allowedCaptureRoot, resolved);
  assert(
    relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)),
    `SLATE_UI_CAPTURE_DIR must stay under ${allowedCaptureRoot}`
  );
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

async function captureViewport(client, captureDir, viewCase, viewport) {
  await client.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur(); true;");
  await sleep(40);
  const screenshot = await client.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  });
  const fileName = `${viewCase.key}-${viewport.width}x${viewport.height}.png`;
  const filePath = path.join(captureDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
  const size = fs.statSync(filePath).size;
  assert(size > 0, `empty cross-surface capture: ${fileName}`);
  return { view: viewCase.key, viewport, filePath, size };
}

function snapshotExpression(viewCase) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(100);
        }
        throw new Error('wait_timeout:' + label);
      };
      const view = ${JSON.stringify(viewCase.key)};
      const rootSelector = ${JSON.stringify(viewCase.root)};
      const surfaceSelector = ${JSON.stringify(viewCase.surface)};
      const headerSelector = ${JSON.stringify(viewCase.header)};
      const focusSelector = ${JSON.stringify(viewCase.focus)};
      const guardSelectors = ${JSON.stringify(viewCase.guards)};

      await waitFor('menu-' + view, () => document.querySelector('[data-view="' + view + '"]'));
      document.querySelector('[data-view="' + view + '"]').click();
      await waitFor('active-' + view, () => document.body.dataset.activeView === view);
      const root = await waitFor('root-' + view, () => {
        const element = document.querySelector(rootSelector);
        return element && !element.classList.contains('hidden') ? element : null;
      });
      const surface = await waitFor('surface-' + view, () => document.querySelector(surfaceSelector));
      const header = await waitFor('header-' + view, () => document.querySelector(headerSelector));
      const focusControl = await waitFor('focus-' + view, () => {
        const element = document.querySelector(focusSelector);
        return element && !element.disabled ? element : null;
      });
      focusControl.focus({ preventScroll: true });
      await wait(80);

      const rootStyle = getComputedStyle(root);
      const surfaceStyle = getComputedStyle(surface);
      const headerStyle = getComputedStyle(header);
      const focusStyle = getComputedStyle(focusControl);
      const mainControls = document.querySelector('.main-controls');
      const mainControlsStyle = mainControls ? getComputedStyle(mainControls) : null;
      const rootRect = root.getBoundingClientRect();
      const surfaceRect = surface.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      const rectSnapshot = (selector) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect ? {
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        } : { left: 0, right: 0, width: 0, height: 0 };
      };
      const guardedSurfaces = guardSelectors.flatMap((selector) =>
        [...document.querySelectorAll(selector)].map((element) => ({
          selector,
          background: getComputedStyle(element).backgroundColor,
          color: getComputedStyle(element).color
        }))
      );
      const parseColor = (value) => {
        const match = String(value || '').match(/rgba?\\(([^)]+)\\)/i);
        if (!match) return null;
        const parts = match[1].split(',').map((part) => Number(part.trim()));
        return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)
          ? parts.slice(0, 3)
          : null;
      };
      const luminance = (color) => {
        if (!color) return 0;
        const channels = color.map((channel) => {
          const value = channel / 255;
          return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        });
        return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
      };
      const contrast = (foreground, background) => {
        const first = luminance(parseColor(foreground));
        const second = luminance(parseColor(background));
        return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      };

      return {
        view,
        viewport: { width: innerWidth, height: innerHeight },
        activeView: document.body.dataset.activeView || '',
        visibleViewIds: [...document.querySelectorAll('.main-panel > .view:not(.hidden)')].map((element) => element.id),
        rootBackground: rootStyle.backgroundColor,
        rootColor: rootStyle.color,
        surfaceBackground: surfaceStyle.backgroundColor,
        headerBackground: headerStyle.backgroundColor,
        headerBorder: headerStyle.borderBottomColor,
        mainControlsBackground: mainControlsStyle?.backgroundColor || '',
        mainControlsHeight: Math.round(mainControls?.getBoundingClientRect?.().height || 0),
        accentToken: rootStyle.getPropertyValue('--v3-accent').trim(),
        accentStrongToken: rootStyle.getPropertyValue('--v3-accent-strong').trim(),
        focusOutlineWidth: focusStyle.outlineWidth,
        focusOutlineStyle: focusStyle.outlineStyle,
        focusOutlineColor: focusStyle.outlineColor,
        focused: document.activeElement === focusControl,
        guardedSurfaces,
        contrast: contrast(rootStyle.color, rootStyle.backgroundColor),
        documentOverflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        rootOverflowX: Math.max(0, root.scrollWidth - root.clientWidth),
        rootRect: {
          left: Math.round(rootRect.left),
          right: Math.round(rootRect.right),
          width: Math.round(rootRect.width),
          height: Math.round(rootRect.height)
        },
        surfaceRect: {
          left: Math.round(surfaceRect.left),
          right: Math.round(surfaceRect.right),
          width: Math.round(surfaceRect.width),
          height: Math.round(surfaceRect.height)
        },
        headerRect: {
          width: Math.round(headerRect.width),
          height: Math.round(headerRect.height)
        },
        mobilePane: document.querySelector('.knowledge-stage-body')?.dataset.mobilePane || '',
        sidebarRect: rectSnapshot('.knowledge-sidebar'),
        detailRect: rectSnapshot('.knowledge-detail'),
        readerRect: rectSnapshot('.wiki-reader-content'),
        documentInfoRect: rectSnapshot('.wiki-document-info-drawer')
      };
    })();
  `;
}

function assertSnapshot(snapshot, viewport, viewCase) {
  assert(snapshot?.view === viewCase.key, `cross-surface result changed for ${viewCase.key}`);
  assert(
    snapshot.viewport.width === viewport.width && snapshot.viewport.height === viewport.height,
    `viewport changed for ${viewCase.key} at ${viewport.width}px`
  );
  assert(snapshot.activeView === viewCase.key, `active view changed for ${viewCase.key}`);
  assert(
    JSON.stringify(snapshot.visibleViewIds) === JSON.stringify([`view-${viewCase.key}`]),
    `visible view isolation changed for ${viewCase.key}: ${JSON.stringify(snapshot.visibleViewIds)}`
  );
  assert(snapshot.rootBackground === 'rgb(12, 17, 24)', `${viewCase.key} canvas color changed: ${snapshot.rootBackground}`);
  assert(snapshot.rootColor === 'rgb(238, 242, 247)', `${viewCase.key} text color changed: ${snapshot.rootColor}`);
  assert(snapshot.accentToken === '#6f8fb7', `${viewCase.key} accent token changed: ${snapshot.accentToken}`);
  assert(snapshot.accentStrongToken === '#94afd0', `${viewCase.key} strong accent changed: ${snapshot.accentStrongToken}`);
  assert(
    !['rgb(255, 255, 255)', 'rgb(251, 252, 252)', 'rgb(238, 245, 244)'].includes(snapshot.surfaceBackground),
    `${viewCase.key} returned to a light surface: ${snapshot.surfaceBackground}`
  );
  assert(snapshot.headerBorder === 'rgb(48, 64, 84)', `${viewCase.key} header divider changed: ${snapshot.headerBorder}`);
  if (viewport.width <= 1080) {
    assert(
      snapshot.mainControlsBackground !== 'rgba(255, 255, 255, 0.96)'
        && snapshot.mainControlsBackground !== 'rgb(255, 255, 255)',
      `${viewCase.key} mobile shell header returned to a light surface at ${viewport.width}px: ${snapshot.mainControlsBackground}`
    );
    assert(snapshot.mainControlsHeight === 54, `${viewCase.key} mobile shell header height changed: ${snapshot.mainControlsHeight}`);
  }
  assert(snapshot.focused === true, `${viewCase.key} focus target did not receive focus`);
  assert(
    snapshot.focusOutlineWidth === '2px' && snapshot.focusOutlineStyle === 'solid',
    `${viewCase.key} focus ring changed: ${snapshot.focusOutlineWidth} ${snapshot.focusOutlineStyle}`
  );
  assert(snapshot.focusOutlineColor === 'rgb(148, 175, 208)', `${viewCase.key} focus color changed: ${snapshot.focusOutlineColor}`);
  const forbiddenLightSurfaces = new Set([
    'rgb(255, 255, 255)',
    'rgb(251, 252, 252)',
    'rgb(251, 252, 253)',
    'rgb(238, 245, 244)',
    'rgb(244, 247, 248)'
  ]);
  for (const guarded of snapshot.guardedSurfaces || []) {
    assert(
      !forbiddenLightSurfaces.has(guarded.background),
      `${viewCase.key} retained a light ${guarded.selector} surface at ${viewport.width}px: ${guarded.background}`
    );
  }
  assert(snapshot.contrast >= 7, `${viewCase.key} root contrast is too low: ${snapshot.contrast}`);
  assert(snapshot.documentOverflowX <= 1, `${viewCase.key} document overflowed at ${viewport.width}px: ${snapshot.documentOverflowX}`);
  assert(snapshot.rootOverflowX <= 1, `${viewCase.key} root overflowed at ${viewport.width}px: ${snapshot.rootOverflowX}`);
  assert(snapshot.rootRect.width > 0 && snapshot.rootRect.height > 0, `${viewCase.key} root collapsed at ${viewport.width}px`);
  assert(snapshot.surfaceRect.width > 0 && snapshot.surfaceRect.height > 0, `${viewCase.key} surface collapsed at ${viewport.width}px`);
  assert(snapshot.rootRect.left >= 0, `${viewCase.key} root escaped left at ${viewport.width}px`);
  assert(snapshot.rootRect.right <= viewport.width + 1, `${viewCase.key} root escaped right at ${viewport.width}px`);
  if (viewCase.key === 'knowledge' && viewport.width === 1440) {
    assert(snapshot.sidebarRect.width >= 180 && snapshot.sidebarRect.width <= 280, 'desktop Wiki explorer width drifted');
    assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.75, 'desktop reader lost dominant width');
    assert(snapshot.documentInfoRect.width === 0, 'desktop reader gained a permanent document-info rail');
  }
  if (viewCase.key === 'knowledge' && viewport.width === 1024) {
    assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.9, '1024px reader should own the stage');
  }
  if (viewCase.key === 'knowledge' && viewport.width === 760) {
    const listVisible = snapshot.sidebarRect.width > 0;
    const detailVisible = snapshot.detailRect.width > 0;
    assert(listVisible !== detailVisible, `Knowledge mobile list/detail panes overlapped in ${snapshot.mobilePane} mode`);
    assert(snapshot.headerRect.height <= 220, `Knowledge mobile command header is too tall: ${snapshot.headerRect.height}`);
    assert(
      snapshot.rootRect.height - snapshot.headerRect.height >= 500,
      `Knowledge mobile content stage is too short: ${snapshot.rootRect.height - snapshot.headerRect.height}`
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  const snapshots = [];
  const captures = [];
  const captureDir = resolveCaptureDir(process.env.SLATE_UI_CAPTURE_DIR);

  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Page.reload');
    const readyStarted = Date.now();
    while (Date.now() - readyStarted < 30000) {
      const ready = await client.evaluate(
        "document.readyState === 'complete' && Boolean(window.appApi) && document.querySelectorAll('#menu [data-view]').length === 4"
      ).catch(() => false);
      if (ready) break;
      await sleep(150);
    }

    for (const viewport of VIEWPORTS) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false
      });
      await sleep(120);
      for (const viewCase of VIEW_CASES) {
        const snapshot = await client.evaluate(snapshotExpression(viewCase));
        assertSnapshot(snapshot, viewport, viewCase);
        snapshots.push(snapshot);
        if (captureDir) {
          captures.push(await captureViewport(client, captureDir, viewCase, viewport));
        }
      }
    }

    console.log(JSON.stringify({
      ok: true,
      viewports: VIEWPORTS.length,
      surfaces: VIEW_CASES.length,
      snapshots,
      ...(captures.length ? { captures } : {})
    }));
  } finally {
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
