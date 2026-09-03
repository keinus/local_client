/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');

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
      const adminRoot = document.querySelector('#view-admin');
      const navigation = {
        pageCount: document.querySelectorAll('[data-admin-page]').length,
        panelCount: document.querySelectorAll('[data-admin-page-panel]').length,
        allPagesPresent: pageKeys.every((key) => Boolean(
          document.querySelector('[data-admin-page="' + key + '"]')
          && document.querySelector('[data-admin-page-panel="' + key + '"]')
        )),
        oldTabsAbsent: !adminRoot.querySelector('[data-admin-section]') && !adminRoot.querySelector('[role="tablist"]')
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

function buildLayoutExpression(pageKey = 'ai-connection') {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector('[data-admin-page="${pageKey}"]')?.click();
      await wait(40);
      const view = document.getElementById('view-admin');
      const deck = document.querySelector('.admin-deck-layout');
      const pageLayout = document.querySelector('[data-admin-page-panel="${pageKey}"] .admin-page-layout');
      const pageMain = pageLayout?.querySelector('.admin-page-main');
      const rail = pageLayout?.querySelector('.admin-status-rail');
      const navigation = document.getElementById('adminNavigation');
      const navigationToggle = document.getElementById('adminNavigationToggle');
      const search = document.getElementById('adminSettingsSearch');
      const save = document.getElementById('saveConfigBtn');
      if (!view || !deck || !pageLayout || !pageMain || !navigation || !search || !save) {
        throw new Error('layout_target_missing');
      }

      search.focus();
      const searchStyle = getComputedStyle(search);
      const deckStyle = getComputedStyle(deck);
      const pageStyle = getComputedStyle(pageLayout);
      const navigationStyle = getComputedStyle(navigation);
      const toggleStyle = getComputedStyle(navigationToggle);
      const mainRect = pageMain.getBoundingClientRect();
      const layoutRect = pageLayout.getBoundingClientRect();
      const navigationClosedRect = navigation.getBoundingClientRect();
      const drawerExpected = window.innerWidth <= 900;
      let drawerOpened = false;
      if (drawerExpected) {
        navigationToggle.click();
        await wait(220);
        drawerOpened = navigation.getBoundingClientRect().left >= -1
          && document.getElementById('view-admin')?.classList.contains('admin-navigation-open');
        document.querySelector('[data-admin-navigation-close]')?.click();
        await wait(220);
      }

      return {
        page: '${pageKey}',
        width: window.innerWidth,
        height: window.innerHeight,
        documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        viewFits: view.scrollWidth <= view.clientWidth + 1,
        deckFits: deck.scrollWidth <= deck.clientWidth + 1,
        deckColumns: deckStyle.gridTemplateColumns,
        pageColumns: pageStyle.gridTemplateColumns,
        fullWidth: Math.abs(mainRect.width - layoutRect.width) <= 1,
        duplicateRailAbsent: '${pageKey}' === 'mcp' || !rail,
        settingControlHeights: Array.from(pageMain.querySelectorAll('.admin-setting-control input:not([type="checkbox"]):not([type="range"]), .admin-setting-control select'))
          .filter((control) => control.getClientRects().length > 0)
          .map((control) => Math.round(control.getBoundingClientRect().height)),
        saveHeight: Math.round(save.getBoundingClientRect().height),
        searchHeight: Math.round(search.getBoundingClientRect().height),
        focusOutlineWidth: searchStyle.outlineWidth,
        focusOutlineStyle: searchStyle.outlineStyle,
        navigationPosition: navigationStyle.position,
        navigationClosed: navigationClosedRect.right <= 1 || navigationStyle.transform !== 'none',
        toggleDisplay: toggleStyle.display,
        drawerExpected,
        drawerOpened
      };
    })();
  `;
}

async function captureAdminScreenshots(client, captureDir) {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const allowedRoot = path.resolve(repoRoot, 'output', 'admin-settings-redesign');
  const resolvedDir = path.resolve(repoRoot, captureDir);
  if (resolvedDir !== allowedRoot && !resolvedDir.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new Error(`capture_directory_outside_admin_output:${resolvedDir}`);
  }
  fs.mkdirSync(resolvedDir, { recursive: true });
  const viewports = [
    { width: 1487, height: 1058 },
    { width: 1440, height: 900 },
    { width: 1024, height: 768 }
  ];
  const outputs = [];
  for (const viewport of viewports) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false
    });
    await client.evaluate(`
      (async () => {
        document.querySelector('[data-view="admin"]')?.click();
        document.querySelector('[data-admin-page="ai-connection"]')?.click();
        await new Promise((resolve) => setTimeout(resolve, 120));
      })();
    `);
    const screenshot = await client.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false
    });
    const fileName = `admin-${viewport.width}x${viewport.height}.png`;
    const filePath = path.join(resolvedDir, fileName);
    fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
    const size = fs.statSync(filePath).size;
    assert(size > 0, `empty Admin capture: ${fileName}`);
    outputs.push({ fileName, filePath, size });
  }
  return outputs;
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
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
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

    const viewportCases = [
      { width: 1487, height: 1058 },
      { width: 1440, height: 900 },
      { width: 1180, height: 800 },
      { width: 1024, height: 768 },
      { width: 900, height: 768 },
      { width: 760, height: 900 },
      { width: 390, height: 844 }
    ];
    const layouts = [];
    for (const viewport of viewportCases) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false
      });
      for (const pageKey of ['ai-connection', 'retrieval', 'agent-runtime', 'skills', 'mcp', 'operations', 'records']) {
        const layout = await client.evaluate(buildLayoutExpression(pageKey));
        layouts.push(layout);
        assert(layout.width === viewport.width && layout.height === viewport.height, `viewport override changed: ${viewport.width}`);
        assert(layout.documentFits && layout.viewFits && layout.deckFits, `Admin clipped horizontally at ${viewport.width}x${viewport.height}`);
        assert(layout.saveHeight >= 34 && layout.saveHeight <= 36, `Admin save control height changed at ${viewport.width}`);
        assert(layout.searchHeight >= 34 && layout.searchHeight <= 36, `Admin search control height changed at ${viewport.width}`);
        assert(layout.focusOutlineWidth === '2px' && layout.focusOutlineStyle === 'solid', `Admin focus ring missing at ${viewport.width}`);
        assert(layout.fullWidth && layout.duplicateRailAbsent, `${pageKey} should use the full content width without a duplicate status rail`);
        assert(layout.settingControlHeights.every((height) => height === 36), `${pageKey} setting controls should match the MCP control height`);
        if (viewport.width > 1180) {
          assert(layout.deckColumns.split(' ').length >= 2, `Admin desktop navigation column missing at ${viewport.width}`);
        }
        if (viewport.width > 900) {
          assert(layout.navigationPosition !== 'absolute', `Admin navigation should stay inline at ${viewport.width}`);
          assert(layout.toggleDisplay === 'none', `Admin drawer toggle should stay hidden at ${viewport.width}`);
        } else {
          assert(layout.navigationPosition === 'absolute', 'Admin navigation should become a drawer at 900px');
          assert(layout.toggleDisplay !== 'none' && layout.navigationClosed && layout.drawerOpened, 'Admin navigation drawer behavior changed');
        }
      }
    }

    const captures = process.env.ADMIN_UI_CAPTURE_DIR
      ? await captureAdminScreenshots(client, process.env.ADMIN_UI_CAPTURE_DIR)
      : [];

    console.log(JSON.stringify({ ...result, layouts, ...(captures.length ? { captures } : {}) }));
  } finally {
    await client.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => undefined);
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
