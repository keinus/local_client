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
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 150) {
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

      click('[data-view="admin"]');
      await waitFor('admin_opened', () => document.getElementById('adminOverview'));
      await waitFor('admin_model_select', () => document.getElementById('adminModelSelect'));
      await waitFor('admin_model_meta', () => document.querySelectorAll('#adminModelMetaGrid .admin-mini-stat').length >= 4);

      const initial = {
        tokenType: document.getElementById('upstreamToken')?.type || '',
        advancedHidden: document.getElementById('adminAdvancedSections')?.classList.contains('hidden') || false,
        stickyBarVisible: Boolean(document.querySelector('.admin-sticky-actions')),
        saveButtonLabel: document.getElementById('saveConfigBtn')?.textContent?.trim() || '',
        topKNumber: document.getElementById('adminDocTopKDefault')?.value || '',
        topKRange: document.getElementById('adminDocTopKDefaultRange')?.value || '',
        urlMaxSizeMb: document.getElementById('adminUrlMaxBytes')?.value || '',
        logRotateSizeMb: document.getElementById('adminLogRotateMaxBytes')?.value || '',
        timeoutInAdvanced: Boolean(document.getElementById('adminUpstreamTimeoutMs')?.closest('[data-admin-advanced-block=\"ingest\"]')),
        redirectInAdvanced: Boolean(document.getElementById('adminRedirectLimit')?.closest('[data-admin-advanced-block=\"ingest\"]')),
        modelMiniStats: document.querySelectorAll('#adminModelMetaGrid .admin-mini-stat').length
      };

      click('#toggleUpstreamTokenVisibility');
      const revealedType = document.getElementById('upstreamToken')?.type || '';
      click('#toggleUpstreamTokenVisibility');
      const maskedType = document.getElementById('upstreamToken')?.type || '';

      const advancedToggle = document.getElementById('adminShowAdvanced');
      if (!advancedToggle) throw new Error('missing_adminShowAdvanced');
      advancedToggle.click();
      await waitFor('advanced_shown', () => {
        const el = document.getElementById('adminAdvancedSections');
        return el && !el.classList.contains('hidden');
      });

      const advanced = {
        shown: !document.getElementById('adminAdvancedSections')?.classList.contains('hidden'),
        summaryText: document.getElementById('adminAdvancedSummary')?.textContent?.trim() || ''
      };

      inputValue('#adminDocTopKDefaultRange', '12');
      const topKAfterRange = {
        number: document.getElementById('adminDocTopKDefault')?.value || '',
        range: document.getElementById('adminDocTopKDefaultRange')?.value || '',
        hint: document.getElementById('adminDocTopKDefaultHint')?.textContent?.trim() || ''
      };

      inputValue('#adminContextMaxCharsTotal', '30000');
      const contextAfterNumber = {
        number: document.getElementById('adminContextMaxCharsTotal')?.value || '',
        range: document.getElementById('adminContextMaxCharsTotalRange')?.value || '',
        hint: document.getElementById('adminContextMaxCharsTotalHint')?.textContent?.trim() || ''
      };

      inputValue('#adminUrlMaxBytes', '32');
      inputValue('#adminLogRotateMaxBytes', '48');
      const sizeHints = {
        url: document.getElementById('adminUrlMaxBytesHint')?.textContent?.trim() || '',
        log: document.getElementById('adminLogRotateMaxBytesHint')?.textContent?.trim() || ''
      };

      click('#saveConfigBtn');
      await waitFor('admin_saved', () => {
        const text = document.getElementById('adminNotice')?.textContent?.trim() || '';
        return text.includes('설정을 저장했습니다.');
      });

      const savedConfig = await window.appApi.getRuntimeConfig();
      const persistedAfterSave = {
        urlMaxBytes: Number(savedConfig?.saved?.docIngest?.urlMaxBytes || 0),
        logRotateMaxBytes: Number(savedConfig?.saved?.logging?.rotateMaxBytes || 0)
      };

      inputValue('#adminUrlMaxBytes', initial.urlMaxSizeMb || '20');
      inputValue('#adminLogRotateMaxBytes', initial.logRotateSizeMb || '20');
      click('#saveConfigBtn');
      await waitFor('admin_restored', () => {
        const text = document.getElementById('adminNotice')?.textContent?.trim() || '';
        return text.includes('설정을 저장했습니다.');
      });

      return {
        ok: true,
        initial,
        revealedType,
        maskedType,
        advanced,
        topKAfterRange,
        contextAfterNumber,
        sizeHints,
        persistedAfterSave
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

    assert(result && result.ok === true, 'expected ok result');
    assert(result.initial.tokenType === 'password', 'token field should be masked by default');
    assert(result.revealedType === 'text', 'token field should reveal as text');
    assert(result.maskedType === 'password', 'token field should re-mask');
    assert(result.initial.advancedHidden === true, 'advanced sections should be hidden by default');
    assert(result.advanced.shown === true, 'advanced sections should be visible after toggle');
    assert(result.initial.stickyBarVisible === true, 'sticky action bar should exist');
    assert(result.initial.saveButtonLabel === '설정 저장', 'save button label mismatch');
    assert(result.initial.urlMaxSizeMb === '20', 'url max size input should use MB units');
    assert(result.initial.logRotateSizeMb === '20', 'log rotate size input should use MB units');
    assert(result.initial.timeoutInAdvanced === true, 'API timeout should be placed in advanced network block');
    assert(result.initial.redirectInAdvanced === true, 'redirect limit should be placed in advanced network block');
    assert(result.initial.modelMiniStats >= 4, 'model meta should render compact mini stats');
    assert(result.topKAfterRange.number === '12', 'Top-K number should sync from range');
    assert(result.topKAfterRange.range === '12', 'Top-K range value mismatch');
    assert(result.topKAfterRange.hint.includes('12'), 'Top-K hint should reflect synced value');
    assert(result.contextAfterNumber.number === '30000', 'context number should keep entered value');
    assert(result.contextAfterNumber.range === '30000', 'context range should sync from number');
    assert(result.contextAfterNumber.hint.toLowerCase().includes('30'), 'context hint should update');
    assert(result.sizeHints.url.includes('32 MB'), 'download size hint should use MB units');
    assert(result.sizeHints.log.includes('48 MB'), 'log rotate hint should use MB units');
    assert(result.persistedAfterSave.urlMaxBytes === 32 * 1024 * 1024, 'download size should persist as bytes');
    assert(result.persistedAfterSave.logRotateMaxBytes === 48 * 1024 * 1024, 'log rotate size should persist as bytes');

    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
