/* eslint-disable no-console */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  sleep,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');

const rootDir = path.resolve(__dirname, '..', '..');
const portablePrefix = 'local-rag-kb-lifecycle-ui-';

function tempPortableDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), portablePrefix));
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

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
  const resolved = path.resolve(portableDir);
  const tempRoot = `${path.resolve(os.tmpdir())}${path.sep}`;
  assert(resolved.startsWith(tempRoot), `refusing cleanup outside temp root: ${resolved}`);
  assert(path.basename(resolved).startsWith(portablePrefix), `refusing cleanup of unexpected temp dir: ${resolved}`);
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

function buildLifecycleExpression() {
  const rawPath = 'raw/ui-smoke-source.md';
  const initialBody = '# KB lifecycle UI source\n\nInitial source fact for the rendered lifecycle smoke.';
  const savedMarker = 'Rendered source edit marker: revision two.';
  const directEditMarker = 'Rendered direct Wiki edit marker.';
  return `
    (async () => {
      const rawPath = ${JSON.stringify(rawPath)};
      const initialBody = ${JSON.stringify(initialBody)};
      const savedMarker = ${JSON.stringify(savedMarker)};
      const directEditMarker = ${JSON.stringify(directEditMarker)};
      const runtimeErrors = [];
      const originalConfirm = window.confirm;
      window.confirm = () => true;
      const markStep = (value) => {
        window.__kbLifecycleSmokeStep = String(value || 'unknown');
      };
      markStep('bootstrap');
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 100) {
        const started = Date.now();
        let lastError = null;
        while (Date.now() - started < timeoutMs) {
          try {
            const value = await predicate();
            if (value) return value;
          } catch (err) {
            lastError = err;
          }
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label + (lastError ? ':' + (lastError.message || String(lastError)) : ''));
      }
      async function waitForStableElement(label, finder, stableMs = 500, timeoutMs = 30000) {
        return waitFor(label, async () => {
          const candidate = finder();
          if (!candidate?.isConnected) return null;
          await wait(stableMs);
          return candidate.isConnected && finder() === candidate ? candidate : null;
        }, timeoutMs, 100);
      }
      function sourceRevision(doc) {
        return Number(doc?.source_revision || doc?.sourceRevision || 0);
      }
      function contentHash(doc) {
        return String(doc?.content_hash || doc?.contentHash || '');
      }
      function findByData(selector, key, value) {
        return [...document.querySelectorAll(selector)].find((node) => String(node?.dataset?.[key] || '') === String(value || '')) || null;
      }

      window.addEventListener('error', (event) => {
        runtimeErrors.push(String(event?.message || event?.error || 'window_error'));
      });
      window.addEventListener('unhandledrejection', (event) => {
        runtimeErrors.push(String(event?.reason?.message || event?.reason || 'unhandled_rejection'));
      });

      const appApi = await waitFor('app_api', () => {
        const api = window.appApi;
        return api && typeof api.wikiAddRawSource === 'function' && typeof api.wikiCreateChangeSet === 'function' ? api : null;
      }, 45000);
      await appApi.wikiInit();
      markStep('seed_source');
      await appApi.wikiAddRawSource({
        path: rawPath,
        title: 'KB Lifecycle UI Smoke',
        summary: 'Rendered lifecycle smoke source',
        tags: ['ui-smoke', 'kb-lifecycle'],
        bodyMarkdown: initialBody
      });

      const knowledgeNav = await waitFor('knowledge_nav', () => document.querySelector('[data-view="knowledge"]'), 45000);
      markStep('open_knowledge');
      knowledgeNav.click();
      await waitFor('knowledge_view', () => {
        const view = document.getElementById('view-knowledge');
        return view && !view.classList.contains('hidden') ? view : null;
      });
      findByData('[data-knowledge-tab]', 'knowledgeTab', 'raw')?.click();
      await waitFor('raw_tab', () => document.querySelector('[data-knowledge-tab="raw"].active'));
      const refreshButton = document.querySelector('[data-wiki-refresh="all"]');
      if (!refreshButton) throw new Error('knowledge_refresh_button_missing');
      refreshButton.click();
      await waitFor('knowledge_refresh_started', () => document.body.getAttribute('aria-busy') === 'true', 5000);
      await waitFor('knowledge_refresh_finished', () => document.body.getAttribute('aria-busy') !== 'true');
      const sourceTreeButton = await waitFor('source_tree_row', () => findByData('[data-wiki-select-doc]', 'wikiSelectDoc', rawPath));
      sourceTreeButton.click();

      markStep('edit_source');
      const sourceEditor = await waitForStableElement(
        'stable_source_editor',
        () => findByData('[data-wiki-source-body]', 'wikiSourceBody', rawPath)
      );
      const sourceBefore = await appApi.wikiGetDoc({ path: rawPath });
      const beforeRevision = sourceRevision(sourceBefore);
      const beforeHash = contentHash(sourceBefore);
      if (!beforeRevision || !beforeHash) throw new Error('source_optimistic_baseline_missing');

      sourceEditor.value = initialBody + '\\n\\n' + savedMarker;
      sourceEditor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: savedMarker }));
      sourceEditor.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(250);
      const immediateSaveButton = findByData('[data-wiki-save-source-body]', 'wikiSaveSourceBody', rawPath);
      if (!immediateSaveButton || immediateSaveButton.disabled) {
        const immediateBadge = findByData('[data-wiki-source-dirty]', 'wikiSourceDirty', rawPath);
        throw new Error('source_dirty_state:' + JSON.stringify({
          editorConnected: sourceEditor.isConnected,
          editorValueHasMarker: String(sourceEditor.value || '').includes(savedMarker),
          currentEditorIsSame: findByData('[data-wiki-source-body]', 'wikiSourceBody', rawPath) === sourceEditor,
          saveButtonCount: document.querySelectorAll('[data-wiki-save-source-body]').length,
          saveDisabled: immediateSaveButton ? immediateSaveButton.disabled : null,
          badgeCount: document.querySelectorAll('[data-wiki-source-dirty]').length,
          badgeHidden: immediateBadge ? immediateBadge.hidden || immediateBadge.classList.contains('hidden') : null,
          detailText: String(document.getElementById('knowledgeDetail')?.textContent || '').slice(0, 800)
        }));
      }
      const dirtyState = await waitFor('source_dirty', () => {
        const badge = findByData('[data-wiki-source-dirty]', 'wikiSourceDirty', rawPath);
        const save = findByData('[data-wiki-save-source-body]', 'wikiSaveSourceBody', rawPath);
        return save && !save.disabled ? { badgeVisible: Boolean(badge && !badge.hidden && !badge.classList.contains('hidden')) } : null;
      });
      findByData('[data-wiki-save-source-body]', 'wikiSaveSourceBody', rawPath)?.click();

      markStep('wait_source_save');
      const sourceAfter = await waitFor('source_saved', async () => {
        const row = await appApi.wikiGetDoc({ path: rawPath });
        return sourceRevision(row) === beforeRevision + 1 && String(row?.body_markdown || '').includes(savedMarker) ? row : null;
      });
      await waitFor('source_clean', () => {
        const badge = findByData('[data-wiki-source-dirty]', 'wikiSourceDirty', rawPath);
        const save = findByData('[data-wiki-save-source-body]', 'wikiSaveSourceBody', rawPath);
        return (!badge || badge.hidden || badge.classList.contains('hidden')) && save && save.disabled;
      });

      let staleSaveError = '';
      try {
        await appApi.wikiReplaceRawSource({
          path: rawPath,
          title: sourceAfter.title,
          summary: sourceAfter.summary,
          tags: sourceAfter.tags || [],
          bodyMarkdown: initialBody + '\\n\\nSTALE WRITE MUST NOT WIN',
          expectedSourceRevision: beforeRevision,
          baseContentHash: beforeHash,
          editOrigin: 'ui_smoke_stale_write'
        });
      } catch (err) {
        staleSaveError = String(err?.message || err || '');
      }
      if (!staleSaveError.includes('raw_source_conflict')) {
        throw new Error('optimistic_source_conflict_not_enforced:' + staleSaveError);
      }

      const directDraftButton = await waitFor('direct_change_set_button', () => findByData('[data-wiki-direct-page-from-source]', 'wikiDirectPageFromSource', rawPath));
      markStep('create_change_set');
      directDraftButton.click();
      const review = await waitFor('change_set_review', () => document.querySelector('[data-wiki-change-set-review]'));
      const changeSetId = String(review.dataset.wikiChangeSetReview || '');
      const changeSet = await appApi.wikiGetChangeSet({ changeSetId });
      const firstItem = (changeSet?.items || changeSet?.documents || [])[0];
      const targetPath = String(firstItem?.targetPath || firstItem?.target_path || firstItem?.path || '');
      if (!targetPath) throw new Error('change_set_target_missing');
      const reviewEvidence = {
        itemCount: review.querySelectorAll('[data-wiki-change-set-item]').length,
        includedCount: review.querySelectorAll('[data-wiki-change-set-include]:checked').length,
        currentPane: Boolean(review.querySelector('.wiki-change-version.current')),
        proposedPane: Boolean(review.querySelector('.wiki-change-version.proposed')),
        diffStats: review.querySelectorAll('.wiki-diff-stat').length
      };
      findByData('[data-wiki-apply-change-set]', 'wikiApplyChangeSet', changeSetId)?.click();

      markStep('apply_change_set');
      const appliedDoc = await waitFor('change_set_applied', async () => {
        const row = await appApi.wikiGetDoc({ path: targetPath });
        const freshness = String(row?.freshness_status || row?.freshnessStatus || '');
        return freshness === 'current' && String(row?.body_markdown || '').includes(savedMarker) ? row : null;
      });
      findByData('[data-knowledge-tab]', 'knowledgeTab', 'wiki')?.click();
      await waitFor('wiki_tab_after_apply', () => document.querySelector('[data-knowledge-tab="wiki"].active'));
      let targetTreeButton = findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath);
      if (!targetTreeButton) {
        const searchInput = await waitFor('wiki_search_input', () => document.getElementById('wikiDocSearch'));
        searchInput.value = String(appliedDoc?.title || 'KB Lifecycle UI Smoke');
        searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        targetTreeButton = await waitFor('applied_wiki_search_result', () => findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath));
      }
      targetTreeButton.click();
      markStep('open_applied_wiki');
      const currentWikiHost = await waitForStableElement(
        'wiki_current_render',
        () => {
          const badge = document.querySelector('[data-wiki-freshness="current"]');
          const host = findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', targetPath);
          return badge && host && String(host.textContent || '').includes(savedMarker) ? host : null;
        }
      );
      if (!currentWikiHost) throw new Error('applied_wiki_render_missing');

      const treeSection = document.querySelector('.wiki-navigator-tree-section');
      const treeHeight = Math.round(treeSection?.getBoundingClientRect().height || 0);
      const appliedRevision = Number(appliedDoc?.revision || 0);
      const directEditButton = await waitFor('direct_edit_button', () => findByData('[data-wiki-direct-edit]', 'wikiDirectEdit', targetPath));
      markStep('direct_wiki_edit');
      directEditButton.click();
      const wikiEditor = await waitForStableElement('direct_wiki_editor', () => document.getElementById('wikiDetailBody'));
      const humanEditNoticeVisible = Boolean(document.querySelector('[data-wiki-human-edit-notice]'));
      wikiEditor.value = String(wikiEditor.value || '') + '\\n\\n' + directEditMarker;
      wikiEditor.dispatchEvent(new Event('input', { bubbles: true }));
      findByData('[data-wiki-save-doc]', 'wikiSaveDoc', targetPath)?.click();

      markStep('wait_direct_save');
      const directlyEditedDoc = await waitFor('direct_wiki_saved', async () => {
        const row = await appApi.wikiGetDoc({ path: targetPath });
        return Number(row?.revision || 0) > appliedRevision && String(row?.body_markdown || '').includes(directEditMarker) ? row : null;
      });
      await waitFor('wiki_read_after_direct_save', () => {
        const host = findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', targetPath);
        return host && String(host.textContent || '').includes(directEditMarker) ? host : null;
      });

      findByData('[data-wiki-show-revisions]', 'wikiShowRevisions', targetPath)?.click();
      markStep('revision_panel');
      const revisionPanel = await waitFor('revision_panel_open', () => {
        const panel = document.querySelector('.wiki-revision-panel[open]');
        return panel && panel.querySelectorAll('.wiki-revision-row').length >= 2 ? panel : null;
      });
      const revisionRows = revisionPanel.querySelectorAll('.wiki-revision-row').length;

      const lintButtons = [...document.querySelectorAll('[data-wiki-run-lint]')]
        .filter((button) => String(button.dataset.wikiRunLint || '') === targetPath);
      lintButtons[lintButtons.length - 1]?.click();
      markStep('lint_panel');
      const lintPanel = await waitFor('lint_panel_open', () => document.querySelector('.wiki-lint-panel[open]'));
      const lintSummary = String(lintPanel.querySelector('summary')?.textContent || '').trim();

      document.querySelector('[data-wiki-new-page]')?.click();
      markStep('new_wiki_form');
      const newWikiForm = await waitFor('new_wiki_form', () => {
        const pathInput = document.getElementById('wikiDetailPath');
        const bodyInput = document.getElementById('wikiDetailBody');
        const saveButton = document.querySelector('[data-wiki-create-doc]');
        return pathInput && bodyInput && saveButton ? { pathInput, bodyInput, saveButton } : null;
      });
      const managementSelect = document.getElementById('wikiDetailManagementMode');
      const newWikiFormRendered = Boolean(
        newWikiForm.pathInput.offsetParent &&
        newWikiForm.bodyInput.offsetParent &&
        newWikiForm.saveButton.offsetParent &&
        managementSelect?.offsetParent
      );

      markStep('complete');
      window.confirm = originalConfirm;
      return {
        ok: true,
        page: { url: location.href, title: document.title },
        rawPath,
        targetPath,
        beforeRevision,
        savedRevision: sourceRevision(sourceAfter),
        sourceDirtyBadgeVisible: dirtyState.badgeVisible,
        optimisticPayloadGuarded: staleSaveError.includes('raw_source_conflict'),
        reviewEvidence,
        appliedFreshness: String(appliedDoc?.freshness_status || appliedDoc?.freshnessStatus || ''),
        appliedBodyHasSourceEdit: String(appliedDoc?.body_markdown || '').includes(savedMarker),
        treeHeight,
        humanEditNoticeVisible,
        directEditRevision: Number(directlyEditedDoc?.revision || 0),
        directEditPersisted: String(directlyEditedDoc?.body_markdown || '').includes(directEditMarker),
        revisionRows,
        revisionPanelOpen: Boolean(revisionPanel.open),
        lintPanelOpen: Boolean(lintPanel.open),
        lintSummary,
        newWikiFormRendered,
        newWikiManagementMode: String(managementSelect?.value || ''),
        runtimeErrors
      };
    })();
  `;
}

async function main() {
  const port: any = await findFreePort();
  const portableDir = tempPortableDir();
  const smokeEnv = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir
  };
  const dataRoot = resolveDataRoot({ env: smokeEnv });
  ensureDataLayout(dataRoot);
  assert(path.resolve(dataRoot).startsWith(`${path.resolve(portableDir)}${path.sep}`), `data root escaped portable dir: ${dataRoot}`);

  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '.'], {
    cwd: rootDir,
    env: {
      ...smokeEnv,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      UPSTREAM_BASE_URL: 'http://127.0.0.1:9'
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr = `${stderr}${String(chunk || '')}`.slice(-12000);
  });

  let client = null;
  let result = null;
  let screenshotBytes = 0;
  let screenshotSkipped = false;
  let failure = null;
  try {
    await waitForDebugger(port, 45000);
    const page = await pickPageTarget(port, 45000);
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false
    });
    result = await client.evaluate(buildLifecycleExpression());
    assert(result?.ok === true, `expected lifecycle result: ${JSON.stringify(result)}`);
    assert(String(result.page?.url || '').includes('index.html'), `unexpected Electron page URL: ${result.page?.url}`);
    assert(String(result.page?.title || '').trim().length > 0, 'Electron page title should be present');
    assert(result.savedRevision === result.beforeRevision + 1, `Source save should create exactly one revision: ${JSON.stringify(result)}`);
    assert(result.optimisticPayloadGuarded === true, 'stale Source revision/hash payload should be rejected');
    assert(result.reviewEvidence?.itemCount >= 1, `change-set review should render items: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.includedCount >= 1, `change-set review should select an item: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.currentPane === true, `change-set review should show current Wiki: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.proposedPane === true, `change-set review should show proposed Wiki: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.diffStats >= 2, `change-set review should show diff stats: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.appliedFreshness === 'current', `applied Wiki should be current: ${JSON.stringify(result)}`);
    assert(result.appliedBodyHasSourceEdit === true, 'applied Wiki should contain the saved Source edit');
    assert(result.treeHeight >= 160, `Wiki tree computed height should be at least 160px, got ${result.treeHeight}`);
    assert(result.humanEditNoticeVisible === true, 'direct edit should render the human-edit protection notice');
    assert(result.directEditPersisted === true, 'direct Wiki edit should persist');
    assert(result.directEditRevision >= 2, `direct Wiki edit should create a revision: ${result.directEditRevision}`);
    assert(result.revisionPanelOpen === true && result.revisionRows >= 2, `revision UI should open with history: ${JSON.stringify(result)}`);
    assert(result.lintPanelOpen === true && String(result.lintSummary || '').length > 0, `lint UI should open: ${JSON.stringify(result)}`);
    assert(result.newWikiFormRendered === true, 'direct new Wiki form should be visibly rendered');
    assert(String(result.newWikiManagementMode || '').length > 0, 'new Wiki form should render management mode');
    assert(Array.isArray(result.runtimeErrors) && result.runtimeErrors.length === 0, `renderer runtime errors: ${JSON.stringify(result.runtimeErrors)}`);
    const screenshot: any = await Promise.race([
      client.send('Page.captureScreenshot', { format: 'png', fromSurface: true }),
      sleep(8000).then(() => null)
    ]);
    screenshotSkipped = !screenshot;
    if (screenshot) {
      screenshotBytes = Buffer.from(String(screenshot?.data || ''), 'base64').length;
      assert(screenshotBytes > 1000, `rendered screenshot should contain pixels, got ${screenshotBytes} bytes`);
    }
  } catch (err) {
    failure = err;
  } finally {
    client?.close();
    try {
      await stopElectron(child);
      await cleanupPortableDir(portableDir);
    } catch (cleanupErr) {
      failure = failure || cleanupErr;
    }
  }

  if (failure) {
    console.error(`SMOKE FAIL: ${failure.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ ...result, screenshotBytes, screenshotSkipped, portableCleanup: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
