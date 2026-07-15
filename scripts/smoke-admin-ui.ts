/* eslint-disable no-console */

const {
  assert,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

function mockServerSource() {
  return `
const { McpServer } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/mcp.js'))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/sdk/server/stdio.js'))});
const { z } = require(${JSON.stringify(require.resolve('zod'))});
const server = new McpServer({ name: 'admin-ui-manifest-smoke', version: '1.0.0' });
server.registerTool('ping', {
  title: 'Ping',
  description: 'Ping smoke tool.',
  inputSchema: { text: z.string().optional() },
  annotations: { readOnlyHint: true, destructiveHint: false }
}, async ({ text }) => ({ content: [{ type: 'text', text: 'pong:' + (text || 'ok') }] }));
server.connect(new StdioServerTransport()).catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
`;
}

function buildExpression() {
  const mockManifestJson = JSON.stringify({
    ui_manifest_mcp: {
      title: 'UI Manifest MCP',
      command: process.execPath,
      args: ['-e', mockServerSource()],
      envFromHost: ['PATH'],
      autoApproveReadOnly: true
    }
  }, null, 2);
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
      await waitFor('admin_tools_opened', () => document.querySelector('[data-admin-section-panel="tools"] .admin-agentic-tools-panel'));
      const toolsUi = {
        docsPanel: Boolean(document.getElementById('adminAgenticDocsFolderPanel')),
        docsPicker: Boolean(document.getElementById('agenticDocsFolderPickerBtn')),
        docsRefresh: Boolean(document.getElementById('agenticDocsFolderRefreshBtn')),
        docsClear: Boolean(document.getElementById('agenticDocsFolderClearBtn')),
        docsInAgentic: Boolean(document.querySelector('#view-agentic .agentic-docs-card')),
        primaryMcpPanel: Boolean(document.querySelector('[data-admin-section-panel="tools"] .admin-mcp-layout'))
      };
      click('[data-admin-section="mcp"]');
      await waitFor('admin_mcp_opened', () => document.querySelector('[data-admin-section-panel="mcp"] .admin-mcp-layout'));
      await waitFor('admin_mcp_json', () => document.getElementById('adminAgenticMcpJson'));
      const mcpPanel = document.querySelector('[data-admin-section-panel="mcp"] .admin-mcp-layout');
      const originalMcpJson = document.getElementById('adminAgenticMcpJson')?.value || '';
      const mcpAdvancedCollapsedByDefault = document.querySelector('.admin-mcp-advanced')?.open !== true;
      const mcpInstalledText = document.querySelector('.admin-mcp-installed-panel')?.textContent || '';
      const mcpDetails = document.querySelector('.admin-mcp-details-panel');
      const mcpDetailsRect = mcpDetails?.getBoundingClientRect();
      const mcpLayoutRect = mcpPanel?.getBoundingClientRect();
      const mcpBoundsOk = Boolean(
        mcpDetailsRect
        && mcpLayoutRect
        && mcpLayoutRect.width > 320
        && mcpDetailsRect.width > 260
        && mcpDetailsRect.right <= window.innerWidth + 1
      );
      document.querySelector('.admin-mcp-advanced')?.setAttribute('open', '');
      inputValue('#adminAgenticMcpJson', JSON.stringify({
        enabled: true,
        servers: [{ id: 'secret-check', command: 'node', env: { API_KEY: 'do-not-save' } }]
      }, null, 2));
      await waitFor('admin_mcp_secret_warning', () => {
        const text = document.querySelector('.admin-mcp-details-panel')?.textContent || '';
        return text.includes('Secret-like MCP env key');
      });
      const mcpSecretWarning = document.querySelector('.admin-mcp-details-panel')?.textContent || '';
      inputValue('#adminAgenticMcpJson', originalMcpJson);
      click('[data-admin-mcp-action="toggle-manifest"]');
      await waitFor('admin_mcp_manifest_opened', () => document.getElementById('adminMcpManifestJson'));
      const manifestDefault = document.getElementById('adminMcpManifestJson')?.value || '';
      const manifestPanelOpened = Boolean(document.querySelector('.admin-mcp-manifest-panel'));
      const manifestInputOpened = Boolean(document.getElementById('adminMcpManifestJson'));
      inputValue('#adminMcpManifestJson', ${JSON.stringify(mockManifestJson)});
      click('[data-admin-mcp-action="install-manifest"]');
      await waitFor('admin_mcp_manifest_installed', () => {
        const text = document.querySelector('.admin-mcp-installed-panel')?.textContent || '';
        return text.includes('UI Manifest MCP') && text.includes('available') && text.includes('tools 1');
      }, 45000);
      const manifestInstallText = document.querySelector('.admin-mcp-installed-panel')?.textContent || '';
      const mcpUi = {
        tabPresent: Boolean(document.querySelector('[data-admin-section="mcp"]')),
        management: Boolean(mcpPanel),
        enabledToggle: Boolean(document.getElementById('adminAgenticMcpEnabled')),
        reloadButton: Boolean(document.querySelector('[data-admin-mcp-action="reload"]')),
        importZipButton: Boolean(document.querySelector('[data-admin-mcp-action="import-zip"]')),
        manifestButton: Boolean(document.querySelector('[data-admin-mcp-action="toggle-manifest"]')),
        manifestPanel: manifestPanelOpened,
        manifestInput: manifestInputOpened,
        manifestDefaultIncludesChrome: manifestDefault.includes('chrome-devtools-mcp@latest'),
        manifestInstallListed: manifestInstallText.includes('UI Manifest MCP'),
        manifestInstallAvailable: manifestInstallText.includes('available') && manifestInstallText.includes('tools 1'),
        addStdioButton: Boolean(document.querySelector('[data-admin-mcp-action="toggle-manual"]')),
        installedPanel: Boolean(document.querySelector('.admin-mcp-installed-panel')),
        installedListRendered: Boolean(document.querySelector('.admin-mcp-list .admin-mcp-row')) || mcpInstalledText.includes('No MCP servers installed yet.'),
        installablePanel: Boolean(document.querySelector('.admin-mcp-catalog-panel')),
        installableHeading: Array.from(document.querySelectorAll('[data-admin-section-panel="mcp"] h2')).some((node) => node.textContent.trim() === 'Installable'),
        detailsPanel: Boolean(mcpDetails),
        advancedJson: Boolean(document.getElementById('adminAgenticMcpJson')),
        advancedCollapsedByDefault: mcpAdvancedCollapsedByDefault,
        secretWarning: mcpSecretWarning.includes('Prefer envFromHost'),
        boundsOk: mcpBoundsOk
      };
      click('[data-admin-section="retrieval"]');
      await waitFor('admin_retrieval_opened', () => document.querySelector('.admin-retrieval-layout'));
      const retrievalLayout = document.querySelector('.admin-retrieval-layout');
      const ragPanel = document.querySelector('.admin-rag-card');
      const vectorPanel = document.querySelector('.admin-vector-card');
      const retrievalRect = retrievalLayout?.getBoundingClientRect();
      const ragRect = ragPanel?.getBoundingClientRect();
      const vectorRect = vectorPanel?.getBoundingClientRect();
      const ragFolders = Array.from(document.querySelectorAll('[data-admin-rag-folder]'));
      const allCollapsedByDefault = ragFolders.every((folder) => folder.open === false);
      const primaryRows = Array.from(document.querySelectorAll('.admin-primary-settings-list > .admin-setting-row'));
      const primaryRowRects = primaryRows.map((row) => row.getBoundingClientRect());
      const primaryLabelLefts = primaryRows.map((row) => row.querySelector('.admin-setting-label')?.getBoundingClientRect().left || 0);
      const primaryControlLefts = primaryRows.map((row) => row.querySelector('.admin-setting-control')?.getBoundingClientRect().left || 0);
      const primaryRangeWidths = Array.from(document.querySelectorAll('.admin-primary-settings-list .admin-aligned-range-control'))
        .map((control) => control.getBoundingClientRect().width);
      const folderSummaryRects = ragFolders.map((folder) => folder.querySelector('summary')?.getBoundingClientRect());
      const alignedWithinPixel = (values) => values.length > 0 && values.every((value) => Math.abs(value - values[0]) <= 1);
      const frequentSettingIds = [
        'adminRagEnabledDefault',
        'adminRagMcpSearchEnabled',
        'adminDocTopKDefault',
        'adminContextMaxCharsTotal',
        'adminContextDocsMaxChars',
        'adminWikiSemanticScoreThreshold'
      ];
      const foldedSettingIds = [
        'adminUpstreamMaxBytes',
        'adminWikiIncludeNeedsRefreshInRag',
        'adminWikiEmbeddingTimeoutMs',
        'adminWikiRerankCandidateLimit',
        'adminRebuildVectorIndexBtn',
        'adminVectorStatusGrid'
      ];
      const maintenanceFolder = document.querySelector('[data-admin-rag-folder="vector-maintenance"]');
      const tuningFolder = document.querySelector('[data-admin-rag-folder="vector-tuning"]');
      click('[data-admin-rag-folder="vector-tuning"] > summary');
      const tuningRows = Array.from(tuningFolder?.querySelectorAll('.admin-setting-row') || []);
      const tuningControlLefts = tuningRows.map((row) => row.querySelector('.admin-setting-control')?.getBoundingClientRect().left || 0);
      const tuningColumnsAligned = tuningRows.length === 7 && alignedWithinPixel(tuningControlLefts);
      click('[data-admin-rag-folder="vector-tuning"] > summary');
      const maintenanceInitiallyClosed = maintenanceFolder?.open === false;
      click('[data-admin-rag-folder="vector-maintenance"] > summary');
      const maintenanceOpened = maintenanceFolder?.open === true
        && document.getElementById('adminRebuildVectorIndexBtn')?.getClientRects().length > 0;
      click('[data-admin-rag-folder="vector-maintenance"] > summary');
      const maintenanceClosedAgain = maintenanceFolder?.open === false;
      const retrievalUi = {
        folderCount: ragFolders.length,
        allCollapsedByDefault,
        primaryRowCount: primaryRows.length,
        rowWidthsAligned: alignedWithinPixel(primaryRowRects.map((rect) => rect.width)),
        labelColumnsAligned: alignedWithinPixel(primaryLabelLefts),
        controlColumnsAligned: alignedWithinPixel(primaryControlLefts),
        rangeWidthsAligned: alignedWithinPixel(primaryRangeWidths),
        folderEdgesAligned: folderSummaryRects.every((rect) => Boolean(
          rect
          && retrievalRect
          && Math.abs(rect.left - retrievalRect.left) <= 8
          && Math.abs(rect.right - retrievalRect.right) <= 8
        )),
        tuningColumnsAligned,
        frequentSettingsVisible: frequentSettingIds.every((id) => {
          const field = document.getElementById(id);
          return Boolean(field && !field.closest('details') && field.getClientRects().length > 0);
        }),
        lowFrequencySettingsFolded: foldedSettingIds.every((id) => Boolean(document.getElementById(id)?.closest('details'))),
        maintenanceInitiallyClosed,
        maintenanceOpened,
        maintenanceClosedAgain,
        singleFlow: Boolean(ragRect && vectorRect && vectorRect.top >= ragRect.bottom - 1),
        boundsOk: Boolean(
          retrievalRect
          && retrievalRect.width > 480
          && retrievalRect.left >= -1
          && retrievalRect.right <= window.innerWidth + 1
        )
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
        mcpSearchEnabled: document.getElementById('adminRagMcpSearchEnabled')?.checked === true,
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
        runtimePanel: Boolean(document.querySelector('[data-admin-advanced-block="runtime"]')),
        standardGrid: Boolean(document.querySelector('.admin-advanced-grid.admin-config-grid')),
        hintCount: document.querySelectorAll('.admin-advanced-panel .admin-field-hint').length,
        describedFields: [
          'adminReversePacking',
          'adminUpstreamTimeoutMs',
          'adminLogLevel',
          'adminLogRotateMaxBytes',
          'adminLogRotateMaxFiles'
        ].every((id) => Boolean(document.getElementById(id)?.getAttribute('aria-describedby')))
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
      const mcpSearchInput = document.getElementById('adminRagMcpSearchEnabled');
      mcpSearchInput.checked = false;
      mcpSearchInput.dispatchEvent(new Event('change', { bubbles: true }));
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
        logRotateMaxBytes: Number(savedConfig?.saved?.logging?.rotateMaxBytes || 0),
        mcpSearchEnabled: savedConfig?.saved?.rag?.mcpSearchEnabled
      };

      inputValue('#adminLogRotateMaxBytes', initial.logRotateSizeMb || '20');
      inputValue('#adminDocTopKDefault', initial.topKNumber || '20');
      inputValue('#adminContextMaxCharsTotal', initial.contextTotal || '64000');
      inputValue('#adminContextDocsMaxChars', initial.contextDocs || '52000');
      mcpSearchInput.checked = initial.mcpSearchEnabled;
      mcpSearchInput.dispatchEvent(new Event('change', { bubbles: true }));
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
        retrievalUi,
        skillsUi,
        toolsUi,
        mcpUi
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
    assert(result.advanced.standardGrid === true, 'advanced settings should reuse the standard Admin grid');
    assert(result.advanced.hintCount === 5, 'advanced settings should explain all five controls');
    assert(result.advanced.describedFields === true, 'advanced controls should reference their descriptions');
    assert(result.initial.stickyBarVisible === true, 'sticky action bar should exist');
    assert(result.initial.saveButtonLabel === '설정 저장', 'save button label mismatch');
    assert(result.initial.logRotateSizeMb === '20', 'log rotate size input should use MB units');
    assert(result.initial.mcpSearchEnabled === true, 'MCP RAG search should default to enabled');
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
    assert(result.toolsUi.docsPanel === false, 'Admin Tools tab should not render offline docs panel');
    assert(result.toolsUi.docsPicker === false, 'offline docs folder picker should be removed');
    assert(result.toolsUi.docsRefresh === false, 'offline docs refresh action should be removed');
    assert(result.toolsUi.docsClear === false, 'offline docs clear action should be removed');
    assert(result.toolsUi.docsInAgentic === false, 'offline docs panel should no longer render in Agentic sidebar');
    assert(result.toolsUi.primaryMcpPanel === false, 'Admin Tools tab should not render the primary MCP panel');
    assert(result.mcpUi.tabPresent === true, 'Admin MCP tab should exist');
    assert(result.mcpUi.management === true, 'Admin MCP tab should render management layout');
    assert(result.mcpUi.enabledToggle === true, 'Admin MCP tab should expose enabled toggle');
    assert(result.mcpUi.reloadButton === true, 'Admin MCP tab should expose reload action');
    assert(result.mcpUi.importZipButton === true, 'Admin MCP tab should expose ZIP import action');
    assert(result.mcpUi.manifestButton === true, 'Admin MCP tab should expose manifest install action');
    assert(result.mcpUi.manifestPanel === true, 'Admin MCP manifest panel should open');
    assert(result.mcpUi.manifestInput === true, 'Admin MCP manifest panel should expose JSON input');
    assert(result.mcpUi.manifestDefaultIncludesChrome === true, 'Admin MCP manifest default should include chrome-devtools example');
    assert(result.mcpUi.manifestInstallListed === true, 'Admin MCP manifest install should add the server to Installed MCP');
    assert(result.mcpUi.manifestInstallAvailable === true, 'Admin MCP manifest install should test the server and show tools');
    assert(result.mcpUi.addStdioButton === true, 'Admin MCP tab should expose manual stdio registration');
    assert(result.mcpUi.installedPanel === true, 'Admin MCP tab should render installed panel');
    assert(result.mcpUi.installedListRendered === true, 'Admin MCP installed list should render rows or empty state');
    assert(result.mcpUi.installablePanel === false, 'Admin MCP tab should not render static installable panel');
    assert(result.mcpUi.installableHeading === false, 'Admin MCP tab should not render Installable heading');
    assert(result.mcpUi.detailsPanel === true, 'Admin MCP tab should render details panel');
    assert(result.mcpUi.advancedJson === true, 'Admin MCP details should keep advanced JSON editor');
    assert(result.mcpUi.advancedCollapsedByDefault === true, 'Admin MCP advanced JSON should be collapsed by default');
    assert(result.mcpUi.secretWarning === true, 'Admin MCP JSON should warn on secret-like env keys');
    assert(result.mcpUi.boundsOk === true, 'Admin MCP rendered layout should fit the viewport');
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
    assert(result.persistedAfterSave.mcpSearchEnabled === false, 'MCP RAG toggle should persist through Admin config save');
    assert(result.retrievalUi.folderCount === 4, 'Admin RAG should render four low-frequency folders');
    assert(result.retrievalUi.allCollapsedByDefault === true, 'Admin RAG folders should be collapsed by default');
    assert(result.retrievalUi.primaryRowCount === 5, 'Admin RAG should render five aligned primary setting rows');
    assert(result.retrievalUi.rowWidthsAligned === true, 'Admin RAG primary rows should share one width');
    assert(result.retrievalUi.labelColumnsAligned === true, 'Admin RAG labels should share one vertical edge');
    assert(result.retrievalUi.controlColumnsAligned === true, 'Admin RAG controls should share one vertical edge');
    assert(result.retrievalUi.rangeWidthsAligned === true, 'Admin RAG range controls should share one width');
    assert(result.retrievalUi.folderEdgesAligned === true, 'Admin RAG folders should align with the settings rows');
    assert(result.retrievalUi.tuningColumnsAligned === true, 'Admin RAG tuning rows should reuse the same control column');
    assert(result.retrievalUi.frequentSettingsVisible === true, 'frequently adjusted RAG settings should remain visible');
    assert(result.retrievalUi.lowFrequencySettingsFolded === true, 'low-frequency RAG controls should live inside folders');
    assert(result.retrievalUi.maintenanceInitiallyClosed === true, 'vector maintenance should start collapsed');
    assert(result.retrievalUi.maintenanceOpened === true, 'vector maintenance summary should reveal its actions');
    assert(result.retrievalUi.maintenanceClosedAgain === true, 'vector maintenance summary should close again');
    assert(result.retrievalUi.singleFlow === true, 'RAG and vector sections should render as one vertical flow');
    assert(result.retrievalUi.boundsOk === true, 'Admin RAG layout should stay within the viewport');

    console.log(JSON.stringify(result));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
