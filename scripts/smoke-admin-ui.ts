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

      await waitFor('admin_menu_button', () => document.querySelector('[data-view="admin"]'));
      click('[data-view="admin"]');
      await waitFor('admin_opened', () => document.getElementById('adminOverview'));
      await waitFor('admin_model_select', () => document.getElementById('adminModelSelect'));
      await waitFor('admin_model_meta', () => document.querySelectorAll('#adminModelMetaGrid .admin-mini-stat').length >= 4);
      const skillsTabPresent = Boolean(document.querySelector('[data-admin-section="skills"]'));
      click('[data-admin-section="skills"]');
      await waitFor('admin_skills_opened', () => document.getElementById('adminSkillList'));
      await waitFor('admin_skills_rows', () => document.querySelectorAll('.admin-skill-row').length > 0);
      const skillsUi = {
        tabPresent: skillsTabPresent,
        rowCount: document.querySelectorAll('.admin-skill-row').length,
        newButton: Boolean(document.querySelector('[data-admin-skill-action="new"]')),
        importButton: Boolean(document.querySelector('[data-admin-skill-action="import"]')),
        mcpVisible: Array.from(document.querySelectorAll('.admin-skill-row')).some((row) => row.textContent.toLowerCase().includes('mcp'))
      };
      click('[data-admin-section="tools"]');
      await waitFor('admin_tools_opened', () => document.getElementById('adminAgenticDocsFolderPanel'));
      const toolsUi = {
        docsPanel: Boolean(document.getElementById('adminAgenticDocsFolderPanel')),
        docsPicker: Boolean(document.getElementById('agenticDocsFolderPickerBtn')),
        docsRefresh: Boolean(document.getElementById('agenticDocsFolderRefreshBtn')),
        docsClear: Boolean(document.getElementById('agenticDocsFolderClearBtn')),
        docsInAgentic: Boolean(document.querySelector('#view-agentic .agentic-docs-card'))
      };
      click('[data-admin-section="runtime"]');

      const initial = {
        tokenType: document.getElementById('upstreamToken')?.type || '',
        advancedHidden: document.getElementById('adminAdvancedSections')?.classList.contains('hidden') || false,
        advancedTogglePresent: Boolean(document.getElementById('adminShowAdvanced')),
        stickyBarVisible: Boolean(document.querySelector('.admin-sticky-actions')),
        saveButtonLabel: document.getElementById('saveConfigBtn')?.textContent?.trim() || '',
        topKNumber: document.getElementById('adminDocTopKDefault')?.value || '',
        topKRange: document.getElementById('adminDocTopKDefaultRange')?.value || '',
        contextTotal: document.getElementById('adminContextMaxCharsTotal')?.value || '',
        contextDocs: document.getElementById('adminContextDocsMaxChars')?.value || '',
        logRotateSizeMb: document.getElementById('adminLogRotateMaxBytes')?.value || '',
        timeoutInAdvanced: Boolean(document.getElementById('adminUpstreamTimeoutMs')?.closest('[data-admin-advanced-block=\"runtime\"]')),
        redirectFieldPresent: Boolean(document.getElementById('adminRedirectLimit')),
        finalContextChunkCountPresent: Boolean(document.getElementById('adminFinalContextChunkCount')),
        rerankEnabledPresent: Boolean(document.getElementById('adminWikiRerankEnabled')),
        modelMiniStats: document.querySelectorAll('#adminModelMetaGrid .admin-mini-stat').length
      };

      click('#toggleUpstreamTokenVisibility');
      const revealedType = document.getElementById('upstreamToken')?.type || '';
      click('#toggleUpstreamTokenVisibility');
      const maskedType = document.getElementById('upstreamToken')?.type || '';

      const advanced = {
        shown: !document.getElementById('adminAdvancedSections')?.classList.contains('hidden'),
        retrievalPanel: Boolean(document.querySelector('[data-admin-advanced-block="retrieval"]')),
        runtimePanel: Boolean(document.querySelector('[data-admin-advanced-block="runtime"]'))
      };

      inputValue('#adminDocTopKDefaultRange', '12');
      const topKAfterRange = {
        number: document.getElementById('adminDocTopKDefault')?.value || '',
        range: document.getElementById('adminDocTopKDefaultRange')?.value || '',
        hint: document.getElementById('adminDocTopKDefaultHint')?.textContent?.trim() || ''
      };

      inputValue('#adminContextMaxCharsTotal', '900000');
      const contextAfterNumber = {
        number: document.getElementById('adminContextMaxCharsTotal')?.value || '',
        range: document.getElementById('adminContextMaxCharsTotalRange')?.value || '',
        hint: document.getElementById('adminContextMaxCharsTotalHint')?.textContent?.trim() || ''
      };

      inputValue('#adminContextDocsMaxChars', '900000');
      inputValue('#adminContextMaxCharsTotal', '128000');
      const contextAfterClamp = {
        totalNumber: document.getElementById('adminContextMaxCharsTotal')?.value || '',
        docsNumber: document.getElementById('adminContextDocsMaxChars')?.value || '',
        docsRange: document.getElementById('adminContextDocsMaxCharsRange')?.value || ''
      };

      inputValue('#adminLogRotateMaxBytes', '48');
      const sizeHints = {
        log: document.getElementById('adminLogRotateMaxBytesHint')?.textContent?.trim() || ''
      };

      click('#saveConfigBtn');
      await waitFor('admin_saved', () => {
        const text = document.getElementById('adminNotice')?.textContent?.trim() || '';
        return text.includes('설정을 저장했습니다.');
      });

      const savedConfig = await window.appApi.getRuntimeConfig();
      const persistedAfterSave = {
        logRotateMaxBytes: Number(savedConfig?.saved?.logging?.rotateMaxBytes || 0)
      };

      inputValue('#adminLogRotateMaxBytes', initial.logRotateSizeMb || '20');
      inputValue('#adminDocTopKDefault', initial.topKNumber || '20');
      inputValue('#adminContextMaxCharsTotal', initial.contextTotal || '64000');
      inputValue('#adminContextDocsMaxChars', initial.contextDocs || '52000');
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
        contextAfterClamp,
        sizeHints,
        persistedAfterSave,
        skillsUi,
        toolsUi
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
    assert(result.initial.advancedHidden === false, 'advanced sections should be visible by default');
    assert(result.initial.advancedTogglePresent === false, 'advanced visibility toggle should be removed');
    assert(result.advanced.shown === true, 'advanced sections should remain visible');
    assert(result.advanced.retrievalPanel === true, 'advanced retrieval panel missing');
    assert(result.advanced.runtimePanel === true, 'advanced runtime panel missing');
    assert(result.initial.stickyBarVisible === true, 'sticky action bar should exist');
    assert(result.initial.saveButtonLabel === '설정 저장', 'save button label mismatch');
    assert(result.initial.logRotateSizeMb === '20', 'log rotate size input should use MB units');
    assert(result.initial.timeoutInAdvanced === true, 'API timeout should be placed in advanced network block');
    assert(result.initial.redirectFieldPresent === false, 'legacy redirect limit field should be removed');
    assert(result.initial.finalContextChunkCountPresent === false, 'final context count field should be removed because Top-K controls it');
    assert(result.initial.rerankEnabledPresent === false, 'rerank enabled toggle should be removed');
    assert(result.initial.modelMiniStats >= 4, 'model meta should render compact mini stats');
    assert(result.skillsUi.tabPresent === true, 'Admin Skills tab should exist');
    assert(result.skillsUi.rowCount > 0, 'Admin Skills tab should render skills');
    assert(result.skillsUi.newButton === true, 'Admin Skills tab should expose new skill action');
    assert(result.skillsUi.importButton === true, 'Admin Skills tab should expose import action');
    assert(result.skillsUi.mcpVisible === false, 'Admin Skills tab should not expose MCP skills');
    assert(result.toolsUi.docsPanel === true, 'Admin Tools tab should render offline docs panel');
    assert(result.toolsUi.docsPicker === true, 'offline docs panel should expose folder picker');
    assert(result.toolsUi.docsRefresh === true, 'offline docs panel should expose refresh action');
    assert(result.toolsUi.docsClear === true, 'offline docs panel should expose clear action');
    assert(result.toolsUi.docsInAgentic === false, 'offline docs panel should no longer render in Agentic sidebar');
    assert(result.topKAfterRange.number === '12', 'Top-K number should sync from range');
    assert(result.topKAfterRange.range === '12', 'Top-K range value mismatch');
    assert(result.topKAfterRange.hint.includes('12'), 'Top-K hint should reflect synced value');
    assert(result.contextAfterNumber.number === '900000', 'context number should keep high entered value');
    assert(result.contextAfterNumber.range === '900000', 'context range should sync high value from number');
    assert(result.contextAfterNumber.hint.toLowerCase().includes('900'), 'context hint should update high value');
    assert(result.contextAfterClamp.totalNumber === '128000', 'total context should keep lowered entered value');
    assert(result.contextAfterClamp.docsNumber === '128000', 'docs context should clamp when total is lowered');
    assert(result.contextAfterClamp.docsRange === '128000', 'docs context range should sync clamped value');
    assert(result.sizeHints.log.includes('48 MB'), 'log rotate hint should use MB units');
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
