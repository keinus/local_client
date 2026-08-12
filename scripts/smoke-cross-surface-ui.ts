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
    focus: '#chatPrompt',
    requiredGuardSelectors: ['.workspace-conversation-rail', '.workspace-message-stage', '.composer-shell']
  },
  {
    key: 'agentic',
    root: '#view-agentic',
    surface: '.agentic-run-canvas',
    header: '.agentic-run-header',
    focus: '[data-agentic-task-inbox-toggle]',
    requiredGuardSelectors: ['.agentic-run-canvas', '.agentic-work-inspector']
  },
  {
    key: 'knowledge',
    root: '#view-knowledge',
    surface: '.knowledge-shell-panel',
    header: '.knowledge-shell-header',
    focus: '[data-knowledge-tab="wiki"]',
    requiredGuardSelectors: [
      '.wiki-explorer',
      '.wiki-explorer-head',
      '.wiki-explorer .wiki-navigator-tree-section',
      '.wiki-explorer-filter-details',
      '.knowledge-global-search input',
      '.wiki-page-markdown-section .markdown-viewer table',
      '.wiki-page-markdown-section .markdown-viewer th',
      '.wiki-page-markdown-section .markdown-viewer td'
    ]
  },
  {
    key: 'admin',
    root: '#view-admin',
    surface: '.admin-control-deck',
    header: '.admin-command-bar',
    focus: '#adminSettingsSearch',
    requiredGuardSelectors: ['.admin-control-deck']
  }
]);

const VIEWPORTS = Object.freeze([
  { width: 1440, height: 900 },
  { width: 1024, height: 800 },
  { width: 760, height: 900 }
]);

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
      document.querySelector('[data-knowledge-tab="wiki"]')?.click();
      const search = await waitFor('search', () => document.getElementById('wikiDocSearch'));
      search.value = fixture.title;
      search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: fixture.title }));
      const activeSearch = await waitFor('search_after_input', () => document.getElementById('wikiDocSearch'));
      activeSearch.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      const row = await waitFor('fixture_row', () => [...document.querySelectorAll('[data-wiki-search-result], [data-wiki-select-doc]')]
        .find((element) => String(element.dataset.wikiSearchResult || element.dataset.wikiSelectDoc || '') === fixture.path));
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
      if (viewport.width === 1024) {
        const listButton = await waitFor('document_list_control', () => document.querySelector('[data-knowledge-open-document-list]'));
        listButton.click();
        await waitFor('explorer_overlay', () => {
          const backdrop = document.querySelector('.wiki-explorer-drawer-backdrop');
          const sidebar = document.querySelector('.knowledge-sidebar');
          const rect = sidebar?.getBoundingClientRect();
          return document.querySelector(".knowledge-stage-body[data-explorer-drawer='open']")
            && listButton.getAttribute('aria-expanded') === 'true'
            && backdrop && !backdrop.hidden && getComputedStyle(backdrop).display !== 'none'
            && rect && rect.width > 0 && rect.right > 0;
        });
      }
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
        guardCounts,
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
        documentInfoRect: rectSnapshot('.wiki-document-info-drawer'),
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
  for (const guard of snapshot.guardCounts || []) {
    assert(guard.count > 0, `${viewCase.key} required guard matched zero elements at ${viewport.width}px: ${guard.selector}`);
  }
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
    assert(snapshot.explorerDrawer === 'open', '1024px Knowledge explorer overlay must be open');
    assert(snapshot.documentListExpanded === 'true', '1024px document-list control must report expanded');
    assert(
      snapshot.explorerBackdrop?.count > 0
        && snapshot.explorerBackdrop.hidden === false
        && snapshot.explorerBackdrop.display !== 'none'
        && snapshot.explorerBackdrop.width > 0
        && snapshot.explorerBackdrop.height > 0,
      `1024px Knowledge explorer backdrop must be rendered: ${JSON.stringify(snapshot.explorerBackdrop)}`
    );
    assert(snapshot.sidebarRect.width > 0 && snapshot.sidebarRect.right > 0, '1024px Knowledge explorer sidebar must be visible');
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
    assert(snapshot.managementOverflowCount > 0, 'Knowledge mobile management overflow control is missing');
    assert(
      snapshot.managementOverflowRect.top >= snapshot.headerRect.top
        && snapshot.managementOverflowRect.bottom <= snapshot.headerRect.bottom,
      `Knowledge mobile management overflow escaped the command header: ${JSON.stringify({
        header: snapshot.headerRect,
        management: snapshot.managementOverflowRect
      })}`
    );
    const intersects = (first, second) => first.left < second.right
      && first.right > second.left
      && first.top < second.bottom
      && first.bottom > second.top;
    assert(
      !intersects(snapshot.managementOverflowRect, snapshot.detailRect)
        && !intersects(snapshot.managementOverflowRect, snapshot.readerRect),
      `Knowledge mobile management overflow intersects reader content: ${JSON.stringify({
        management: snapshot.managementOverflowRect,
        detail: snapshot.detailRect,
        reader: snapshot.readerRect
      })}`
    );
  }
}

function assertDarkKnowledgeEvidence(evidence, label) {
  const forbiddenLightSurfaces = new Set([
    'rgb(255, 255, 255)',
    'rgb(251, 252, 252)',
    'rgb(251, 252, 253)',
    'rgb(238, 245, 244)',
    'rgb(244, 247, 248)'
  ]);
  assert(evidence?.count > 0, `${label} required selector matched zero elements`);
  assert(evidence.visible === true, `${label} must be visibly rendered: ${JSON.stringify(evidence)}`);
  assert(!forbiddenLightSurfaces.has(evidence.background), `${label} returned to a light surface: ${evidence.background}`);
  assert(evidence.color === 'rgb(238, 242, 247)', `${label} text color changed: ${evidence.color}`);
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
    await client.send('Page.reload');
    const readyStarted = Date.now();
    while (Date.now() - readyStarted < 30000) {
      const ready = await client.evaluate(
        "document.readyState === 'complete' && Boolean(window.appApi) && document.querySelectorAll('#menu [data-view]').length === 4"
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
    await client.send('Page.reload');
    const fixtureReadyStarted = Date.now();
    while (Date.now() - fixtureReadyStarted < 30000) {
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
          for (const [surface, background] of [
            ['header', knowledgeEvidence.headerBackground],
            ['body', knowledgeEvidence.bodyBackground]
          ]) {
            assert(
              !['rgb(255, 255, 255)', 'rgb(251, 252, 252)', 'rgb(238, 245, 244)'].includes(background),
              `Knowledge rendered Markdown table ${surface} returned to a light surface: ${background}`
            );
          }
          assert(knowledgeEvidence.headerColor === 'rgb(238, 242, 247)', `Knowledge table header text changed: ${knowledgeEvidence.headerColor}`);
          assert(knowledgeEvidence.bodyColor === 'rgb(238, 242, 247)', `Knowledge table body text changed: ${knowledgeEvidence.bodyColor}`);
        }
        let snapshot;
        try {
          snapshot = await client.evaluate(snapshotExpression(viewCase));
        } catch (err) {
          throw new Error(`snapshot_${viewCase.key}_${viewport.width}:${err.message}`);
        }
        if (knowledgeEvidence) snapshot.knowledgeEvidence = knowledgeEvidence;
        assertSnapshot(snapshot, viewport, viewCase);
        snapshots.push(snapshot);
        if (captureDir) {
          captures.push(await captureViewport(client, captureDir, viewCase, viewport));
        }
        if (viewCase.key === 'knowledge' && viewport.width === 1440) {
          const documentInfo = await exerciseKnowledgeSurface(
            client,
            '.wiki-document-info-drawer',
            '[data-wiki-toggle-document-info]'
          );
          assertDarkKnowledgeEvidence(documentInfo, 'Knowledge Document Info drawer');
          if (captureDir) {
            captures.push(await captureViewport(client, captureDir, viewCase, viewport, 'knowledge-document-info'));
          }
          await closeKnowledgeSurface(client, '.wiki-document-info-drawer', '[data-wiki-close-overlays]');

          const addDataWorkspace = await exerciseKnowledgeSurface(
            client,
            '.knowledge-add-data-workspace',
            '[data-knowledge-add-data]'
          );
          assertDarkKnowledgeEvidence(addDataWorkspace, 'Knowledge data-add workspace');
          if (captureDir) {
            captures.push(await captureViewport(client, captureDir, viewCase, viewport, 'knowledge-add-data'));
          }
          await closeKnowledgeSurface(client, '.knowledge-add-data-workspace', '[data-knowledge-close-add-data]');
          snapshot.knowledgeSurfaces = { documentInfo, addDataWorkspace };
        }
      }
    }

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
