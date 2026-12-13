/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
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
    focus: '#newConversationBtn',
    requiredGuardSelectors: ['.workspace-conversation-rail', '.workspace-message-stage', '.composer-shell']
  },
  {
    key: 'agentic',
    root: '#view-agentic',
    surface: '.agentic-run-canvas',
    header: '.agentic-context-bar',
    focus: '[data-agentic-task-inbox-toggle]',
    requiredGuardSelectors: ['.agentic-run-canvas', '.agentic-work-inspector']
  },
  {
    key: 'knowledge',
    root: '#view-knowledge',
    surface: '.knowledge-shell-panel',
    header: '.knowledge-shell-header',
    focus: '[data-knowledge-back-catalog]',
    requiredGuardSelectors: [
      '.knowledge-stage-body',
      '.knowledge-sidebar',
      '.wiki-reader-content',
      '.knowledge-utility-rail',
      '.knowledge-global-search input',
      '.wiki-page-markdown-section .markdown-viewer table',
      '.wiki-page-markdown-section .markdown-viewer th',
      '.wiki-page-markdown-section .markdown-viewer td'
    ]
  },
  {
    key: 'admin',
    root: '#view-admin',
    surface: '#view-admin [data-admin-page-panel]:not([hidden]) .admin-sheet',
    header: '.admin-command-bar',
    focus: '#adminOpenSearch',
    requiredGuardSelectors: ['.admin-control-deck', '.admin-primary-nav', '.admin-page-host']
  }
]);

const VIEWPORTS = Object.freeze([
  { width: 1440, height: 900 },
  { width: 1024, height: 800 },
  { width: 760, height: 900 },
  { width: 390, height: 844 }
]);

const THEMES = Object.freeze({
  dark: {
    rootBackground: 'rgb(23, 26, 32)',
    rootColor: 'rgb(232, 235, 242)',
    navBackground: 'rgb(18, 21, 27)',
    accent: '#91b5ff',
    accentStrong: '#b9d0ff',
    surfaces: ['rgb(23, 26, 32)', 'rgb(30, 34, 43)', 'rgb(28, 32, 41)', 'rgb(18, 21, 27)'],
    border: 'rgb(48, 53, 64)',
    focus: 'rgb(185, 208, 255)',
    primaryFocus: 'rgb(145, 181, 255)',
    tableHeader: 'rgb(28, 32, 41)',
    tableLabel: 'rgb(166, 175, 192)',
    tableBody: ['rgb(30, 34, 43)', 'rgba(0, 0, 0, 0)']
  },
  light: {
    rootBackground: 'rgb(255, 255, 255)',
    rootColor: 'rgb(35, 41, 54)',
    navBackground: 'rgb(244, 246, 250)',
    accent: '#275bc7',
    accentStrong: '#1e4cad',
    surfaces: ['rgb(255, 255, 255)', 'rgb(247, 249, 252)', 'rgb(244, 246, 250)'],
    border: 'rgb(224, 229, 237)',
    focus: 'rgb(30, 76, 173)',
    primaryFocus: 'rgb(39, 91, 199)',
    tableHeader: 'rgb(247, 249, 252)',
    tableLabel: 'rgb(96, 108, 126)',
    tableBody: ['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)']
  }
});

const AGENTIC_THEMES = Object.freeze({
  dark: {
    rootBackground: 'rgb(25, 26, 32)',
    rootColor: 'rgb(241, 242, 247)',
    navBackground: 'rgb(18, 19, 24)',
    accent: '#a6b6ff',
    accentStrong: '#c4cfff',
    surfaces: ['rgb(25, 26, 32)', 'rgb(34, 36, 45)', 'rgb(22, 23, 29)', 'rgb(18, 19, 24)'],
    border: 'rgb(48, 50, 61)',
    focus: 'rgb(196, 207, 255)'
  },
  light: {
    rootBackground: 'rgb(255, 255, 255)',
    rootColor: 'rgb(29, 33, 48)',
    navBackground: 'rgb(244, 245, 249)',
    accent: '#4054c2',
    accentStrong: '#2d419d',
    surfaces: ['rgb(255, 255, 255)', 'rgb(250, 251, 253)', 'rgb(244, 245, 249)'],
    border: 'rgb(226, 229, 237)',
    focus: 'rgb(45, 65, 157)'
  }
});

const repoRoot = path.resolve(__dirname, '..', '..');
const allowedCaptureRoot = path.join(repoRoot, 'output');
const portablePrefix = 'local-rag-cross-surface-ui-';

async function stopElectron(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    });
  } else {
    child.kill('SIGTERM');
  }
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null && !child.signalCode && process.platform !== 'win32') {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000)]);
  }
}

async function cleanupPortableDir(portableDir) {
  const os = require('node:os');
  const resolved = path.resolve(portableDir);
  const tempRoot = `${path.resolve(os.tmpdir())}${path.sep}`;
  assert(resolved.startsWith(tempRoot), `refusing cleanup outside temp root: ${resolved}`);
  assert(path.basename(resolved).startsWith(portablePrefix), `refusing cleanup of unexpected temp dir: ${resolved}`);
  const reparsePoints = fs.existsSync(resolved)
    ? fs.readdirSync(resolved, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
    : [];
  assert(reparsePoints.length === 0, `refusing cleanup with reparse points: ${resolved}`);
  for (let attempt = 0; attempt < 10 && fs.existsSync(resolved); attempt += 1) {
    try {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch {
      // Electron/SQLite handles can take a moment to close on Windows.
    }
    if (fs.existsSync(resolved)) await sleep(200);
  }
  assert(!fs.existsSync(resolved), `portable temp directory was not removed: ${resolved}`);
}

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

async function captureViewport(client, captureDir, viewCase, viewport, captureKey = viewCase.key) {
  await client.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur(); true;");
  await sleep(40);
  const screenshot = await client.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  });
  const fileName = `${captureKey}-${viewport.width}x${viewport.height}.png`;
  const filePath = path.join(captureDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
  const size = fs.statSync(filePath).size;
  assert(size > 0, `empty cross-surface capture: ${fileName}`);
  return { view: viewCase.key, viewport, filePath, size };
}

function knowledgeFixture() {
  const runId = randomUUID();
  return {
    path: `wiki/fixtures/cross-surface-fixture-${runId}.md`,
    title: `Cross-surface fixture ${runId}`,
    marker: `CROSS_SURFACE_FIXTURE_${runId.replace(/-/g, '_')}`,
    nonmatchingHeading: `Rendered evidence ${runId}`
  };
}

async function createKnowledgeFixture(client, fixture) {
  const created = await client.evaluate(`
    (async () => {
      try {
        const fixture = ${JSON.stringify(fixture)};
        const appApi = window.appApi;
        for (const method of ['wikiListDocs', 'wikiGetDoc', 'wikiCreateDoc', 'wikiDeleteDoc']) {
          if (typeof appApi?.[method] !== 'function') throw new Error('fixture_api_missing:' + method);
        }
        const beforeRows = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
        if ((beforeRows || []).some((row) => String(row?.path || '') === fixture.path)) {
          throw new Error('fixture_path_collision:' + fixture.path);
        }
        const bodyMarkdown = [
          '# ' + fixture.title,
          '',
          fixture.marker,
          '',
          '# ' + fixture.nonmatchingHeading,
          '',
          '| Surface | State |',
          '| --- | --- |',
          '| Reader | Populated |',
          '| Theme | Dark slate |'
        ].join('\\n');
        const result = await appApi.wikiCreateDoc({
          layer: 'wiki',
          path: fixture.path,
          type: 'concept',
          category: 'concept',
          title: fixture.title,
          summary: 'Temporary cross-surface evidence fixture.',
          bodyMarkdown,
          tags: ['ui-smoke', 'cross-surface-fixture'],
          status: 'active',
          managementMode: 'human_curated',
          editOrigin: 'ui_smoke_fixture',
          changeSummary: 'create isolated cross-surface evidence fixture'
        });
        const stored = await appApi.wikiGetDoc({ path: fixture.path });
        if (String(result?.path || '') !== fixture.path || String(stored?.path || '') !== fixture.path) {
          throw new Error('fixture_create_not_confirmed:' + fixture.path);
        }
        if (!String(stored?.body_markdown || '').includes(fixture.marker)) {
          throw new Error('fixture_marker_not_confirmed:' + fixture.path);
        }
        return { ...fixture, revision: Number(stored?.revision || 0) };
      } catch (err) {
        return { fixtureError: String(err?.stack || err?.message || err) };
      }
    })()
  `);
  assert(!created?.fixtureError, `Knowledge fixture setup failed: ${created?.fixtureError}`);
  assert(created?.path === fixture.path, `Knowledge fixture creation changed: ${JSON.stringify(created)}`);
  return created;
}

async function cleanupKnowledgeFixture(client, fixture) {
  if (!fixture?.path) return { skipped: true };
  return client.evaluate(`
    (async () => {
      const fixture = ${JSON.stringify(fixture)};
      const appApi = window.appApi;
      const rows = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      const owned = (rows || []).find((row) => String(row?.path || '') === fixture.path);
      if (!owned) return { removed: false, alreadyAbsent: true, path: fixture.path };
      const stored = await appApi.wikiGetDoc({ path: fixture.path });
      if (String(stored?.title || '') !== fixture.title || !String(stored?.body_markdown || '').includes(fixture.marker)) {
        throw new Error('fixture_cleanup_ownership_mismatch:' + fixture.path);
      }
      await appApi.wikiDeleteDoc({ path: fixture.path });
      const remaining = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      if ((remaining || []).some((row) => String(row?.path || '') === fixture.path)) {
        throw new Error('fixture_cleanup_failed:' + fixture.path);
      }
      return { removed: true, path: fixture.path };
    })()
  `);
}

async function prepareKnowledgeEvidence(client, fixture, viewport) {
  return client.evaluate(`
    (async () => {
      const fixture = ${JSON.stringify(fixture)};
      const viewport = ${JSON.stringify(viewport)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(100);
        }
        throw new Error('knowledge_evidence_timeout:' + label);
      };
      const waitForStableElement = (label, finder, stableMs = 500) => waitFor(label, async () => {
        const candidate = finder();
        if (!candidate?.isConnected) return null;
        await wait(stableMs);
        return candidate.isConnected && finder() === candidate ? candidate : null;
      });
      document.querySelector('[data-view="knowledge"]')?.click();
      await waitFor('active', () => document.body.dataset.activeView === 'knowledge');
      (await waitFor('catalog_navigation', () => document.querySelector('[data-knowledge-nav="all"]'))).click();
      const row = await waitFor('fixture_row', () => document.querySelector('[data-wiki-catalog-open="' + CSS.escape(fixture.path) + '"]'));
      row.click();
      await waitForStableElement('rendered_fixture', () => {
        const candidate = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(fixture.path) + '"]');
        return candidate?.querySelector('.markdown-viewer table') ? candidate : null;
      });
      const tableEvidence = await waitFor('rendered_fixture_table_cells', () => {
        const currentHost = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(fixture.path) + '"]');
        const table = currentHost?.querySelector('.markdown-viewer table');
        const headerCell = table?.querySelector('th');
        const bodyCell = table?.querySelector('td');
        if (!currentHost || !table || !headerCell || !bodyCell) return null;
        const displayedTitle = document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() || '';
        const renderedH1s = [...currentHost.querySelectorAll('.markdown-viewer h1')].map((heading) => {
          const content = heading.cloneNode(true);
          content.querySelectorAll('.markdown-anchor').forEach((anchor) => anchor.remove());
          return content.textContent?.trim() || '';
        });
        const headerActions = document.querySelector('.wiki-page-header-badges');
        const overflow = headerActions?.querySelector('.wiki-reader-more-actions');
        return {
          path: String(currentHost.dataset.wikiMarkdownDoc || ''),
          tableCount: currentHost.querySelectorAll('.markdown-viewer table').length,
          headerCount: currentHost.querySelectorAll('.markdown-viewer th').length,
          bodyCount: currentHost.querySelectorAll('.markdown-viewer td').length,
          headerBackground: getComputedStyle(headerCell).backgroundColor,
          headerColor: getComputedStyle(headerCell).color,
          bodyBackground: getComputedStyle(bodyCell).backgroundColor,
          bodyColor: getComputedStyle(bodyCell).color,
          displayedTitle,
          renderedH1s,
          duplicateTitleCount: renderedH1s.filter((heading) => heading.toLocaleLowerCase() === displayedTitle.toLocaleLowerCase()).length,
          nonmatchingHeadingCount: renderedH1s.filter((heading) => heading === fixture.nonmatchingHeading).length,
          commandStripCount: document.querySelectorAll('.wiki-page-command-strip').length,
          headerOverflowCount: headerActions?.querySelectorAll('.wiki-reader-more-actions').length || 0,
          overflowSummaryCount: overflow?.querySelectorAll(':scope > summary').length || 0
        };
      });
      const stored = await window.appApi.wikiGetDoc({ path: fixture.path });
      tableEvidence.storedMatchingHeadingPreserved = String(stored?.body_markdown || '').startsWith('# ' + fixture.title + '\\n');
      tableEvidence.storedNonmatchingHeadingPreserved = String(stored?.body_markdown || '').includes('\\n# ' + fixture.nonmatchingHeading + '\\n');
      await wait(120);
      return tableEvidence;
    })()
  `);
}

async function exerciseKnowledgeSurface(client, selector, triggerSelector) {
  return client.evaluate(`
    (async () => {
      const selector = ${JSON.stringify(selector)};
      const triggerSelector = ${JSON.stringify(triggerSelector)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const trigger = document.querySelector(triggerSelector);
      if (!trigger) throw new Error('knowledge_surface_trigger_missing:' + triggerSelector);
      trigger.click();
      const started = Date.now();
      let surface = null;
      while (Date.now() - started < 10000) {
        surface = document.querySelector(selector);
        const rect = surface?.getBoundingClientRect();
        if (surface && getComputedStyle(surface).display !== 'none' && rect?.width > 0 && rect?.height > 0) break;
        await wait(80);
      }
      if (!surface) throw new Error('knowledge_surface_missing:' + selector);
      const rect = surface.getBoundingClientRect();
      const style = getComputedStyle(surface);
      return {
        selector,
        count: document.querySelectorAll(selector).length,
        visible: style.display !== 'none' && rect.width > 0 && rect.height > 0,
        background: style.backgroundColor,
        color: style.color,
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    })()
  `);
}

async function closeKnowledgeSurface(client, selector, closeSelector) {
  await client.evaluate(`
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector(${JSON.stringify(selector)})?.querySelector(${JSON.stringify(closeSelector)})?.click();
      const started = Date.now();
      while (document.querySelector(${JSON.stringify(selector)}) && Date.now() - started < 10000) await wait(80);
      if (document.querySelector(${JSON.stringify(selector)})) throw new Error('knowledge_surface_close_failed:' + ${JSON.stringify(selector)});
      return true;
    })()
  `);
}

function prepareSnapshotExpression(viewCase) {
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

      await waitFor('menu-' + view, () => document.querySelector('[data-view="' + view + '"]'));
      document.querySelector('[data-view="' + view + '"]').click();
      await waitFor('active-' + view, () => document.body.dataset.activeView === view);
      await waitFor('root-' + view, () => {
        const element = document.querySelector(rootSelector);
        return element && !element.classList.contains('hidden') ? element : null;
      });
      await waitFor('surface-' + view, () => document.querySelector(surfaceSelector));
      await waitFor('header-' + view, () => document.querySelector(headerSelector));
      await waitFor('focus-' + view, () => {
        const element = document.querySelector(focusSelector);
        return element && !element.disabled ? element : null;
      });
      return true;
    })();
  `;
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
      const requiredGuardSelectors = ${JSON.stringify(viewCase.requiredGuardSelectors)};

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
          top: Math.round(rect.top),
          right: Math.round(rect.right),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      };
      const guardCounts = requiredGuardSelectors.map((selector) => ({
        selector,
        count: document.querySelectorAll(selector).length
      }));
      const guardedSurfaces = requiredGuardSelectors.flatMap((selector) =>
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
        theme: document.documentElement.dataset.theme || '',
        viewport: { width: innerWidth, height: innerHeight },
        activeView: document.body.dataset.activeView || '',
        visibleViewIds: [...document.querySelectorAll('.main-panel > .view:not(.hidden)')].map((element) => element.id),
        rootBackground: rootStyle.backgroundColor,
        rootColor: rootStyle.color,
        navBackground: getComputedStyle(document.getElementById('sideNav')).backgroundColor,
        surfaceBackground: surfaceStyle.backgroundColor,
        headerBackground: headerStyle.backgroundColor,
        headerBorder: headerStyle.borderBottomColor,
        mainControlsBackground: mainControlsStyle?.backgroundColor || '',
        mainControlsHeight: Math.round(mainControls?.getBoundingClientRect?.().height || 0),
        accentToken: surfaceStyle.getPropertyValue('--v3-accent').trim(),
        accentStrongToken: surfaceStyle.getPropertyValue('--v3-accent-strong').trim(),
        adminActiveColor: view === 'admin' ? getComputedStyle(root.querySelector('[data-admin-page][aria-current="page"]')).color : '',
        focusOutlineWidth: focusStyle.outlineWidth,
        focusOutlineStyle: focusStyle.outlineStyle,
        focusOutlineColor: focusStyle.outlineColor,
        focused: document.activeElement === focusControl,
        guardedSurfaces,
        guardCounts,
        contrast: contrast(rootStyle.color, rootStyle.backgroundColor),
        documentOverflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        rootOverflowX: Math.max(0, root.scrollWidth - root.clientWidth),
        sideNavScrollTop: Math.round(document.querySelector('.side-nav')?.scrollTop || 0),
        sideNavRect: rectSnapshot('#sideNav'),
        brandRect: rectSnapshot('.brand-row'),
        menuRect: rectSnapshot('#menu'),
        navFooterRect: rectSnapshot('.nav-footer'),
        rootRect: {
          top: Math.round(rootRect.top),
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
          left: Math.round(headerRect.left),
          top: Math.round(headerRect.top),
          right: Math.round(headerRect.right),
          bottom: Math.round(headerRect.bottom),
          width: Math.round(headerRect.width),
          height: Math.round(headerRect.height)
        },
        mobilePane: document.querySelector('.knowledge-stage-body')?.dataset.mobilePane || '',
        sidebarRect: rectSnapshot('.knowledge-sidebar'),
        detailRect: rectSnapshot('.knowledge-detail'),
        readerRect: rectSnapshot('.wiki-reader-content'),
        documentInfoRect: rectSnapshot('.knowledge-utility-rail'),
        managementOverflowCount: document.querySelectorAll('.knowledge-mobile-utility-actions > summary').length,
        managementOverflowRect: rectSnapshot('.knowledge-mobile-utility-actions > summary'),
        explorerDrawer: document.querySelector('.knowledge-stage-body')?.dataset.explorerDrawer || '',
        documentListExpanded: document.querySelector('[data-knowledge-open-document-list]')?.getAttribute('aria-expanded') || '',
        explorerBackdrop: (() => {
          const backdrop = document.querySelector('.wiki-explorer-drawer-backdrop');
          const rect = backdrop?.getBoundingClientRect();
          return {
            count: document.querySelectorAll('.wiki-explorer-drawer-backdrop').length,
            hidden: Boolean(backdrop?.hidden),
            display: backdrop ? getComputedStyle(backdrop).display : '',
            width: Math.round(rect?.width || 0),
            height: Math.round(rect?.height || 0)
          };
        })()
      };
    })();
  `;
}

function assertSnapshot(snapshot, viewport, viewCase, themeName) {
  const theme = viewCase.key === 'agentic' ? AGENTIC_THEMES[themeName] : THEMES[themeName];
  assert(theme, `unknown theme: ${themeName}`);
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
  assert(snapshot.theme === themeName, `${viewCase.key} theme changed: ${snapshot.theme}`);
  assert(snapshot.rootBackground === theme.rootBackground, `${viewCase.key} canvas color changed: ${snapshot.rootBackground}`);
  assert(snapshot.rootColor === theme.rootColor, `${viewCase.key} text color changed: ${snapshot.rootColor}`);
  assert(snapshot.navBackground === (viewport.width <= 760 ? theme.navBackground : theme.rootBackground), `${viewCase.key} global navigation color changed: ${snapshot.navBackground}`);
  assert(snapshot.accentToken === theme.accent, `${viewCase.key} accent token changed: ${snapshot.accentToken}`);
  assert(snapshot.accentStrongToken === theme.accentStrong, `${viewCase.key} strong accent changed: ${snapshot.accentStrongToken}`);
  if (viewCase.key === 'admin') {
    assert(snapshot.adminActiveColor === theme.focus, `Admin active navigation color changed: ${snapshot.adminActiveColor}`);
    assert(snapshot.headerBackground === theme.navBackground, `Admin command bar color changed: ${snapshot.headerBackground}`);
  }
  if (viewCase.key === 'agentic') {
    assert(snapshot.headerBackground === theme.rootBackground, `Agentic context bar color changed: ${snapshot.headerBackground}`);
  }
  assert(
    theme.surfaces.includes(snapshot.surfaceBackground),
    `${viewCase.key} left the approved ${themeName} surface set: ${snapshot.surfaceBackground}`
  );
  assert(snapshot.headerBorder === theme.border, `${viewCase.key} header divider changed: ${snapshot.headerBorder}`);
  if (viewport.width <= 760) {
    const compactAgentic = viewCase.key === 'agentic' && viewport.width <= 719;
    const headerSurfaces = compactAgentic ? ['rgba(0, 0, 0, 0)'] : theme.surfaces;
    assert(
      headerSurfaces.includes(snapshot.mainControlsBackground),
      `${viewCase.key} mobile shell header left the approved surface at ${viewport.width}px: ${snapshot.mainControlsBackground}`
    );
    assert(snapshot.mainControlsHeight === (compactAgentic ? 50 : 54),
      `${viewCase.key} mobile shell header height changed: ${snapshot.mainControlsHeight}`);
    assert(snapshot.rootRect.left === 0, `${viewCase.key} mobile navigation took up workspace width`);
  } else {
    assert(snapshot.mainControlsHeight === 0, `${viewCase.key} displayed the mobile shell header on desktop`);
    assert(snapshot.sideNavRect.left === 0 && snapshot.sideNavRect.width === viewport.width && snapshot.sideNavRect.height === 48
      && snapshot.rootRect.left === 0 && snapshot.rootRect.top === 48,
      `${viewCase.key} desktop navigation drifted at ${viewport.width}px: ${JSON.stringify(snapshot.sideNavRect)}`);
  }
  assert(snapshot.focused === true, `${viewCase.key} focus target did not receive focus`);
  assert(
    snapshot.focusOutlineWidth === '2px' && snapshot.focusOutlineStyle === 'solid',
    `${viewCase.key} focus ring changed: ${snapshot.focusOutlineWidth} ${snapshot.focusOutlineStyle}`
  );
  const expectedFocus = viewCase.key === 'knowledge' ? theme.primaryFocus : theme.focus;
  assert(snapshot.focusOutlineColor === expectedFocus, `${viewCase.key} focus color changed: ${snapshot.focusOutlineColor}`);
  for (const guard of snapshot.guardCounts || []) {
    assert(guard.count > 0, `${viewCase.key} required guard matched zero elements at ${viewport.width}px: ${guard.selector}`);
  }
  assert(snapshot.contrast >= 7, `${viewCase.key} root contrast is too low: ${snapshot.contrast}`);
  assert(snapshot.documentOverflowX <= 1, `${viewCase.key} document overflowed at ${viewport.width}px: ${snapshot.documentOverflowX}`);
  assert(snapshot.rootOverflowX <= 1, `${viewCase.key} root overflowed at ${viewport.width}px: ${snapshot.rootOverflowX}`);
  assert(snapshot.rootRect.width > 0 && snapshot.rootRect.height > 0, `${viewCase.key} root collapsed at ${viewport.width}px`);
  assert(snapshot.surfaceRect.width > 0 && snapshot.surfaceRect.height > 0, `${viewCase.key} surface collapsed at ${viewport.width}px`);
  assert(snapshot.rootRect.left >= 0, `${viewCase.key} root escaped left at ${viewport.width}px`);
  assert(snapshot.rootRect.right <= viewport.width + 1, `${viewCase.key} root escaped right at ${viewport.width}px`);
  if (viewport.width > 760) {
    assert(snapshot.sideNavScrollTop === 0, `${viewCase.key} desktop navigation scrolled: ${snapshot.sideNavScrollTop}`);
    assert(snapshot.brandRect.height > 0 && snapshot.brandRect.right < snapshot.menuRect.left, `${viewCase.key} brand missing or overlapping desktop navigation`);
    assert(
      snapshot.navFooterRect.height > 0 && snapshot.navFooterRect.top >= 0 && snapshot.navFooterRect.bottom <= viewport.height,
      `${viewCase.key} desktop navigation footer escaped: ${JSON.stringify(snapshot.navFooterRect)}`
    );
  }
  if (viewCase.key === 'knowledge' && viewport.width === 1440) {
    assert(snapshot.sidebarRect.width >= 180 && snapshot.sidebarRect.width <= 280, 'desktop Wiki explorer width drifted');
    assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.45, 'desktop reader lost dominant width');
    assert(snapshot.documentInfoRect.width >= 260 && snapshot.documentInfoRect.width <= 340, 'desktop reader context rail width drifted');
  }
  if (viewCase.key === 'knowledge' && viewport.width === 1024) {
    assert(snapshot.sidebarRect.width >= 180 && snapshot.sidebarRect.width <= 260, '1024px Knowledge library rail width drifted');
    assert(snapshot.detailRect.width >= snapshot.surfaceRect.width * 0.65, '1024px reader should own the remaining stage');
    assert(
      snapshot.documentInfoRect.width === 0 || snapshot.documentInfoRect.left >= viewport.width,
      '1024px context rail should remain off-canvas until requested'
    );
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
    assert(
      snapshot.documentInfoRect.width === 0 || snapshot.documentInfoRect.left >= viewport.width,
      'Knowledge mobile context rail should be off-canvas until requested'
    );
  }
}

function assertKnowledgeEvidence(evidence, label, themeName) {
  const theme = THEMES[themeName];
  assert(evidence?.count > 0, `${label} required selector matched zero elements`);
  assert(evidence.visible === true, `${label} must be visibly rendered: ${JSON.stringify(evidence)}`);
  assert(theme.surfaces.includes(evidence.background), `${label} left the approved ${themeName} surface set: ${evidence.background}`);
  assert(evidence.color === theme.rootColor, `${label} text color changed: ${evidence.color}`);
}

function createGitFixture(isolated) {
  const root = path.join(isolated.portableDir, 'git-workspace');
  fs.mkdirSync(root);
  const env = { ...isolated.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(isolated.portableDir, 'no-global') };
  function git(...args) {
    const result = spawnSync('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true });
    assert(result.status === 0, 'Git fixture failed: ' + (result.stderr || result.error));
  }
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'note.txt'), 'before\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.agentic/\n');
  git('add', '--', 'note.txt', '.gitignore');
  git('-c', 'user.name=Git UI Smoke', '-c', 'user.email=git-ui@example.invalid', 'commit', '-q', '-m', 'Git UI fixture');
  fs.writeFileSync(path.join(root, 'note.txt'), 'after\n');
  require('../src/agentic/workspaceRegistry').ensureAgenticWorkspace(isolated.dataRoot, root);
}

async function runCrossSurface(port) {
  await waitForDebugger(port);
  const page = await pickPageTarget(port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  const snapshots = [];
  const captures = [];
  const captureDir = resolveCaptureDir(process.env.SLATE_UI_CAPTURE_DIR);
  let fixture = null;
  let cleanup = null;
  let failure = null;

  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.evaluate("document.documentElement.dataset.crossSurfaceReload = 'initial'");
    await client.send('Page.reload');
    const readyStarted = Date.now();
    while (Date.now() - readyStarted < 30000) {
      const ready = await client.evaluate(
        "document.documentElement.dataset.crossSurfaceReload !== 'initial' && document.readyState === 'complete' && Boolean(window.appApi) && document.querySelectorAll('#menu [data-view]').length === 4"
      ).catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    fixture = knowledgeFixture();
    try {
      fixture = await createKnowledgeFixture(client, fixture);
    } catch (err) {
      throw new Error(`fixture_setup:${err.message}`);
    }
    await client.evaluate("document.documentElement.dataset.crossSurfaceReload = 'fixture'");
    await client.send('Page.reload');
    const fixtureReadyStarted = Date.now();
    let fixtureReady = false;
    while (Date.now() - fixtureReadyStarted < 30000) {
      const ready = await client.evaluate(
        "document.documentElement.dataset.crossSurfaceReload !== 'fixture' && document.readyState === 'complete' && Boolean(window.appApi) && document.querySelectorAll('#menu [data-view]').length === 4 && document.querySelectorAll('[data-theme-choice]').length === 2"
      ).catch(() => false);
      if (ready) {
        fixtureReady = true;
        break;
      }
      await sleep(150);
    }
    assert(fixtureReady, 'renderer did not restore the shell and theme controls after fixture reload');
    if (process.argv.includes('--launch-isolated')) {
      const gitReady = await client.evaluate(`(async () => {
        document.querySelector('#menu [data-view="agentic"]').click();
        for (let i = 0; i < 80; i += 1) {
          const tab = document.getElementById('agenticCenterTab-changes');
          if (tab?.getClientRects().length && tab.getAttribute('aria-selected') !== 'true') tab.click();
          const panel = document.getElementById('agenticChangesPanel');
          const root = panel?.shadowRoot;
          if (root?.querySelector('.detail-body h3')?.textContent === 'Git UI fixture' &&
            root.querySelector('.detail-file') && root.querySelector('.change-file')) {
            const visible = !document.querySelector('#menu [data-view="git"]') && document.body.dataset.activeView === 'agentic' &&
              !panel.hidden && !root.querySelector('[role="alert"]') && root.querySelector('.toolbar')?.clientHeight > 0 &&
              root.querySelector('.change-file').textContent.includes('note.txt') &&
              typeof window.appApi.runAgenticGitAction === 'function';
            const stage = root.querySelector('[aria-label="note.txt 스테이징"]');
            if (stage?.disabled) {
              await new Promise(resolve => setTimeout(resolve, 100));
              continue;
            }
            if (!visible || !stage) return { visible, canStage: Boolean(stage), active: document.body.dataset.activeView };
            stage.click();
            for (let step = 0; step < 70; step += 1) {
              if (root.querySelector('[aria-label="note.txt 스테이징 해제"]')) {
                document.getElementById('agenticCenterTab-conversation').click();
                return panel.hidden && !document.getElementById('agenticConversationPanel').hidden;
              }
              await new Promise(resolve => setTimeout(resolve, 100));
            }
            return { step: 'stage', alert: root.querySelector('[role="alert"]')?.textContent };
          }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        const root = document.getElementById('agenticChangesPanel')?.shadowRoot;
        return { step: 'open', active: document.body.dataset.activeView, pane: root?.querySelector('.toolbar')?.innerText, alert: root?.querySelector('[role="alert"]')?.textContent };
      })()`);
      assert(gitReady === true, 'Agentic Changes must open before a run, stage a file and return to Conversation: ' + JSON.stringify(gitReady));
    }

    for (const themeName of Object.keys(THEMES)) {
      const themeApplied = await client.evaluate(`
        (() => {
          const button = document.querySelector('[data-theme-choice="${themeName}"]');
          if (!button || typeof button.click !== 'function') return { clicked: false };
          button.click();
          return {
            clicked: true,
            theme: document.documentElement.dataset.theme || '',
            stored: localStorage.getItem('private-archive-theme') || '',
            pressed: button.getAttribute('aria-pressed')
          };
        })()
      `);
      assert(
        themeApplied?.clicked && themeApplied.theme === themeName && themeApplied.stored === themeName && themeApplied.pressed === 'true',
        `theme switch failed for ${themeName}: ${JSON.stringify(themeApplied)}`
      );
      for (const viewport of VIEWPORTS) {
        await client.send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: false
        });
        await sleep(120);
        for (const viewCase of VIEW_CASES) {
        let knowledgeEvidence = null;
        if (viewCase.key === 'knowledge') {
          try {
            knowledgeEvidence = await prepareKnowledgeEvidence(client, fixture, viewport);
          } catch (err) {
            throw new Error(`knowledge_prepare_${viewport.width}:${err.message}`);
          }
          assert(knowledgeEvidence?.path === fixture.path, `Knowledge fixture selection changed: ${JSON.stringify(knowledgeEvidence)}`);
          assert(
            knowledgeEvidence.tableCount > 0 && knowledgeEvidence.headerCount > 0 && knowledgeEvidence.bodyCount > 0,
            `Knowledge rendered Markdown table gate is empty: ${JSON.stringify(knowledgeEvidence)}`
          );
          assert(knowledgeEvidence.duplicateTitleCount === 0, `Knowledge reader repeated its displayed title H1: ${JSON.stringify(knowledgeEvidence)}`);
          assert(knowledgeEvidence.nonmatchingHeadingCount === 1, `Knowledge reader removed a nonmatching H1: ${JSON.stringify(knowledgeEvidence)}`);
          assert(
            knowledgeEvidence.storedMatchingHeadingPreserved && knowledgeEvidence.storedNonmatchingHeadingPreserved,
            `Knowledge reader presentation mutated stored Markdown: ${JSON.stringify(knowledgeEvidence)}`
          );
          assert(
            knowledgeEvidence.commandStripCount === 0
              && knowledgeEvidence.headerOverflowCount === 1
              && knowledgeEvidence.overflowSummaryCount === 1,
            `Knowledge reader overflow must live in the header without a command strip: ${JSON.stringify(knowledgeEvidence)}`
          );
          assert(knowledgeEvidence.headerBackground === THEMES[themeName].tableHeader, `Knowledge table header surface changed: ${knowledgeEvidence.headerBackground}`);
          assert(
            THEMES[themeName].tableBody.includes(knowledgeEvidence.bodyBackground),
            `Knowledge table body surface changed: ${knowledgeEvidence.bodyBackground}`
          );
          assert(knowledgeEvidence.headerColor === THEMES[themeName].tableLabel, `Knowledge table header text changed: ${knowledgeEvidence.headerColor}`);
          assert(knowledgeEvidence.bodyColor === THEMES[themeName].rootColor, `Knowledge table body text changed: ${knowledgeEvidence.bodyColor}`);
        }
        let snapshot;
        try {
          await client.evaluate(prepareSnapshotExpression(viewCase));
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'Tab',
            code: 'Tab',
            windowsVirtualKeyCode: 9,
            nativeVirtualKeyCode: 9
          });
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Tab',
            code: 'Tab',
            windowsVirtualKeyCode: 9,
            nativeVirtualKeyCode: 9
          });
          await client.evaluate(`
            (() => {
              const focusControl = document.querySelector(${JSON.stringify(viewCase.focus)});
              if (!focusControl || focusControl.disabled) throw new Error('focus_target_unavailable');
              focusControl.focus({ preventScroll: true });
              return document.activeElement === focusControl;
            })()
          `);
          snapshot = await client.evaluate(snapshotExpression(viewCase));
        } catch (err) {
          throw new Error(`snapshot_${viewCase.key}_${viewport.width}:${err.message}`);
        }
        if (knowledgeEvidence) snapshot.knowledgeEvidence = knowledgeEvidence;
        assertSnapshot(snapshot, viewport, viewCase, themeName);
        snapshots.push(snapshot);
        if (captureDir) {
          captures.push(await captureViewport(client, captureDir, viewCase, viewport, `${themeName}-${viewCase.key}`));
        }
        if (viewCase.key === 'knowledge' && viewport.width === 1440) {
          const documentInfo = await exerciseKnowledgeSurface(
            client,
            '.knowledge-utility-rail',
            '[data-knowledge-context-tab="related"]'
          );
          assertKnowledgeEvidence(documentInfo, 'Knowledge reader context rail', themeName);
          if (captureDir) {
            captures.push(await captureViewport(client, captureDir, viewCase, viewport, `${themeName}-knowledge-document-info`));
          }
          const wikiComposer = await exerciseKnowledgeSurface(
            client,
            '.wiki-composer-dialog[open]',
            '[data-knowledge-add-data]'
          );
          assertKnowledgeEvidence(wikiComposer, 'Wiki composer', themeName);
          if (captureDir) {
            captures.push(await captureViewport(client, captureDir, viewCase, viewport, `${themeName}-wiki-composer`));
          }
          await closeKnowledgeSurface(client, '.wiki-composer-dialog[open]', '[data-rich-action="close"]');
          snapshot.knowledgeSurfaces = { documentInfo, wikiComposer };
        }
        }
      }
    }

    await client.send('Page.reload');
    const persistenceStarted = Date.now();
    let persistedTheme = '';
    while (Date.now() - persistenceStarted < 30000) {
      persistedTheme = await client.evaluate("document.readyState === 'complete' ? document.documentElement.dataset.theme : ''").catch(() => '');
      if (persistedTheme === 'light') break;
      await sleep(100);
    }
    assert(persistedTheme === 'light', `stored theme did not survive reload: ${persistedTheme}`);

  } catch (err) {
    failure = err;
  } finally {
    if (fixture) {
      try {
        cleanup = await cleanupKnowledgeFixture(client, fixture);
      } catch (cleanupErr) {
        failure = failure || cleanupErr;
      }
    }
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
  if (failure) throw failure;
  return {
    ok: true,
    viewports: VIEWPORTS.length,
    themes: Object.keys(THEMES).length,
    surfaces: VIEW_CASES.length,
    fixture: { path: fixture.path, revision: fixture.revision },
    cleanup,
    snapshots,
    ...(captures.length ? { captures } : {})
  };
}

async function main() {
  if (!process.argv.includes('--launch-isolated')) {
    const args = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(await runCrossSurface(args.port)));
    return;
  }

  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv(portablePrefix);
  try {
    createGitFixture(isolated);
  } catch (error) {
    await cleanupPortableDir(isolated.portableDir);
    throw error;
  }
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: repoRoot,
    env: {
      ...isolated.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr = `${stderr}${String(chunk || '')}`.slice(-12000);
  });
  let failure = null;
  let result = null;
  try {
    result = await runCrossSurface(port);
  } catch (err) {
    failure = err;
  } finally {
    try {
      await stopElectron(child);
      await cleanupPortableDir(isolated.portableDir);
    } catch (cleanupErr) {
      failure = failure || cleanupErr;
    }
  }
  if (failure) {
    if (stderr) console.error(stderr);
    throw failure;
  }
  console.log(JSON.stringify({ ...result, isolatedPortableCleanup: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
