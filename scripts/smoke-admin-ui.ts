/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

function buildExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 120) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function click(selector) {
        const element = document.querySelector(selector);
        if (!element) throw new Error('missing_element:' + selector);
        element.click();
        return element;
      }

      function inputValue(selector, value) {
        const element = document.querySelector(selector);
        if (!element) throw new Error('missing_element:' + selector);
        element.value = value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        return element;
      }

      function dirtyCount() {
        return document.querySelectorAll('[data-admin-dirty="true"]').length;
      }

      await waitFor('admin_menu_button', () => document.querySelector('[data-view="admin"]'));
      click('[data-view="admin"]');
      await waitFor('admin_shell', () => document.querySelector('.admin-control-deck'));
      await waitFor('admin_config_loaded', () => document.getElementById('adminBaseUrl'));
      await waitFor('admin_clean', () => dirtyCount() === 0 && document.getElementById('saveConfigBtn')?.disabled === true);

      const pageKeys = [
        'ai-connection', 'retrieval', 'agent-runtime', 'skills',
        'mcp', 'operations', 'records'
      ];
      const navigation = {
        pageCount: document.querySelectorAll('[data-admin-page]').length,
        panelCount: document.querySelectorAll('[data-admin-page-panel]').length,
        allPagesPresent: pageKeys.every((key) => Boolean(
          document.querySelector('[data-admin-page="' + key + '"]')
          && document.querySelector('[data-admin-page-panel="' + key + '"]')
        )),
        oldTabsAbsent: !document.querySelector('[data-admin-section]') && !document.querySelector('[role="tablist"]')
      };

      const originalConfig = await window.appApi.getRuntimeConfig();
      const originalBaseUrl = String(originalConfig?.saved?.upstream?.baseUrl || document.getElementById('adminBaseUrl')?.value || '');
      const originalLogRotateMaxFiles = Number(originalConfig?.saved?.logging?.rotateMaxFiles || 5);
      const originalMcpJson = document.getElementById('adminAgenticMcpJson')?.value || '{}';
      const baseDraft = originalBaseUrl
        ? (originalBaseUrl.endsWith('/') ? originalBaseUrl.slice(0, -1) : originalBaseUrl + '/')
        : 'http://127.0.0.1:8080';

      inputValue('#adminBaseUrl', baseDraft);
      await waitFor('base_dirty', () => document.querySelector('[data-admin-setting-id="adminBaseUrl"]')?.dataset.adminDirty === 'true');
      const dirtyAfterBase = {
        countText: document.getElementById('adminDirtyCount')?.textContent?.trim() || '',
        label: document.querySelector('[data-admin-setting-id="adminBaseUrl"] .admin-setting-dirty-label')?.textContent?.trim() || '',
        saveEnabled: document.getElementById('saveConfigBtn')?.disabled === false,
        saveLabel: document.getElementById('saveConfigBtn')?.textContent?.trim() || ''
      };

      click('[data-admin-page="retrieval"]');
      await waitFor('retrieval_page', () => document.querySelector('[data-admin-page-panel="retrieval"]')?.hidden === false);
      click('[data-admin-page="ai-connection"]');
      await waitFor('connection_page', () => document.querySelector('[data-admin-page-panel="ai-connection"]')?.hidden === false);
      const draftSurvivedNavigation = document.getElementById('adminBaseUrl')?.value === baseDraft;

      const modifiedOnly = document.getElementById('adminModifiedOnly');
      modifiedOnly.checked = true;
      modifiedOnly.dispatchEvent(new Event('change', { bubbles: true }));
      const modifiedOnlyVisibleIds = Array.from(document.querySelectorAll('[data-admin-setting-id]'))
        .filter((row) => row.hidden !== true)
        .map((row) => row.dataset.adminSettingId);
      modifiedOnly.checked = false;
      modifiedOnly.dispatchEvent(new Event('change', { bubbles: true }));

      inputValue('#adminSettingsSearch', 'timeout');
      await waitFor('timeout_results', () => document.querySelectorAll('[data-admin-search-result]').length >= 2);
      const timeoutSearch = {
        connection: Boolean(document.querySelector('[data-admin-search-result="adminUpstreamTimeoutMs"]')),
        retrieval: Boolean(document.querySelector('[data-admin-search-result="adminWikiEmbeddingTimeoutMs"]'))
      };
      click('[data-admin-search-result="adminWikiEmbeddingTimeoutMs"]');
      await waitFor('search_target_page', () => document.querySelector('[data-admin-page="retrieval"]')?.getAttribute('aria-current') === 'page');
      await waitFor('search_target_highlight', () => document.querySelector('[data-admin-setting-id="adminWikiEmbeddingTimeoutMs"]')?.classList.contains('admin-setting-highlight'));
      const searchSelection = {
        page: document.querySelector('[data-admin-page="retrieval"]')?.getAttribute('aria-current') || '',
        highlighted: document.querySelector('[data-admin-setting-id="adminWikiEmbeddingTimeoutMs"]')?.classList.contains('admin-setting-highlight') === true,
        disclosureOpen: document.getElementById('adminWikiEmbeddingTimeoutMs')?.closest('details')?.open === true,
        resultsClosed: document.getElementById('adminSettingsSearchResults')?.hidden === true
      };

      click('[data-admin-page="ai-connection"]');
      const dirtyBeforeToken = dirtyCount();
      inputValue('#upstreamToken', 'token-must-not-be-tracked');
      const tokenBoundary = {
        dirtyBefore: dirtyBeforeToken,
        dirtyAfter: dirtyCount()
      };
      inputValue('#upstreamToken', '');

      click('[data-admin-page="retrieval"]');
      inputValue('#adminWikiEmbeddingTimeoutMs', '0');
      await waitFor('invalid_timeout', () => document.querySelector('[data-admin-field-error-for="adminWikiEmbeddingTimeoutMs"]'));
      const validation = {
        saveDisabled: document.getElementById('saveConfigBtn')?.disabled === true,
        errorText: document.querySelector('[data-admin-field-error-for="adminWikiEmbeddingTimeoutMs"]')?.textContent?.trim() || ''
      };
      click('#resetConfigDraftBtn');
      await waitFor('draft_reset', () => dirtyCount() === 0 && document.getElementById('adminBaseUrl')?.value === originalBaseUrl);

      click('[data-admin-page="records"]');
      const savedLogRotateMaxFiles = originalLogRotateMaxFiles === 9 ? 8 : originalLogRotateMaxFiles + 1;
      inputValue('#adminLogRotateMaxFiles', String(savedLogRotateMaxFiles));
      click('#saveConfigBtn');
      await waitFor('config_saved', () => dirtyCount() === 0 && document.getElementById('adminNotice')?.textContent?.includes('설정을 저장했습니다.'));
      const savedConfig = await window.appApi.getRuntimeConfig();
      const saveOutcome = {
        persisted: Number(savedConfig?.saved?.logging?.rotateMaxFiles || 0) === savedLogRotateMaxFiles,
        clean: dirtyCount() === 0,
        buttonDisabled: document.getElementById('saveConfigBtn')?.disabled === true
      };

      click('[data-admin-page="ai-connection"]');
      inputValue('#adminBaseUrl', baseDraft);
      inputValue('#adminAgenticMcpJson', '{ invalid json');
      click('#saveConfigBtn');
      await waitFor('config_rejected', () => document.getElementById('adminNotice')?.textContent?.includes('설정 저장 실패'));
      const failureOutcome = {
        dirtyRetained: document.querySelector('[data-admin-setting-id="adminBaseUrl"]')?.dataset.adminDirty === 'true',
        valueRetained: document.getElementById('adminBaseUrl')?.value === baseDraft,
        danger: document.getElementById('adminNotice')?.classList.contains('danger') === true
      };
      inputValue('#adminAgenticMcpJson', originalMcpJson);
      click('#resetConfigDraftBtn');

      click('[data-admin-page="records"]');
      inputValue('#adminLogRotateMaxFiles', String(originalLogRotateMaxFiles));
      click('#saveConfigBtn');
      await waitFor('config_restored', () => dirtyCount() === 0 && document.getElementById('adminNotice')?.textContent?.includes('설정을 저장했습니다.'));
      const restoredConfig = await window.appApi.getRuntimeConfig();

      return {
        ok: true,
        navigation,
        dirtyAfterBase,
        draftSurvivedNavigation,
        modifiedOnlyVisibleIds,
        timeoutSearch,
        searchSelection,
        tokenBoundary,
        validation,
        saveOutcome,
        failureOutcome,
        restored: Number(restoredConfig?.saved?.logging?.rotateMaxFiles || 0) === originalLogRotateMaxFiles
      };
    })();
  `;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await waitForDebugger(args.port);
  const page = await pickPageTarget(args.port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    const result = await client.evaluate(buildExpression());

    assert(result?.ok === true, 'expected ok result');
    assert(result.navigation.pageCount === 7 && result.navigation.panelCount === 7, 'Admin should expose seven pages');
    assert(result.navigation.allPagesPresent === true, 'Admin page registry is incomplete');
    assert(result.navigation.oldTabsAbsent === true, 'legacy Admin tabs remained');
    assert(result.dirtyAfterBase.countText === '변경 1', 'dirty count should update after editing Base URL');
    assert(result.dirtyAfterBase.label === '변경됨', 'dirty row should show a visible label');
    assert(result.dirtyAfterBase.saveEnabled === true, 'save should enable for a valid draft');
    assert(result.dirtyAfterBase.saveLabel === '변경사항 1개 저장', 'save label should include the dirty count');
    assert(result.draftSurvivedNavigation === true, 'draft should survive page navigation');
    assert(JSON.stringify(result.modifiedOnlyVisibleIds) === JSON.stringify(['adminBaseUrl']), 'modified-only filter should keep only dirty config rows');
    assert(result.timeoutSearch.connection === true && result.timeoutSearch.retrieval === true, 'timeout search should span connection and retrieval');
    assert(result.searchSelection.page === 'page', 'search selection should change the active page');
    assert(result.searchSelection.highlighted === true, 'search selection should highlight its target');
    assert(result.searchSelection.disclosureOpen === true, 'search selection should open its advanced disclosure');
    assert(result.searchSelection.resultsClosed === true, 'search results should close after selection');
    assert(result.tokenBoundary.dirtyAfter === result.tokenBoundary.dirtyBefore, 'token input must stay outside config dirty tracking');
    assert(result.validation.saveDisabled === true, 'native-invalid setting should disable save');
    assert(result.validation.errorText.length > 0, 'native-invalid setting should show an error');
    assert(result.saveOutcome.persisted === true && result.saveOutcome.clean === true, 'successful save should persist and clear the draft');
    assert(result.saveOutcome.buttonDisabled === true, 'save should disable after committing');
    assert(result.failureOutcome.dirtyRetained === true, 'save rejection should retain dirty state');
    assert(result.failureOutcome.valueRetained === true, 'save rejection should retain the edited value');
    assert(result.failureOutcome.danger === true, 'save rejection should show a danger notice');
    assert(result.restored === true, 'Admin smoke should restore the original logging setting');

    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
