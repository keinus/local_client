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
      const sourceBlockIds = [...new Set(requestBody.match(/source-block-[a-z0-9_-]+/gi) || [])];
      const response = {
        title: 'KB Lifecycle UI Smoke',
        summary: 'Source-faithful lifecycle Wiki draft.',
        tags: ['ui-smoke', 'source-faithful'],
        sections: sourceBlockIds.length ? [{ heading: 'Source', startBlockId: sourceBlockIds[0] }] : []
      };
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
      const items = review?.querySelector('.wiki-change-set-items') || null;
      const current = review?.querySelector('.wiki-change-version.current') || null;
      const proposed = review?.querySelector('.wiki-change-version.proposed') || null;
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
      const currentRect = rectOf(current);
      const proposedRect = rectOf(proposed);
      const footerRect = rectOf(footer);
      const itemsRect = rectOf(items);
      const reviewRect = rectOf(review);
      const thinkingNodes = [...document.querySelectorAll('.wiki-materialize-think-details, .wiki-materialize-thinking-body')];
      const dialogNodes = [...document.querySelectorAll('dialog, [role="dialog"]')];
      return {
        label,
        viewport: { width: innerWidth, height: innerHeight },
        review: reviewRect,
        items: itemsRect,
        current: currentRect,
        proposed: proposedRect,
        footer: footerRect,
        detail: rectOf(detail),
        currentVisible: visible(current),
        proposedVisible: visible(proposed),
        footerVisible: visible(footer),
        footerInsideReview: Boolean(
          reviewRect && footerRect &&
          footerRect.left >= reviewRect.left - 1 &&
          footerRect.right <= reviewRect.right + 1 &&
          footerRect.top >= reviewRect.top - 1 &&
          footerRect.bottom <= reviewRect.bottom + 1
        ),
        comparisonOverlaps: overlaps(currentRect, proposedRect),
        footerOverlapsItems: overlaps(footerRect, itemsRect),
        footerOverlapsCurrent: overlaps(footerRect, currentRect),
        footerOverlapsProposed: overlaps(footerRect, proposedRect),
        visibleThinkingCount: thinkingNodes.filter(visible).length,
        openThinkingCount: thinkingNodes.filter((node) => node.matches('details[open]')).length,
        visibleDialogCount: dialogNodes.filter(visible).length,
        runningMaterializeCount: document.querySelectorAll('[data-wiki-materialize-status="running"]').length,
        itemsClientHeight: Number(items?.clientHeight || 0),
        itemsScrollHeight: Number(items?.scrollHeight || 0)
      };
    })();
  `;
}

function assertUsableReviewLayout(layout, expectedViewport, options: any = {}) {
  const label = String(layout?.label || `${expectedViewport.width}x${expectedViewport.height}`);
  const requireItemsInViewport = options.requireItemsInViewport !== false;
  const requirePanesInViewport = options.requirePanesInViewport !== false;
  const requireFooterInViewport = options.requireFooterInViewport !== false;
  assert(layout?.viewport?.width === expectedViewport.width && layout?.viewport?.height === expectedViewport.height,
    `${label} viewport mismatch: ${JSON.stringify(layout?.viewport)}`);
  assert(layout?.review?.width >= 280 && layout?.review?.height >= 320,
    `${label} review should have usable dimensions: ${JSON.stringify(layout?.review)}`);
  if (requireItemsInViewport) {
    assert(layout?.items?.visibleHeight >= 80,
      `${label} review items should retain visible scroll area: ${JSON.stringify(layout?.items)}`);
  }
  for (const paneName of ['current', 'proposed']) {
    const pane = layout?.[paneName];
    assert(layout?.[`${paneName}Visible`] === true,
      `${label} ${paneName} comparison should be rendered`);
    assert(pane?.width >= 120 && pane?.height >= 64,
      `${label} ${paneName} comparison should have usable dimensions: ${JSON.stringify(pane)}`);
    if (requirePanesInViewport) {
      assert(pane?.visibleWidth >= 100 && pane?.visibleHeight >= 48,
        `${label} ${paneName} comparison should be visible without being clipped away: ${JSON.stringify(pane)}`);
    }
  }
  assert(layout?.comparisonOverlaps === false,
    `${label} current and proposed comparisons must not overlap: ${JSON.stringify(layout)}`);
  assert(layout?.footerVisible === true && layout?.footer?.width >= 120 && layout?.footer?.height >= 30,
    `${label} review footer should be rendered with usable dimensions: ${JSON.stringify(layout?.footer)}`);
  if (requireFooterInViewport) {
    assert(layout?.footer?.visibleHeight >= 30,
      `${label} review footer should be visible in the viewport: ${JSON.stringify(layout?.footer)}`);
  }
  assert(layout?.footerInsideReview === true,
    `${label} review footer should stay inside the review surface: ${JSON.stringify(layout)}`);
  assert(layout?.footerOverlapsItems === false && layout?.footerOverlapsCurrent === false && layout?.footerOverlapsProposed === false,
    `${label} review footer must not overlap items or comparison panes: ${JSON.stringify(layout)}`);
  assert(layout?.visibleDialogCount === 0,
    `${label} LLM Wiki generation should not open a settings dialog`);
  assert(layout?.visibleThinkingCount === 0 && layout?.openThinkingCount === 0,
    `${label} LLM Wiki review should not expose a visible/open Thinking UI: ${JSON.stringify(layout)}`);
  assert(layout?.runningMaterializeCount === 0,
    `${label} completed review should not retain a running generation status`);
}

function buildLifecycleExpression() {
  const rawPath = 'raw/ui-smoke-source.md';
  const initialBody = '# KB lifecycle UI source\n\nHome | Docs | Contact\n\nInitial source fact for the rendered lifecycle smoke.';
  const savedMarker = 'Rendered source edit marker: revision two.';
  const directEditMarker = 'Rendered direct Wiki edit marker.';
  const scrollTailMarker = 'Rendered Wiki scroll tail marker.';
  return `
    (async () => {
      const rawPath = ${JSON.stringify(rawPath)};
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
      let changeSetId = String(review.dataset.wikiChangeSetReview || '');
      let changeSet = await appApi.wikiGetChangeSet({ changeSetId });
      const firstItem = (changeSet?.items || changeSet?.documents || [])[0];
      const targetPath = String(firstItem?.targetPath || firstItem?.target_path || firstItem?.path || '');
      if (!targetPath) throw new Error('change_set_target_missing');
      const generatedCoverageStatus = String(changeSet?.coverage?.status || '');
      let omissionReviewSource = 'materialized_omission';
      if (!review.querySelector('[data-wiki-coverage-omission]')) {
        const generatedUnits = Array.isArray(changeSet?.coverage?.units) ? changeSet.coverage.units : [];
        const omissionUnit = generatedUnits.find((unit) => String(unit?.text || '').includes('Home | Docs | Contact')) || generatedUnits[0];
        if (!omissionUnit) throw new Error('coverage_unit_missing_for_explicit_omission_review');
        const omissionUnitId = String(omissionUnit.unitId || omissionUnit.unit_id || '');
        const omissionCoverage = {
          ...changeSet.coverage,
          version: 1,
          status: 'review_required',
          coveragePercent: Math.floor(((generatedUnits.length - 1) / Math.max(1, generatedUnits.length)) * 100),
          sourceUnitCount: generatedUnits.length,
          coveredCount: Math.max(0, generatedUnits.length - 1),
          omittedCount: 1,
          missingCount: 0,
          units: generatedUnits.map((unit) => String(unit.unitId || unit.unit_id || '') === omissionUnitId
            ? {
                ...unit,
                status: 'omitted',
                omissionReason: 'navigation',
                omissionNote: 'Source navigation row.'
              }
            : { ...unit, status: 'covered' })
        };
        const explicitOmissionSet = await appApi.wikiCreateChangeSet({
          title: 'KB lifecycle UI explicit omission review',
          summary: 'UI smoke fixture for the collapsed source omission review control.',
          sourceRawDocId: sourceAfter.id || '',
          sourcePath: rawPath,
          sourceRevision: sourceRevision(sourceAfter),
          sourceHash: contentHash(sourceAfter),
          provider: 'ui_smoke_fixture',
          instruction: 'Exercise the explicit source omission review UI.',
          coverage: omissionCoverage,
          documents: (changeSet?.items || changeSet?.documents || []).map((item) => ({
            targetDocId: item.targetDocId || item.target_doc_id || '',
            targetPath: item.targetPath || item.target_path || item.path || '',
            changeType: item.changeType || item.change_type || 'create',
            type: item.type || 'source_summary',
            category: item.category || item.type || 'sources',
            sortOrder: item.sortOrder || item.sort_order || 0,
            title: item.title || 'KB Lifecycle UI Smoke',
            summary: item.summary || '',
            tags: item.tags || [],
            bodyMarkdown: item.bodyMarkdown || item.body_markdown || '',
            managementMode: item.managementMode || item.management_mode || 'hybrid',
            claims: item.claims || [],
            evidence: item.evidence || [],
            sourceLinks: item.sourceLinks || item.source_links || []
          }))
        });
        const explicitOmissionId = String(explicitOmissionSet?.id || explicitOmissionSet?.changeSetId || explicitOmissionSet?.change_set_id || '');
        if (!explicitOmissionId) throw new Error('explicit_omission_change_set_missing');
        const openExplicitOmissionButton = document.createElement('button');
        openExplicitOmissionButton.type = 'button';
        openExplicitOmissionButton.dataset.wikiOpenChangeSet = explicitOmissionId;
        openExplicitOmissionButton.textContent = 'Open explicit omission review';
        const knowledgeViewHost = document.getElementById('view-knowledge');
        if (!knowledgeViewHost) throw new Error('knowledge_view_missing_for_explicit_omission_review');
        knowledgeViewHost.appendChild(openExplicitOmissionButton);
        openExplicitOmissionButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await wait(0);
        openExplicitOmissionButton.remove();
        try {
          review = await waitFor('explicit_omission_change_set_review', () => {
            const candidate = document.querySelector('[data-wiki-change-set-review]');
            return String(candidate?.dataset?.wikiChangeSetReview || '') === explicitOmissionId &&
              candidate.querySelector('[data-wiki-coverage-omission]') ? candidate : null;
          }, 10000);
        } catch (err) {
          const currentReview = document.querySelector('[data-wiki-change-set-review]');
          throw new Error('explicit_omission_change_set_review_not_opened:' + JSON.stringify({
            explicitOmissionId,
            currentReviewId: String(currentReview?.dataset?.wikiChangeSetReview || ''),
            explicitCoverageStatus: String(explicitOmissionSet?.coverage?.status || ''),
            explicitOmissionCount: Number(explicitOmissionSet?.coverage?.omittedCount || 0),
            omissionControlCount: document.querySelectorAll('[data-wiki-coverage-omission]').length,
            detailText: String(document.getElementById('knowledgeDetail')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 800),
            cause: String(err?.message || err || '')
          }));
        }
        changeSetId = explicitOmissionId;
        changeSet = await appApi.wikiGetChangeSet({ changeSetId });
        omissionReviewSource = 'explicit_omission_change_set';
      }
      const reviewEvidence = {
        itemCount: review.querySelectorAll('[data-wiki-change-set-item]').length,
        includedCount: review.querySelectorAll('[data-wiki-change-set-include]:checked').length,
        currentPane: Boolean(review.querySelector('.wiki-change-version.current')),
        proposedPane: Boolean(review.querySelector('.wiki-change-version.proposed')),
        diffStats: review.querySelectorAll('.wiki-diff-stat').length,
        coveragePanel: Boolean(review.querySelector('.wiki-coverage-review')),
        coverageStatus: String(review.querySelector('[data-wiki-coverage-status]')?.dataset?.wikiCoverageStatus || ''),
        coverageText: String(review.querySelector('.wiki-coverage-review')?.textContent || '').replace(/\s+/g, ' ').trim(),
        omissionCount: review.querySelectorAll('[data-wiki-coverage-omission]').length,
        applyDisabledBeforeOmissionReview: Boolean(findByData('[data-wiki-apply-change-set]', 'wikiApplyChangeSet', changeSetId)?.disabled),
        settingsDialogVisible,
        runningMaterializeStatusVisible,
        visibleMaterializeThinkingCount: visibleMaterializeThinking.length,
        openMaterializeThinkingCount: openMaterializeThinking.length,
        generatedCoverageStatus,
        omissionReviewSource,
        omissionDetailsPresent: Boolean(review.querySelector('.wiki-coverage-exception-details')),
        omissionDetailsInitiallyOpen: Boolean(review.querySelector('.wiki-coverage-exception-details')?.open),
        omissionCheckboxInitiallyVisible: isVisibleElement(review.querySelector('[data-wiki-coverage-omission]'))
      };
      await wait(800);
      window.__kbCoverageReady = reviewEvidence;
      await waitFor('coverage_capture_continue', () => window.__kbCoverageContinue === true, 20000);
      review = await waitFor('coverage_review_after_viewport_resize', () => {
        const candidate = document.querySelector('[data-wiki-change-set-review]');
        return String(candidate?.dataset?.wikiChangeSetReview || '') === changeSetId ? candidate : null;
      }, 5000);
      const omissionDetails = review.querySelector('.wiki-coverage-exception-details');
      const omissionSummary = omissionDetails?.querySelector('summary');
      if (!omissionDetails || !omissionSummary || omissionDetails.open) {
        throw new Error('coverage_omission_details_not_collapsed');
      }
      omissionSummary.click();
      await wait(50);
      review.querySelector('[data-wiki-coverage-omission]')?.scrollIntoView({ block: 'center', inline: 'nearest' });
      let omissionCheckbox = null;
      try {
        omissionCheckbox = await waitFor('visible_coverage_omission_control', () => {
          const checkbox = review.querySelector('[data-wiki-coverage-omission]');
          return omissionDetails.open && checkbox && isVisibleElement(checkbox) ? checkbox : null;
        }, 5000);
      } catch (err) {
        const checkbox = review.querySelector('[data-wiki-coverage-omission]');
        const checkboxRect = checkbox?.getBoundingClientRect();
        const detailsRect = omissionDetails.getBoundingClientRect();
        throw new Error('visible_coverage_omission_control_failed:' + JSON.stringify({
          open: omissionDetails.open,
          connected: Boolean(checkbox?.isConnected),
          display: checkbox ? getComputedStyle(checkbox).display : '',
          visibility: checkbox ? getComputedStyle(checkbox).visibility : '',
          checkboxRect: checkboxRect ? { top: checkboxRect.top, bottom: checkboxRect.bottom, width: checkboxRect.width, height: checkboxRect.height } : null,
          detailsRect: { top: detailsRect.top, bottom: detailsRect.bottom, width: detailsRect.width, height: detailsRect.height },
          viewport: { width: innerWidth, height: innerHeight },
          cause: String(err?.message || err || '')
        }));
      }
      if (omissionCheckbox.checked) throw new Error('coverage_omission_review_control_missing');
      reviewEvidence.omissionDetailsOpened = omissionDetails.open;
      reviewEvidence.omissionCheckboxVisibleAfterOpen = isVisibleElement(omissionCheckbox);
      omissionCheckbox.click();
      const reviewedApplyButton = await waitFor('apply_enabled_after_omission_review', () => {
        const button = findByData('[data-wiki-apply-change-set]', 'wikiApplyChangeSet', changeSetId);
        return button && !button.disabled ? button : null;
      });
      reviewEvidence.omissionReviewed = true;
      reviewEvidence.applyEnabledAfterOmissionReview = true;
      reviewedApplyButton.click();

      markStep('apply_change_set');
      const appliedDoc = await waitFor('change_set_applied', async () => {
        const row = await appApi.wikiGetDoc({ path: targetPath });
        const freshness = String(row?.freshness_status || row?.freshnessStatus || '');
        return freshness === 'current' && String(row?.body_markdown || '').includes(savedMarker) ? row : null;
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
      const targetTreeButton = await waitFor('applied_wiki_search_result', () => findByData('[data-wiki-select-doc]', 'wikiSelectDoc', targetPath));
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
        searchEvidence,
        appliedTitle: String(appliedDoc?.title || ''),
        appliedFreshness: String(appliedDoc?.freshness_status || appliedDoc?.freshnessStatus || ''),
        appliedBodyHasSourceEdit: String(appliedDoc?.body_markdown || '').includes(savedMarker),
        treeHeight,
        humanEditNoticeVisible,
        directEditRevision: Number(directlyEditedDoc?.revision || 0),
        directEditPersisted: String(directlyEditedDoc?.body_markdown || '').includes(directEditMarker),
        scrollTailMarker,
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
    assertUsableReviewLayout(desktopLayout, { width: 1440, height: 1080 });
    const coverageScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const coverageBytes = Buffer.from(String(coverageScreenshot?.data || ''), 'base64');
    assert(coverageBytes.length > 1000, `coverage screenshot should contain pixels, got ${coverageBytes.length} bytes`);
    const outputDir = path.join(rootDir, 'output');
    fs.mkdirSync(outputDir, { recursive: true });
    coverageScreenshotPath = path.join(outputDir, 'wiki-coverage-ui-smoke.png');
    fs.writeFileSync(coverageScreenshotPath, coverageBytes);
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(200);
    await client.evaluate(`
      (() => {
        document.querySelector('.wiki-change-compare')?.scrollIntoView({ block: 'center', inline: 'nearest' });
        return true;
      })();
    `);
    await sleep(100);
    const compactDesktopLayout = await client.evaluate(buildReviewLayoutExpression('1280x800'));
    assertUsableReviewLayout(compactDesktopLayout, { width: 1280, height: 800 }, {
      requireFooterInViewport: false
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
      requireItemsInViewport: false,
      requirePanesInViewport: false
    });
    reviewLayouts = {
      desktop: desktopLayout,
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
        document.querySelector('.wiki-coverage-exception-details')?.scrollIntoView({ block: 'center', inline: 'nearest' });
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
    assert(result.savedRevision === result.beforeRevision + 1, `Source save should create exactly one revision: ${JSON.stringify(result)}`);
    assert(result.optimisticPayloadGuarded === true, 'stale Source revision/hash payload should be rejected');
    assert(result.reviewEvidence?.itemCount >= 1, `change-set review should render items: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.includedCount >= 1, `change-set review should select an item: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.currentPane === true, `change-set review should show current Wiki: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.proposedPane === true, `change-set review should show proposed Wiki: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.diffStats >= 2, `change-set review should show diff stats: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.coveragePanel === true, `LLM Wiki generation should render source coverage: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.generatedCoverageStatus === 'complete',
      `LLM Wiki generation should preserve every source block before the explicit omission UI fixture: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.omissionReviewSource === 'explicit_omission_change_set',
      `collapsed omission controls should be exercised through an explicit review fixture: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.coverageStatus === 'review_required', `declared source exclusions should require review: ${JSON.stringify(result.reviewEvidence)}`);
    assert(String(result.reviewEvidence?.coverageText || '').includes('제외 후보'), `coverage UI should explain source exclusions: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.omissionCount === 1, `coverage UI should render one source omission control: ${JSON.stringify(result.reviewEvidence)}`);
    assert(result.reviewEvidence?.applyDisabledBeforeOmissionReview === true, 'apply must be disabled before source omission review');
    assert(result.reviewEvidence?.omissionReviewed === true && result.reviewEvidence?.applyEnabledAfterOmissionReview === true, 'reviewing the source omission should enable apply');
    assert(result.reviewEvidence?.settingsDialogVisible === false, 'LLM Wiki generation should start without a settings dialog');
    assert(result.reviewEvidence?.runningMaterializeStatusVisible === true, 'LLM Wiki generation should show a concise running status');
    assert(result.reviewEvidence?.visibleMaterializeThinkingCount === 0 && result.reviewEvidence?.openMaterializeThinkingCount === 0,
      'LLM Wiki generation should not expose visible/open Thinking UI');
    assert(result.reviewEvidence?.omissionDetailsPresent === true && result.reviewEvidence?.omissionDetailsInitiallyOpen === false,
      'source omission controls should start inside a collapsed exception details');
    assert(result.reviewEvidence?.omissionCheckboxInitiallyVisible === false,
      'source omission checkbox should stay hidden until the exception details is opened');
    assert(result.reviewEvidence?.omissionDetailsOpened === true && result.reviewEvidence?.omissionCheckboxVisibleAfterOpen === true,
      'opening the exception summary should reveal a visible source omission checkbox');
    assert(result.searchEvidence?.appliedBeforeEnter === false,
      `Wiki search input must not apply before Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.appliedDuringComposition === false,
      `Wiki search must ignore IME composition Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.appliedAfterEnter === true,
      `Wiki search should apply after Enter: ${JSON.stringify(result.searchEvidence)}`);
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
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1080,
      height: 1920,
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
      '  const rowForTarget = () => [...document.querySelectorAll("[data-wiki-select-doc]")].find((row) => String(row.dataset.wikiSelectDoc || "") === targetPath);',
      '  const initialRow = await waitFor("initial_row", rowForTarget);',
      '  initialRow.click();',
      '  const host = await waitForStableElement("markdown_host", () => [...document.querySelectorAll("[data-wiki-markdown-doc]")].find((row) => String(row.dataset.wikiMarkdownDoc || "") === targetPath));',
      '  const markdownDocument = await waitForStableElement("markdown_document", () => host.querySelector(".markdown-document"));',
      '  const stage = document.querySelector(".knowledge-stage-body");',
      '  const sidebar = document.querySelector(".knowledge-sidebar");',
      '  const detail = document.querySelector(".knowledge-detail");',
      '  const back = document.querySelector(".knowledge-mobile-back");',
      '  const section = document.querySelector(".wiki-page-markdown-section");',
      '  const detailLayout = document.querySelector(".wiki-page-detail-layout");',
      '  const detailSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : "",',
      '    detailDisplay: detail ? getComputedStyle(detail).display : "",',
      '    backDisplay: back ? getComputedStyle(back).display : "",',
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
      '  const backForClick = await waitFor("back_button", () => document.querySelector(".knowledge-mobile-back"));',
      '  backForClick.click();',
      '  await waitFor("list_pane", () => stage?.dataset?.mobilePane === "list" && getComputedStyle(sidebar).display !== "none");',
      '  const listRow = await waitFor("list_row", rowForTarget);',
      '  const listSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    sidebarDisplay: getComputedStyle(sidebar).display,',
      '    detailDisplay: getComputedStyle(detail).display,',
      '    treeLabel: String(listRow.querySelector(".wiki-tree-page-copy strong")?.textContent || "").trim(),',
      '    treeRowHeight: Math.round(listRow.getBoundingClientRect().height || 0),',
      '    visibleStatusRows: listRow.querySelectorAll(".wiki-tree-status-row, .wiki-tree-page-badge").length',
      '  };',
      '  listRow.click();',
      '  await waitFor("detail_pane", () => stage?.dataset?.mobilePane === "detail" && getComputedStyle(detail).display !== "none");',
      '  return { viewport: { width: innerWidth, height: innerHeight }, detail: detailSnapshot, list: listSnapshot };',
      '})()'
    ].join('\n');
    portraitLayout = await client.evaluate(portraitExpression);
    assert(portraitLayout?.viewport?.width === 1080 && portraitLayout?.viewport?.height === 1920,
      'portrait viewport should be 1080x1920: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.pane === 'detail' && portraitLayout?.detail?.sidebarDisplay === 'none' && portraitLayout?.detail?.detailDisplay !== 'none',
      'portrait Wiki reader should show one detail column: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.backDisplay !== 'none', 'portrait Wiki reader should expose the back button');
    assert(['auto', 'scroll'].includes(String(portraitLayout?.detail?.detailOverflowY || '')),
      'portrait Wiki reader should keep one page scroll surface: ' + JSON.stringify(portraitLayout));
    assert(String(portraitLayout?.detail?.sectionOverflow || '') === 'visible' && String(portraitLayout?.detail?.hostOverflow || '') === 'visible',
      'portrait Wiki markdown should not create nested scroll surfaces: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.detail?.markdownWidth || 0) >= 640, 'portrait Wiki prose column should remain comfortably readable');
    assert(Number(portraitLayout?.detail?.markdownParagraphs || 0) >= 1, 'portrait Wiki markdown should render document paragraphs');
    assert(Number(portraitLayout?.detail?.horizontalOverflow || 0) <= 1, 'portrait Wiki reader should not overflow horizontally');
    assert(Number(portraitLayout?.detail?.scrollHeight || 0) > Number(portraitLayout?.detail?.clientHeight || 0) + 500,
      'long Wiki content should expand the outer reader scroll range: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.detail?.scrollTopAfter || 0) > Number(portraitLayout?.detail?.scrollTopBefore || 0) &&
      portraitLayout?.detail?.tailVisibleAfterScroll === true,
      'long Wiki reader should scroll to the final rendered paragraph: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.list?.pane === 'list' && portraitLayout?.list?.sidebarDisplay !== 'none' && portraitLayout?.list?.detailDisplay === 'none',
      'portrait back action should restore the tree-only list pane: ' + JSON.stringify(portraitLayout));
    assert(String(portraitLayout?.list?.treeLabel || '') === String(result.appliedTitle || '').trim(),
      'Wiki tree should show the stored title rather than the first body line: ' + JSON.stringify(portraitLayout));
    assert(Number(portraitLayout?.list?.treeRowHeight || 0) <= 36 && Number(portraitLayout?.list?.visibleStatusRows || 0) === 0,
      'Wiki tree rows should remain compact and omit status clutter: ' + JSON.stringify(portraitLayout));
    const portraitScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const portraitBytes = Buffer.from(String(portraitScreenshot?.data || ''), 'base64');
    assert(portraitBytes.length > 1000, 'portrait screenshot should contain pixels');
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
  console.log(JSON.stringify({ ...result, reviewLayouts, portraitLayout, coverageScreenshotPath, portraitScreenshotPath, screenshotBytes, screenshotSkipped, portableCleanup: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
