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
const { createCompositionFixture } = require('./knowledge-composition-smoke');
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
  const composition = createCompositionFixture();
  const errors = [];
  const handleRequest = async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    if (String(req.url || '').endsWith('/models')) {
      res.end(JSON.stringify({ data: [{ id: 'kb-lifecycle-ui-model' }] }));
      return;
    }
    assert(String(req.url || '').endsWith('/chat/completions'), 'unexpected model endpoint');
    const request = JSON.parse(body);
    const payload = JSON.parse(request.messages.at(-1).content.split('\nCorrect the previous invalid result:')[0]);
    const response = composition.reply(payload);
    await sleep(150);
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(response) } }] }));
  };
  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error) => {
      errors.push(String(error.message || error));
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'smoke_fixture_error: ' + error.message }));
    });
  });
  server.smokeFixture = { composition, errors };
  await new Promise<void>((resolve, reject) => {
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
  return `(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node || !node.getClientRects().length) return null;
      const r = node.getBoundingClientRect();
      return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height};
    };
    return {
      label: ${JSON.stringify(label)}, viewport:{width:innerWidth,height:innerHeight},
      review:rect('dialog[open]'), source:rect('.knowledge-rich-source-pane'),
      wiki:rect('.knowledge-rich-wiki-pane'), footer:rect('.knowledge-rich-footer'),
      previewRendered:Boolean(document.querySelector('[data-rich-preview] .markdown-document')),
      runningCount:document.querySelectorAll('.knowledge-rich-progress').length
    };
  })()`;
}

function assertUsableReviewLayout(layout, viewport) {
  const label = layout?.label;
  assert(layout?.viewport?.width === viewport.width && layout?.viewport?.height === viewport.height,
    label + ' viewport mismatch');
  for (const name of ['review', 'source', 'wiki', 'footer']) {
    const r = layout?.[name];
    assert(r && r.width >= 120 && r.height >= (name === 'footer' ? 30 : 200), label + ' unusable ' + name);
    assert(r.left >= -1 && r.right <= viewport.width + 1 && r.top >= -1 && r.bottom <= viewport.height + 1,
      label + ' clipped ' + name + ': ' + JSON.stringify(r));
  }
  assert(layout.source.right <= layout.wiki.left + 1, label + ' Source and Wiki must not overlap');
  assert(Math.max(layout.source.bottom, layout.wiki.bottom) <= layout.footer.top + 1, label + ' footer must not cover documents');
  assert(layout.previewRendered && layout.runningCount === 0, label + ' completed Markdown preview expected');
}

function buildLifecycleExpression() {
  const rawPath = 'raw/ui-smoke-source.md';

  const addDataTitle = 'Data Add Paste Source';
  const addDataBody = '# Data Add Paste Source\n\nCreated through the reviewed Source-only intake flow.';
  const initialBody = '# KB lifecycle UI source\n\nHome | Docs | Contact\n\n## Source facts\n\nInitial source fact for the rendered lifecycle smoke.\n\nRequired literal: `MISSING_LITERAL_20260729`.\n\n- The lifecycle review keeps source edits visible.\n- The saved Wiki must preserve the reviewed Markdown.\n\n| Check | Status |\n| --- | --- |\n| Review | ready |\n\n<script>window.__kbLifecycleScriptExecuted = true;</script>';
  const savedMarker = 'Rendered source edit marker: revision two.';
  const directEditMarker = 'Rendered direct Wiki edit marker.';
  const scrollTailMarker = 'Rendered Wiki scroll tail marker.';
  return `
    (async () => {
      const rawPath = ${JSON.stringify(rawPath)};
      let addDataRawPath = '';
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
      function preApplyWikiMutationSnapshot(docs) {
        return {
          docs: (Array.isArray(docs) ? docs : [])
            .map((doc) => ({
              id: String(doc?.id || ''),
              path: String(doc?.path || ''),
              revision: Number(doc?.revision || 0),
              contentHash: String(doc?.content_hash || doc?.contentHash || '')
            }))
            .sort((left, right) => left.path.localeCompare(right.path))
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
      const pasteTitle = await waitFor('add_data_paste_title', () => document.querySelector('[data-rich-title]'));
      const pasteBody = document.querySelector('[data-rich-paste]');
      pasteTitle.value = addDataTitle;
      pasteTitle.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: addDataTitle }));
      pasteBody.value = addDataBody;
      pasteBody.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: addDataBody }));
      (await waitFor('add_data_review_next', () => document.querySelector('[data-rich-action="paste"]:not([disabled])'))).click();
      (await waitFor('add_data_paste_review', () => document.querySelector('[data-knowledge-add-data-candidate="paste"]'))).click();
      await waitFor('add_data_candidate_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-candidate="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.candidate = true;
      // The focus check toggles the only candidate off; restore it before continuing.
      document.querySelector('[data-knowledge-add-data-candidate="paste"]')?.click();
      document.querySelector('[data-knowledge-add-data-back]')?.click();
      await waitFor('add_data_review_back_focus', () => {
        const control = document.querySelector('[data-knowledge-add-data-mode="paste"]');
        return document.activeElement === control ? control : null;
      });
      addDataFocusEvidence.reviewBack = true;
      (await waitFor('add_data_review_next_again', () => document.querySelector('[data-rich-action="paste"]:not([disabled])'))).click();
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
      const addDataResult = await waitFor('add_data_source_result', () => document.querySelector('[data-rich-open]'));
      addDataRawPath = addDataResult.dataset.richOpen;
      const savedAddDataSource = await appApi.wikiGetDoc({ path: addDataRawPath });
      if (!savedAddDataSource || String(savedAddDataSource.layer || '') !== 'raw') throw new Error('add_data_source_not_saved');
      addDataResult.click();
      const openedAddDataSource = await waitFor('add_data_source_opened', () => {
        const activeSourceNavigation = document.querySelector('[data-knowledge-open-sources].active[aria-current="page"]');
        const detail = findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', addDataRawPath);
        const heading = document.querySelector('.wiki-source-read-header h2');
        return activeSourceNavigation && detail && document.activeElement === heading && String(heading?.textContent || '').trim() === addDataTitle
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

      document.querySelector('[data-knowledge-open-sources]')?.click();
      await waitFor('raw_tab', () => document.querySelector('[data-knowledge-open-sources][aria-current="page"]'));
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
      (await waitFor('source_edit_action', () => findByData('[data-wiki-edit-doc]', 'wikiEditDoc', rawPath))).click();
      const sourceEditor = await waitForStableElement(
        'stable_source_editor',
        () => document.getElementById('wikiDetailBody')
      );

      sourceEditor.value = initialBody + '\\n\\n' + savedMarker;
      sourceEditor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: savedMarker }));
      sourceEditor.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(250);
      const saveSource = await waitFor('source_save_enabled', () => {
        const save = findByData('[data-wiki-save-doc]', 'wikiSaveDoc', rawPath);
        return save && !save.disabled && String(document.getElementById('wikiDetailBody')?.value || '').includes(savedMarker) ? save : null;
      });
      saveSource.click();

      markStep('wait_source_save');
      const sourceAfter = await waitFor('source_saved', async () => {
        const row = await appApi.wikiGetDoc({ path: rawPath });
        return sourceRevision(row) === beforeRevision + 1 && String(row?.body_markdown || '').includes(savedMarker) ? row : null;
      });
      await waitFor('source_read_after_save', () => !document.getElementById('wikiDetailBody') &&
        String(findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', rawPath)?.textContent || '').includes(savedMarker));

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
      const wikiMutationBaseline = preApplyWikiMutationSnapshot(wikiDocsBeforeMaterialize);
      const materializeButton = await waitFor('llm_wiki_generate_button', () => findByData('[data-wiki-materialize]', 'wikiMaterialize', rawPath));
      if (!String(materializeButton.textContent || '').includes('LLM으로 Wiki 생성')) throw new Error('llm_wiki_generate_label_missing');
      markStep('generate_wiki');
      materializeButton.click();
      const generate = await waitFor('source_generation_settings', () => document.querySelector('dialog[open] [data-rich-action="resume"]'));
      const settingsVisible = isVisibleElement(document.querySelector('.knowledge-rich-settings-pane'));
      if (!settingsVisible) throw new Error('source_generation_settings_missing');
      generate.click();
      const progress = await waitFor('wiki_generation_progress', () => document.querySelector('.knowledge-rich-progress'));
      const progressVisible = isVisibleElement(progress);
      let review = await waitFor('composition_review', () => {
        const dialog = document.querySelector('dialog[open]');
        return dialog?.querySelector('[data-rich-item]') && dialog.querySelector('[data-rich-preview] .markdown-document') ? dialog : null;
      }, 30000);
      const imports = await appApi.knowledgeListImports();
      const sourceDoc = await appApi.wikiGetDoc({path:rawPath});
      const importRow = imports.find((row) => row.sourceDocId === sourceDoc.id);
      if (!importRow) throw new Error('source_import_session_missing');
      const session = await appApi.knowledgeGetImport({sessionId:importRow.id});
      const firstItem = session.draft.items[0];
      const targetPath = firstItem.path;
      if (!targetPath) throw new Error('composition_target_missing');
      const reviewedMarker = 'UI_REVIEWED_MARKER_20260729';
      const preview = review.querySelector('[data-rich-preview]');
      const previewDocument = preview.querySelector('.markdown-document');
      const sourcePreview = await waitFor('source_review_preview', () => {
        const node = review.querySelector('[data-rich-source-preview]');
        return String(node?.textContent || '').includes(savedMarker) ? node : null;
      });
      const beforeApply = await appApi.wikiListDocs({layer:'wiki',status:'active',limit:1000});
      const reviewEvidence = {
        itemCount: session.draft.items.length,
        compositionVersion: session.draft.compositionVersion,
        settingsVisible, progressVisible,
        previewHeadingCount: previewDocument.querySelectorAll('h1,h2,h3').length,
        previewListCount: previewDocument.querySelectorAll('ul,ol').length,
        previewTableCount: previewDocument.querySelectorAll('table').length,
        previewScriptCount: review.querySelectorAll('script').length,
        previewScriptExecuted: Boolean(window.__kbLifecycleScriptExecuted),
        sourceEditVisible: sourcePreview.textContent.includes(savedMarker),
        sourceLiteralVisible: sourcePreview.textContent.includes('MISSING_LITERAL_20260729'),
        generatedLiteralVisible: firstItem.body.includes('MISSING_LITERAL_20260729'),
        applyBlockedBeforeReview: !review.querySelector('[data-rich-action="apply"]:not(:disabled)'),
        targetWikiExistsBeforeApply: Boolean(await appApi.wikiGetDoc({path:targetPath})),
        wikiMutationBeforeApplyUnchanged: JSON.stringify(preApplyWikiMutationSnapshot(beforeApply)) === JSON.stringify(wikiMutationBaseline),
        sourceBodyBefore: sourceDoc.body_markdown
      };
      window.__kbCoverageReady = reviewEvidence;
      await waitFor('coverage_capture_continue', () => window.__kbCoverageContinue === true, 20000);
      document.querySelector('[data-rich-action="edit"]').click();
      await waitFor('editable_composition', () => isVisibleElement(document.querySelector('[data-rich-field="body"]')));
      document.querySelector('[data-rich-metadata] > summary').click();
      const values = {
        title:'KB Lifecycle UI Smoke reviewed', summary:'Edited in the Markdown review UI.',
        tags:'ui-smoke, reviewed-marker', body:String(firstItem.body) + '\\n\\n' + reviewedMarker
      };
      for (const [field, value] of Object.entries(values)) {
        const input = document.querySelector('[data-rich-field="' + field + '"]');
        if (!isVisibleElement(input)) throw new Error('editable_field_not_visible:' + field);
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles:true}));
      }
      window.dispatchEvent(new Event('resize'));
      document.querySelector('[data-rich-action="preview"]').click();
      await waitFor('edited_markdown_preview', () => String(document.querySelector('[data-rich-preview]')?.textContent || '').includes(reviewedMarker));
      const edited = await appApi.knowledgeGetImport({sessionId:session.id});
      const editedItem = edited.draft.items[0];
      reviewEvidence.editedFieldsPersisted = editedItem.title === values.title && editedItem.summary === values.summary &&
        editedItem.tags.includes('reviewed-marker') && editedItem.body.includes(reviewedMarker);
      reviewEvidence.applyBlockedAfterEdit = !document.querySelector('[data-rich-action="apply"]:not(:disabled)');
      const afterEdit = await appApi.wikiListDocs({layer:'wiki',status:'active',limit:1000});
      reviewEvidence.targetWikiExistsAfterReviewEditBeforeApply = Boolean(await appApi.wikiGetDoc({path:targetPath}));
      reviewEvidence.wikiMutationAfterReviewEditBeforeApplyUnchanged = JSON.stringify(preApplyWikiMutationSnapshot(afterEdit)) === JSON.stringify(wikiMutationBaseline);
      if (reviewEvidence.targetWikiExistsBeforeApply || !reviewEvidence.wikiMutationBeforeApplyUnchanged ||
          reviewEvidence.targetWikiExistsAfterReviewEditBeforeApply || !reviewEvidence.wikiMutationAfterReviewEditBeforeApplyUnchanged) {
        throw new Error('composition_review_mutated_wiki_before_apply:' + JSON.stringify(reviewEvidence));
      }
      (await waitFor('review_confirmation', () => document.querySelector('[data-rich-action="confirm-edit"]:not(:disabled)'))).click();
      const apply = await waitFor('review_confirmed', () => document.querySelector('[data-rich-action="apply"]:not(:disabled)'));
      reviewEvidence.applyEnabledAfterConfirmation = true;
      apply.click();
      const savedLink = await waitFor('saved_wiki_receipt', () => document.querySelector('[data-rich-open]'));
      const sourceAfterGeneration = await appApi.wikiGetDoc({path:rawPath});
      reviewEvidence.sourceUnchanged = sourceAfterGeneration.body_markdown === reviewEvidence.sourceBodyBefore;
      savedLink.click();
      await waitFor('wiki_reader_after_import', () => {
        const heading = document.querySelector('.wiki-page-header h2');
        return heading && document.activeElement === heading && document.querySelector('[data-knowledge-nav="all"][aria-current="page"]') ? heading : null;
      });
      reviewEvidence.savedWikiHeadingFocused = true;

      markStep('apply_change_set');
      const appliedDoc = await waitFor('change_set_applied', async () => {
        const row = await appApi.wikiGetDoc({ path: targetPath });
        const freshness = String(row?.freshness_status || row?.freshnessStatus || '');
        return freshness === 'current' && String(row?.body_markdown || '').includes(savedMarker) &&
          String(row?.body_markdown || '').includes(reviewedMarker) ? row : null;
      });
      document.querySelector('[data-knowledge-nav="all"]')?.click();
      await waitFor('wiki_tab_after_apply', () => document.querySelector('[data-knowledge-nav="all"][aria-current="page"]'));
      let searchInput = await waitFor('wiki_search_input', () => document.getElementById('wikiDocSearch'));
      searchInput.value = '__kb_lifecycle_no_match__';
      searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      await waitFor('wiki_search_no_match_applied', () => (
        document.getElementById('wikiDocSearch') &&
        !findByData('.knowledge-catalog-row[data-wiki-catalog-open]', 'wikiCatalogOpen', targetPath)
      ));

      searchInput = await waitFor('wiki_search_input_after_empty_result', () => document.getElementById('wikiDocSearch'));
      searchInput.value = String(appliedDoc?.title || 'KB Lifecycle UI Smoke');
      searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      const filteredCatalogRow = await waitFor(
        'wiki_search_live_result',
        () => findByData('.knowledge-catalog-row[data-wiki-catalog-open]', 'wikiCatalogOpen', targetPath)
      );

      searchInput = await waitFor('wiki_search_input_before_enter', () => document.getElementById('wikiDocSearch'));
      if (searchInput.value !== String(appliedDoc?.title || 'KB Lifecycle UI Smoke')) {
        throw new Error('wiki_search_draft_not_preserved');
      }
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
      searchInput = document.getElementById('wikiDocSearch');
      searchInput.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        isComposing: true,
        keyCode: 229
      }));
      await wait(250);
      const searchOpenedDuringComposition = Boolean(findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', targetPath));
      if (searchOpenedDuringComposition) throw new Error('wiki_search_opened_during_composition');

      searchInput.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter'
      }));
      markStep('open_applied_wiki');
      const currentWikiHost = await waitForStableElement(
        'wiki_current_render',
        () => {
          const badge = document.querySelector('[data-wiki-freshness="current"]');
          const host = findByData('[data-wiki-markdown-doc]', 'wikiMarkdownDoc', targetPath);
          return badge && host && String(host.textContent || '').includes(savedMarker) ? host : null;
        }
      );
      const searchEvidence = {
        filteredBeforeEnter: Boolean(filteredCatalogRow),
        openedDuringComposition: searchOpenedDuringComposition,
        openedAfterEnter: Boolean(currentWikiHost)
      };
      if (!currentWikiHost) throw new Error('applied_wiki_render_missing');

      const utilityRail = document.getElementById('knowledgeUtilityRail');
      const utilityRailHeight = Math.round(utilityRail?.getBoundingClientRect().height || 0);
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

      document.querySelector('.knowledge-reader-maintenance > summary')?.click();
      const lintButtons = [...document.querySelectorAll('[data-wiki-run-lint]')]
        .filter((button) => String(button.dataset.wikiRunLint || '') === targetPath);
      lintButtons[lintButtons.length - 1]?.click();
      markStep('lint_panel');
      const lintPanel = await waitFor('lint_panel_open', () => document.querySelector('.wiki-lint-panel[open]'));
      if (!document.querySelector('.knowledge-reader-maintenance[open]')) throw new Error('lint_result_hidden_in_maintenance');
      const lintSummary = String(lintPanel.querySelector('summary')?.textContent || '').trim();
      const readerContextTabCount = document.querySelectorAll('[data-knowledge-context-tab]').length;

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
        document.getElementById('wikiDetailTitle')?.offsetParent &&
        newWikiForm.bodyInput.offsetParent &&
        newWikiForm.saveButton.offsetParent
      );
      document.querySelector('[data-wiki-editor-properties-toggle]')?.click();
      await waitFor('new_wiki_properties_visible', () => document.getElementById('wikiDetailPath')?.offsetParent && document.getElementById('wikiDetailManagementMode')?.offsetParent);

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
        sourceEditedInExplicitForm: true,
        optimisticPayloadGuarded: staleSaveError.includes('raw_source_conflict'),
        reviewEvidence,
        searchEvidence,
        appliedTitle: String(appliedDoc?.title || ''),
        appliedFreshness: String(appliedDoc?.freshness_status || appliedDoc?.freshnessStatus || ''),
        appliedBodyHasSourceEdit: String(appliedDoc?.body_markdown || '').includes(savedMarker),
        appliedBodyHasReviewedMarker: String(appliedDoc?.body_markdown || '').includes(reviewedMarker),
        utilityRailHeight,
        humanEditNoticeVisible,
        directEditRevision: Number(directlyEditedDoc?.revision || 0),
        directEditPersisted: String(directlyEditedDoc?.body_markdown || '').includes(directEditMarker),
        scrollTailMarker,
        revisionUiAbsent,
        lintPanelOpen: Boolean(lintPanel.open),
        readerContextTabCount,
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
    assertUsableReviewLayout(desktopLayout, {width:1440,height:1080});
    const coverageScreenshot: any = await client.send('Page.captureScreenshot', {format:'png',fromSurface:true});
    const coverageBytes = Buffer.from(String(coverageScreenshot?.data || ''), 'base64');
    assert(coverageBytes.length > 1000, 'review screenshot should contain pixels');
    const outputDir = process.env.KNOWLEDGE_KB_QA_DIR || path.join(rootDir, 'output');
    fs.mkdirSync(outputDir, {recursive:true});
    coverageScreenshotPath = path.join(outputDir, 'wiki-composition-ui-smoke.png');
    fs.writeFileSync(coverageScreenshotPath, coverageBytes);
    await client.send('Emulation.setDeviceMetricsOverride', {width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await sleep(200);
    const compactDesktopLayout = await client.evaluate(buildReviewLayoutExpression('1280x800'));
    assertUsableReviewLayout(compactDesktopLayout, {width:1280,height:800});
    reviewLayouts = {desktop:desktopLayout,compactDesktop:compactDesktopLayout};
    await client.send('Emulation.setDeviceMetricsOverride', {width:1440,height:1080,deviceScaleFactor:1,mobile:false});
    await sleep(100);
    await client.evaluate('window.__kbCoverageContinue = true');
    result = await evaluationPromise;
    if (evaluationError) throw evaluationError;
    assert(result?.ok === true, `expected lifecycle result: ${JSON.stringify(result)}`);
    assert(String(result.page?.url || '').includes('index.html'), `unexpected Electron page URL: ${result.page?.url}`);
    assert(String(result.page?.title || '').trim().length > 0, 'Electron page title should be present');
    assert(String(result.addDataSource?.path || '').startsWith('raw/') && result.addDataSource?.title === 'Data Add Paste Source' && result.addDataSource?.headingFocused === true,
      `paste Source-only intake should reopen the created raw Source: ${JSON.stringify(result.addDataSource)}`);
    assert(Object.values(result.addDataFocusEvidence || {}).filter(Boolean).length === 6,
      `data-add rerenders must preserve a logical focus target across controls and Back transitions: ${JSON.stringify(result.addDataFocusEvidence)}`);
    assert(result.savedRevision === result.beforeRevision + 1, `Source save should create exactly one revision: ${JSON.stringify(result)}`);
    assert(result.optimisticPayloadGuarded === true, 'stale Source revision/hash payload should be rejected');
    const review = result.reviewEvidence;
    assert(review?.itemCount === 1 && review?.compositionVersion, 'current composition should create one authored Wiki draft');
    assert(review.settingsVisible && review.progressVisible, 'Source generation should expose settings and progress');
    assert(review.previewHeadingCount >= 1 && review.previewListCount >= 1 && review.previewTableCount >= 1,
      'review should render Markdown headings, lists, and tables');
    assert(review.previewScriptCount === 0 && !review.previewScriptExecuted, 'review must sanitize scripts without executing them');
    assert(review.sourceEditVisible && review.sourceLiteralVisible && review.generatedLiteralVisible,
      'Source comparison and generated body should retain saved edits and exact literals');
    assert(review.applyBlockedBeforeReview && review.applyBlockedAfterEdit && review.applyEnabledAfterConfirmation,
      'saving requires confirmation of the authored and edited body');
    assert(review.editedFieldsPersisted, 'title, summary, tags, and Markdown edits must persist across rerender');
    assert(!review.targetWikiExistsBeforeApply && review.wikiMutationBeforeApplyUnchanged &&
      !review.targetWikiExistsAfterReviewEditBeforeApply && review.wikiMutationAfterReviewEditBeforeApplyUnchanged,
      'review must not mutate Wiki documents before apply');
    assert(review.sourceUnchanged && review.savedWikiHeadingFocused, 'saving must preserve Source and open the Wiki reader with heading focus');
    assert(materializeServer.smokeFixture.errors.length === 0, JSON.stringify(materializeServer.smokeFixture.errors));
    for (const phase of ['plan','outline','write','review','metadata']) {
      assert(materializeServer.smokeFixture.composition.phases[phase] > 0, 'missing composition phase: ' + phase);
    }
    assert(result.searchEvidence?.filteredBeforeEnter === true,
      `Wiki search submission should filter the catalog: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.openedDuringComposition === false,
      `Wiki search must ignore IME composition Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.searchEvidence?.openedAfterEnter === true,
      `Wiki search should open the selected result after Enter: ${JSON.stringify(result.searchEvidence)}`);
    assert(result.appliedFreshness === 'current', `applied Wiki should be current: ${JSON.stringify(result)}`);
    assert(result.appliedBodyHasSourceEdit === true, 'applied Wiki should contain the saved Source edit');
    assert(result.appliedBodyHasReviewedMarker === true, 'applied Wiki should contain the edited materialize review marker');
    assert(result.utilityRailHeight >= 160, `Wiki context rail computed height should be at least 160px, got ${result.utilityRailHeight}`);
    assert(result.humanEditNoticeVisible === true, 'direct edit should render the human-edit protection notice');
    assert(result.directEditPersisted === true, 'direct Wiki edit should persist');
    assert(result.directEditRevision >= 2, `direct Wiki edit should increment current-state metadata: ${result.directEditRevision}`);
    assert(result.revisionUiAbsent === true, `revision history UI must be absent: ${JSON.stringify(result)}`);
    assert(result.lintPanelOpen === true && String(result.lintSummary || '').length > 0, `lint UI should open: ${JSON.stringify(result)}`);
    assert(result.readerContextTabCount === 3, 'Wiki reader should expose outline, sources, and related context tabs');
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
        document.querySelector('[data-knowledge-nav="all"]')?.click();
        let search = await waitFor('wiki_search', () => document.getElementById('wikiDocSearch'));
        search.value = 'KB Lifecycle UI';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        await waitFor('responsive_search_fixtures', () => document.querySelectorAll('[data-wiki-search-result]').length >= searchFixtureCount + 1);
        const immediateQuery = searchFixturePrefix + ' 18';
        const immediatePath = 'wiki/fixtures/kb-lifecycle-responsive-18.md';
        search = await waitFor('wiki_search_before_immediate_keyboard', () => document.getElementById('wikiDocSearch'));
        search.value = immediateQuery;
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        await waitFor('immediate_query_results_rendered', () => {
          const rows = [...document.querySelectorAll('[data-wiki-search-result]')];
          return rows.length === 1 && String(rows[0]?.dataset?.wikiSearchResult || '') === immediatePath ? rows[0] : null;
        });
        search = document.getElementById('wikiDocSearch');
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
        await waitFor('immediate_keyboard_active_result', () => document.querySelector('[data-wiki-search-result].active'));
        const immediateRows = [...document.querySelectorAll('[data-wiki-search-result]')];
        const immediateActive = document.querySelector('[data-wiki-search-result].active');
        const searchKeyboardEvidence = {
          query: String(document.getElementById('wikiDocSearch')?.value || ''),
          resultPaths: immediateRows.map((node) => String(node.dataset.wikiSearchResult || '')),
          activePath: String(immediateActive?.dataset?.wikiSearchResult || ''),
          activeDescendant: String(document.getElementById('wikiDocSearch')?.getAttribute('aria-activedescendant') || ''),
          activeId: String(immediateActive?.id || '')
        };
        search = document.getElementById('wikiDocSearch');
        search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
        await waitFor('immediate_keyboard_selected_matching_result', () => (
          document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(immediatePath) + '"]')
        ));
        search = await waitFor('wiki_search_restore_broad_query', () => document.getElementById('wikiDocSearch'));
        search.value = 'KB Lifecycle UI';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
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
        const utility = document.getElementById('knowledgeUtilityRail');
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
          contextTabCount: document.querySelectorAll('[data-knowledge-context-tab]').length,
          searchKeyboardEvidence,
          explorerWidth: Math.round(sidebar.getBoundingClientRect().width),
          keyboardResizeDelta: afterKeyboardWidth - beforeKeyboardWidth,
          commandBarLayout,
          detailWidthRatio: detailRect.width / stageRect.width,
          readerWidth: Math.round(reader.getBoundingClientRect().width),
          utilityWidth: Math.round(utility?.getBoundingClientRect().width || 0),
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
    assert(readerEvidence?.contextTabCount === 3, `reader should expose outline, sources, and related context tabs: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.searchKeyboardEvidence?.query === 'KB Lifecycle UI responsive fixture 18'
      && readerEvidence?.searchKeyboardEvidence?.resultPaths?.length === 1
      && readerEvidence?.searchKeyboardEvidence?.resultPaths?.[0] === 'wiki/fixtures/kb-lifecycle-responsive-18.md'
      && readerEvidence?.searchKeyboardEvidence?.activePath === 'wiki/fixtures/kb-lifecycle-responsive-18.md',
    `newly typed Wiki query must drive immediate keyboard navigation: ${JSON.stringify(readerEvidence?.searchKeyboardEvidence)}`);
    assert(readerEvidence?.searchKeyboardEvidence?.activeDescendant === readerEvidence?.searchKeyboardEvidence?.activeId,
      `immediate Wiki keyboard navigation must expose the matching active descendant: ${JSON.stringify(readerEvidence?.searchKeyboardEvidence)}`);
    assert(Number(readerEvidence?.detailWidthRatio || 0) >= 0.5, `reader should retain at least half of the three-pane Knowledge stage: ${JSON.stringify(readerEvidence)}`);
    assert(Number(readerEvidence?.readerWidth || 0) >= 560 && Number(readerEvidence?.readerWidth || 0) <= 720, `reader should use the compact three-pane reference surface without overflow: ${JSON.stringify(readerEvidence)}`);
    assert(Number(readerEvidence?.utilityWidth || 0) >= 280, `reader should keep the context rail usable: ${JSON.stringify(readerEvidence)}`);
    assert(Number(readerEvidence?.keyboardResizeDelta || 0) === 16, `resizer keyboard step should be 16px: ${JSON.stringify(readerEvidence)}`);
    assert(readerEvidence?.commandBarLayout?.height === 70 && readerEvidence?.commandBarLayout?.minHeight === '70px',
      `Knowledge command bar must retain the 70px reference contract: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.commandBarLayout?.controlCount || 0) === 3 && Number(readerEvidence?.commandBarLayout?.topSpread || 0) <= 12,
      `At 1440px, Knowledge keeps title, search, and actions in one row while compressing metadata: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.commandBarLayout?.horizontalOverflow || 0) <= 1,
      `Knowledge command bar should not overflow horizontally: ${JSON.stringify(readerEvidence?.commandBarLayout)}`);
    assert(Number(readerEvidence?.horizontalOverflow || 0) <= 1 && readerEvidence?.revisionUiAbsent === true,
      `reader should avoid overflow and removed revision UI: ${JSON.stringify(readerEvidence)}`);
    const resizeStateBefore = await client.evaluate(`
      (async () => {
        const targetPath = ${JSON.stringify(result.targetPath)};
        const reader = document.querySelector('.wiki-page-detail-layout');
        reader.scrollTop = Math.min(360, Math.max(0, reader.scrollHeight - reader.clientHeight));
        reader.dispatchEvent(new Event('scroll', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {
          selectedPath: String(document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(targetPath) + '"]')?.dataset?.wikiMarkdownDoc || ''),
          readerScrollTop: Number(reader.scrollTop || 0),
          activeContextTab: String(document.querySelector('[data-knowledge-context-tab][aria-selected="true"]')?.dataset?.knowledgeContextTab || '')
        };
      })()
    `);
    assert(resizeStateBefore.readerScrollTop > 0, `reader must be truly scrollable before resize: ${JSON.stringify(resizeStateBefore)}`);
    assert(resizeStateBefore.activeContextTab === 'sources',
      `reader context selection must be concrete before resize: ${JSON.stringify(resizeStateBefore)}`);
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1024,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await sleep(150);
    const contextOverlayAt1024 = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('[data-knowledge-open-context]')?.click();
        await wait(100);
        const stage = document.querySelector('.knowledge-stage-body');
        const contextButton = document.querySelector('[data-knowledge-open-context]');
        const backdrop = document.querySelector('.knowledge-utility-backdrop');
        const utility = document.getElementById('knowledgeUtilityRail');
        const evidence = {
          drawer: stage?.getAttribute('data-context-drawer'),
          expanded: contextButton?.getAttribute('aria-expanded'),
          backdropDisplay: backdrop ? getComputedStyle(backdrop).display : '',
          utilityWidth: Math.round(utility?.getBoundingClientRect().width || 0)
        };
        backdrop?.click();
        await wait(100);
        return {
          ...evidence,
          closed: stage?.getAttribute('data-context-drawer') === 'closed'
        };
      })()
    `);
    assert(contextOverlayAt1024?.drawer === 'open' && contextOverlayAt1024?.expanded === 'true' &&
      contextOverlayAt1024?.backdropDisplay !== 'none' && contextOverlayAt1024?.utilityWidth >= 280 && contextOverlayAt1024?.closed === true,
      `1024px reader should open and close the context overlay: ${JSON.stringify(contextOverlayAt1024)}`);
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
            activeContextTab: String(document.querySelector('[data-knowledge-context-tab][aria-selected="true"]')?.dataset?.knowledgeContextTab || ''),
            readerScrollTop: Number(readerLayout?.scrollTop || 0),
            contextDrawer: String(stage?.getAttribute('data-context-drawer') || '')
          };
        })()
      `));
    }
    assert(resizeSelectionEvidence.every((entry) => entry?.selectedPath === result.targetPath),
      `selected Wiki document must survive 1440→1024→760→1440 resize: ${JSON.stringify(resizeSelectionEvidence)}`);
    assert(resizeSelectionEvidence.every((entry) => entry?.activeContextTab === resizeStateBefore.activeContextTab),
      `active Wiki context tab must survive resize: ${JSON.stringify(resizeSelectionEvidence)}`);
    assert(resizeSelectionEvidence.filter((entry) => entry?.mobilePane !== 'list')
      .every((entry) => Math.abs(Number(entry?.readerScrollTop || 0) - resizeStateBefore.readerScrollTop) <= 1),
      `reader scroll must survive resize: ${JSON.stringify({ resizeStateBefore, resizeSelectionEvidence })}`);
    readerEvidence.resizeStateBefore = resizeStateBefore;
    readerEvidence.resizeSelectionEvidence = resizeSelectionEvidence;
    const mobileResizeState = resizeSelectionEvidence.find((entry) => entry?.viewport === 760);
    assert(mobileResizeState?.drawer === 'closed' && mobileResizeState?.expanded === 'false' && mobileResizeState?.backdropDisplay === 'none',
      `760px stack mode must clear explorer overlay state: ${JSON.stringify(mobileResizeState)}`);
    const readerScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const readerBytes = Buffer.from(String(readerScreenshot?.data || ''), 'base64');
    assert(readerBytes.length > 1000, 'expanded reader screenshot should contain pixels');
    const readerOutputDir = process.env.KNOWLEDGE_KB_QA_DIR || path.join(rootDir, 'output');
    fs.mkdirSync(readerOutputDir, { recursive: true });
    readerScreenshotPath = path.join(readerOutputDir, 'wiki-reader-expanded.png');
    fs.writeFileSync(readerScreenshotPath, readerBytes);

    const sourceContextEvidence = await client.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        document.querySelector('[data-knowledge-context-tab="sources"]')?.click();
        await wait(120);
        const utility = document.getElementById('knowledgeUtilityRail');
        const activeTab = document.querySelector('[data-knowledge-context-tab="sources"][aria-selected="true"]');
        const source = [...document.querySelectorAll('[data-wiki-open-source]')]
          .find((button) => String(button.dataset.wikiOpenSource || '') === ${JSON.stringify(result.rawPath)});
        return {
          visible: Boolean(utility && getComputedStyle(utility).display !== 'none' && utility.getBoundingClientRect().width > 0),
          sourcePathVisible: Boolean(source),
          activeTab: String(activeTab?.dataset?.knowledgeContextTab || ''),
          focusRestored: document.activeElement === activeTab
        };
      })()
    `);
    assert(sourceContextEvidence?.visible === true && sourceContextEvidence?.sourcePathVisible === true &&
      sourceContextEvidence?.activeTab === 'sources' && sourceContextEvidence?.focusRestored === true,
      `reader context rail should show and focus the changed Source path: ${JSON.stringify(sourceContextEvidence)}`);
    const sourceDrawerScreenshot: any = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const sourceDrawerBytes = Buffer.from(String(sourceDrawerScreenshot?.data || ''), 'base64');
    assert(sourceDrawerBytes.length > 1000, 'Source context screenshot should contain pixels');
    sourceDrawerScreenshotPath = path.join(readerOutputDir, 'wiki-reader-source-context.png');
    fs.writeFileSync(sourceDrawerScreenshotPath, sourceDrawerBytes);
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
      '  let host = await waitForStableElement("markdown_host", () => [...document.querySelectorAll("[data-wiki-markdown-doc]")].find((row) => String(row.dataset.wikiMarkdownDoc || "") === targetPath));',
      '  let markdownDocument = await waitForStableElement("markdown_document", () => host.querySelector(".markdown-document"));',
      '  const stage = document.querySelector(".knowledge-stage-body");',
      '  const sidebar = document.querySelector(".knowledge-sidebar");',
      '  const detail = document.querySelector(".knowledge-detail");',
      '  const listControl = document.querySelector("[data-knowledge-open-document-list]");',
      '  const contextControl = document.querySelector("[data-knowledge-open-context]");',
      '  contextControl.click();',
      '  await waitFor("mobile_context_open", () => stage?.dataset?.contextDrawer === "open");',
      '  const contextRail = document.getElementById("knowledgeUtilityRail");',
      '  const contextSnapshot = {',
      '    drawer: String(stage?.dataset?.contextDrawer || ""),',
      '    expanded: String(document.querySelector("[data-knowledge-open-context]")?.getAttribute("aria-expanded") || ""),',
      '    width: Math.round(contextRail?.getBoundingClientRect().width || 0)',
      '  };',
      '  document.querySelector("[data-knowledge-close-context]")?.click();',
      '  await waitFor("mobile_context_closed", () => stage?.dataset?.contextDrawer === "closed");',
      '  contextSnapshot.closed = true;',
      '  host = await waitForStableElement("markdown_host_after_context", () => [...document.querySelectorAll("[data-wiki-markdown-doc]")].find((row) => String(row.dataset.wikiMarkdownDoc || "") === targetPath));',
      '  markdownDocument = await waitForStableElement("markdown_document_after_context", () => host.querySelector(".markdown-document"));',
      '  const section = document.querySelector(".wiki-page-markdown-section");',
      '  const detailLayout = document.querySelector(".wiki-page-detail-layout");',
      '  const detailSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    sidebarDisplay: sidebar ? getComputedStyle(sidebar).display : "",',
      '    sidebarWidth: Math.round(sidebar?.getBoundingClientRect().width || 0),',
      '    detailDisplay: detail ? getComputedStyle(detail).display : "",',
      '    listControlDisplay: listControl ? getComputedStyle(listControl).display : "",',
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
      '  await waitFor("navigation_list_pane", () => stage?.dataset?.mobilePane === "list");',
      '  const listSnapshot = {',
      '    pane: String(stage?.dataset?.mobilePane || ""),',
      '    expanded: String(document.querySelector("[data-knowledge-open-document-list]")?.getAttribute("aria-expanded") || ""),',
      '    sidebarDisplay: getComputedStyle(sidebar).display,',
      '    sidebarWidth: Math.round(sidebar.getBoundingClientRect().width || 0),',
      '    detailDisplay: getComputedStyle(detail).display',
      '  };',
      '  document.querySelector("[data-knowledge-open-document-list]")?.click();',
      '  await waitFor("navigation_detail_pane", () => stage?.dataset?.mobilePane === "detail");',
      '  listSnapshot.returnedToDetail = true;',
      '  return { viewport: { width: innerWidth, height: innerHeight }, detail: detailSnapshot, context: contextSnapshot, list: listSnapshot };',
      '})()'
    ].join('\n');
    portraitLayout = await client.evaluate(portraitExpression);
    assert(portraitLayout?.viewport?.width === 760 && portraitLayout?.viewport?.height === 900,
      'mobile viewport should be 760x900: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.pane === 'detail' && portraitLayout?.detail?.detailDisplay !== 'none',
      'mobile Wiki reader should show one detail pane: ' + JSON.stringify(portraitLayout));
    assert(portraitLayout?.detail?.listControlDisplay !== 'none', 'mobile Wiki reader should expose the document-list control');
    assert(portraitLayout?.context?.drawer === 'open' && portraitLayout?.context?.expanded === 'true' && portraitLayout?.context?.closed === true &&
      Number(portraitLayout?.context?.width || 0) >= Number(portraitLayout?.viewport?.width || 0) - 1,
      `mobile context rail must span the stage and close cleanly: ${JSON.stringify(portraitLayout)}`);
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
    assert(portraitLayout?.list?.pane === 'list' && portraitLayout?.list?.expanded === 'true' && portraitLayout?.list?.returnedToDetail === true &&
      portraitLayout?.list?.sidebarDisplay !== 'none' && portraitLayout?.list?.detailDisplay === 'none' && Number(portraitLayout?.list?.sidebarWidth || 0) >= 600,
      'mobile document-list control should open a usable full-width navigation pane and return to detail: ' + JSON.stringify(portraitLayout));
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
    if (client) {
      const outputDir = process.env.KNOWLEDGE_KB_QA_DIR || path.join(rootDir, 'output');
      fs.mkdirSync(outputDir, {recursive:true});
      const diagnostic = await client.evaluate(`({step:window.__kbLifecycleSmokeStep, text:document.querySelector('dialog[open]')?.innerText || document.body.innerText})`).catch(() => null);
      fs.writeFileSync(path.join(outputDir, 'kb-lifecycle-failure.json'), JSON.stringify(diagnostic, null, 2));
      const screenshot: any = await client.send('Page.captureScreenshot', {format:'png',fromSurface:true}).catch(() => null);
      if (screenshot?.data) fs.writeFileSync(path.join(outputDir, 'kb-lifecycle-failure.png'), Buffer.from(screenshot.data, 'base64'));
    }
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
