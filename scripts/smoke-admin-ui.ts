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

const adminRoutes = [
  'settings', 'settings/model', 'settings/search', 'settings/agent',
  'tools', 'tools/json', 'operations', 'operations/maintenance', 'operations/logs'
];

function buildExpression() {
  return `
    (async () => {
      const root = document.getElementById('view-admin');
      const el = (selector) => root.querySelector(selector);
      const all = (selector) => Array.from(root.querySelectorAll(selector));
      const visible = (element) => Boolean(element?.getClientRects().length);
      const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
      async function waitFor(label, predicate) {
        const started = Date.now();
        while (Date.now() - started < 20000) {
          const value = await predicate();
          if (value) return value;
          await wait(60);
        }
        throw new Error('admin_timeout:' + label);
      }
      function expect(condition, message) {
        if (!condition) throw new Error(message);
      }
      function click(selector) {
        const button = Array.from(document.querySelectorAll(selector)).find(visible);
        expect(button && !button.disabled, 'unavailable_action:' + selector);
        button.click();
      }
      function inputValue(selector, value) {
        const field = el(selector);
        expect(visible(field), 'hidden_input:' + selector);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
      function onRoute(route) {
        const panels = all('[data-admin-page-panel]');
        return panels.some(panel => panel.dataset.adminPagePanel === route)
          && panels.every(panel => panel.hidden === (panel.dataset.adminPagePanel !== route))
          && el('[data-admin-page="' + route.split('/')[0] + '"]')?.getAttribute('aria-current') === 'page';
      }
      async function go(route) {
        click('[data-admin-page="' + route.split('/')[0] + '"]');
        if (route.includes('/')) click('[data-admin-view="' + route + '"]');
        await waitFor('route:' + route, () => onRoute(route));
      }
      async function search(query) {
        if (!el('#adminSearchDialog').open) click('#adminOpenSearch');
        expect(el('#adminSearchDialog').open && document.activeElement === el('#adminSettingsSearch'), 'search_input_focus');
        inputValue('#adminSettingsSearch', query);
      }
      async function selectResult(id, route) {
        click('[data-admin-search-result="' + id + '"]');
        await waitFor('result_destination:' + id, () => onRoute(route) && !el('#adminSearchDialog').open
          && visible(el('#' + id)) && document.activeElement === el('#' + id));
        expect(el('#' + id).closest('[data-admin-setting-id]').classList.contains('admin-setting-highlight'), 'result_highlight:' + id);
      }
      function countDirtyRows() {
        return all('[data-admin-dirty="true"]').length;
      }
      async function confirmReset() {
        click('#resetConfigDraftBtn');
        const dialog = await waitFor('reset_confirmation', () => document.querySelector('dialog.admin-confirm-dialog[open]'));
        const submit = dialog.querySelector('[value="confirm"]');
        expect(visible(submit), 'missing_reset_confirmation_action');
        submit.click();
        await waitFor('draft_reset', () => !visible(el('#saveConfigBtn')) && countDirtyRows() === 0);
      }

      click('[data-view="admin"]');
      await waitFor('primary_settings_button', () => visible(el('[data-admin-page="settings"]')));
      click('[data-admin-page="settings"]');
      await waitFor('settings_home', () => onRoute('settings') && visible(el('#adminBaseUrl')));
      expect(JSON.stringify(all('[data-admin-page]').map(button => button.dataset.adminPage))
        === JSON.stringify(['settings', 'tools', 'operations']), 'primary_navigation');
      const routes = [...new Set(all('[data-admin-page-panel]').map(panel => panel.dataset.adminPagePanel))].sort();
      expect(JSON.stringify(routes) === JSON.stringify(${JSON.stringify([...adminRoutes].sort())}), 'mounted_routes:' + routes.join(','));
      expect(!el('[data-admin-section]') && !el('#adminNavigationToggle'), 'obsolete_admin_navigation');

      const frequent = ['adminBaseUrl', 'adminModelSelect', 'adminPersonalSystemPrompt', 'adminRagEnabledDefault', 'adminDocTopKDefault', 'adminAgenticExecutionApproval'];
      const homeSettings = all('[data-admin-page-panel="settings"] [data-admin-setting-id]').map(row => row.dataset.adminSettingId);
      expect(JSON.stringify(homeSettings.sort()) === JSON.stringify(frequent.slice().sort()), 'frequent_settings:' + homeSettings.join(','));
      expect(frequent.every(id => visible(el('#' + id))) && visible(el('#openAdminTokenDialog')), 'frequent_controls');
      const original = await window.appApi.getRuntimeConfig();
      const originalBaseUrl = String(original.saved.upstream.baseUrl || '');
      await waitFor('config_loaded', () => el('#adminBaseUrl').value === originalBaseUrl && el('#saveConfigBtn').disabled);
      expect(!visible(el('#saveConfigBtn')), 'clean_draft_bar_should_be_hidden');
      const originalFiles = Number(original.saved.logging.rotateMaxFiles);
      const alternateFiles = originalFiles === 2 ? 3 : 2;
      const baseDraft = originalBaseUrl.endsWith('/') ? originalBaseUrl.slice(0, -1) : (originalBaseUrl || 'http://127.0.0.1:8080') + '/';

      inputValue('#adminBaseUrl', baseDraft);
      const dirtyRow = el('[data-admin-setting-id="adminBaseUrl"]');
      expect(dirtyRow.dataset.adminDirty === 'true'
        && getComputedStyle(dirtyRow.querySelector('.admin-setting-label'), '::after').content.includes('변경됨'), 'dirty_row_label');
      expect(visible(el('#saveConfigBtn')) && !el('#saveConfigBtn').disabled && /1/.test(el('#adminDirtyCount').textContent), 'one_valid_draft');
      await go('tools');
      await go('settings');
      expect(el('#adminBaseUrl').value === baseDraft, 'draft_survives_navigation');
      click('#adminDirtyCount');
      const review = el('#adminReviewDialog');
      expect(review.open && review.querySelector('del')?.textContent === (originalBaseUrl || '자동')
        && review.querySelector('ins')?.textContent === baseDraft, 'before_after_review');
      click('[data-admin-change-id="adminBaseUrl"]');
      await waitFor('review_navigation', () => !review.open && onRoute('settings') && document.activeElement === el('#adminBaseUrl'));

      click('#openAdminTokenDialog');
      expect(el('#adminTokenDialog').open && el('#upstreamToken').type === 'password', 'private_token_entry');
      inputValue('#upstreamToken', 'token-must-not-be-tracked');
      expect(countDirtyRows() === 1 && /1/.test(el('#adminDirtyCount').textContent), 'token_entered_config_draft');
      inputValue('#upstreamToken', '');
      click('#closeAdminTokenDialog');

      await search('');
      const filter = el('#adminModifiedOnly');
      filter.click();
      const changedIds = all('[data-admin-search-result]').map(hit => hit.dataset.adminSearchResult);
      expect(JSON.stringify(changedIds) === JSON.stringify(['adminBaseUrl']), 'modified_search:' + changedIds.join(','));
      expect(frequent.every(id => !el('#' + id).closest('[data-admin-setting-id]').hidden), 'modified_filter_hid_home_rows');
      filter.click();

      const ids = all('[data-admin-setting-id]').map(row => row.dataset.adminSettingId).filter(id => id !== 'adminAgenticMcpJson');
      expect(ids.length === 53 && new Set(ids).size === 53, 'mounted_setting_count:' + ids.length);
      for (const id of ids) {
        inputValue('#adminSettingsSearch', id);
        const hit = el('[data-admin-search-result="' + id + '"]');
        const field = el('#' + id);
        expect(hit && field && field.closest('[data-admin-setting-id]')?.dataset.adminSettingId === id, 'unreachable_setting:' + id);
        expect(hit.dataset.adminSearchPage === field.closest('[data-admin-page-panel]')?.dataset.adminPagePanel, 'wrong_search_destination:' + id);
      }
      inputValue('#adminSettingsSearch', 'timeout');
      expect(el('[data-admin-search-result="adminUpstreamTimeoutMs"]') && el('[data-admin-search-result="adminWikiEmbeddingTimeoutMs"]'), 'cross_page_search');
      await selectResult('adminWikiEmbeddingTimeoutMs', 'settings/search');
      expect(el('#adminWikiEmbeddingTimeoutMs').closest('details')?.open, 'search_did_not_expand_disclosure');
      inputValue('#adminWikiEmbeddingTimeoutMs', '0');
      click('#saveConfigBtn');
      await waitFor('invalid_timeout', () => visible(el('[data-admin-field-error-for="adminWikiEmbeddingTimeoutMs"]'))
        && document.activeElement === el('#adminWikiEmbeddingTimeoutMs'));
      expect((await window.appApi.getRuntimeConfig()).saved.upstream.baseUrl === originalBaseUrl, 'invalid_timeout_persisted_other_draft');
      await confirmReset();
      expect(el('#adminBaseUrl').value === originalBaseUrl, 'reset_lost_baseline');

      await go('operations/logs');
      inputValue('#adminLogRotateMaxFiles', String(alternateFiles));
      try {
        click('#adminDirtyCount');
        click('#adminReviewSave');
        await waitFor('config_saved', async () => !visible(el('#saveConfigBtn')) && !el('#adminReviewDialog').open
          && (await window.appApi.getRuntimeConfig()).saved.logging.rotateMaxFiles === alternateFiles);
        await go('settings');
        inputValue('#adminBaseUrl', baseDraft);
        await go('tools/json');
        inputValue('#adminAgenticMcpJson', '{ invalid json');
        click('#saveConfigBtn');
        await waitFor('json_rejected', () => el('#adminNotice').classList.contains('danger'));
        expect(el('#adminBaseUrl').value === baseDraft && dirtyRow.dataset.adminDirty === 'true', 'invalid_json_lost_other_draft');
        expect((await window.appApi.getRuntimeConfig()).saved.upstream.baseUrl === originalBaseUrl, 'invalid_json_persisted_other_draft');
        await confirmReset();
        await go('operations/logs');
        inputValue('#adminLogRotateMaxFiles', String(originalFiles));
        click('#saveConfigBtn');
        await waitFor('original_restored', async () => !visible(el('#saveConfigBtn')) && (await window.appApi.getRuntimeConfig()).saved.logging.rotateMaxFiles === originalFiles);
      } finally {
        const current = (await window.appApi.getRuntimeConfig()).saved;
        if (current.logging.rotateMaxFiles === alternateFiles) {
          current.logging.rotateMaxFiles = originalFiles;
          await window.appApi.saveRuntimeConfig({ config: current });
        }
      }
      return { ok: true, routes, searchableSettings: ids.length, restoredLogRotateMaxFiles: originalFiles };
    })()
  `;
}

function buildLayoutExpression(route) {
  return `
    (async () => {
      const root = document.getElementById('view-admin');
      const route = ${JSON.stringify(route)};
      const primary = route.split('/')[0];
      const visible = node => Boolean(node?.getClientRects().length);
      root.querySelector('[data-admin-page="' + primary + '"]').click();
      if (route !== primary) Array.from(root.querySelectorAll('[data-admin-view="' + route + '"]')).find(visible).click();
      await new Promise(requestAnimationFrame);
      const host = root.querySelector('.admin-page-host');
      const buttons = Array.from(root.querySelectorAll('[data-admin-page]'));
      const panels = Array.from(root.querySelectorAll('[data-admin-page-panel]'));
      const search = root.querySelector('#adminOpenSearch');
      search.focus();
      const rect = el => el.getBoundingClientRect();
      const fits = el => el.scrollWidth <= el.clientWidth + 1;
      const navTop = rect(buttons[0]).top;
      const hostRect = rect(host);
      const style = getComputedStyle(search);
      const displayedInputs = panels.filter(panel => !panel.hidden).flatMap(panel =>
        Array.from(panel.querySelectorAll('[data-admin-setting-id] input:not([type="range"]):not([type="checkbox"]), [data-admin-setting-id] select')).filter(visible));
      const controlHeight = root.clientWidth <= 720 ? 34 : 30;
      return {
        route, width: innerWidth, height: innerHeight,
        fits: [document.documentElement, root, host].every(fits),
        active: panels.some(panel => panel.dataset.adminPagePanel === route && visible(panel))
          && panels.every(panel => panel.hidden === (panel.dataset.adminPagePanel !== route)),
        navVisible: buttons.length === 3 && buttons.every(button => visible(button) && Math.abs(rect(button).top - navTop) <= 2
          && rect(button).left >= 0 && rect(button).right <= innerWidth + 1),
        searchReachable: visible(search) && document.activeElement === search && style.outlineStyle === 'solid' && style.outlineWidth === '2px',
        contentBelowNav: hostRect.top >= rect(buttons[0]).bottom && hostRect.height > 100,
        inputsFit: displayedInputs.every(control => rect(control).width > 0 && rect(control).left >= hostRect.left - 1 && rect(control).right <= hostRect.right + 1),
        compactControls: displayedInputs.every(control => Math.abs(rect(control).height - controlHeight) <= 1)
      };
    })()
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
        document.querySelector('[data-admin-page="settings"]')?.click();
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

    assert(result?.ok === true && result.searchableSettings === 53, 'Admin interaction coverage did not finish');
    const viewportCases = [
      { width: 1920, height: 1080 },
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
      for (const route of adminRoutes) {
        const layout = await client.evaluate(buildLayoutExpression(route));
        layouts.push(layout);
        const context = route + ' at ' + viewport.width + 'x' + viewport.height;
        assert(layout.width === viewport.width && layout.height === viewport.height, 'viewport mismatch: ' + context);
        assert(layout.fits && layout.inputsFit, 'horizontal clipping: ' + context);
        assert(layout.compactControls, 'setting control height changed: ' + context);
        assert(layout.active, 'wrong visible panels: ' + context);
        assert(layout.navVisible && layout.contentBelowNav, 'primary navigation obscured: ' + context);
        assert(layout.searchReachable, 'keyboard search focus missing: ' + context);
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
