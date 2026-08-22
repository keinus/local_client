/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  parseArgs,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const repoRoot = path.resolve(__dirname, '..', '..');
const outputDir = path.join(repoRoot, 'output', 'knowledge-library-reader-fidelity');
const portablePrefix = 'local-rag-knowledge-reader-fidelity-';

const REFERENCE_DOCUMENT_MARKDOWN = [
  '# Suricata × ATT&CK 위협 융합 코피스 안내',
  '',
  '## 개요',
  '',
  'Suricata에서 생성되는 이벤트는 네트워크 트래픽의 다양한 지표를 포함합니다. 이를 ATT&CK 기술과 매핑하여 위협 행위의 의도와 맥락을 파악하고 탐지 룰 개선 및 대응 자동화에 활용합니다.',
  '',
  '- 데이터 소스: Suricata EVE JSON, 룰, 플로우, 파일 추출물',
  '- 매핑 기준: ATT&CK 기술(TTP), 데이터 소스, 탐지 타입',
  '- 활용 목적: 탐지 정확도 향상, 위협 헌팅, 대응 플레이북 자동화',
  '',
  '## 데이터 구성',
  '',
  '코피스는 문서 메타데이터, 원본 이벤트, ATT&CK 매핑, 탐지 룰, 대응 정보로 구성됩니다.',
  '',
  '| 항목 | 설명 | 값 |',
  '| --- | --- | --- |',
  '| 문서 ID | 코피스 고유 식별자 | STF-GUIDE-000 |',
  '| 문서 유형 | 문서 분류 | corpus-guide |',
  '| 기준 | ATT&CK 버전 및 데이터 기준 | ATT&CK Enterprise v13.1, Suricata EVE JSON |',
  '| 원본 이벤트 | Suricata EVE 이벤트 참고 | eve.alert, eve.flow, eve.fileinfo |',
  '| 매핑 기술 | 연관된 ATT&CK 기술 | T1041, T1047 |',
  '| 탐지 룰 | 관련 Suricata 규칙 SID | SID 2100498, 2100506 |',
  '| 대응 절차 | 권장 대응 조치 | 격리, 차단, 포렌식 수집 |',
  '',
  '## 활용 방법',
  '',
  '1. 원본 이벤트 수집: Suricata EVE JSON을 파싱하여 지표를 추출',
  '2. 기술 매핑: 추출된 지표를 ATT&CK 기술과 연결',
  '3. 룰/대응 연결: 관련 탐지 룰과 대응 절차 연결',
  '4. 검증 및 개선: 탐지 결과를 피드백하여 룰과 매핑 지속 개선',
  '',
  '## 참고',
  '',
  '- ATT&CK 매핑은 탐지 맥락에 따라 다중 기술이 연결될 수 있습니다.',
  '- 룰 업데이트 시 코피스와 연결 정보를 함께 갱신해야 합니다.'
].concat([
  '',
  '```text',
  'Detection Strategy(DET) --detects--> Technique(attack-pattern)',
  '```'
]).join('\n');

const FIDELITY_FIXTURE_ROOT = 'wiki/security/Suricata × ATT&CK';
const FIDELITY_SELECTED_PATH = `${FIDELITY_FIXTURE_ROOT}/위협 융합 코피스 안내.md`;
const FIDELITY_DISPLAY_TITLE = 'Suricata × ATT&CK 위협 융합 코피스 안내';
const SEARCH_HYDRATION_TITLE = '개요';
const SEARCH_HYDRATION_PATH = `${FIDELITY_FIXTURE_ROOT}/${SEARCH_HYDRATION_TITLE}.md`;
const FIDELITY_PAGES = [
  ['개요', '# 개요\n\nSuricata와 ATT&CK의 연결 개요입니다.'],
  ['위협 융합 코피스 안내', REFERENCE_DOCUMENT_MARKDOWN],
  ['탐지 룰 매핑 가이드', '# 탐지 룰 매핑 가이드'],
  ['탐지 예제', '# 탐지 예제'],
  ['대응 절차', '# 대응 절차']
];
const FIDELITY_TOP_LEVEL_FOLDERS = ['security', 'detections', 'mitigations', 'guides', 'references', 'runbooks', 'techniques', 'templates'];
const FIDELITY_EXPECTED_PATHS = FIDELITY_PAGES.map(([title]) => `${FIDELITY_FIXTURE_ROOT}/${title}.md`);
const SOURCE_FIXTURE_PATH = 'raw/fidelity-source-contrast.md';
const SOURCE_FIXTURE_TITLE = 'Knowledge Source Contrast Fixture';
const SOURCE_FIXTURE_BODY = '# Source contrast fixture\n\nThis text must remain readable on the Source editor surface.';

function assertNear(actual, expected, tolerance, label) {
  assert(Math.abs(Number(actual) - expected) <= tolerance, `${label}: expected ${expected}±${tolerance}, received ${actual}`);
}

async function setViewport(client, width, height) {
  await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(100);
}

async function waitForReady(client) {
  const started = Date.now();
  let readySince = 0;
  let lastBoundary = null;
  while (Date.now() - started < 30000) {
    lastBoundary = await evaluateWithDiagnostics(client, `(() => ({
      href: location.href,
      readyState: document.readyState,
      appApiAvailable: Boolean(window.appApi),
      menuViews: [...document.querySelectorAll('#menu [data-view]')].map((element) => element.dataset.view || ''),
      bodyTextLength: document.body?.textContent?.length || 0
    }))()`, 'renderer_ready_boundary').catch((err) => ({ error: String(err?.stack || err?.message || err) }));
    const ready = lastBoundary?.readyState === 'complete'
      && lastBoundary?.appApiAvailable === true
      && lastBoundary?.menuViews?.length === 4;
    if (ready) {
      if (!readySince) readySince = Date.now();
      if (Date.now() - readySince >= 500) return lastBoundary;
    } else {
      readySince = 0;
    }
    await sleep(150);
  }
  throw new Error(`knowledge_reader_fidelity_app_not_ready:${JSON.stringify(lastBoundary)}`);
}

async function evaluateWithDiagnostics(client, expression, label = 'renderer_evaluate') {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new Error(`${label}:runtime_exception:${JSON.stringify({
      text: details.text || '',
      lineNumber: details.lineNumber,
      columnNumber: details.columnNumber,
      description: details.exception?.description || details.exception?.value || '',
      stack: details.stackTrace?.callFrames || []
    })}`);
  }
  return result.result ? result.result.value : null;
}

async function stopElectron(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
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
  const reparsePoints = fs.existsSync(resolved) ? fs.readdirSync(resolved, { recursive: true, withFileTypes: true }).filter((entry) => entry.isSymbolicLink()) : [];
  assert(reparsePoints.length === 0, `refusing cleanup with reparse points: ${resolved}`);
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

async function createFixture(client) {
  return evaluateWithDiagnostics(client, `
    (async () => {
      let ownershipClaimed = false;
      try {
        const root = ${JSON.stringify(FIDELITY_FIXTURE_ROOT)};
        const pages = ${JSON.stringify(FIDELITY_PAGES)};
        const topLevelFolders = ${JSON.stringify(FIDELITY_TOP_LEVEL_FOLDERS)};
        const appApi = window.appApi;
        for (const method of ['wikiListDocs', 'wikiGetDoc', 'wikiCreateDoc', 'wikiDeleteDoc', 'wikiCreateFolder', 'wikiDeleteFolder', 'wikiAddRawSource']) {
          if (typeof appApi?.[method] !== 'function') throw new Error('fixture_api_missing:' + method);
        }
        const rows = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
        if ((rows || []).some((row) => ${JSON.stringify(FIDELITY_EXPECTED_PATHS)}.includes(String(row?.path || '')))) {
          throw new Error('fixture_path_collision:' + root);
        }
        const rawRows = await appApi.wikiListDocs({ layer: 'raw', status: 'active', limit: 1000 });
        if ((rawRows || []).some((row) => String(row?.path || '') === ${JSON.stringify(SOURCE_FIXTURE_PATH)})) {
          throw new Error('fixture_path_collision:' + ${JSON.stringify(SOURCE_FIXTURE_PATH)});
        }
        ownershipClaimed = true;
        for (const name of topLevelFolders) {
          await appApi.wikiCreateFolder({ layer: 'wiki', path: 'wiki/' + name, name });
        }
        await appApi.wikiCreateFolder({ layer: 'wiki', path: root, name: root.split('/').pop() });
        for (const [title, bodyMarkdown] of pages) {
          const pathValue = root + '/' + title + '.md';
          const displayTitle = pathValue === ${JSON.stringify(FIDELITY_SELECTED_PATH)}
            ? ${JSON.stringify(FIDELITY_DISPLAY_TITLE)}
            : title;
          const summary = pathValue === ${JSON.stringify(FIDELITY_SELECTED_PATH)}
            ? '이 문서는 Suricata 탐지 데이터를 MITRE ATT&CK 기술과 융합하여 위협 탐지, 분석, 대응 자동화를 지원하는 코피스의 구성과 활용 방법을 설명합니다.'
            : 'Reference-state fidelity fixture.';
          const result = await appApi.wikiCreateDoc({
            layer: 'wiki', path: pathValue, type: 'concept', category: 'concept', title: displayTitle,
            summary, bodyMarkdown, tags: ['fidelity', 'suricata'], status: 'active',
            sortOrder: pages.findIndex(([pageTitle]) => pageTitle === title),
            managementMode: 'human_curated', editOrigin: 'ui_smoke_fixture', changeSummary: 'create knowledge reader fidelity fixture'
          });
          const stored = await appApi.wikiGetDoc({ path: pathValue });
          if (String(result?.path || '') !== pathValue || String(stored?.path || '') !== pathValue) {
            throw new Error('fixture_create_not_confirmed:' + pathValue);
          }
          if (!Array.isArray(stored?.tags) || !stored.tags.includes('fidelity')) {
            throw new Error('fixture_marker_not_confirmed:' + pathValue);
          }
        }
        const rawResult = await appApi.wikiAddRawSource({
          path: ${JSON.stringify(SOURCE_FIXTURE_PATH)},
          title: ${JSON.stringify(SOURCE_FIXTURE_TITLE)},
          summary: 'Rendered Source contrast fixture.',
          tags: ['fidelity', 'source-contrast'],
          bodyMarkdown: ${JSON.stringify(SOURCE_FIXTURE_BODY)}
        });
        const storedRaw = await appApi.wikiGetDoc({ path: ${JSON.stringify(SOURCE_FIXTURE_PATH)} });
        if (String(rawResult?.path || '') !== ${JSON.stringify(SOURCE_FIXTURE_PATH)} || String(storedRaw?.path || '') !== ${JSON.stringify(SOURCE_FIXTURE_PATH)}) {
          throw new Error('fixture_create_not_confirmed:' + ${JSON.stringify(SOURCE_FIXTURE_PATH)});
        }
        if (!Array.isArray(storedRaw?.tags) || !storedRaw.tags.includes('source-contrast')) {
          throw new Error('fixture_marker_not_confirmed:' + ${JSON.stringify(SOURCE_FIXTURE_PATH)});
        }
        return {
          ownershipClaimed,
          root,
          selectedPath: ${JSON.stringify(FIDELITY_SELECTED_PATH)},
          rawPath: ${JSON.stringify(SOURCE_FIXTURE_PATH)},
          expectedPaths: ${JSON.stringify(FIDELITY_EXPECTED_PATHS)},
          pageCount: pages.length,
          rawCreated: true
        };
      } catch (err) {
        return {
          ownershipClaimed,
          root: ${JSON.stringify(FIDELITY_FIXTURE_ROOT)},
          selectedPath: ${JSON.stringify(FIDELITY_SELECTED_PATH)},
          rawPath: ${JSON.stringify(SOURCE_FIXTURE_PATH)},
          expectedPaths: ${JSON.stringify(FIDELITY_EXPECTED_PATHS)},
          fixtureError: String(err?.stack || err?.message || err)
        };
      }
    })()
  `, 'create_fixture');
}

async function cleanupFixture(client) {
  return evaluateWithDiagnostics(client, `
    (async () => {
      const appApi = window.appApi;
      const expectedPaths = new Set(${JSON.stringify(FIDELITY_EXPECTED_PATHS)});
      const rows = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      const owned = (rows || []).filter((row) => expectedPaths.has(String(row?.path || '')));
      for (const row of owned) {
        const pathValue = String(row?.path || '');
        if (!expectedPaths.has(pathValue)) throw new Error('fixture_cleanup_unowned_path:' + pathValue);
        const stored = await appApi.wikiGetDoc({ path: pathValue });
        if (!Array.isArray(stored?.tags) || !stored.tags.includes('fidelity')) {
          throw new Error('fixture_cleanup_ownership_mismatch:' + pathValue);
        }
      }
      for (const row of owned) await appApi.wikiDeleteDoc({ path: String(row.path) });
      const rawRows = await appApi.wikiListDocs({ layer: 'raw', status: 'active', limit: 1000 });
      const ownedRaw = (rawRows || []).find((row) => String(row?.path || '') === ${JSON.stringify(SOURCE_FIXTURE_PATH)});
      if (ownedRaw) {
        const storedRaw = await appApi.wikiGetDoc({ path: ${JSON.stringify(SOURCE_FIXTURE_PATH)} });
        if (!Array.isArray(storedRaw?.tags) || !storedRaw.tags.includes('source-contrast')) {
          throw new Error('fixture_cleanup_ownership_mismatch:' + ${JSON.stringify(SOURCE_FIXTURE_PATH)});
        }
        await appApi.wikiDeleteDoc({ path: ${JSON.stringify(SOURCE_FIXTURE_PATH)} });
      }
      for (const name of ${JSON.stringify(FIDELITY_TOP_LEVEL_FOLDERS)}) {
        await appApi.wikiDeleteFolder({ layer: 'wiki', path: 'wiki/' + name });
      }
      const remaining = await appApi.wikiListDocs({ layer: 'wiki', status: 'active', limit: 1000 });
      if ((remaining || []).some((row) => expectedPaths.has(String(row?.path || '')))) throw new Error('fixture_cleanup_failed:' + ${JSON.stringify(FIDELITY_FIXTURE_ROOT)});
      const remainingRaw = await appApi.wikiListDocs({ layer: 'raw', status: 'active', limit: 1000 });
      if ((remainingRaw || []).some((row) => String(row?.path || '') === ${JSON.stringify(SOURCE_FIXTURE_PATH)})) throw new Error('fixture_cleanup_failed:' + ${JSON.stringify(SOURCE_FIXTURE_PATH)});
      return { removed: true, removedDocumentCount: owned.length + (ownedRaw ? 1 : 0) };
    })()
  `, 'cleanup_fixture');
}

async function prepareReferenceState(client) {
  await setViewport(client, 1586, 992);
  const visibleState = await evaluateWithDiagnostics(client, `
    (async () => {
      const selectedPath = ${JSON.stringify(FIDELITY_SELECTED_PATH)};
      const fixtureRoot = ${JSON.stringify(FIDELITY_FIXTURE_ROOT)};
      const folderPaths = ['wiki/security', fixtureRoot];
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(100);
        }
        throw new Error('reference_state_timeout:' + label);
      };
      const knowledgeTrigger = await waitFor('knowledge_trigger', () => document.querySelector('[data-view="knowledge"]'));
      knowledgeTrigger.click();
      await waitFor('knowledge_view', () => document.body.dataset.activeView === 'knowledge');
      const wikiTrigger = await waitFor('wiki_trigger', () => document.querySelector('[data-knowledge-tab="wiki"]'));
      wikiTrigger.click();
      let search = await waitFor('wiki_search', () => document.getElementById('wikiDocSearch'));
      search.value = '';
      search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }));
      search = await waitFor('cleared_search', () => {
        const current = document.getElementById('wikiDocSearch');
        return current && current.value === '' ? current : null;
      });
      search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
      search = await waitFor('cleared_search_results', () => {
        const current = document.getElementById('wikiDocSearch');
        return current && current.value === '' && !document.getElementById('knowledgeWikiSearchResults') ? current : null;
      });
      document.querySelector('.wiki-document-info-drawer [data-wiki-close-overlays]')?.click();
      document.querySelector('[data-wiki-close-explorer-drawer]')?.click();
      document.querySelector('[data-wiki-toggle-explorer="expand"]')?.click();
      await waitFor('explorer_open', () => !document.querySelector('.knowledge-stage-body.wiki-explorer-collapsed'));
      await waitFor('drawer_closed', () => document.querySelector('.knowledge-stage-body')?.getAttribute('data-explorer-drawer') !== 'open');
      await waitFor('document_info_closed', () => !document.querySelector('.wiki-document-info-drawer'));
      for (const folderPath of folderPaths) {
        const toggle = await waitFor('folder_toggle:' + folderPath, () => [...document.querySelectorAll('[data-wiki-toggle-tree]')]
          .find((element) => String(element.dataset.wikiToggleTree || '') === folderPath));
        if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
        await waitFor('folder_expanded:' + folderPath, () => [...document.querySelectorAll('[data-wiki-toggle-tree]')]
          .find((element) => String(element.dataset.wikiToggleTree || '') === folderPath && element.getAttribute('aria-expanded') === 'true'));
      }
      const row = await waitFor('selected_row', () => [...document.querySelectorAll('[data-wiki-select-doc]')]
        .find((element) => String(element.dataset.wikiSelectDoc || '') === selectedPath));
      row.click();
      await waitFor('selected_title', () => document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() === ${JSON.stringify(FIDELITY_DISPLAY_TITLE)});
      await waitFor('five_nested_documents', () => [...document.querySelectorAll('[data-wiki-select-doc]')]
        .filter((element) => String(element.dataset.wikiSelectDoc || '').startsWith(fixtureRoot + '/')).length === 5);
      await waitFor('markdown_table', () => {
        const host = [...document.querySelectorAll('[data-wiki-markdown-doc]')]
          .find((element) => String(element.dataset.wikiMarkdownDoc || '') === selectedPath);
        return host?.querySelector('.markdown-viewer table');
      });
      await waitFor('markdown_prose', () => {
        const host = [...document.querySelectorAll('[data-wiki-markdown-doc]')]
          .find((element) => String(element.dataset.wikiMarkdownDoc || '') === selectedPath);
        return host?.querySelector('.markdown-viewer p');
      });
      await wait(750);
      await waitFor('stable_markdown', () => {
        const host = [...document.querySelectorAll('[data-wiki-markdown-doc]')]
          .find((element) => String(element.dataset.wikiMarkdownDoc || '') === selectedPath);
        return host?.querySelector('.markdown-viewer p') && host?.querySelector('.markdown-viewer table') ? host : null;
      });
      return {
        selectedPath: document.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || '',
        search: document.getElementById('wikiDocSearch')?.value || '',
        documentInfoOpen: Boolean(document.querySelector('.wiki-document-info-drawer')),
        explorerCollapsed: Boolean(document.querySelector('.knowledge-stage-body.wiki-explorer-collapsed')),
        explorerDrawerOpen: document.querySelector('.knowledge-stage-body')?.getAttribute('data-explorer-drawer') === 'open',
        visibleNestedDocumentCount: [...document.querySelectorAll('[data-wiki-select-doc]')]
          .filter((element) => String(element.dataset.wikiSelectDoc || '').startsWith(fixtureRoot + '/')).length,
        displayedTitle: document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() || '',
        markdownTableCount: document.querySelectorAll('[data-wiki-markdown-doc] .markdown-viewer table').length
      };
    })()
  `, 'prepare_reference_state');
  assert(visibleState.selectedPath === FIDELITY_SELECTED_PATH, `selected document changed: ${visibleState.selectedPath}`);
  assert(visibleState.search === '', `reference capture search must be inactive: ${visibleState.search}`);
  assert(visibleState.documentInfoOpen === false, 'reference capture Document Info must be closed');
  assert(visibleState.explorerCollapsed === false, 'reference capture explorer must be expanded');
  assert(visibleState.explorerDrawerOpen === false, 'reference capture explorer drawer must be closed');
  assert(visibleState.visibleNestedDocumentCount === 5, `nested document count changed: ${visibleState.visibleNestedDocumentCount}`);
  assert(visibleState.displayedTitle === FIDELITY_DISPLAY_TITLE, `selected title changed: ${visibleState.displayedTitle}`);
  assert(visibleState.markdownTableCount > 0, 'selected Markdown table was not rendered');
  return visibleState;
}

async function collectEvidence(client) {
  return evaluateWithDiagnostics(client, `(() => {
    const rectFor = (element) => {
      if (!element) return null;
      const value = element.getBoundingClientRect();
      return { left: Math.round(value.left), top: Math.round(value.top), right: Math.round(value.right), bottom: Math.round(value.bottom), width: Math.round(value.width), height: Math.round(value.height) };
    };
    const getRect = (selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('evidence_selector_missing:' + selector);
      return rectFor(element);
    };
    const buttonContentEvidence = (selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('button_evidence_selector_missing:' + selector);
      const style = getComputedStyle(element);
      const buttonRect = rectFor(element);
      const children = [...element.children].map((child) => rectFor(child));
      const buttonCenter = (buttonRect.top + buttonRect.bottom) / 2;
      return {
        display: style.display,
        alignItems: style.alignItems,
        justifyContent: style.justifyContent,
        children,
        maxVerticalCenterDelta: children.length
          ? Math.max(...children.map((child) => Math.abs(((child.top + child.bottom) / 2) - buttonCenter)))
          : 0
      };
    };
    const controls = ['.knowledge-tab-switch', '#knowledgeGlobalSearch', '[data-knowledge-open-document-list]', '[data-knowledge-add-data]'].map((selector) => ({ selector, left: getRect(selector).left }));
    const tabSwitch = getRect('.knowledge-tab-switch');
    const activeTab = getRect('.knowledge-tab-switch [data-knowledge-tab].active');
    const editAction = document.querySelector('.wiki-reader-edit-action');
    const infoAction = document.querySelector('.wiki-reader-info-action');
    const infoIcon = infoAction?.querySelector('.wiki-ui-icon');
    const markdownHost = document.querySelector('[data-wiki-markdown-doc]');
    const prose = getRect('.wiki-page-markdown-section .markdown-viewer p');
    const codeShell = getRect('.wiki-page-markdown-section .markdown-code-shell');
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      globalNav: getRect('.side-nav'), commandBar: getRect('.knowledge-shell-header'), explorer: getRect('.knowledge-sidebar'), reader: getRect('.knowledge-detail'),
      detailHost: getRect('.knowledge-detail-host'), readerCard: getRect('.wiki-page-detail-card'), readerLayout: getRect('.wiki-page-detail-layout'), readerMain: getRect('.wiki-page-main'), readerContent: getRect('.wiki-reader-content'),
      title: getRect('.wiki-page-title-block h2'), search: getRect('#wikiDocSearch'), documentListButton: getRect('[data-knowledge-open-document-list]'), addDataButton: getRect('[data-knowledge-add-data]'),
      commandBarBorderBottomWidth: getComputedStyle(document.querySelector('.knowledge-shell-header')).borderBottomWidth,
      tabSwitch,
      activeTab,
      activeTabContained: activeTab.left > tabSwitch.left && activeTab.top > tabSwitch.top && activeTab.right < tabSwitch.right && activeTab.bottom < tabSwitch.bottom,
      documentListContent: buttonContentEvidence('[data-knowledge-open-document-list]'),
      addDataContent: buttonContentEvidence('[data-knowledge-add-data]'),
      editAction: rectFor(editAction),
      infoAction: rectFor(infoAction),
      readerActionsShareParent: Boolean(editAction && infoAction && editAction.parentElement === infoAction.parentElement && editAction.parentElement?.classList.contains('wiki-page-header-badges')),
      infoActionContent: buttonContentEvidence('.wiki-reader-info-action'),
      infoIconCodePoint: infoIcon?.textContent?.codePointAt(0) || 0,
      markdownDocument: getRect('.wiki-page-markdown-section .markdown-document'),
      markdownLayoutTier: markdownHost?.dataset.layout || '',
      markdownContentMaxWidth: markdownHost?.style.getPropertyValue('--markdown-content-max-width') || '',
      markdownProseMaxWidth: markdownHost?.style.getPropertyValue('--markdown-prose-max-width') || '',
      prose,
      codeShell,
      searchActive: Boolean(String(document.getElementById('wikiDocSearch')?.value || '').trim()),
      visibleNestedDocumentCount: [...document.querySelectorAll('[data-wiki-select-doc]')].filter((row) => String(row.dataset.wikiSelectDoc || '').startsWith(${JSON.stringify(`${FIDELITY_FIXTURE_ROOT}/`)})).length,
      displayedTitle: document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() || '',
      documentInfoOpen: Boolean(document.querySelector('.wiki-document-info-drawer')),
      commandBarControlOrder: controls
    };
  })()`, 'collect_evidence');
}

async function exerciseSearchResultHydration(client) {
  return evaluateWithDiagnostics(client, `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 15000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(50);
        }
        throw new Error('search_hydration_timeout:' + label);
      };
      let search = await waitFor('search', () => document.getElementById('wikiDocSearch'));
      search.value = ${JSON.stringify(SEARCH_HYDRATION_TITLE)};
      search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ${JSON.stringify(SEARCH_HYDRATION_TITLE)} }));
      search = await waitFor('search_after_input', () => document.getElementById('wikiDocSearch'));
      search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      const host = await waitFor('hydrated_markdown', () => {
        const candidate = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(${JSON.stringify(SEARCH_HYDRATION_PATH)}) + '"]');
        return candidate?.querySelector('.markdown-document')?.textContent?.trim() ? candidate : null;
      });
      return {
        selectedPath: host.dataset.wikiMarkdownDoc || '',
        emptyVisible: Boolean(host.querySelector('.empty-note')),
        loadingVisible: Boolean(document.querySelector('.wiki-reader-skeleton')),
        errorVisible: Boolean(document.querySelector('.wiki-document-error'))
      };
    })()
  `, 'exercise_search_result_hydration');
}

async function collectDocumentInfoEvidence(client) {
  return evaluateWithDiagnostics(client, `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 10000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(50);
        }
        throw new Error('document_info_timeout:' + label);
      };
      document.querySelector('[data-wiki-toggle-document-info]')?.click();
      const drawer = await waitFor('drawer', () => document.querySelector('.wiki-document-info-drawer'));
      const rows = [...drawer.querySelectorAll('.wiki-inspector-meta > div')].map((row) => {
        const rect = row.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width };
      });
      const evidence = {
        clientWidth: drawer.clientWidth,
        scrollWidth: drawer.scrollWidth,
        horizontalOverflow: Math.max(0, drawer.scrollWidth - drawer.clientWidth),
        rowsContained: rows.every((row) => row.left >= drawer.getBoundingClientRect().left - 1 && row.right <= drawer.getBoundingClientRect().right + 1)
      };
      drawer.querySelector('[data-wiki-close-overlays]')?.click();
      await waitFor('closed', () => !document.querySelector('.wiki-document-info-drawer'));
      return evidence;
    })()
  `, 'collect_document_info_evidence');
}

async function prepareSourceContrastState(client) {
  await setViewport(client, 1586, 992);
  return evaluateWithDiagnostics(client, `
    (async () => {
      const rawPath = ${JSON.stringify(SOURCE_FIXTURE_PATH)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(100);
        }
        throw new Error('source_contrast_state_timeout:' + label);
      };
      const parseColor = (value) => {
        const parts = String(value || '').match(/[\\d.]+/g)?.map(Number) || [];
        return { r: parts[0] || 0, g: parts[1] || 0, b: parts[2] || 0, a: parts.length > 3 ? parts[3] : 1 };
      };
      const composite = (foreground, background) => {
        const alpha = foreground.a + background.a * (1 - foreground.a);
        if (!alpha) return { r: 0, g: 0, b: 0, a: 0 };
        return {
          r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha,
          g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha,
          b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha,
          a: alpha
        };
      };
      const effectiveBackground = (element) => {
        let result = parseColor(getComputedStyle(element).backgroundColor);
        let parent = element.parentElement;
        while (result.a < 0.999 && parent) {
          result = composite(result, parseColor(getComputedStyle(parent).backgroundColor));
          parent = parent.parentElement;
        }
        return result.a < 0.999 ? composite(result, { r: 255, g: 255, b: 255, a: 1 }) : result;
      };
      const luminance = (color) => {
        const channel = (value) => {
          const normalized = value / 255;
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      };
      const styleEvidence = (selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error('source_contrast_selector_missing:' + selector);
        const style = getComputedStyle(element);
        const foreground = parseColor(style.color);
        const background = effectiveBackground(element);
        const light = luminance(foreground);
        const dark = luminance(background);
        return {
          selector,
          color: style.color,
          backgroundColor: style.backgroundColor,
          effectiveBackground: background,
          backgroundLuminance: dark,
          contrast: (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
        };
      };

      const rawTrigger = await waitFor('raw_trigger', () => document.querySelector('[data-knowledge-tab="raw"]'));
      rawTrigger.click();
      await waitFor('raw_tab', () => document.querySelector('[data-knowledge-tab="raw"].active'));
      const search = await waitFor('raw_search', () => document.getElementById('wikiRawSearch'));
      if (search.value !== '') {
        search.value = '';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }));
      }
      const row = await waitFor('raw_row', () => [...document.querySelectorAll('[data-wiki-select-doc]')]
        .find((element) => String(element.dataset.wikiSelectDoc || '') === rawPath));
      row.click();
      await waitFor('source_editor', () => [...document.querySelectorAll('[data-wiki-source-body]')]
        .find((element) => String(element.dataset.wikiSourceBody || '') === rawPath));
      await waitFor('source_meter', () => document.querySelector('[data-wiki-raw-body-size-meter]'));

      return {
        selectedPath: [...document.querySelectorAll('[data-wiki-source-body]')]
          .find((element) => String(element.dataset.wikiSourceBody || '') === rawPath)?.dataset.wikiSourceBody || '',
        tree: styleEvidence('.wiki-source-tree-section'),
        textarea: styleEvidence('[data-wiki-source-body]'),
        meter: styleEvidence('[data-wiki-raw-body-size-meter]')
      };
    })()
  `, 'prepare_source_contrast_state');
}

async function prepareResponsiveReferenceState(client, width, height, options: any = {}) {
  await setViewport(client, width, height);
  return evaluateWithDiagnostics(client, `
    (async () => {
      const selectedPath = ${JSON.stringify(FIDELITY_SELECTED_PATH)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(100);
        }
        throw new Error('responsive_state_timeout:' + label);
      };
      const search = await waitFor('wiki_search', () => document.getElementById('wikiDocSearch'));
      if (search.value !== '') {
        search.value = '';
        search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }));
      }
      document.querySelector('.wiki-document-info-drawer [data-wiki-close-overlays]')?.click();
      if (${Boolean(options.openExplorer)}) {
        const stage = await waitFor('drawer_layout', () => matchMedia('(min-width: 761px) and (max-width: 1180px)').matches
          ? document.querySelector('.knowledge-stage-body')
          : null);
        const listButton = await waitFor('document_list', () => document.querySelector('[data-knowledge-open-document-list]'));
        if (stage.dataset.explorerDrawer !== 'open') listButton.click();
        await waitFor('explorer_drawer_open', () => document.querySelector('.knowledge-stage-body')?.dataset.explorerDrawer === 'open');
      } else {
        document.querySelector('[data-wiki-close-explorer-drawer]')?.click();
        if (document.querySelector('.knowledge-stage-body')?.dataset.mobilePane !== 'detail') {
          const selectedRow = await waitFor('selected_mobile_row', () => [...document.querySelectorAll('[data-wiki-select-doc]')]
            .find((element) => String(element.dataset.wikiSelectDoc || '') === selectedPath));
          selectedRow.click();
        }
        await waitFor('detail_pane', () => document.querySelector('.knowledge-stage-body')?.dataset.mobilePane === 'detail');
      }
      await waitFor('selected_title', () => document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() === ${JSON.stringify(FIDELITY_DISPLAY_TITLE)});
      await waitFor('selected_path', () => document.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc === selectedPath);
      const body = document.body.getBoundingClientRect();
      const sidebar = document.querySelector('.knowledge-sidebar')?.getBoundingClientRect();
      const detail = document.querySelector('.knowledge-detail')?.getBoundingClientRect();
      const rect = (element) => {
        const value = element?.getBoundingClientRect();
        return value ? { left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height } : null;
      };
      const commandBar = rect(document.querySelector('.knowledge-shell-toolbar'));
      const commandControls = [
        document.querySelector('.knowledge-tab-switch'),
        document.querySelector('.knowledge-global-search:not(.hidden)'),
        document.querySelector('.knowledge-shell-action-buttons')
      ].filter(Boolean).map((element) => ({ className: element.className, ...rect(element) }));
      const overlaps = commandControls.flatMap((first, index) => commandControls.slice(index + 1).map((second) => ({
        first: first.className,
        second: second.className,
        area: Math.max(0, Math.min(first.right, second.right) - Math.max(first.left, second.left))
          * Math.max(0, Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top))
      }))).filter((item) => item.area > 1);
      return {
        viewport: { width: innerWidth, height: innerHeight },
        selectedPath: document.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || '',
        explorerDrawer: document.querySelector('.knowledge-stage-body')?.dataset.explorerDrawer || '',
        mobilePane: document.querySelector('.knowledge-stage-body')?.dataset.mobilePane || '',
        documentListExpanded: document.querySelector('[data-knowledge-open-document-list]')?.getAttribute('aria-expanded') || '',
        backdropVisible: (() => {
          const element = document.querySelector('.wiki-explorer-drawer-backdrop');
          return Boolean(element && !element.hidden && getComputedStyle(element).display !== 'none');
        })(),
        sidebarWidth: Math.round(sidebar?.width || 0),
        detailWidth: Math.round(detail?.width || 0),
        documentOverflowX: Math.max(0, Math.round(document.documentElement.scrollWidth - body.width)),
        commandBar,
        commandControls,
        commandControlOverlaps: overlaps,
        commandControlsContained: commandControls.every((control) => control.left >= commandBar.left - 1 && control.right <= commandBar.right + 1),
        commandControlRows: new Set(commandControls.map((control) => Math.round(control.top))).size,
        commandControlsStacked: commandControls.every((control, index) => index === 0 || control.top >= commandControls[index - 1].bottom - 1),
        mobileBackVisible: (() => {
          const element = document.querySelector('[data-knowledge-mobile-back]');
          return Boolean(element && getComputedStyle(element).display !== 'none');
        })()
      };
    })()
  `, `prepare_responsive_reference_state_${width}`);
}

async function exerciseResponsiveExplorerControls(client, mode) {
  return evaluateWithDiagnostics(client, `
    (async () => {
      const mode = ${JSON.stringify(mode)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 10000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(50);
        }
        throw new Error('responsive_control_timeout:' + label);
      };
      const stage = await waitFor('stage', () => document.querySelector('.knowledge-stage-body'));
      const listButton = await waitFor('list_button', () => document.querySelector('[data-knowledge-open-document-list]'));
      const explorerButton = await waitFor('explorer_button', () => document.querySelector('[data-wiki-toggle-explorer="collapse"]'));
      explorerButton.click();
      if (mode === 'drawer') {
        await waitFor('drawer_closed', () => stage.dataset.explorerDrawer === 'closed');
      } else {
        await waitFor('detail_after_explorer_close', () => stage.dataset.mobilePane === 'detail');
      }
      const afterExplorerClose = {
        explorerDrawer: stage.dataset.explorerDrawer || '',
        mobilePane: stage.dataset.mobilePane || '',
        expanded: listButton.getAttribute('aria-expanded') || ''
      };
      listButton.click();
      if (mode === 'drawer') {
        await waitFor('drawer_reopened', () => stage.dataset.explorerDrawer === 'open');
      } else {
        await waitFor('list_opened', () => stage.dataset.mobilePane === 'list');
      }
      const afterListOpen = {
        explorerDrawer: stage.dataset.explorerDrawer || '',
        mobilePane: stage.dataset.mobilePane || '',
        expanded: listButton.getAttribute('aria-expanded') || ''
      };
      listButton.click();
      if (mode === 'drawer') {
        await waitFor('drawer_closed_from_list_button', () => stage.dataset.explorerDrawer === 'closed');
      } else {
        await waitFor('detail_restored', () => stage.dataset.mobilePane === 'detail');
      }
      return {
        afterExplorerClose,
        afterListOpen,
        afterListClose: {
          explorerDrawer: stage.dataset.explorerDrawer || '',
          mobilePane: stage.dataset.mobilePane || '',
          expanded: listButton.getAttribute('aria-expanded') || ''
        }
      };
    })()
  `, `exercise_responsive_explorer_controls_${mode}`);
}

function assertEvidence(evidence) {
  assertNear(evidence.globalNav.width, 232, 4, 'global navigation width');
  assertNear(evidence.commandBar.height, 70, 4, 'Knowledge command bar height');
  assertNear(evidence.explorer.left, 232, 4, 'document explorer left edge');
  assertNear(evidence.explorer.width, 268, 4, 'document explorer width');
  assertNear(evidence.reader.left, 500, 4, 'reader left edge');
  assert(evidence.searchActive === false, 'reference capture must show the folder tree');
  assert(evidence.visibleNestedDocumentCount === 5, 'Suricata folder must show five document rows');
  assert(evidence.displayedTitle === FIDELITY_DISPLAY_TITLE, `displayed title changed: ${evidence.displayedTitle}`);
  assert(evidence.documentInfoOpen === false, 'Document Info must be closed');
  assert(evidence.activeTabContained === true, `active Knowledge tab must stay inside its background: ${JSON.stringify({ switch: evidence.tabSwitch, active: evidence.activeTab })}`);
  assert(evidence.commandBarBorderBottomWidth === '0px', `Knowledge command bar divider must be removed: ${evidence.commandBarBorderBottomWidth}`);
  for (const [label, content] of [
    ['Document List', evidence.documentListContent],
    ['Add Data', evidence.addDataContent],
    ['Document Info', evidence.infoActionContent]
  ]) {
    assert(['flex', 'inline-flex'].includes(content.display), `${label} content must use a flex layout: ${JSON.stringify(content)}`);
    assert(content.alignItems === 'center' && content.justifyContent === 'center', `${label} content must be centered: ${JSON.stringify(content)}`);
    assert(content.maxVerticalCenterDelta <= 1, `${label} icon and text are vertically misaligned: ${JSON.stringify(content)}`);
  }
  assert(evidence.readerActionsShareParent === true, 'Edit and Document Info must share the reader header action group');
  assert(evidence.editAction.right <= evidence.infoAction.left, `Edit must be left of Document Info: ${JSON.stringify({ edit: evidence.editAction, info: evidence.infoAction })}`);
  assert(evidence.infoIconCodePoint === 0xE70D, `Document Info must use the Segoe chevron-down icon: ${evidence.infoIconCodePoint}`);
  assert(['cinema', 'wide', 'cozy', 'compact'].includes(evidence.markdownLayoutTier), `Knowledge Markdown layout tier missing: ${evidence.markdownLayoutTier}`);
  assert(Boolean(evidence.markdownContentMaxWidth) && Boolean(evidence.markdownProseMaxWidth), `Knowledge Markdown responsive metrics missing: ${JSON.stringify({ content: evidence.markdownContentMaxWidth, prose: evidence.markdownProseMaxWidth })}`);
  assertNear(evidence.codeShell.width, evidence.prose.width, 1, 'Markdown code block prose width');
  assertNear(evidence.codeShell.left, evidence.prose.left, 1, 'Markdown block left alignment');
  assert(evidence.codeShell.right <= evidence.readerContent.right + 1, `Markdown code block escapes reader content: ${JSON.stringify({ code: evidence.codeShell, reader: evidence.readerContent })}`);
  const lefts = evidence.commandBarControlOrder.map((control) => control.left);
  assert(lefts.every((left, index) => index === 0 || left > lefts[index - 1]), `command bar controls out of order: ${JSON.stringify(evidence.commandBarControlOrder)}`);
}

function assertSourceContrast(evidence) {
  assert(evidence.selectedPath === SOURCE_FIXTURE_PATH, `Source selection changed: ${evidence.selectedPath}`);
  for (const item of [evidence.textarea, evidence.meter]) {
    assert(item.contrast >= 4.5, `${item.selector} contrast is ${item.contrast.toFixed(2)}:1 (${item.color} on ${item.backgroundColor})`);
  }
  for (const item of [evidence.tree, evidence.textarea, evidence.meter]) {
    assert(item.backgroundLuminance < 0.35, `${item.selector} resolved to a light surface (${item.backgroundColor})`);
  }
}

async function capture(client, fileName = 'knowledge-reader-1586x992.png', options: any = {}) {
  await client.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur(); true;");
  await sleep(40);
  fs.mkdirSync(outputDir, { recursive: true });
  const screenshot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const filePath = path.join(outputDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
  assert(fs.statSync(filePath).size > 0, 'empty knowledge reader fidelity capture');
  if (options.restoreExplorerFocus) {
    await client.evaluate("document.querySelector('[data-knowledge-open-document-list]')?.focus(); true;");
  }
  return filePath;
}

async function runFidelity(port) {
  await waitForDebugger(port);
  const page = await pickPageTarget(port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  let fixture = null;
  let cleanup = null;
  let failure = null;
  let evidence = null;
  let capturePath = '';
  let stage = 'connect';
  try {
    stage = 'enable_cdp';
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    stage = 'initial_reload';
    await client.send('Page.reload');
    await waitForReady(client);
    stage = 'create_fixture';
    fixture = await createFixture(client);
    assert(!fixture?.fixtureError, `fixture setup failed: ${fixture?.fixtureError}`);
    assert(fixture?.ownershipClaimed === true, `fixture ownership was not claimed: ${JSON.stringify(fixture)}`);
    assert(fixture?.pageCount === 5, `fixture page count changed: ${JSON.stringify(fixture)}`);
    assert(fixture?.rawCreated === true, `Source fixture was not created: ${JSON.stringify(fixture)}`);
    stage = 'fixture_reload';
    await client.send('Page.reload');
    await waitForReady(client);
    const menuViews = await evaluateWithDiagnostics(client, "[...document.querySelectorAll('#menu [data-view]')].map((element) => element.dataset.view || '')", 'fixture_reload_menu_boundary');
    assert(menuViews.includes('knowledge'), `knowledge menu trigger missing after fixture reload: ${JSON.stringify(menuViews)}`);
    stage = 'prepare_reference_state';
    await prepareReferenceState(client);
    stage = 'search_result_hydration';
    const searchHydration = await exerciseSearchResultHydration(client);
    assert(searchHydration.selectedPath === SEARCH_HYDRATION_PATH, `search hydration selected the wrong document: ${JSON.stringify(searchHydration)}`);
    assert(searchHydration.emptyVisible === false && searchHydration.loadingVisible === false && searchHydration.errorVisible === false, `search result did not hydrate cleanly: ${JSON.stringify(searchHydration)}`);
    stage = 'restore_reference_state';
    await prepareReferenceState(client);
    stage = 'collect_evidence';
    evidence = await collectEvidence(client);
    const documentInfo = await collectDocumentInfoEvidence(client);
    assert(documentInfo.horizontalOverflow <= 1, `Document Info drawer has horizontal overflow: ${JSON.stringify(documentInfo)}`);
    assert(documentInfo.rowsContained === true, `Document Info metadata rows escape the drawer: ${JSON.stringify(documentInfo)}`);
    stage = 'capture';
    capturePath = await capture(client);
    fs.writeFileSync(path.join(outputDir, 'knowledge-reader-1586x992.geometry.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    assertEvidence(evidence);
    stage = 'responsive_1024';
    const responsive1024 = await prepareResponsiveReferenceState(client, 1024, 800, { openExplorer: true });
    assert(responsive1024.selectedPath === FIDELITY_SELECTED_PATH, `1024 selected document changed: ${responsive1024.selectedPath}`);
    assert(responsive1024.explorerDrawer === 'open' && responsive1024.documentListExpanded === 'true', `1024 explorer drawer state changed: ${JSON.stringify(responsive1024)}`);
    assert(responsive1024.backdropVisible === true && responsive1024.sidebarWidth > 0, `1024 explorer drawer is not visible: ${JSON.stringify(responsive1024)}`);
    assert(responsive1024.documentOverflowX <= 1, `1024 horizontal overflow: ${responsive1024.documentOverflowX}`);
    assert(responsive1024.commandControlOverlaps.length === 0, `1024 command bar controls overlap: ${JSON.stringify(responsive1024.commandControlOverlaps)}`);
    assert(responsive1024.commandControlsContained === true, `1024 command bar controls escape the toolbar: ${JSON.stringify(responsive1024.commandControls)}`);
    const capture1024 = await capture(client, 'knowledge-reader-1024x800.png', { restoreExplorerFocus: true });
    const controls1024 = await exerciseResponsiveExplorerControls(client, 'drawer');
    assert(controls1024.afterExplorerClose.explorerDrawer === 'closed' && controls1024.afterExplorerClose.expanded === 'false', `1024 explorer collapse did not close the drawer: ${JSON.stringify(controls1024)}`);
    assert(controls1024.afterListOpen.explorerDrawer === 'open' && controls1024.afterListOpen.expanded === 'true', `1024 Document List did not reopen the drawer: ${JSON.stringify(controls1024)}`);
    assert(controls1024.afterListClose.explorerDrawer === 'closed' && controls1024.afterListClose.expanded === 'false', `1024 Document List did not close the drawer: ${JSON.stringify(controls1024)}`);
    stage = 'responsive_760';
    const responsive760 = await prepareResponsiveReferenceState(client, 760, 900);
    assert(responsive760.selectedPath === FIDELITY_SELECTED_PATH, `760 selected document changed: ${responsive760.selectedPath}`);
    assert(responsive760.mobilePane === 'detail' && responsive760.detailWidth > 0 && responsive760.sidebarWidth === 0, `760 detail pane changed: ${JSON.stringify(responsive760)}`);
    assert(responsive760.documentListExpanded === 'false', `760 Document List must reflect the detail pane: ${JSON.stringify(responsive760)}`);
    assert(responsive760.mobileBackVisible === false, '760 must use the persistent Document List control instead of a duplicate 목록으로 button');
    assert(responsive760.documentOverflowX <= 1, `760 horizontal overflow: ${responsive760.documentOverflowX}`);
    assert(responsive760.commandControlOverlaps.length === 0, `760 command bar controls overlap: ${JSON.stringify(responsive760.commandControlOverlaps)}`);
    assert(responsive760.commandControlsContained === true, `760 command bar controls escape the toolbar: ${JSON.stringify(responsive760.commandControls)}`);
    assert(responsive760.commandControlRows === 2, `760 command bar should use two compact rows: ${JSON.stringify(responsive760.commandControls)}`);
    const capture760 = await capture(client, 'knowledge-reader-760x900.png');
    const controls760 = await exerciseResponsiveExplorerControls(client, 'stack');
    assert(controls760.afterExplorerClose.mobilePane === 'detail' && controls760.afterExplorerClose.expanded === 'false', `760 explorer collapse did not keep detail visible: ${JSON.stringify(controls760)}`);
    assert(controls760.afterListOpen.mobilePane === 'list' && controls760.afterListOpen.expanded === 'true', `760 Document List did not open the list pane: ${JSON.stringify(controls760)}`);
    assert(controls760.afterListClose.mobilePane === 'detail' && controls760.afterListClose.expanded === 'false', `760 Document List did not restore the detail pane: ${JSON.stringify(controls760)}`);
    stage = 'responsive_560';
    const responsive560 = await prepareResponsiveReferenceState(client, 560, 900);
    assert(responsive560.selectedPath === FIDELITY_SELECTED_PATH, `560 selected document changed: ${responsive560.selectedPath}`);
    assert(responsive560.mobilePane === 'detail' && responsive560.detailWidth > 0 && responsive560.sidebarWidth === 0, `560 detail pane changed: ${JSON.stringify(responsive560)}`);
    assert(responsive560.documentListExpanded === 'false', `560 Document List must reflect the detail pane: ${JSON.stringify(responsive560)}`);
    assert(responsive560.mobileBackVisible === false, '560 must use the persistent Document List control instead of a duplicate 목록으로 button');
    assert(responsive560.documentOverflowX <= 1, `560 horizontal overflow: ${responsive560.documentOverflowX}`);
    assert(responsive560.commandControlOverlaps.length === 0, `560 command bar controls overlap: ${JSON.stringify(responsive560.commandControlOverlaps)}`);
    assert(responsive560.commandControlsContained === true, `560 command bar controls escape the toolbar: ${JSON.stringify(responsive560.commandControls)}`);
    assert(responsive560.commandControlRows === 3 && responsive560.commandControlsStacked === true, `560 command bar should use three stacked rows: ${JSON.stringify(responsive560.commandControls)}`);
    const capture560 = await capture(client, 'knowledge-reader-560x900.png');
    const controls560 = await exerciseResponsiveExplorerControls(client, 'stack');
    assert(controls560.afterExplorerClose.mobilePane === 'detail' && controls560.afterExplorerClose.expanded === 'false', `560 explorer collapse did not keep detail visible: ${JSON.stringify(controls560)}`);
    assert(controls560.afterListOpen.mobilePane === 'list' && controls560.afterListOpen.expanded === 'true', `560 Document List did not open the list pane: ${JSON.stringify(controls560)}`);
    assert(controls560.afterListClose.mobilePane === 'detail' && controls560.afterListClose.expanded === 'false', `560 Document List did not restore the detail pane: ${JSON.stringify(controls560)}`);
    stage = 'source_contrast';
    const sourceContrast = await prepareSourceContrastState(client);
    const sourceCapture = await capture(client, 'knowledge-source-1586x992.png');
    assertSourceContrast(sourceContrast);
    evidence.responsive = {
      '1024x800': { ...responsive1024, controls: controls1024 },
      '760x900': { ...responsive760, controls: controls760 },
      '560x900': { ...responsive560, controls: controls560 }
    };
    evidence.searchHydration = searchHydration;
    evidence.documentInfo = documentInfo;
    evidence.sourceContrast = sourceContrast;
    evidence.capturePaths = [capturePath, capture1024, capture760, capture560, sourceCapture];
    fs.writeFileSync(path.join(outputDir, 'knowledge-reader-1586x992.geometry.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  } catch (err) {
    failure = new Error(`${stage}:${err.message || err}`);
  } finally {
    if (fixture?.ownershipClaimed) {
      try {
        cleanup = await cleanupFixture(client);
      } catch (cleanupError) {
        failure = new Error(`${failure?.message || 'fidelity_run_failed'}; cleanup_fixture:${cleanupError?.message || cleanupError}`);
      }
    }
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
  if (failure) throw failure;
  return { ok: true, fixture, cleanup, evidence, capturePath };
}

async function main() {
  if (!process.argv.includes('--launch-isolated')) {
    const args = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(await runFidelity(args.port)));
    return;
  }
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv(portablePrefix);
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: repoRoot, env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = `${stderr}${String(chunk || '')}`.slice(-12000); });
  let result = null;
  let failure = null;
  try { result = await runFidelity(port); } catch (err) { failure = err; }
  finally {
    try {
      await stopElectron(child);
      await cleanupPortableDir(isolated.portableDir);
    } catch (cleanupError) {
      failure = new Error(`${failure?.message || 'fidelity_run_failed'}; isolated_cleanup:${cleanupError?.message || cleanupError}`);
    }
  }
  if (failure) { if (stderr) console.error(stderr); throw failure; }
  console.log(JSON.stringify({ ...result, isolatedPortableCleanup: true }));
}

main().catch((err) => { console.error(`SMOKE FAIL: ${err.message}`); process.exit(1); });
