/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  sleep,
  configureIsolatedProviderPort,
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

async function startMaterializeMockServer(port) {
  let lastMaterializeResponse = null;
  const server = http.createServer((req, res) => {
    let requestBody = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { requestBody += chunk; });
    req.on('end', () => {
      if (String(req.url || '').endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'kb-lifecycle-ui-model' }] }));
        return;
      }
      if (!String(req.url || '').endsWith('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const request = JSON.parse(requestBody || '{}');
      const prompt = (Array.isArray(request?.messages) ? request.messages : [])
        .map((message) => String(message?.content || ''))
        .find((content) => content.includes('Context JSON:')) || '';
      let response = lastMaterializeResponse;
      if (prompt) {
        const contextText = prompt.split('Context JSON:')[1] || '{}';
        const sourceContext = JSON.parse(contextText.trim() || '{}');
        const sourceBlocks = Array.isArray(sourceContext?.sourceBlocks) ? sourceContext.sourceBlocks : [];
        const navigationBlock = sourceBlocks.find((block) => String(block?.markdown || '').includes('Home | Docs | Contact'))
          || sourceBlocks[0]
          || null;
        const intentionallyMissingBlock = sourceBlocks.find((block) => String(block?.markdown || '').includes('MISSING_LITERAL_20260729'))
          || null;
        const coveredBlocks = sourceBlocks.filter((block) => block !== navigationBlock && block !== intentionallyMissingBlock);
        const renderedSource = coveredBlocks.map((block) => String(block?.markdown || '').trim()).filter(Boolean);
        const bodyMarkdown = [
          '# KB Lifecycle UI Smoke',
          '',
          'A source-faithful Markdown draft used to verify editable review.',
          '',
          '## Review checklist',
          '',
          '- Edit the title, summary, tags, and Markdown body before applying.',
          '- Inspect the shared secure preview before applying.',
          '',
          '| Check | Status |',
          '| --- | --- |',
          '| Review | ready |',
          '',
          ...renderedSource,
          '',
          '<script>window.__kbLifecycleScriptExecuted = true;</script>'
        ].join('\n');
        response = {
          title: 'KB Lifecycle UI Smoke',
          summary: 'Source-faithful lifecycle Wiki draft.',
          tags: ['ui-smoke', 'source-faithful'],
          bodyMarkdown,
          claims: coveredBlocks.map((block, index) => ({
            claimId: `smoke-claim-${index + 1}`,
            text: String(block?.markdown || '').replace(/^\s*#+\s*/, '').trim() || `Source block ${index + 1}`,
            type: 'source_detail',
            confidence: 1,
            status: 'active',
            sourceUnitIds: [String(block?.blockId || '')],
            bodyExcerpt: String(block?.markdown || '').trim()
          })),
          omissions: navigationBlock ? [{
            unitId: String(navigationBlock?.blockId || ''),
            reason: 'navigation',
            note: 'Navigation links are not included in the Wiki body.'
          }] : []
        };
        lastMaterializeResponse = response;
      }
      if (!response) {
        throw new Error('materialize_repair_received_before_initial_response');
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }],
          smokeRequestBytes: Buffer.byteLength(requestBody, 'utf8')
        }));
      }, 350);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}

async function stopServer(server) {
  if (!server) return;
  await new Promise((resolve) => server.close(resolve));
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

function buildReviewLayoutExpression(label) {
  return `
    (() => {
      const label = ${JSON.stringify(label)};
      const review = document.querySelector('[data-wiki-change-set-review]');
      const editor = review?.querySelector('.wiki-change-set-body-editor') || null;
      const preview = review?.querySelector('[data-wiki-change-set-preview]') || null;
      const existing = review?.querySelector('.wiki-change-existing') || null;
      const coverage = review?.querySelector('.wiki-coverage-review') || null;
      const footer = review?.querySelector('.wiki-change-set-footer') || null;
      const detail = document.querySelector('.knowledge-detail-scroll');
      const visible = (node) => {
        if (!node?.isConnected) return false;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity || 1) > 0 &&
          rect.width > 0 &&
          rect.height > 0;
      };
      const intersect = (a, b) => ({
        left: Math.max(a.left, b.left),
        top: Math.max(a.top, b.top),
        right: Math.min(a.right, b.right),
        bottom: Math.min(a.bottom, b.bottom)
      });
      const rectSize = (rect) => ({
        width: Math.max(0, Number(rect.right || 0) - Number(rect.left || 0)),
        height: Math.max(0, Number(rect.bottom || 0) - Number(rect.top || 0))
      });
      const rectOf = (node) => {
        if (!node) return null;
        const raw = node.getBoundingClientRect();
        let clipped = {
          left: raw.left,
          top: raw.top,
          right: raw.right,
          bottom: raw.bottom
        };
        let parent = node.parentElement;
        while (parent) {
          const style = getComputedStyle(parent);
          const clips = /auto|scroll|hidden|clip/.test(
            [style.overflow, style.overflowX, style.overflowY].join(' ')
          );
          if (clips) clipped = intersect(clipped, parent.getBoundingClientRect());
          parent = parent.parentElement;
        }
        clipped = intersect(clipped, {
          left: 0,
          top: 0,
          right: innerWidth,
          bottom: innerHeight
        });
        const clippedSize = rectSize(clipped);
        return {
          left: Math.round(raw.left),
          top: Math.round(raw.top),
          right: Math.round(raw.right),
          bottom: Math.round(raw.bottom),
          width: Math.round(raw.width),
          height: Math.round(raw.height),
          visibleWidth: Math.round(clippedSize.width),
          visibleHeight: Math.round(clippedSize.height)
        };
      };
      const overlaps = (first, second) => {
        if (!first || !second) return false;
        const overlap = rectSize(intersect(first, second));
        return overlap.width > 1 && overlap.height > 1;
      };
      const editorRect = rectOf(editor);
      const previewRect = rectOf(preview);
      const existingRect = rectOf(existing);
      const coverageRect = rectOf(coverage);
      const footerRect = rectOf(footer);
      const reviewRect = rectOf(review);
      const thinkingNodes = [...document.querySelectorAll('.wiki-materialize-think-details, .wiki-materialize-thinking-body')];
      const dialogNodes = [...document.querySelectorAll('dialog, [role="dialog"]')];
      return {
        label,
        viewport: { width: innerWidth, height: innerHeight },
        review: reviewRect,
        editor: editorRect,
        preview: previewRect,
        existing: existingRect,
        coverage: coverageRect,
        footer: footerRect,
        detail: rectOf(detail),
        editorVisible: visible(editor),
        previewVisible: visible(preview),
        existingVisible: visible(existing),
        coverageVisible: visible(coverage),
        footerVisible: visible(footer),
        footerInsideReview: Boolean(
          reviewRect && footerRect &&
          footerRect.left >= reviewRect.left - 1 &&
          footerRect.right <= reviewRect.right + 1 &&
          footerRect.top >= reviewRect.top - 1 &&
          footerRect.bottom <= reviewRect.bottom + 1
        ),
        editorPreviewOverlaps: overlaps(editorRect, previewRect),
        footerOverlapsEditor: overlaps(footerRect, editorRect),
        footerOverlapsPreview: overlaps(footerRect, previewRect),
        footerOverlapsExisting: overlaps(footerRect, existingRect),
        footerOverlapsCoverage: overlaps(footerRect, coverageRect),
        visibleThinkingCount: thinkingNodes.filter(visible).length,
        openThinkingCount: thinkingNodes.filter((node) => node.matches('details[open]')).length,
        visibleDialogCount: dialogNodes.filter(visible).length,
        runningMaterializeCount: document.querySelectorAll('[data-wiki-materialize-status="running"]').length,
        previewClientHeight: Number(preview?.clientHeight || 0),
        previewScrollHeight: Number(preview?.scrollHeight || 0)
      };
    })();
  `;
}

function assertUsableReviewLayout(layout, expectedViewport, options: any = {}) {
  const label = String(layout?.label || `${expectedViewport.width}x${expectedViewport.height}`);
  const requireEditorPreviewInViewport = options.requireEditorPreviewInViewport !== false;
  const requireFooterInViewport = options.requireFooterInViewport !== false;
  assert(layout?.viewport?.width === expectedViewport.width && layout?.viewport?.height === expectedViewport.height,
    `${label} viewport mismatch: ${JSON.stringify(layout?.viewport)}`);
  assert(layout?.review?.width >= 280 && layout?.review?.height >= 320,
    `${label} review should have usable dimensions: ${JSON.stringify(layout?.review)}`);
  for (const paneName of ['editor', 'preview']) {
    const pane = layout?.[paneName];
    assert(layout?.[`${paneName}Visible`] === true,
      `${label} ${paneName} should be rendered`);
    assert(pane?.width >= 120 && pane?.height >= 64,
      `${label} ${paneName} should have usable dimensions: ${JSON.stringify(pane)}`);
    const requirePaneInViewport = requireEditorPreviewInViewport &&
      (paneName === 'editor' ? options.requireEditorInViewport !== false : options.requirePreviewInViewport !== false);
    if (requirePaneInViewport) {
      assert(pane?.visibleWidth >= 100 && pane?.visibleHeight >= 48,
        `${label} ${paneName} should be visible without being clipped away: ${JSON.stringify(pane)}`);
    }
  }
  assert(layout?.existingVisible === true && layout?.existing?.width >= 120 && layout?.existing?.height >= 24,
    `${label} existing Wiki details should stay visible: ${JSON.stringify(layout?.existing)}`);
  assert(layout?.coverageVisible === true && layout?.coverage?.width >= 120 && layout?.coverage?.height >= 48,
    `${label} coverage notice should stay visible: ${JSON.stringify(layout?.coverage)}`);
  assert(layout?.editorPreviewOverlaps === false,
    `${label} editor and preview must not overlap: ${JSON.stringify(layout)}`);
  assert(layout?.footerVisible === true && layout?.footer?.width >= 120 && layout?.footer?.height >= 30,
    `${label} review footer should be rendered with usable dimensions: ${JSON.stringify(layout?.footer)}`);
  if (requireFooterInViewport) {
    assert(layout?.footer?.visibleHeight >= 30,
      `${label} review footer should be visible in the viewport: ${JSON.stringify(layout?.footer)}`);
  }
  assert(layout?.footerInsideReview === true,
    `${label} review footer should stay inside the review surface: ${JSON.stringify(layout)}`);
  assert(layout?.footerOverlapsEditor === false && layout?.footerOverlapsPreview === false &&
    layout?.footerOverlapsExisting === false && layout?.footerOverlapsCoverage === false,
  `${label} review footer must not overlap the editor, preview, existing Wiki, or coverage: ${JSON.stringify(layout)}`);
  assert(layout?.visibleDialogCount === 0,
    `${label} LLM Wiki generation should not open a settings dialog`);
  assert(layout?.visibleThinkingCount === 0 && layout?.openThinkingCount === 0,
    `${label} LLM Wiki review should not expose a visible/open Thinking UI: ${JSON.stringify(layout)}`);
  assert(layout?.runningMaterializeCount === 0,
    `${label} completed review should not retain a running generation status`);
}

function buildLifecycleExpression() {
  const rawPath = 'raw/ui-smoke-source.md';
  const addDataRawPath = 'raw/data-add-paste-source.md';
  const addDataTitle = 'Data Add Paste Source';
  const addDataBody = '# Data Add Paste Source\n\nCreated through the reviewed Source-only intake flow.';
  const initialBody = '# KB lifecycle UI source\n\nHome | Docs | Contact\n\n## Source facts\n\nInitial source fact for the rendered lifecycle smoke.\n\nRequired literal: `MISSING_LITERAL_20260729`.\n\n- The lifecycle review keeps source edits visible.\n- The saved Wiki must preserve the reviewed Markdown.';
  const savedMarker = 'Rendered source edit marker: revision two.';
  const directEditMarker = 'Rendered direct Wiki edit marker.';
  const scrollTailMarker = 'Rendered Wiki scroll tail marker.';
  return `
    (async () => {
      const rawPath = ${JSON.stringify(rawPath)};
      const addDataRawPath = ${JSON.stringify(addDataRawPath)};
      const addDataTitle = ${JSON.stringify(addDataTitle)};
      const addDataBody = ${JSON.stringify(addDataBody)};
      const initialBody = ${JSON.stringify(initialBody)};
      const savedMarker = ${JSON.stringify(savedMarker)};
      const directEditMarker = ${JSON.stringify(directEditMarker)};
      const scrollTailMarker = ${JSON.stringify(scrollTailMarker)};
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
      function preApplyWikiMutationSnapshot(docs, stats) {
        return {
          docs: (Array.isArray(docs) ? docs : [])
            .map((doc) => ({
              id: String(doc?.id || ''),
              path: String(doc?.path || ''),
              revision: Number(doc?.revision || 0),
              vectorStatus: String(doc?.vector_status || doc?.vectorStatus || ''),
              vectorIndexedRevision: Number(doc?.vector_indexed_revision || doc?.vectorIndexedRevision || 0)
            }))
            .sort((left, right) => left.path.localeCompare(right.path)),
          vector: {
            pending: Number(stats?.vectorPending || 0),
            failed: Number(stats?.vectorFailed || 0),
            queueTotal: Number(stats?.vectorQueue?.total || 0),
            queueStaged: Number(stats?.vectorQueue?.staged || 0),
            activeWiki: Number(stats?.vectorReindex?.activeWiki || 0),
            syncedWiki: Number(stats?.vectorReindex?.syncedWiki || 0),
            failedWiki: Number(stats?.vectorReindex?.failedWiki || 0)
          }
        };
      }
      function findByData(selector, key, value) {
        return [...document.querySelectorAll(selector)].find((node) => String(node?.dataset?.[key] || '') === String(value || '')) || null;
      }
      function isVisibleElement(node) {
        if (!node?.isConnected) return false;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const visibleWidth = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
        const visibleHeight = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
        return style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity || 1) > 0 &&
          rect.width > 0 &&
          rect.height > 0 &&
          visibleWidth > 1 &&
          visibleHeight > 1;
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
      const knowledgeNav = await waitFor('knowledge_nav', () => document.querySelector('[data-view="knowledge"]'), 45000);
      markStep('open_knowledge');
      knowledgeNav.click();
      await waitFor('knowledge_view', () => {
        const view = document.getElementById('view-knowledge');
        return view && !view.classList.contains('hidden') ? view : null;
      });

      markStep('add_data_paste_source_only');
      const addDataFocusEvidence = {};
      (await waitFor('add_data_open', () => document.querySelector('[data-knowledge-add-data]'))).click();
      await wait(100);
      (await waitFor('add_data_paste_mode', () => document.querySelector('[data-knowledge-add-data-mode="paste"]'))).click();
      await waitFor('add_data_paste_mode_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-mode="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.mode = true;
      const pasteTitle = await waitFor('add_data_paste_title', () => document.querySelector('[data-knowledge-add-data-paste-title]'));
      const pasteBody = document.querySelector('[data-knowledge-add-data-paste-body]');
      pasteTitle.value = addDataTitle;
      pasteTitle.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: addDataTitle }));
      pasteBody.value = addDataBody;
      pasteBody.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: addDataBody }));
      (await waitFor('add_data_review_next', () => document.querySelector('[data-knowledge-add-data-next]:not([disabled])'))).click();
      (await waitFor('add_data_paste_review', () => document.querySelector('[data-knowledge-add-data-candidate="paste"]'))).click();
      await waitFor('add_data_candidate_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-candidate="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.candidate = true;
      document.querySelector('[data-knowledge-add-data-back]')?.click();
      await waitFor('add_data_review_back_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-mode="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.reviewBack = true;
      (await waitFor('add_data_review_next_again', () => document.querySelector('[data-knowledge-add-data-next]:not([disabled])'))).click();
      await waitFor('add_data_paste_review_again', () => document.querySelector('[data-knowledge-add-data-candidate="paste"]'));
      (await waitFor('add_data_organize_next', () => document.querySelector('[data-knowledge-add-data-next]:not([disabled])'))).click();
      (await waitFor('add_data_source_only', () => document.querySelector('[data-knowledge-add-data-organization][value="source_only"]'))).click();
      await waitFor('add_data_organization_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-organization][value="source_only"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.organization = true;
      document.querySelector('[data-knowledge-add-data-grouping][value="combined"]')?.click();
      await waitFor('add_data_grouping_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-grouping][value="combined"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.grouping = true;
      document.querySelector('[data-knowledge-add-data-grouping][value="per_source"]')?.click();
      await waitFor('add_data_grouping_restored_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-grouping][value="per_source"]');
        return document.activeElement === control ? control : null;
      });
      document.querySelector('[data-knowledge-add-data-back]')?.click();
      await waitFor('add_data_organize_back_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-candidate="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.organizeBack = true;
      (await waitFor('add_data_organize_next_again', () => document.querySelector('[data-knowledge-add-data-next]:not([disabled])'))).click();
      (await waitFor('add_data_submit', () => document.querySelector('[data-knowledge-submit-add-data]:not([disabled])'))).click();
      const addDataResult = await waitFor('add_data_source_result', () => findByData(
        '[data-knowledge-open-add-data-result]',
        'knowledgeOpenAddDataResult',
        addDataRawPath
      ));
      const savedAddDataSource = await appApi.wikiGetDoc({ path: addDataRawPath });
      if (!savedAddDataSource || String(savedAddDataSource.layer || '') !== 'raw') throw new Error('add_data_source_not_saved');
      addDataResult.click();
      const openedAddDataSource = await waitFor('add_data_source_opened', () => {
        const activeTab = document.querySelector('[data-knowledge-tab="raw"].active');
        const detail = findByData('[data-wiki-source-body]', 'wikiSourceBody', addDataRawPath);
        const heading = document.querySelector('.wiki-source-read-header h2');
        return activeTab && detail && document.activeElement === heading && String(heading?.textContent || '').trim() === addDataTitle
          ? { path: addDataRawPath, title: String(heading.textContent || '').trim(), headingFocused: true }
          : null;
      });

      markStep('seed_source');
      await appApi.wikiAddRawSource({
        path: rawPath,
        title: 'KB Lifecycle UI Smoke',
        summary: 'Rendered lifecycle smoke source',
        tags: ['ui-smoke', 'kb-lifecycle'],
        bodyMarkdown: initialBody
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
      const sourceBefore = await appApi.wikiGetDoc({ path: rawPath });
      const beforeRevision = sourceRevision(sourceBefore);
      const beforeHash = contentHash(sourceBefore);
      if (!beforeRevision || !beforeHash) throw new Error('source_optimistic_baseline_missing');
      const sourceEditor = await waitForStableElement(
        'stable_source_editor',
        () => findByData('[data-wiki-source-body]', 'wikiSourceBody', rawPath)
      );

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

      const wikiDocsBeforeMaterialize = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      const wikiStatsBeforeMaterialize = await appApi.wikiStats();
      const wikiMutationBaseline = preApplyWikiMutationSnapshot(wikiDocsBeforeMaterialize, wikiStatsBeforeMaterialize);
      const materializeButton = await waitFor('llm_wiki_generate_button', () => findByData('[data-wiki-materialize]', 'wikiMaterialize', rawPath));
      if (!String(materializeButton.textContent || '').includes('LLM으로 Wiki 생성')) throw new Error('llm_wiki_generate_label_missing');
      markStep('generate_wiki');
      materializeButton.click();
      const runningMaterializeStatus = await waitFor(
        'llm_wiki_running_status',
        () => document.querySelector('[data-wiki-materialize-status="running"]'),
        5000
      );
      const runningMaterializeStatusVisible = isVisibleElement(runningMaterializeStatus);
      const settingsDialogVisible = [...document.querySelectorAll('dialog, [role="dialog"]')]
        .some(isVisibleElement);
      if (settingsDialogVisible) throw new Error('llm_wiki_generation_opened_settings_dialog');
      const visibleMaterializeThinking = [...document.querySelectorAll('.wiki-materialize-think-details, .wiki-materialize-thinking-body')]
        .filter(isVisibleElement);
      const openMaterializeThinking = [...document.querySelectorAll('.wiki-materialize-think-details[open]')];
      if (visibleMaterializeThinking.length || openMaterializeThinking.length) {
        throw new Error('llm_wiki_generation_exposed_thinking_ui');
      }
      let review = await waitFor('change_set_review', () => document.querySelector('[data-wiki-change-set-review]'));
      const changeSetId = String(review.dataset.wikiChangeSetReview || '');
      const changeSet = await appApi.wikiGetChangeSet({ changeSetId });
      const firstItem = (changeSet?.items || changeSet?.documents || [])[0];
      const targetPath = String(firstItem?.targetPath || firstItem?.target_path || firstItem?.path || '');
      if (!targetPath) throw new Error('change_set_target_missing');
      const generatedCoverageStatus = String(changeSet?.coverage?.status || '');
      const reviewedMarker = 'UI_REVIEWED_MARKER_20260729';
      const editor = await waitFor('single_change_set_editor', () => {
        const editors = review.querySelectorAll('[data-wiki-change-set-editor]');
        return editors.length === 1 ? editors[0] : null;
      });
      const preview = await waitFor('change_set_preview', () => editor.querySelector('[data-wiki-change-set-preview]'));
      const previewDocument = await waitFor('rendered_change_set_preview', () => preview.querySelector('.markdown-document'));
      const applyButton = findByData('[data-wiki-apply-change-set]', 'wikiApplyChangeSet', changeSetId);
      const targetBeforeApply = await appApi.wikiGetDoc({ path: targetPath });
      const wikiDocsBeforeApply = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      const wikiStatsBeforeApply = await appApi.wikiStats();
      const wikiMutationBeforeApply = preApplyWikiMutationSnapshot(wikiDocsBeforeApply, wikiStatsBeforeApply);
      const coveragePanel = review.querySelector('.wiki-coverage-review');
      const automaticOmission = [...review.querySelectorAll('.wiki-coverage-auto-omission')]
        .find((node) => String(node.textContent || '').includes('Home | Docs | Contact')) || null;
      const reviewEvidence = {
        editorCount: review.querySelectorAll('[data-wiki-change-set-editor]').length,
        hasEditableTitle: Boolean(editor.querySelector('[data-wiki-change-set-title]')),
        hasEditableSummary: Boolean(editor.querySelector('[data-wiki-change-set-summary]')),
        hasEditableTags: Boolean(editor.querySelector('[data-wiki-change-set-tags]')),
        hasEditableBody: Boolean(editor.querySelector('[data-wiki-change-set-body]')),
        previewHeadingCount: previewDocument.querySelectorAll('h1, h2, h3').length,
        previewListCount: previewDocument.querySelectorAll('ul, ol').length,
        previewTableCount: previewDocument.querySelectorAll('table').length,
        previewScriptCount: preview.querySelectorAll('script').length,
        previewScriptExecuted: Boolean(window.__kbLifecycleScriptExecuted),
        existingDetails: Boolean(review.querySelector('.wiki-change-existing')),
        coveragePanel: Boolean(coveragePanel),
        coverageStatus: String(review.querySelector('[data-wiki-coverage-status]')?.dataset?.wikiCoverageStatus || ''),
        coverageText: String(coveragePanel?.textContent || '').replace(/\s+/g, ' ').trim(),
        coverageWarningTone: Boolean(coveragePanel?.classList.contains('warning')),
        missingWarningVisible: Boolean(coveragePanel?.querySelector('.wiki-coverage-exceptions.warning[aria-label="누락 가능 내용"] .wiki-coverage-unit')),
        missingSourceUnitVisible: Boolean([...coveragePanel?.querySelectorAll('.wiki-coverage-unit') || []]
          .some((node) => String(node.textContent || '').includes('MISSING_LITERAL_20260729'))),
        literalWarningVisible: Boolean(coveragePanel?.querySelector('.wiki-coverage-exceptions.warning[aria-label="정확한 값 누락"] .wiki-coverage-literal-missing')),
        literalMissingVisible: Boolean([...coveragePanel?.querySelectorAll('.wiki-coverage-literal-missing') || []]
          .some((node) => String(node.textContent || '').includes('MISSING_LITERAL_20260729'))),
        automaticOmissionCount: review.querySelectorAll('.wiki-coverage-auto-omission').length,
        automaticOmissionVisible: Boolean(automaticOmission),
        automaticOmissionReason: Boolean(automaticOmission && String(automaticOmission.textContent || '').includes('navigation')),
        automaticOmissionNote: Boolean(automaticOmission && String(automaticOmission.textContent || '').includes('Navigation links are not included in the Wiki body.')),
        automaticOmissionSourceUnit: Boolean(automaticOmission && String(automaticOmission.textContent || '').includes('Home | Docs | Contact')),
        omissionCheckboxCount: review.querySelectorAll('[data-wiki-coverage-omission]').length,
        itemSelectionCount: review.querySelectorAll('[data-wiki-change-set-include]').length,
        applyEnabledWithAdvisoryCoverage: Boolean(applyButton && !applyButton.disabled),
        applyLabel: String(applyButton?.textContent || '').trim(),
        targetWikiExistsBeforeApply: Boolean(targetBeforeApply),
        wikiMutationBeforeApplyUnchanged: JSON.stringify(wikiMutationBeforeApply) === JSON.stringify(wikiMutationBaseline),
        wikiMutationBaseline,
        wikiMutationBeforeApply,
        settingsDialogVisible,
        runningMaterializeStatusVisible,
        visibleMaterializeThinkingCount: visibleMaterializeThinking.length,
        openMaterializeThinkingCount: openMaterializeThinking.length,
        generatedCoverageStatus
      };
      await wait(800);
      window.__kbCoverageReady = reviewEvidence;
      await waitFor('coverage_capture_continue', () => window.__kbCoverageContinue === true, 20000);
      review = await waitFor('coverage_review_after_viewport_resize', () => {
        const candidate = document.querySelector('[data-wiki-change-set-review]');
        return String(candidate?.dataset?.wikiChangeSetReview || '') === changeSetId ? candidate : null;
      }, 5000);
      let reviewedEditor = review.querySelector('[data-wiki-change-set-editor]');
      const titleInput = reviewedEditor?.querySelector('[data-wiki-change-set-title]');
      const summaryInput = reviewedEditor?.querySelector('[data-wiki-change-set-summary]');
      const tagsInput = reviewedEditor?.querySelector('[data-wiki-change-set-tags]');
      const bodyInput = reviewedEditor?.querySelector('[data-wiki-change-set-body]');
      if (!titleInput || !summaryInput || !tagsInput || !bodyInput) throw new Error('editable_change_set_fields_missing');
      titleInput.value = 'KB Lifecycle UI Smoke reviewed';
      summaryInput.value = 'Edited in the Markdown review UI.';
      tagsInput.value = 'ui-smoke, reviewed-marker';
      bodyInput.value = String(bodyInput.value || '') + '\\n\\n' + reviewedMarker;
      [titleInput, summaryInput, tagsInput, bodyInput].forEach((input) => {
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      window.dispatchEvent(new Event('resize'));
      review = await waitFor('edited_review_after_resize', () => {
        const candidate = document.querySelector('[data-wiki-change-set-review]');
        return String(candidate?.dataset?.wikiChangeSetReview || '') === changeSetId ? candidate : null;
      });
      reviewedEditor = await waitFor('edited_fields_after_resize', () => {
        const candidate = review.querySelector('[data-wiki-change-set-editor]');
        if (!candidate) return null;
        const nextTitle = candidate.querySelector('[data-wiki-change-set-title]');
        const nextSummary = candidate.querySelector('[data-wiki-change-set-summary]');
        const nextTags = candidate.querySelector('[data-wiki-change-set-tags]');
        const nextBody = candidate.querySelector('[data-wiki-change-set-body]');
        return (
          String(nextTitle?.value || '') === 'KB Lifecycle UI Smoke reviewed'
          && String(nextSummary?.value || '') === 'Edited in the Markdown review UI.'
          && String(nextTags?.value || '') === 'ui-smoke, reviewed-marker'
          && String(nextBody?.value || '').includes(reviewedMarker)
        ) ? candidate : null;
      });
      const reviewedPreview = reviewedEditor.querySelector('[data-wiki-change-set-preview]');
      await waitFor('edited_markdown_preview', () => String(reviewedPreview?.textContent || '').includes(reviewedMarker) ? reviewedPreview : null);
      const reviewedApplyButton = await waitFor('apply_enabled_with_advisory_coverage', () => {
        const button = findByData('[data-wiki-apply-change-set]', 'wikiApplyChangeSet', changeSetId);
        return button && !button.disabled ? button : null;
      });
      const targetAfterReviewEditBeforeApply = await appApi.wikiGetDoc({ path: targetPath });
      const wikiDocsAfterReviewEditBeforeApply = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      const wikiStatsAfterReviewEditBeforeApply = await appApi.wikiStats();
      const wikiMutationAfterReviewEditBeforeApply = preApplyWikiMutationSnapshot(
        wikiDocsAfterReviewEditBeforeApply,
        wikiStatsAfterReviewEditBeforeApply
      );
      reviewEvidence.targetWikiExistsAfterReviewEditBeforeApply = Boolean(targetAfterReviewEditBeforeApply);
      reviewEvidence.wikiMutationAfterReviewEditBeforeApplyUnchanged =
        JSON.stringify(wikiMutationAfterReviewEditBeforeApply) === JSON.stringify(wikiMutationBaseline);
      reviewEvidence.wikiMutationAfterReviewEditBeforeApply = wikiMutationAfterReviewEditBeforeApply;
      if (reviewEvidence.targetWikiExistsAfterReviewEditBeforeApply || !reviewEvidence.wikiMutationAfterReviewEditBeforeApplyUnchanged) {
        throw new Error('materialize_review_mutated_wiki_before_apply:' + JSON.stringify(reviewEvidence));
      }
      reviewedApplyButton.click();

      markStep('apply_change_set');
      const appliedDoc = await waitFor('change_set_applied', async () => {
        const row = await appApi.wikiGetDoc({ path: targetPath });
        const freshness = String(row?.freshness_status || row?.freshnessStatus || '');
        return freshness === 'current' && String(row?.body_markdown || '').includes(savedMarker) &&
          String(row?.body_markdown || '').includes(reviewedMarker) ? row : null;
      });
      findByData('[data-knowledge-tab]', 'knowledgeTab', 'wiki')?.click();
      await waitFor('wiki_tab_after_apply', () => document.querySelector('[data-knowledge-tab="wiki"].active'));
      let searchInput = await waitFor('wiki_search_input', () => document.getElementById('wikiDocSearch'));
      searchInput.value = '__kb_lifecycle_no_match__';
      searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter'
      }));
      await waitFor('wiki_search_no_match_applied', () => (
        document.getElementById('wikiDocSearch') &&
        !findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath)
      ));

      searchInput = await waitFor('wiki_search_input_after_empty_result', () => document.getElementById('wikiDocSearch'));
      searchInput.value = String(appliedDoc?.title || 'KB Lifecycle UI Smoke');
      searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      let searchAppliedBeforeEnter = false;
      try {
        await waitFor('wiki_search_must_wait_for_enter', () => findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath), 1500);
        searchAppliedBeforeEnter = true;
      } catch {
        searchAppliedBeforeEnter = false;
      }
      if (searchAppliedBeforeEnter) throw new Error('wiki_search_applied_before_enter');

      searchInput = await waitFor('wiki_search_input_before_enter', () => document.getElementById('wikiDocSearch'));
      if (searchInput.value !== String(appliedDoc?.title || 'KB Lifecycle UI Smoke')) {
        throw new Error('wiki_search_draft_not_preserved');
      }
      searchInput.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        isComposing: true,
        keyCode: 229
      }));
      await wait(250);
      const searchAppliedDuringComposition = Boolean(findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath));
      if (searchAppliedDuringComposition) throw new Error('wiki_search_applied_during_composition');

      searchInput.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter'
      }));
      const targetTreeButton = await waitFor('applied_wiki_search_result', () => findByData('[data-wiki-search-result]', 'wikiSearchResult', targetPath));
      const searchEvidence = {
        appliedBeforeEnter: searchAppliedBeforeEnter,
        appliedDuringComposition: searchAppliedDuringComposition,
        appliedAfterEnter: Boolean(targetTreeButton)
      };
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
      const longWikiBody = Array.from({ length: 72 }, (_, index) => (
        '## Scroll section ' + String(index + 1) + '\\n\\n' +
        'Long Wiki paragraph ' + String(index + 1) + ' verifies that the outer reader owns vertical scrolling.'
      )).join('\\n\\n');
      wikiEditor.value = String(wikiEditor.value || '') + '\\n\\n' + directEditMarker + '\\n\\n' + longWikiBody + '\\n\\n' + scrollTailMarker;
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

      const revisionUiAbsent = !document.querySelector('.wiki-revision-panel, [data-wiki-show-revisions], [data-wiki-restore-revision]');

      const lintButtons = [...document.querySelectorAll('[data-wiki-run-lint]')]
        .filter((button) => String(button.dataset.wikiRunLint || '') === targetPath);
      const documentInfoBeforeLint = document.querySelector('[data-wiki-toggle-document-info]');
      lintButtons[lintButtons.length - 1]?.click();
      markStep('lint_panel');
      const documentInfoAfterLint = await waitFor('document_info_after_lint', () => {
        const button = document.querySelector('[data-wiki-toggle-document-info]');
        return button && button !== documentInfoBeforeLint ? button : null;
      });
      documentInfoAfterLint.click();
      const lintPanel = await waitFor('lint_panel_open', () => document.querySelector('.wiki-lint-panel[open]'));
      const lintSummary = String(lintPanel.querySelector('summary')?.textContent || '').trim();
      await waitFor('document_info_open_focus', () => {
        const close = document.querySelector('.wiki-document-info-drawer [data-wiki-close-overlays]');
        return document.activeElement === close ? close : null;
      });
      document.querySelector('[data-wiki-toggle-document-info]')?.click();
      await waitFor('document_info_closed_after_lint', () => !document.querySelector('.wiki-document-info-drawer'));
      await waitFor('document_info_self_toggle_focus_restored', () => {
        const opener = document.querySelector('[data-wiki-toggle-document-info]');
        return document.activeElement === opener ? opener : null;
      });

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
        addDataSource: openedAddDataSource,
        addDataFocusEvidence,
        rawPath,
        targetPath,
        beforeRevision,
        savedRevision: sourceRevision(sourceAfter),
        sourceDirtyBadgeVisible: dirtyState.badgeVisible,
        optimisticPayloadGuarded: staleSaveError.includes('raw_source_conflict'),
        reviewEvidence,
        searchEvidence,
        appliedTitle: String(appliedDoc?.title || ''),
        appliedFreshness: String(appliedDoc?.freshness_status || appliedDoc?.freshnessStatus || ''),
        appliedBodyHasSourceEdit: String(appliedDoc?.body_markdown || '').includes(savedMarker),
        appliedBodyHasReviewedMarker: String(appliedDoc?.body_markdown || '').includes(reviewedMarker),
        treeHeight,
        humanEditNoticeVisible,
        directEditRevision: Number(directlyEditedDoc?.revision || 0),
        directEditPersisted: String(directlyEditedDoc?.body_markdown || '').includes(directEditMarker),
        scrollTailMarker,
        revisionUiAbsent,
        lintPanelOpen: Boolean(lintPanel.open),
        documentInfoSelfToggleFocusRestored: true,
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
  const upstreamPort: any = await findFreePort();
  const upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}/v1`;
  const materializeServer = await startMaterializeMockServer(upstreamPort);
  const portableDir = tempPortableDir();
  const smokeEnv = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1'
  };
  const dataRoot = resolveDataRoot({ env: smokeEnv });
  ensureDataLayout(dataRoot);
  await configureIsolatedProviderPort(dataRoot, {
    upstreamBaseUrl,
    upstreamModel: 'kb-lifecycle-ui-model'
  });
  assert(path.resolve(dataRoot).startsWith(`${path.resolve(portableDir)}${path.sep}`), `data root escaped portable dir: ${dataRoot}`);

  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: rootDir,
    env: {
      ...smokeEnv,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      UPSTREAM_BASE_URL: upstreamBaseUrl,
      UPSTREAM_MODEL: 'kb-lifecycle-ui-model'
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
  let coverageScreenshotPath = '';
  let reviewLayouts = null;
  let portraitLayout = null;
  let portraitScreenshotPath = '';
  let readerEvidence = null;
  let readerScreenshotPath = '';
  let collapsedScreenshotPath = '';
  let sourceDrawerScreenshotPath = '';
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
    let evaluationError = null;
    const evaluationPromise = client.evaluate(buildLifecycleExpression()).catch((err) => {
      evaluationError = err;
      return null;
    });
    let coverageReady = null;
    for (let attempt = 0; attempt < 180 && !coverageReady && !evaluationError; attempt += 1) {
      await sleep(200);
      coverageReady = await client.evaluate('window.__kbCoverageReady || null');
    }
    if (!coverageReady) {
      const lifecycleStep = await client.evaluate('window.__kbLifecycleSmokeStep || "unknown"').catch(() => 'unavailable');
      throw evaluationError || new Error(`coverage_review_not_ready_for_screenshot:${lifecycleStep}`);
    }
    const desktopLayout = await client.evaluate(buildReviewLayoutExpression('1440x1080'));
    assertUsableReviewLayout(desktopLayout, { width: 1440, height: 1080 }, {
      requireEditorPreviewInViewport: false,
      requireFooterInViewport: false
    });
    const coverageScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const coverageBytes = Buffer.from(String(coverageScreenshot?.data || ''), 'base64');
    assert(coverageBytes.length > 1000, `coverage screenshot should contain pixels, got ${coverageBytes.length} bytes`);
    const outputDir = path.join(rootDir, 'output');
    fs.mkdirSync(outputDir, { recursive: true });
    coverageScreenshotPath = path.join(outputDir, 'wiki-coverage-ui-smoke.png');
    fs.writeFileSync(coverageScreenshotPath, coverageBytes);
    await client.evaluate(`
      (() => {
        document.querySelector('[data-wiki-change-set-preview]')?.scrollIntoView({ block: 'center', inline: 'nearest' });
        return true;
      })();
    `);
    await sleep(100);
    const desktopPreviewLayout = await client.evaluate(buildReviewLayoutExpression('1440x1080-preview'));
    assertUsableReviewLayout(desktopPreviewLayout, { width: 1440, height: 1080 }, {
      requireFooterInViewport: false
    });
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(200);
    await client.evaluate(`
      (() => {
        document.querySelector('[data-wiki-change-set-preview]')?.scrollIntoView({ block: 'center', inline: 'nearest' });
        return true;
      })();
    `);
    await sleep(100);
    const compactDesktopLayout = await client.evaluate(buildReviewLayoutExpression('1280x800'));
    assertUsableReviewLayout(compactDesktopLayout, { width: 1280, height: 800 }, {
      requireFooterInViewport: false,
      requireEditorInViewport: false
    });
    await client.evaluate(`
      (() => {
        document.querySelector('.wiki-change-set-footer')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return true;
      })();
    `);
    await sleep(100);
    const compactDesktopFooterLayout = await client.evaluate(buildReviewLayoutExpression('1280x800-footer'));
    assertUsableReviewLayout(compactDesktopFooterLayout, { width: 1280, height: 800 }, {
      requireEditorPreviewInViewport: false
    });
    reviewLayouts = {
      desktop: desktopLayout,
      desktopPreview: desktopPreviewLayout,
      compactDesktop: compactDesktopLayout,
      compactDesktopFooter: compactDesktopFooterLayout
    };
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(100);
    await client.evaluate(`
      (() => {
        document.querySelector('[data-wiki-change-set-editor]')?.scrollIntoView({ block: 'center', inline: 'nearest' });
        return true;
      })();
    `);
    await sleep(100);
    await client.evaluate('window.__kbCoverageContinue = true');
    result = await evaluationPromise;
    if (evaluationError) throw evaluationError;
    assert(result?.ok === true, `expected lifecycle result: ${JSON.stringify(result)}`);
    assert(String(result.page?.url || '').includes('index.html'), `unexpected Electron page URL: ${result.page?.url}`);
    assert(String(result.page?.title || '').trim().length > 0, 'Electron page title should be present');
    assert(result.addDataSource?.path === 'raw/data-add-paste-source.md' && result.addDataSource?.title === 'Data Add Paste Source' && result.addDataSource?.headingFocused === true,
      `paste Source-only intake should reopen the created raw Source: ${JSON.stringify(result.addDataSource)}`);
    assert(Object.values(result.addDataFocusEvidence || {}).filter(Boolean).length === 6,
      `data-add rerenders must preserve a logical focus target across controls and Back transitions: ${JSON.stringify(result.addDataFocusEvidence)}`);
    assert(result.savedRevision === result.beforeRevision + 1, `Source save should create exactly one revision: ${JSON.stringify(result)}`);
    assert(result.optimisticPayloadGuarded === true, 'stale Source revision/hash payload should be rejected');
    assert(result.reviewEvidence?.editorCount === 1, `change-set review should render exactly one editable draft: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.hasEditableTitle === true && result.reviewEvidence?.hasEditableSummary === true &&
      result.reviewEvidence?.hasEditableTags === true && result.reviewEvidence?.hasEditableBody === true,
    `change-set review should expose editable draft fields: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.previewHeadingCount >= 1 && result.reviewEvidence?.previewListCount >= 1 && result.reviewEvidence?.previewTableCount >= 1,
      `change-set preview should render Markdown headings, lists, and tables: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.previewScriptCount === 0 && result.reviewEvidence?.previewScriptExecuted === false,
      `change-set preview must sanitize scripts without executing them: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.existingDetails === true, `change-set review should retain existing Wiki in closed details: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.coveragePanel === true, `LLM Wiki generation should render source coverage: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.generatedCoverageStatus === 'incomplete' && result.reviewEvidence?.coverageStatus === 'incomplete',
      `coverage should report the intentional missing source unit as incomplete: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.coverageWarningTone === true && result.reviewEvidence?.missingWarningVisible === true &&
      result.reviewEvidence?.missingSourceUnitVisible === true && result.reviewEvidence?.literalWarningVisible === true &&
      result.reviewEvidence?.literalMissingVisible === true,
    `coverage should visibly present missing source and literal warnings with warning tone: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.automaticOmissionCount === 1, `coverage UI should render one automatic omission notice: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.automaticOmissionVisible === true && result.reviewEvidence?.automaticOmissionReason === true &&
      result.reviewEvidence?.automaticOmissionNote === true && result.reviewEvidence?.automaticOmissionSourceUnit === true,
    `automatic navigation omission should keep its reason, note, and source unit visible: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.omissionCheckboxCount === 0 && result.reviewEvidence?.itemSelectionCount === 0,
      `materialize review should not render approval or item-selection checkboxes: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.applyEnabledWithAdvisoryCoverage === true && result.reviewEvidence?.applyLabel === '반영',
      `apply should remain enabled with advisory coverage and use the 반영 label: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.targetWikiExistsBeforeApply === false && result.reviewEvidence?.wikiMutationBeforeApplyUnchanged === true &&
      result.reviewEvidence?.targetWikiExistsAfterReviewEditBeforeApply === false &&
      result.reviewEvidence?.wikiMutationAfterReviewEditBeforeApplyUnchanged === true,
      `materialize review should not create a Wiki document or mutate vector-index state before apply: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.settingsDialogVisible === false, 'LLM Wiki generation should start without a settings dialog');
    assert(result.reviewEvidence?.runningMaterializeStatusVisible === true, 'LLM Wiki generation should show a concise running status');
    assert(result.reviewEvidence?.visibleMaterializeThinkingCount === 0 && result.reviewEvidence?.openMaterializeThinkingCount === 0,
      'LLM Wiki generation should not expose visible/open Thinking UI');
    assert(result.searchEvidence?.appliedBeforeEnter === false,
      `Wiki search input must not apply before Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.appliedDuringComposition === false,
      `Wiki search must ignore IME composition Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.appliedAfterEnter === true,
      `Wiki search should apply after Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.appliedFreshness === 'current', `applied Wiki should be current: ${JSON.stringify(result)}`);
    assert(result.appliedBodyHasSourceEdit === true, 'applied Wiki should contain the saved Source edit');
    assert(result.appliedBodyHasReviewedMarker === true, 'applied Wiki should contain the edited materialize review marker');
    assert(result.treeHeight >= 160, `Wiki tree computed height should be at least 160px, got ${result.treeHeight}`);
    assert(result.humanEditNoticeVisible === true, 'direct edit should render the human-edit protection notice');
    assert(result.directEditPersisted === true, 'direct Wiki edit should persist');
    assert(result.directEditRevision >= 2, `direct Wiki edit should increment current-state metadata: ${result.directEditRevision}`);
    assert(result.revisionUiAbsent === true, `revision history UI must be absent: ${JSON.stringify(result)}`);
    assert(result.lintPanelOpen === true && String(result.lintSummary || '').length > 0, `lint UI should open: ${JSON.stringify(result)}`);
    assert(result.documentInfoSelfToggleFocusRestored === true, 'closing Document Info with its own toggle should restore focus to the persistent opener');
    assert(result.newWikiFormRendered === true, 'direct new Wiki form should be visibly rendered');
    assert(String(result.newWikiManagementMode || '').length > 0, 'new Wiki form should render management mode');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1024,
      deviceScaleFactor: 1,
      mobile: false
    });
    readerEvidence = await client.evaluate(`
      (async () => {
        const rawPath = ${JSON.stringify(result.rawPath)};
        const targetPath = ${JSON.stringify(result.targetPath)};
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitFor = async (label, predicate, timeoutMs = 15000) => {
          const started = Date.now();
          while (Date.now() - started < timeoutMs) {
            const value = await predicate();
            if (value) return value;
            await wait(80);
          }
          throw new Error('reader_wait_timeout:' + label);
        };
        const appApi = window.appApi;
        const currentSource = await appApi.wikiGetDoc({ path: rawPath });
        const sourceRevision = Number(currentSource?.source_revision || currentSource?.sourceRevision || 0);
        const sourceHash = String(currentSource?.content_hash || currentSource?.contentHash || '');
        const changedMarker = 'SOURCE_CHANGED_AFTER_WIKI_20260809';
        await appApi.wikiReplaceRawSource({
          path: rawPath,
          title: currentSource.title,
          summary: currentSource.summary,
          tags: currentSource.tags || [],
          bodyMarkdown: String(currentSource.body_markdown || '') + '\\n\\n' + changedMarker,
          expectedSourceRevision: sourceRevision,
          baseContentHash: sourceHash,
          editOrigin: 'ui_smoke_reader_stale'
        });
        const staleWiki = await waitFor('stale_wiki_record', async () => {
          const row = await appApi.wikiGetDoc({ path: targetPath });
          const freshness = String(row?.freshness_status || row?.freshnessStatus || '');
          return freshness === 'needs_refresh' ? row : null;
        });
        const searchFixturePrefix = 'KB Lifecycle UI responsive fixture';
        const searchFixtureCount = 18;
        await Promise.all(Array.from({ length: searchFixtureCount }, (_unused, index) => appApi.wikiCreateDoc({
          layer: 'wiki',
          path: 'wiki/fixtures/kb-lifecycle-responsive-' + String(index + 1).padStart(2, '0') + '.md',
          type: 'concept',
          category: 'concept',
          title: searchFixturePrefix + ' ' + String(index + 1).padStart(2, '0'),
          summary: 'Lifecycle smoke search result fixture for responsive scroll preservation.',
          bodyMarkdown: '# ' + searchFixturePrefix + ' ' + String(index + 1).padStart(2, '0') + '\\n\\nResponsive search-result scroll fixture.',
          tags: ['ui-smoke', 'responsive-fixture'],
          status: 'active',
          managementMode: 'human_curated',
          editOrigin: 'ui_smoke_fixture',
          changeSummary: 'create responsive search fixture'
        })));
        document.querySelector('[data-wiki-refresh="all"]')?.click();
        await waitFor('refresh_started', () => document.body.getAttribute('aria-busy') === 'true', 5000);
        await waitFor('refresh_complete', () => document.body.getAttribute('aria-busy') !== 'true');
        document.querySelector('[data-knowledge-tab="wiki"]')?.click();
        let search = await waitFor('wiki_search', () => document.getElementById('wikiDocSearch'));
        search.value = 'KB Lifecycle UI';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        search = await waitFor('wiki_search_after_broad_draft', () => document.getElementById('wikiDocSearch'));
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        await waitFor('responsive_search_fixtures', () => document.querySelectorAll('[data-wiki-search-result]').length >= searchFixtureCount + 1);
        const immediateQuery = searchFixturePrefix + ' 18';
        const immediatePath = 'wiki/fixtures/kb-lifecycle-responsive-18.md';
        search = await waitFor('wiki_search_before_immediate_keyboard', () => document.getElementById('wikiDocSearch'));
        search.value = immediateQuery;
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        search = document.getElementById('wikiDocSearch');
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
        search = document.getElementById('wikiDocSearch');
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        await waitFor('immediate_keyboard_selected_matching_result', () => (
          document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(immediatePath) + '"]')
        ));
        await waitFor('immediate_query_results_rendered', () => {
          const rows = [...document.querySelectorAll('[data-wiki-search-result]')];
          return rows.length === 1 && String(rows[0]?.dataset?.wikiSearchResult || '') === immediatePath ? rows[0] : null;
        });
        const immediateRows = [...document.querySelectorAll('[data-wiki-search-result]')];
        const immediateActive = document.querySelector('[data-wiki-search-result].active');
        const searchKeyboardEvidence = {
          query: String(document.getElementById('wikiDocSearch')?.value || ''),
          resultPaths: immediateRows.map((node) => String(node.dataset.wikiSearchResult || '')),
          activePath: String(immediateActive?.dataset?.wikiSearchResult || ''),
          activeDescendant: String(document.getElementById('wikiDocSearch')?.getAttribute('aria-activedescendant') || ''),
          activeId: String(immediateActive?.id || '')
        };
        search = await waitFor('wiki_search_restore_broad_query', () => document.getElementById('wikiDocSearch'));
        search.value = 'KB Lifecycle UI';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        search = document.getElementById('wikiDocSearch');
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        const row = await waitFor('target_row', () => [...document.querySelectorAll('[data-wiki-search-result]')]
          .find((node) => String(node.dataset.wikiSearchResult || '') === targetPath));
        row.click();
        const host = await waitFor('reader_host', () => {
          const candidate = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(targetPath) + '"]');
          return candidate?.querySelector('.markdown-document') ? candidate : null;
        });
        const banner = await waitFor('stale_banner', () => document.querySelector('.wiki-source-change-banner'));
        const stage = document.querySelector('.knowledge-stage-body');
        const sidebar = document.querySelector('.knowledge-sidebar');
        const detail = document.querySelector('.knowledge-detail');
        const reader = document.querySelector('.wiki-reader-content');
        const resizer = document.querySelector('[data-wiki-explorer-resizer]');
        const captureCommandBarLayout = () => {
          const header = document.querySelector('.knowledge-shell-header');
          const toolbar = header?.querySelector('.knowledge-shell-toolbar');
          const controls = [...(toolbar?.children || [])].filter((control) => {
            const style = getComputedStyle(control);
            const rect = control.getBoundingClientRect();
            return style.display !== 'none' && rect.width > 0 && rect.height > 0;
          });
          const headerRect = header?.getBoundingClientRect();
          const tops = controls.map((control) => Math.round(control.getBoundingClientRect().top));
          return {
            height: Math.round(headerRect?.height || 0),
            minHeight: getComputedStyle(header).minHeight,
            controlCount: controls.length,
            topSpread: tops.length ? Math.max(...tops) - Math.min(...tops) : -1,
            horizontalOverflow: header ? Math.max(0, header.scrollWidth - header.clientWidth) : -1
          };
        };
        const beforeKeyboardWidth = Math.round(sidebar.getBoundingClientRect().width);
        resizer.focus();
        resizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' }));
        await wait(50);
        const afterKeyboardWidth = Math.round(sidebar.getBoundingClientRect().width);
        resizer.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowLeft' }));
        await wait(50);
        const commandBarLayout = captureCommandBarLayout();
        const stageRect = stage.getBoundingClientRect();
        const detailRect = detail.getBoundingClientRect();
        return {
          targetPath,
          oneClickTitle: String(document.querySelector('.wiki-page-header h2')?.textContent || '').trim(),
          staleFreshness: String(document.querySelector('.wiki-page-header [data-wiki-freshness]')?.dataset?.wikiFreshness || ''),
          staleBanner: String(banner.textContent || '').replace(/\\s+/g, ' ').trim(),
          documentInfoControl: Boolean(document.querySelector('[data-wiki-toggle-document-info]')),
          searchKeyboardEvidence,
          explorerWidth: Math.round(sidebar.getBoundingClientRect().width),
          keyboardResizeDelta: afterKeyboardWidth - beforeKeyboardWidth,
          commandBarLayout,
          detailWidthRatio: detailRect.width / stageRect.width,
          readerWidth: Math.round(reader.getBoundingClientRect().width),
          horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
          revisionUiAbsent: !document.querySelector('.wiki-revision-panel, [data-wiki-show-revisions], [data-wiki-restore-revision]'),
          changedMarker,
          markdownReady: Boolean(host.querySelector('.markdown-document'))
        };
      })()
    `);
    assert(readerEvidence?.oneClickTitle === result.appliedTitle, `single-click explorer selection should open the Wiki reader: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.staleFreshness === 'needs_refresh', `changed Source should visibly stale the linked Wiki: ${JSON.stringify(readerEvidence)}`);
    assert(String(readerEvidence?.staleBanner || '').includes('자동 반영되지 않습니다'), `stale banner should explain manual review: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.documentInfoControl === true, `reader should expose the document-info control: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.searchKeyboardEvidence?.query === 'KB Lifecycle UI responsive fixture 18'
      && readerEvidence?.searchKeyboardEvidence?.resultPaths?.length === 1
      && readerEvidence?.searchKeyboardEvidence?.resultPaths?.[0] === 'wiki/fixtures/kb-lifecycle-responsive-18.md'
      && readerEvidence?.searchKeyboardEvidence?.activePath === 'wiki/fixtures/kb-lifecycle-responsive-18.md',
    `newly typed Wiki query must drive immediate keyboard navigation: ${JSON.stringify(readerEvidence?.searchKeyboardEvidence)}`);
    assert(readerEvidence?.searchKeyboardEvidence?.activeDescendant === readerEvidence?.searchKeyboardEvidence?.activeId,
      `immediate Wiki keyboard navigation must expose the matching active descendant: ${JSON.stringify(readerEvidence?.searchKeyboardEvidence)}`);
    assert(Number(readerEvidence?.detailWidthRatio || 0) >= 0.7, `reader should own at least 70% of the Knowledge stage: ${JSON.stringify(readerEvidence)}`);
    assert(Number(readerEvidence?.readerWidth || 0) >= 760 && Number(readerEvidence?.readerWidth || 0) <= 980, `reader should use the widened reference surface without overflow: ${JSON.stringify(readerEvidence)}`);
    assert(Number(readerEvidence?.keyboardResizeDelta || 0) === 16, `resizer keyboard step should be 16px: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.commandBarLayout?.height === 70 && readerEvidence?.commandBarLayout?.minHeight === '70px',
      `Knowledge command bar must retain the 70px reference contract: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.commandBarLayout?.controlCount || 0) === 3 && Number(readerEvidence?.commandBarLayout?.topSpread || 0) <= 3,
      `Knowledge command bar should expose exactly the tab switch, search, and action groups on one line: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.commandBarLayout?.horizontalOverflow || 0) <= 1,
      `Knowledge command bar should not overflow horizontally: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.horizontalOverflow || 0) <= 1 && readerEvidence?.revisionUiAbsent === true,
      `reader should avoid overflow and removed revision UI: ${JSON.stringify(readerEvidence)}`);
    await client.evaluate(`
      (() => {
        const search = document.getElementById('wikiDocSearch');
        search?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
      })()
    `);
    await sleep(100);
    const resizeStateBefore = await client.evaluate(`
      (async () => {
        const targetPath = ${JSON.stringify(result.targetPath)};
        const reader = document.querySelector('.wiki-page-detail-layout');
        const searchResults = document.querySelector('#knowledgeWikiSearchResults');
        reader.scrollTop = Math.min(360, Math.max(0, reader.scrollHeight - reader.clientHeight));
        reader.dispatchEvent(new Event('scroll', { bubbles: true }));
        searchResults.scrollTop = Math.min(48, Math.max(0, searchResults.scrollHeight - searchResults.clientHeight));
        searchResults.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const activeResult = document.querySelector('[data-wiki-search-result].active');
        return {
          selectedPath: String(document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(targetPath) + '"]')?.dataset?.wikiMarkdownDoc || ''),
          activeSearchPath: String(activeResult?.dataset?.wikiSearchResult || ''),
          activeSearchId: String(activeResult?.id || ''),
          activeDescendant: String(document.getElementById('wikiDocSearch')?.getAttribute('aria-activedescendant') || ''),
          readerScrollTop: Number(reader.scrollTop || 0),
          listScrollTop: Number(searchResults.scrollTop || 0),
          listScrollHeight: Number(searchResults.scrollHeight || 0),
          listClientHeight: Number(searchResults.clientHeight || 0),
          searchResultCount: Number(searchResults.querySelectorAll('[data-wiki-search-result]').length || 0)
        };
      })()
    `);
    assert(resizeStateBefore.readerScrollTop > 0, `reader must be truly scrollable before resize: ${JSON.stringify(resizeStateBefore)}`);
    assert(resizeStateBefore.activeSearchPath && resizeStateBefore.activeDescendant && resizeStateBefore.activeSearchId,
      `active search selection must be concrete before resize: ${JSON.stringify(resizeStateBefore)}`);
    assert(resizeStateBefore.activeDescendant === resizeStateBefore.activeSearchId,
      `active descendant must identify the active search result before resize: ${JSON.stringify(resizeStateBefore)}`);
    assert(resizeStateBefore.searchResultCount > 1 && resizeStateBefore.listScrollHeight > resizeStateBefore.listClientHeight,
      `search result fixtures must create a real scroll range before resize: ${JSON.stringify(resizeStateBefore)}`);
    assert(resizeStateBefore.listScrollTop > 0,
      `search result list must be truly scrollable before resize: ${JSON.stringify(resizeStateBefore)}`);
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1024,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(150);
    const overlayAt1024 = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('[data-knowledge-open-document-list]')?.click();
        await wait(100);
        const stage = document.querySelector('.knowledge-stage-body');
        const listButton = document.querySelector('[data-knowledge-open-document-list]');
        const backdrop = document.querySelector('.wiki-explorer-drawer-backdrop');
        return {
          drawer: stage?.getAttribute('data-explorer-drawer'),
          expanded: listButton?.getAttribute('aria-expanded'),
          backdropDisplay: backdrop ? getComputedStyle(backdrop).display : ''
        };
      })()
    `);
    assert(overlayAt1024?.drawer === 'open' && overlayAt1024?.expanded === 'true' && overlayAt1024?.backdropDisplay !== 'none',
      `1024px document list should open the explorer overlay: ${JSON.stringify(overlayAt1024)}`);
    const resizeSelectionEvidence: Array<any> = [];
    for (const viewport of [
      { width: 1024, height: 800 },
      { width: 760, height: 900 },
      { width: 1440, height: 1024 }
    ]) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        ...viewport,
        deviceScaleFactor: 1,
        mobile: false
      });
      await sleep(150);
      resizeSelectionEvidence.push(await client.evaluate(`
        (() => {
          const targetPath = ${JSON.stringify(result.targetPath)};
          const reader = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(targetPath) + '"]');
          const readerLayout = document.querySelector('.wiki-page-detail-layout');
          const searchResults = document.querySelector('#knowledgeWikiSearchResults');
          const stage = document.querySelector('.knowledge-stage-body');
          const listButton = document.querySelector('[data-knowledge-open-document-list]');
          const backdrop = document.querySelector('.wiki-explorer-drawer-backdrop');
          return {
            viewport: innerWidth,
            selectedPath: String(reader?.dataset?.wikiMarkdownDoc || ''),
            mobilePane: String(stage?.getAttribute('data-mobile-pane') || ''),
            drawer: String(stage?.getAttribute('data-explorer-drawer') || ''),
            expanded: String(listButton?.getAttribute('aria-expanded') || ''),
            backdropDisplay: backdrop ? getComputedStyle(backdrop).display : '',
            activeSearchPath: String(document.querySelector('[data-wiki-search-result].active')?.dataset?.wikiSearchResult || ''),
            activeSearchId: String(document.querySelector('[data-wiki-search-result].active')?.id || ''),
            activeDescendant: String(document.getElementById('wikiDocSearch')?.getAttribute('aria-activedescendant') || ''),
            readerScrollTop: Number(readerLayout?.scrollTop || 0),
            listScrollTop: Number(searchResults?.scrollTop || 0)
          };
        })()
      `));
    }
    assert(resizeSelectionEvidence.every((entry) => entry?.selectedPath === result.targetPath),
      `selected Wiki document must survive 1440→1024→760→1440 resize: ${JSON.stringify(resizeSelectionEvidence)}`);
    assert(resizeSelectionEvidence.every((entry) => entry?.activeSearchPath === resizeStateBefore.activeSearchPath &&
      entry?.activeSearchId === resizeStateBefore.activeSearchId && entry?.activeDescendant === resizeStateBefore.activeDescendant),
      `active Wiki search selection must survive resize: ${JSON.stringify(resizeSelectionEvidence)}`);
    assert(resizeSelectionEvidence.filter((entry) => entry?.mobilePane !== 'list')
      .every((entry) => Math.abs(Number(entry?.readerScrollTop || 0) - resizeStateBefore.readerScrollTop) <= 1),
      `reader scroll must survive resize: ${JSON.stringify({ resizeStateBefore, resizeSelectionEvidence })}`);
    assert(resizeSelectionEvidence.every((entry) => Math.abs(Number(entry?.listScrollTop || 0) - resizeStateBefore.listScrollTop) <= 1),
      `search result list scroll must survive resize: ${JSON.stringify({ resizeStateBefore, resizeSelectionEvidence })}`);
    readerEvidence.resizeStateBefore = resizeStateBefore;
    readerEvidence.resizeSelectionEvidence = resizeSelectionEvidence;
    const mobileResizeState = resizeSelectionEvidence.find((entry) => entry?.viewport === 760);
    assert(mobileResizeState?.drawer === 'closed' && mobileResizeState?.expanded === 'false' && mobileResizeState?.backdropDisplay === 'none',
      `760px stack mode must clear explorer overlay state: ${JSON.stringify(mobileResizeState)}`);
    const readerScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const readerBytes = Buffer.from(String(readerScreenshot?.data || ''), 'base64');
    assert(readerBytes.length > 1000, 'expanded reader screenshot should contain pixels');
    const readerOutputDir = path.join(rootDir, 'output');
    fs.mkdirSync(readerOutputDir, { recursive: true });
    readerScreenshotPath = path.join(readerOutputDir, 'wiki-reader-expanded.png');
    fs.writeFileSync(readerScreenshotPath, readerBytes);

    const collapsedEvidence = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('[data-wiki-toggle-explorer="collapse"]')?.click();
        await wait(120);
        const stage = document.querySelector('.knowledge-stage-body');
        const detail = document.querySelector('.knowledge-detail');
        const stageRect = stage.getBoundingClientRect();
        const detailRect = detail.getBoundingClientRect();
        return {
          collapsed: stage.classList.contains('wiki-explorer-collapsed'),
          restoreVisible: Boolean(document.querySelector('.wiki-explorer-restore:not([hidden])')),
          detailWidthRatio: detailRect.width / stageRect.width
        };
      })()
    `);
    assert(collapsedEvidence?.collapsed === true && collapsedEvidence?.restoreVisible === true && Number(collapsedEvidence?.detailWidthRatio || 0) >= 0.98,
      `collapsed explorer should give the reader the full stage: ${JSON.stringify(collapsedEvidence)}`);
    const collapsedScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const collapsedBytes = Buffer.from(String(collapsedScreenshot?.data || ''), 'base64');
    assert(collapsedBytes.length > 1000, 'collapsed reader screenshot should contain pixels');
    collapsedScreenshotPath = path.join(readerOutputDir, 'wiki-reader-collapsed.png');
    fs.writeFileSync(collapsedScreenshotPath, collapsedBytes);

    const drawerEvidence = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('.wiki-explorer-restore')?.click();
        await wait(120);
        document.querySelector('[data-wiki-toggle-document-info]')?.click();
        const started = Date.now();
        let drawer = null;
        while (!drawer && Date.now() - started < 8000) {
          drawer = document.querySelector('.wiki-document-info-drawer');
          if (!drawer) await wait(80);
        }
        return {
          visible: Boolean(drawer && getComputedStyle(drawer).display !== 'none'),
          text: String(drawer?.textContent || '').replace(/\\s+/g, ' ').trim(),
          sourcePathVisible: String(drawer?.textContent || '').includes(${JSON.stringify(result.rawPath)})
        };
      })()
    `);
    assert(drawerEvidence?.visible === true && drawerEvidence?.sourcePathVisible === true,
      `Document Info should show the changed Source path: ${JSON.stringify(drawerEvidence)}`);
    const sourceDrawerScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const sourceDrawerBytes = Buffer.from(String(sourceDrawerScreenshot?.data || ''), 'base64');
    assert(sourceDrawerBytes.length > 1000, 'Source drawer screenshot should contain pixels');
    sourceDrawerScreenshotPath = path.join(readerOutputDir, 'wiki-reader-document-info-drawer.png');
    fs.writeFileSync(sourceDrawerScreenshotPath, sourceDrawerBytes);
    const drawerFocusRestored = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('.wiki-document-info-drawer')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
        await wait(120);
        return document.activeElement?.matches?.('[data-wiki-toggle-document-info]') === true;
      })()
    `);
    assert(drawerFocusRestored === true, 'closing Document Info with Escape should return focus to its trigger');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 760,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(150);
    const portraitExpression = [
      '(async () => {',
      '  const targetPath = ' + JSON.stringify(result.targetPath) + ';',
      '  const scrollTailMarker = ' + JSON.stringify(result.scrollTailMarker) + ';',
      '  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
      '  const waitFor = async (label, predicate, timeoutMs = 8000) => {',
      '    const started = Date.now();',
      '    while (Date.now() - started < timeoutMs) {',
      '      const value = await predicate();',
      '      if (value) return value;',
      '      await wait(60);',
      '    }',
      '    throw new Error("portrait_wait_timeout:" + label);',
      '  };',
      '  const waitForStableElement = async (label, finder, stableMs = 500, timeoutMs = 10000) => {',
      '    return waitFor(label, async () => {',
      '      const candidate = finder();',
      '      if (!candidate?.isConnected) return null;',
      '      await wait(stableMs);',
      '      return candidate.isConnected && finder() === candidate ? candidate : null;',
      '    }, timeoutMs);',
      '  };',
      '  const rowForTarget = () => [...document.querySelectorAll("[data-wiki-search-result], [data-wiki-select-doc]")].find((row) => String(row.dataset.wikiSearchResult || row.dataset.wikiSelectDoc || "") === targetPath);',
      '  const initialRow = await waitFor("initial_row", rowForTarget);',
      '  initialRow.click();',
      '  let host = await waitForStableElement("markdown_host", () => [...document.querySelectorAll("[data-wiki-markdown-doc]")].find((row) => String(row.dataset.wikiMarkdownDoc || "") === targetPath));',
      '  let markdownDocument = await waitForStableElement("markdown_document", () => host.querySelector(".markdown-document"));',
      '  const stage = document.querySelector(".knowledge-stage-body");',
      '  const sidebar = document.querySelector(".knowledge-sidebar");',
      '  const detail = document.querySelector(".knowledge-detail");',
      '  const listControl = document.querySelector("[data-knowledge-open-document-list]");',
      '  document.querySelector("[data-wiki-toggle-document-info]")?.click();',
      '  const documentInfoDrawer = await waitFor("mobile_document_info", () => document.querySelector(".wiki-document-info-drawer"));',
      '  const documentInfoWidth = Math.round(documentInfoDrawer.getBoundingClientRect().width || 0);',
      '  documentInfoDrawer.querySelector("[data-wiki-close-overlays]")?.click();',
      '  await waitFor("mobile_document_info_closed", () => !document.querySelector(".wiki-document-info-drawer"));',
      '  host = await waitForStableElement("markdown_host_after_document_info", () => [...document.querySelectorAll("[data-wiki-markdown-doc]")].find((row) => String(row.dataset.wikiMarkdownDoc || "") === targetPath));',
      '  markdownDocument = await waitForStableElement("markdown_document_after_document_info", () => host.querySelector(".markdown-document"));',
      '  const section = document.querySelector(".wiki-page-markdown-section");',
      '  const detailLayout = document.querySelector(".wiki-page-detail-layout");',
      '  const detailSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : "",',
      '    detailDisplay: detail ? getComputedStyle(detail).display : "",',
      '    listControlDisplay: listControl ? getComputedStyle(listControl).display : "",',
      '    documentInfoWidth,',
      '    detailOverflowY: detailLayout ? getComputedStyle(detailLayout).overflowY : "",',
      '    sectionOverflow: section ? getComputedStyle(section).overflow : "",',
      '    sectionHeight: section ? getComputedStyle(section).height : "",',
      '    hostOverflow: getComputedStyle(host).overflow,',
      '    hostHeight: getComputedStyle(host).height,',
      '    markdownWidth: Math.round(markdownDocument?.getBoundingClientRect().width || 0),',
      '    markdownHeadings: markdownDocument?.querySelectorAll("h1, h2, h3").length || 0,',
      '    markdownParagraphs: markdownDocument?.querySelectorAll("p").length || 0,',
      '    horizontalOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,',
      '    clientHeight: Number(detailLayout?.clientHeight || 0),',
      '    scrollHeight: Number(detailLayout?.scrollHeight || 0),',
      '    scrollTopBefore: Number(detailLayout?.scrollTop || 0)',
      '  };',
      '  detailLayout.scrollTop = detailLayout.scrollHeight;',
      '  await wait(80);',
      '  const tailNode = [...markdownDocument.querySelectorAll("p")].find((node) => String(node.textContent || "").includes(scrollTailMarker));',
      '  const tailRect = tailNode?.getBoundingClientRect();',
      '  const detailRect = detailLayout.getBoundingClientRect();',
      '  detailSnapshot.scrollTopAfter = Number(detailLayout.scrollTop || 0);',
      '  detailSnapshot.tailVisibleAfterScroll = Boolean(tailRect && tailRect.bottom > detailRect.top && tailRect.top < detailRect.bottom);',
      '  const listControlForClick = await waitFor("list_control", () => document.querySelector("[data-knowledge-open-document-list]"));',
      '  listControlForClick.click();',
      '  await waitFor("list_pane", () => stage?.dataset?.mobilePane === "list" && getComputedStyle(sidebar).display !== "none");',
      '  const listRow = await waitFor("list_row", rowForTarget);',
      '  const listSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    sidebarDisplay: getComputedStyle(sidebar).display,',
      '    detailDisplay: getComputedStyle(detail).display,',
      '    label: String(listRow.querySelector("strong, .wiki-tree-page-copy strong")?.textContent || "").trim(),',
      '    searchResultPath: String(listRow.dataset.wikiSearchResult || ""),',
      '    rowHeight: Math.round(listRow.getBoundingClientRect().height || 0)',
      '  };',
      '  listRow.click();',
      '  await waitFor("detail_pane", () => stage?.dataset?.mobilePane === "detail" && getComputedStyle(detail).display !== "none");',
      '  return { viewport: { width: innerWidth, height: innerHeight }, detail: detailSnapshot, list: listSnapshot };',
      '})()'
    ].join('\n');
    portraitLayout = await client.evaluate(portraitExpression);
    assert(portraitLayout?.viewport?.width === 760 && portraitLayout?.viewport?.height === 900,
      'mobile viewport should be 760x900: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.pane === 'detail' && portraitLayout?.detail?.sidebarDisplay === 'none' && portraitLayout?.detail?.detailDisplay !== 'none',
      'mobile Wiki reader should show one detail pane: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.listControlDisplay !== 'none', 'mobile Wiki reader should expose the document-list control');
    assert(Number(portraitLayout?.detail?.documentInfoWidth || 0) >= Number(portraitLayout?.viewport?.width || 0) - 1,
      `mobile Document Info drawer must span the stage: ${JSON.stringify(portraitLayout)}`);
    assert(['auto', 'scroll'].includes(String(portraitLayout?.detail?.detailOverflowY || '')),
      'mobile Wiki reader should keep one page scroll surface: ' + JSON.stringify(portraitLayout));
    assert(String(portraitLayout?.detail?.sectionOverflow || '') === 'visible' && String(portraitLayout?.detail?.hostOverflow || '') === 'visible',
      'mobile Wiki markdown should not create nested scroll surfaces: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.detail?.markdownWidth || 0) >= Number(portraitLayout?.viewport?.width || 0) * 0.75,
      'mobile Wiki prose column should retain at least 75% of the viewport width');
    assert(Number(portraitLayout?.detail?.markdownParagraphs || 0) >= 1, 'mobile Wiki markdown should render document paragraphs');
    assert(Number(portraitLayout?.detail?.horizontalOverflow || 0) <= 1, 'mobile Wiki reader should not overflow horizontally');
    assert(Number(portraitLayout?.detail?.scrollHeight || 0) > Number(portraitLayout?.detail?.clientHeight || 0) + 500,
      'long Wiki content should expand the outer reader scroll range: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.detail?.scrollTopAfter || 0) > Number(portraitLayout?.detail?.scrollTopBefore || 0) &&
      portraitLayout?.detail?.tailVisibleAfterScroll === true,
      'long Wiki reader should scroll to the final rendered paragraph: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.list?.pane === 'list' && portraitLayout?.list?.sidebarDisplay !== 'none' && portraitLayout?.list?.detailDisplay === 'none',
      'mobile document-list control should restore the list pane: ' + JSON.stringify(portraitLayout));
    assert(String(portraitLayout?.list?.searchResultPath || '') === String(result.targetPath || ''),
      'mobile list should preserve the applied search result: ' + JSON.stringify(portraitLayout));
    assert(String(portraitLayout?.list?.label || '') === String(result.appliedTitle || '').trim(),
      'mobile search result should show the stored title: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.list?.rowHeight || 0) > 0 && Number(portraitLayout?.list?.rowHeight || 0) <= 160,
      'mobile search result should retain visible, clickable geometry: ' + JSON.stringify(portraitLayout));
    const portraitScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const portraitBytes = Buffer.from(String(portraitScreenshot?.data || ''), 'base64');
    assert(portraitBytes.length > 1000, 'mobile screenshot should contain pixels');
    const requestedPortraitPath = String(process.env.WIKI_PORTRAIT_SCREENSHOT_PATH || '').trim();
    if (requestedPortraitPath) {
      fs.mkdirSync(path.dirname(requestedPortraitPath), { recursive: true });
      fs.writeFileSync(requestedPortraitPath, portraitBytes);
      portraitScreenshotPath = requestedPortraitPath;
    }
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
      await stopServer(materializeServer);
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
  console.log(JSON.stringify({
    ...result,
    reviewLayouts,
    portraitLayout,
    readerEvidence,
    coverageScreenshotPath,
    portraitScreenshotPath,
    readerScreenshotPath,
    collapsedScreenshotPath,
    sourceDrawerScreenshotPath,
    screenshotBytes,
    screenshotSkipped,
    portableCleanup: true
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
