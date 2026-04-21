/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

function buildDesktopExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 120000, stepMs = 200) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function click(selector) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.click();
        return el;
      }

      function inputValue(selector, value) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing_element:' + selector);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el;
      }

      function addChip(hiddenId, value) {
        const editor = document.querySelector('[data-chip-editor-for="' + hiddenId + '"]');
        if (!editor) throw new Error('missing_chip_editor:' + hiddenId);
        editor.value = value;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      }

      click('[data-view="knowledge"]');
      await waitFor('knowledge_opened', () => document.querySelector('[data-knowledge-open-modal="docs"]'));

      const suffix = String(Date.now());
      const docTitle = 'UI KB Smoke Doc ' + suffix;
      const codePath = 'src/ui-kb-smoke-' + suffix + '.js';

      click('[data-knowledge-open-modal="docs"]');
      await waitFor('doc_modal_open', () => document.getElementById('docCreateTitle'));
      inputValue('#docCreateTitle', docTitle);
      addChip('docCreateTags', 'ui');
      addChip('docCreateTags', 'smoke');
      inputValue('#docCreateText', '# Heading\\n\\nThis is a UI smoke test document.');
      click('[data-doc-create="text"]');

      await waitFor('doc_record_rendered', async () => {
        const nodes = [...document.querySelectorAll('[data-doc-source-uri]')];
        return nodes.find((node) => String(node.textContent || '').includes(docTitle)) || null;
      });
      const docButton = [...document.querySelectorAll('[data-doc-source-uri]')].find((node) => String(node.textContent || '').includes(docTitle));
      if (!docButton) throw new Error('doc_button_missing');
      docButton.click();
      await waitFor('doc_detail_open', () => document.getElementById('docDetailTitle')?.value === docTitle);

      const docs = await window.appApi.listDocSources({ kbId: 'default' });
      const docRow = (Array.isArray(docs) ? docs : []).find((row) => String(row?.title || '') === docTitle);
      if (!docRow) throw new Error('doc_row_missing');

      const docChecks = {
        hiddenTagInput: document.getElementById('docDetailTags')?.type || '',
        tagChipCount: document.querySelectorAll('[data-chip-remove="docDetailTags"]').length,
        stickyActions: Boolean(document.querySelector('.knowledge-detail-card .knowledge-sticky-actions')),
        advancedDetails: Boolean(document.querySelector('.knowledge-detail-card .knowledge-advanced-details-panel')),
        analysisBeforeEditor: (() => {
          const analysis = document.querySelector('.knowledge-detail-card .knowledge-analysis-highlight');
          const editor = document.getElementById('docDetailContent');
          if (!analysis || !editor) return false;
          return Boolean(analysis.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING);
        })()
      };

      click('[data-knowledge-tab="code"]');
      await waitFor('code_tab_open', () => document.querySelector('[data-knowledge-open-modal="code"]'));
      click('[data-knowledge-open-modal="code"]');
      await waitFor('code_modal_open', () => document.getElementById('codeCreatePath'));
      inputValue('#codeCreatePath', codePath);
      const languageSelect = document.getElementById('codeCreateLanguage');
      if (!languageSelect) throw new Error('missing_codeCreateLanguage');
      languageSelect.value = 'javascript';
      languageSelect.dispatchEvent(new Event('input', { bubbles: true }));
      languageSelect.dispatchEvent(new Event('change', { bubbles: true }));
      addChip('codeCreateSymbols', 'ui');
      addChip('codeCreateSymbols', 'smoke');
      inputValue('#codeCreateSnippet', 'export const uiKbSmoke = true;');
      click('[data-code-create="manual"]');

      await waitFor('code_record_rendered', async () => {
        const nodes = [...document.querySelectorAll('[data-code-library-key]')];
        return nodes.find((node) => String(node.textContent || '').includes(codePath)) || null;
      }, 60000, 200);
      const codeButton = [...document.querySelectorAll('[data-code-library-key]')].find((node) => String(node.textContent || '').includes(codePath));
      if (!codeButton) throw new Error('code_button_missing');
      codeButton.click();
      await waitFor('code_detail_open', () => document.getElementById('codeDetailPath')?.value === codePath);

      const codeEntries = await window.appApi.listManualCodeEntries({ codeKbId: 'default' });
      const codeRow = (Array.isArray(codeEntries) ? codeEntries : []).find((row) => String(row?.path || '') === codePath);
      if (!codeRow) throw new Error('code_row_missing');

      const codeChecks = {
        languageTag: document.getElementById('codeDetailLanguage')?.tagName || '',
        hiddenSymbolInput: document.getElementById('codeDetailSymbols')?.type || '',
        symbolChipCount: document.querySelectorAll('[data-chip-remove="codeDetailSymbols"]').length,
        stickyActions: Boolean(document.querySelector('.knowledge-detail-card .knowledge-sticky-actions'))
      };

      return {
        ok: true,
        docTitle,
        docSourceUri: String(docRow.source_uri || ''),
        codeEntryId: String(codeRow.entry_id || ''),
        codePath,
        docChecks,
        codeChecks
      };
    })();
  `;
}

function buildMobileExpression(docTitle) {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 150) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function clickElement(node) {
        if (!node) throw new Error('missing_click_target');
        node.click();
      }

      clickElement(document.querySelector('[data-view="knowledge"]'));
      clickElement(document.querySelector('[data-knowledge-tab="docs"]'));
      await waitFor('docs_tab_open', () => document.querySelector('[data-doc-source-uri]'));

      const docButton = [...document.querySelectorAll('[data-doc-source-uri]')].find((node) => String(node.textContent || '').includes(${JSON.stringify(docTitle)}));
      if (!docButton) throw new Error('mobile_doc_button_missing');
      clickElement(docButton);
      await waitFor('mobile_detail', () => document.querySelector('.knowledge-stage-body')?.dataset?.mobilePane === 'detail');

      const backButton = document.querySelector('[data-knowledge-mobile-back]');
      if (!backButton) throw new Error('mobile_back_missing');
      clickElement(backButton);
      await waitFor('mobile_list', () => document.querySelector('.knowledge-stage-body')?.dataset?.mobilePane === 'list');

      return {
        ok: true,
        detailPane: 'detail',
        listPane: document.querySelector('.knowledge-stage-body')?.dataset?.mobilePane || ''
      };
    })();
  `;
}

function buildCleanupExpression(docSourceUri, codeEntryId) {
  return `
    (async () => {
      try {
        if (${JSON.stringify(docSourceUri)}) {
          await window.appApi.deleteDocSource({ kbId: 'default', sourceUri: ${JSON.stringify(docSourceUri)} });
        }
      } catch {}
      try {
        if (${JSON.stringify(codeEntryId)}) {
          await window.appApi.deleteManualCodeEntry({ codeKbId: 'default', entryId: ${JSON.stringify(codeEntryId)} });
        }
      } catch {}
      return { ok: true };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();

  let desktop = null;
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    desktop = await client.evaluate(buildDesktopExpression());
    assert(desktop && desktop.ok === true, 'expected desktop smoke result');
    assert(desktop.docChecks.hiddenTagInput === 'hidden', 'doc tags should use hidden source input');
    assert(desktop.docChecks.tagChipCount >= 2, 'doc tags should render chips');
    assert(desktop.docChecks.stickyActions === true, 'doc detail should show sticky actions');
    assert(desktop.docChecks.advancedDetails === true, 'doc detail should have advanced details');
    assert(desktop.docChecks.analysisBeforeEditor === true, 'analysis block should appear before editor');
    assert(desktop.codeChecks.languageTag === 'SELECT', 'code language should render as select');
    assert(desktop.codeChecks.hiddenSymbolInput === 'hidden', 'code symbols should use hidden source input');
    assert(desktop.codeChecks.symbolChipCount >= 2, 'code symbols should render chips');
    assert(desktop.codeChecks.stickyActions === true, 'code detail should show sticky actions');

    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    const mobile = await client.evaluate(buildMobileExpression(desktop.docTitle));
    assert(mobile && mobile.ok === true, 'expected mobile smoke result');
    assert(mobile.detailPane === 'detail', 'mobile detail pane should open');
    assert(mobile.listPane === 'list', 'mobile back should return to list pane');
    await client.send('Emulation.clearDeviceMetricsOverride');

    console.log(JSON.stringify({
      ok: true,
      docTitle: desktop.docTitle,
      codePath: desktop.codePath,
      docChecks: desktop.docChecks,
      codeChecks: desktop.codeChecks,
      mobile
    }));
  } finally {
    if (desktop?.docSourceUri || desktop?.codeEntryId) {
      try {
        await client.evaluate(buildCleanupExpression(desktop.docSourceUri, desktop.codeEntryId));
      } catch {
        // Best-effort cleanup only.
      }
    }
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
