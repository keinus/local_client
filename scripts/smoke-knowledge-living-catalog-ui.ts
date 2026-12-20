/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const electronPath = require('electron');
const { seedLegacyRawDocs } = require('./knowledge-legacy-fixture');
const { writeZipArchive } = require('../src/wiki/kbZipCodec');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  waitForDebugger,
  waitForEvaluation,
  pickPageTarget,
  ELECTRON_UI_SMOKE_FLAGS,
  CdpClient
} = require('./cdp-smoke-utils');

const repoRoot = path.resolve(__dirname, '..', '..');
const outputDir = path.join(repoRoot, 'output', 'knowledge-living-catalog');
const portablePrefix = 'local-rag-knowledge-living-catalog-';
const fixtureRoot = 'wiki/living-catalog-smoke';
const fixtureSourcePath = 'raw/living-catalog-smoke-reference.md';
const fixtureCollections = ['architecture', 'operations', 'research'];
const selectedPath = `${fixtureRoot}/operations/검색과 근거 설계.md`;
const kbRestorePath = 'wiki/living-catalog-restored.md';
const fixtureDocs = Array.from({ length: 32 }, (_unused, index) => {
  const number = index + 1;
  const collection = fixtureCollections[index % fixtureCollections.length];
  const title = index === 7 ? '검색과 근거 설계' : `지식 운영 노트 ${String(number).padStart(2, '0')}`;
  return {
    path: `${fixtureRoot}/${collection}/${title}.md`,
    title,
    category: collection === 'research' ? 'concept' : collection,
    summary: index === 7
      ? '개인 Wiki 검색, 근거 연결, 읽기 흐름을 한 문서에서 관리하기 위한 설계 기록입니다.'
      : `${collection} 컬렉션의 전문 지식 도서관 화면 검증 문서입니다.`,
    bodyMarkdown: [
      `# ${title}`,
      '',
      '## 개요',
      '',
      '지식을 수집한 뒤 다시 읽고 검색할 수 있도록 문맥과 출처를 함께 보존합니다.',
      '',
      '## 운영 원칙',
      '',
      '- 읽기와 편집 상태를 분리합니다.',
      '- 컬렉션과 검색 결과는 같은 목록 문법을 사용합니다.',
      '- Chat과 Agentic은 선택한 지식에서 이어지는 보조 도구입니다.',
      ...(index === 7 ? [
        '',
        '검색 근거는 연결된 Source에서 확인할 수 있습니다. [D1] <!-- [[raw/living-catalog-smoke-reference.md|Private Archive 검색 근거]] -->'
      ] : []),
      '',
      '## 점검표',
      '',
      '| 항목 | 상태 |',
      '| --- | --- |',
      '| 검색 문맥 | 유지 |',
      '| 읽기 위치 | 유지 |',
      '| 출처 최신성 | 확인 |'
    ].join('\n')
  };
});

async function evaluate(client, expression, label) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(`${label}:${result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'runtime_exception'}`);
  }
  return result.result?.value;
}

async function waitForReady(client) {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    const ready = await evaluate(client, `(() => ({
      complete: document.readyState === 'complete',
      api: Boolean(window.appApi),
      views: document.querySelectorAll('#menu [data-view]').length
    }))()`, 'ready').catch(() => null);
    if (ready?.complete && ready?.api && ready?.views === 4) {
      await sleep(500);
      return;
    }
    await sleep(120);
  }
  throw new Error('renderer_ready_timeout');
}

async function setViewport(client, width, height) {
  await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(180);
}

async function seedFixture(client) {
  return evaluate(client, `
    (async () => {
      const api = window.appApi;
      const root = ${JSON.stringify(fixtureRoot)};
      const sourcePath = ${JSON.stringify(fixtureSourcePath)};
      const selectedPath = ${JSON.stringify(selectedPath)};
      const docs = ${JSON.stringify(fixtureDocs)};
      const collections = ${JSON.stringify(fixtureCollections)};
      await api.wikiInit();
      const existing = await api.wikiListDocs({ layer: 'wiki', status: 'active', limit: 2000 });
      if ((existing || []).some((row) => String(row?.path || '').startsWith(root + '/'))) {
        throw new Error('fixture_path_collision:' + root);
      }
      await api.wikiCreateFolder({ layer: 'wiki', path: root, name: 'living-catalog-smoke' });
      for (const collection of collections) {
        await api.wikiCreateFolder({ layer: 'wiki', path: root + '/' + collection, name: collection });
      }
      const source = await api.wikiGetDoc({ path: sourcePath });
      if (!source) throw new Error('legacy_fixture_missing:' + sourcePath);
      for (let index = 0; index < docs.length; index += 1) {
        const doc = docs[index];
        await api.wikiCreateDoc({
          layer: 'wiki',
          path: doc.path,
          title: doc.title,
          type: doc.category,
          category: doc.category,
          summary: doc.summary,
          bodyMarkdown: doc.bodyMarkdown,
          tags: ['living-catalog-smoke', doc.category],
          status: 'active',
          sortOrder: (index + 1) * 10,
          sourceLinks: doc.path === selectedPath ? [{
            rawPath: sourcePath,
            rawRevision: Number(source?.source_revision || 1),
            rawHash: String(source?.content_hash || '')
          }] : [],
          managementMode: 'human_curated',
          editOrigin: 'ui_smoke_fixture',
          changeSummary: 'create Living Catalog UI fixture'
        });
      }
      return { root, count: docs.length };
    })()
  `, 'seed_fixture');
}

async function cleanupFixture(client) {
  return evaluate(client, `
    (async () => {
      const api = window.appApi;
      const root = ${JSON.stringify(fixtureRoot)};
      const sourcePath = ${JSON.stringify(fixtureSourcePath)};
      const collections = ${JSON.stringify(fixtureCollections)};
      const rows = await api.wikiListDocs({ layer: 'wiki', status: 'active', limit: 2000 });
      const owned = (rows || []).filter((row) => String(row?.path || '').startsWith(root + '/'));
      for (const row of owned) {
        const stored = await api.wikiGetDoc({ path: String(row.path || '') });
        if (!Array.isArray(stored?.tags) || !stored.tags.includes('living-catalog-smoke')) {
          throw new Error('fixture_ownership_mismatch:' + row.path);
        }
      }
      for (const row of owned) await api.wikiDeleteDoc({ path: String(row.path || '') });
      const source = await api.wikiGetDoc({ path: sourcePath });
      if (source) {
        if (!Array.isArray(source.tags) || !source.tags.includes('living-catalog-smoke')) {
          throw new Error('fixture_ownership_mismatch:' + sourcePath);
        }
        await api.wikiDeleteDoc({ path: sourcePath });
      }
      for (const collection of [...collections].reverse()) {
        await api.wikiDeleteFolder({ layer: 'wiki', path: root + '/' + collection });
      }
      await api.wikiDeleteFolder({ layer: 'wiki', path: root });
      return { removed: owned.length };
    })()
  `, 'cleanup_fixture');
}

async function openKnowledgeCatalog(client) {
  return evaluate(client, `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 30000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(80);
        }
        throw new Error('catalog_timeout:' + label);
      };
      (await waitFor('knowledge_trigger', () => document.querySelector('[data-view="knowledge"]'))).click();
      await waitFor('knowledge_view', () => document.body.dataset.activeView === 'knowledge');
      const all = await waitFor('all_navigation', () => document.querySelector('[data-knowledge-nav="all"]'));
      all.click();
      await waitFor('catalog_surface', () => document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface === 'catalog');
      await waitFor('catalog_rows', () => document.querySelectorAll('[data-wiki-catalog-open]').length >= ${fixtureDocs.length});
      return true;
    })()
  `, 'open_catalog');
}

async function collectCatalogEvidence(client) {
  return evaluate(client, `(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('missing:' + selector);
      const value = element.getBoundingClientRect();
      return { left: Math.round(value.left), top: Math.round(value.top), width: Math.round(value.width), height: Math.round(value.height), right: Math.round(value.right), bottom: Math.round(value.bottom) };
    };
    const body = document.body.getBoundingClientRect();
    return {
      theme: document.documentElement.dataset.theme,
      surface: document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface || '',
      globalNav: rect('.side-nav'),
      commandBar: rect('.knowledge-shell-header'),
      libraryRail: rect('.knowledge-sidebar'),
      catalog: rect('.knowledge-catalog'),
      utilityRail: rect('.knowledge-utility-rail'),
      rowCount: document.querySelectorAll('.knowledge-catalog-row').length,
      columnCount: document.querySelectorAll('.knowledge-catalog-table thead th').length,
      activeNavigation: document.querySelector('.knowledge-library-nav-item.active')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      questionActions: [...document.querySelectorAll('[data-knowledge-handoff]')].map((button) => button.textContent?.replace(/\s+/g, ' ').trim()),
      documentOverflowX: Math.max(0, Math.round(document.documentElement.scrollWidth - body.width)),
      tableOverflowX: Math.max(0, Math.round((document.querySelector('.knowledge-catalog-scroll')?.scrollWidth || 0) - (document.querySelector('.knowledge-catalog-scroll')?.clientWidth || 0)))
    };
  })()`, 'catalog_evidence');
}

async function exerciseCatalogScrollRaces(client) {
  const result = await evaluate(client, `(async () => {
    const selectedPath = ${JSON.stringify(selectedPath)};
    const scroll = () => document.querySelector('.knowledge-catalog-scroll');
    const setScroll = value => {
      const element = scroll();
      element.scrollTop = value;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    };
    const holdFrames = () => {
      const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
      const pending = new Map();
      let id = 0;
      window.requestAnimationFrame = callback => { pending.set(--id, callback); return id; };
      window.cancelAnimationFrame = token => { if (!pending.delete(token)) cancel.call(window, token); };
      return {
        flush() {
          const callbacks = [...pending.values()]; pending.clear();
          for (const callback of callbacks) callback(performance.now());
        },
        restore() {
          window.requestAnimationFrame = request; window.cancelAnimationFrame = cancel;
          for (const callback of pending.values()) request.call(window, callback);
        }
      };
    };
    setScroll(220);
    const initial = scroll().scrollTop;
    let afterRenders, afterNewScroll;
    const renders = holdFrames();
    try {
      // Two genuine workbench renders before the first frame can paint.
      document.querySelector('[data-knowledge-open-context]').click();
      document.querySelector('[data-knowledge-open-context]').click();
      renders.flush(); renders.flush();
      afterRenders = scroll().scrollTop;
      document.querySelector('[data-knowledge-open-context]').click();
      setScroll(80);
      renders.flush(); renders.flush();
      afterNewScroll = scroll().scrollTop;
    } finally { renders.restore(); }

    setScroll(220);
    document.querySelector('[data-wiki-catalog-open="' + CSS.escape(selectedPath) + '"]').click();
    const deadline = Date.now() + 15000;
    while (!document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(selectedPath) + '"] .markdown-document')) {
      if (Date.now() > deadline) throw new Error('scroll_regression_reader_timeout');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const returning = holdFrames();
    let afterReturnScroll, focusRestored, returnGeometry;
    try {
      document.querySelector('[data-knowledge-back-catalog]').click();
      setScroll(80);
      returnGeometry = { top: scroll().scrollTop, height: scroll().clientHeight, total: scroll().scrollHeight,
        rows: document.querySelectorAll('.knowledge-catalog-row').length,
        tableHeight: document.querySelector('.knowledge-catalog-table')?.getBoundingClientRect().height,
        surface: document.querySelector('.knowledge-stage-body').dataset.knowledgeSurface };
      returning.flush(); returning.flush();
      afterReturnScroll = scroll().scrollTop;
      focusRestored = document.activeElement?.dataset?.wikiCatalogOpen === selectedPath;
    } finally { returning.restore(); }

    const lateLoads = [];
    for (const focusTarget of ['returned-row', 'other-row', 'search']) {
      // Run open and Back in one JS turn: the real IPC response cannot settle before Back.
      document.querySelector('[data-wiki-catalog-open="' + CSS.escape(selectedPath) + '"]').click();
      document.querySelector('[data-knowledge-back-catalog]').click();
      setScroll(80);
      const beforeResponse = scroll();
      const focused = focusTarget === 'search' ? document.querySelector('#wikiDocSearch')
        : focusTarget === 'other-row' ? [...beforeResponse.querySelectorAll('[data-wiki-catalog-open]')]
          .find(row => row.dataset.wikiCatalogOpen !== selectedPath)
        : document.activeElement;
      focused.focus({ preventScroll: true });
      const expectedPath = focusTarget === 'returned-row' ? selectedPath : focused.dataset.wikiCatalogOpen || '';
      const expectedId = focused.id;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('late_doc_render_timeout')); }, 15000);
        const observer = new MutationObserver(() => {
          if (beforeResponse.isConnected) return;
          clearTimeout(timeout); observer.disconnect(); resolve(null);
        });
        observer.observe(document.querySelector('#knowledgeDetail'), { childList: true, subtree: true });
      });
      lateLoads.push({ focusTarget, top: scroll().scrollTop,
        focusPreserved: expectedPath ? document.activeElement?.dataset?.wikiCatalogOpen === expectedPath
          : document.activeElement?.id === expectedId });
    }
    setScroll(0);
    return { initial, afterRenders, afterNewScroll, afterReturnScroll, focusRestored, returnGeometry, lateLoads };
  })()`, 'catalog_scroll_races');
  assert(result.initial === 220, `scroll regression fixture must scroll:${JSON.stringify(result)}`);
  assert(result.afterRenders === 220, `overlapping renders lost catalog position:${JSON.stringify(result)}`);
  assert(result.afterNewScroll === 80, `a queued render overwrote newer scrolling:${JSON.stringify(result)}`);
  assert(result.afterReturnScroll === 80, `reader return overwrote newer scrolling:${JSON.stringify(result)}`);
  assert(result.focusRestored, `reader return lost keyboard focus:${JSON.stringify(result)}`);
  assert(result.lateLoads.every(item => item.top === 80 && item.focusPreserved),
    `late document response lost current scroll or focus:${JSON.stringify(result.lateLoads)}`);
  return result;
}

async function exerciseCatalogAndReader(client) {
  return evaluate(client, `
    (async () => {
      const selectedPath = ${JSON.stringify(selectedPath)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 20000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(70);
        }
        throw new Error('reader_timeout:' + label);
      };
      const favorite = await waitFor('favorite', () => document.querySelector('[data-wiki-toggle-favorite]'));
      favorite.click();
      await waitFor('favorite_on', () => document.querySelector('[data-wiki-toggle-favorite][aria-pressed="true"]'));
      document.querySelector('[data-knowledge-nav="favorites"]')?.click();
      await waitFor('favorite_catalog', () => document.querySelectorAll('.knowledge-catalog-row').length === 1);
      document.querySelector('[data-knowledge-nav="all"]')?.click();
      await waitFor('all_catalog', () => document.querySelectorAll('.knowledge-catalog-row').length >= ${fixtureDocs.length});
      const scroll = document.querySelector('.knowledge-catalog-scroll');
      scroll.scrollTop = 220;
      scroll.dispatchEvent(new Event('scroll', { bubbles: true }));
      const row = await waitFor('selected_row', () => [...document.querySelectorAll('[data-wiki-catalog-open]')]
        .find((item) => String(item.dataset.wikiCatalogOpen || '') === selectedPath));
      row.focus({ preventScroll: true });
      row.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
      await waitFor('reader_surface', () => document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface === 'reader');
      const markdown = await waitFor('reader_markdown', () => document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(selectedPath) + '"] .markdown-document'));
      const title = await waitFor('reader_title', () => document.querySelector('.wiki-page-title-block h2'));
      document.querySelector('[data-knowledge-open-context]').click();
      const related = document.querySelector('[data-knowledge-context-tab="related"]');
      related.focus();
      related.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowLeft' }));
      await waitFor('outline_tab', () => document.querySelector('[data-knowledge-context-tab="outline"][aria-selected="true"]'));
      const outlineCount = document.querySelectorAll('.knowledge-reader-outline button').length;
      const citation = await waitFor('reader_citation', () => document.querySelector('.markdown-citation-btn'));
      citation.click();
      const citationModal = await waitFor('citation_modal', () => document.getElementById('chatCitationModal'));
      await waitFor('citation_original', () => citationModal.textContent.includes('Private Archive 검색 근거'));
      const citationReadOnly = !citationModal.querySelector('textarea, [data-wiki-save-source-body]');
      citationModal.querySelector('[data-chat-citation-close]').click();
      await waitFor('citation_closed', () => !document.getElementById('chatCitationModal'));
      const result = {
        selectedPath: document.querySelector('[data-wiki-markdown-doc]')?.dataset.wikiMarkdownDoc || '',
        title: String(title.textContent || '').trim(),
        contextTab: 'outline',
        outlineCount,
        citationRevealed: Boolean(citationModal),
        citationReadOnly,
        citationModalAbsent: !document.getElementById('chatCitationModal'),
        recentCount: Number(document.querySelector('[data-knowledge-nav="recent"] .knowledge-library-nav-count')?.textContent || 0),
        readerSurface: document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface || ''
      };
      document.querySelector('[data-knowledge-back-catalog]')?.click();
      await waitFor('catalog_return', () => document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface === 'catalog');
      await wait(180);
      const restoredScroll = document.querySelector('.knowledge-catalog-scroll');
      const restoredRow = [...document.querySelectorAll('[data-wiki-catalog-open]')]
        .find((item) => String(item.dataset.wikiCatalogOpen || '') === selectedPath);
      return {
        ...result,
        restoredScrollTop: Math.round(restoredScroll?.scrollTop || 0),
        focusRestored: document.activeElement === restoredRow,
        navRestored: document.querySelector('[data-knowledge-nav="all"]')?.classList.contains('active') === true
      };
    })()
  `, 'catalog_reader_interaction');
}

async function openSelectedReader(client) {
  return evaluate(client, `
    (async () => {
      const selectedPath = ${JSON.stringify(selectedPath)};
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (Date.now() - started < 20000) {
        const row = [...document.querySelectorAll('[data-wiki-catalog-open]')]
          .find((item) => String(item.dataset.wikiCatalogOpen || '') === selectedPath);
        if (row) {
          row.click();
          break;
        }
        await wait(80);
      }
      while (Date.now() - started < 20000) {
        const markdown = document.querySelector('[data-wiki-markdown-doc="' + CSS.escape(selectedPath) + '"] .markdown-document');
        if (markdown) return true;
        await wait(80);
      }
      throw new Error('selected_reader_timeout');
    })()
  `, 'open_selected_reader');
}

async function collectReaderEvidence(client) {
  return evaluate(client, `(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('missing:' + selector);
      const value = element.getBoundingClientRect();
      return { left: Math.round(value.left), top: Math.round(value.top), width: Math.round(value.width), height: Math.round(value.height), right: Math.round(value.right), bottom: Math.round(value.bottom) };
    };
    const body = document.body.getBoundingClientRect();
    return {
      theme: document.documentElement.dataset.theme,
      surface: document.querySelector('.knowledge-stage-body')?.dataset.knowledgeSurface || '',
      reader: rect('.wiki-reader-content'),
      headerHeight: rect('.knowledge-shell-header').height,
      proseSize: getComputedStyle(document.querySelector('.wiki-page-markdown-section .markdown-document')).fontSize,
      proseLine: getComputedStyle(document.querySelector('.wiki-page-markdown-section .markdown-document')).lineHeight,
      readerMain: rect('.wiki-page-main'),
      utilityRail: rect('.knowledge-utility-rail'),
      title: document.querySelector('.wiki-page-title-block h2')?.textContent?.trim() || '',
      metadata: document.querySelector('.knowledge-reader-meta')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      contextTabs: [...document.querySelectorAll('[data-knowledge-context-tab]')].map((tab) => tab.textContent?.replace(/\s+/g, ' ').trim()),
      backLabel: document.querySelector('[data-knowledge-back-catalog]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
      hasTable: Boolean(document.querySelector('.wiki-page-markdown-section table')),
      documentOverflowX: Math.max(0, Math.round(document.documentElement.scrollWidth - body.width))
    };
  })()`, 'reader_evidence');
}

async function collectResponsiveEvidence(client, width, height) {
  await setViewport(client, width, height);
  return evaluate(client, `(() => {
    const stage = document.querySelector('.knowledge-stage-body');
    const style = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { display: getComputedStyle(element).display, width: Math.round(rect.width), left: Math.round(rect.left), right: Math.round(rect.right) };
    };
    return {
      width: innerWidth,
      height: innerHeight,
      surface: stage?.dataset.knowledgeSurface || '',
      mobilePane: stage?.dataset.mobilePane || '',
      explorerDrawer: stage?.dataset.explorerDrawer || '',
      contextDrawer: stage?.dataset.contextDrawer || '',
      sidebar: style('.knowledge-sidebar'),
      detail: style('.knowledge-detail'),
      utility: style('.knowledge-utility-rail'),
      contextToggleVisible: (() => {
        const element = document.querySelector('[data-knowledge-open-context]');
        return Boolean(element && getComputedStyle(element).display !== 'none');
      })(),
      documentOverflowX: Math.max(0, Math.round(document.documentElement.scrollWidth - document.body.getBoundingClientRect().width))
    };
  })()`, `responsive_${width}`);
}

async function exerciseChatHandoff(client) {
  return evaluate(client, `
    (async () => {
      const questionText = '검색 설계의 핵심 원칙은 무엇인가요?';
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (label, predicate, timeoutMs = 12000) => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(60);
        }
        throw new Error('handoff_timeout:' + label);
      };
      document.querySelector('[data-knowledge-open-context]').click();
      const query = await waitFor('query', () => document.querySelector('[data-knowledge-query-draft]'));
      query.value = questionText;
      query.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: questionText }));
      document.querySelector('[data-knowledge-handoff="chat"]')?.click();
      await waitFor('workspace', () => document.body.dataset.activeView === 'workspace');
      const prompt = await waitFor('chat_prompt', () => document.getElementById('chatPrompt'));
      await waitFor('chat_prompt_focus', () => document.activeElement === prompt);
      return {
        activeView: document.body.dataset.activeView || '',
        prompt: String(prompt.value || ''),
        focused: document.activeElement === prompt
      };
    })()
  `, 'chat_handoff');
}

async function exerciseKbZipRestore(client, zipPath) {
  await openKnowledgeCatalog(client);
  const expectedCount = fixtureDocs.length + 1;
  await evaluate(client, `(async () => {
    const zipPath = ${JSON.stringify(zipPath)};
    const api = window.appApi;
    const preview = await api.knowledgePreviewArchive({ zipPath });
    const { job_id: jobId } = await api.startWikiKbImportJob({
      zipPath, conflictPolicy: 'skip', expectedArchiveHash: preview.archiveHash
    });
    if (!jobId) throw new Error('kb_restore_job_missing');
  })()`, 'start_kb_restore');
  // Job synchronization updates the current catalog without another navigation.
  await waitForEvaluation(client,
    `document.querySelector('.knowledge-catalog-count')?.textContent === '${expectedCount}개' && document.querySelectorAll('.knowledge-catalog-row').length === ${expectedCount}`, 16000);
  const catalog = await evaluate(client, `(() => ({
    countLabel: document.querySelector('.knowledge-catalog-count')?.textContent.trim(),
    rows: document.querySelectorAll('.knowledge-catalog-row').length,
    restored: [...document.querySelectorAll('.knowledge-catalog-row')]
      .some(row => row.dataset.wikiCatalogOpen === ${JSON.stringify(kbRestorePath)})
  }))()`, 'kb_restored_catalog');
  assert(catalog.countLabel === `${expectedCount}개`
    && catalog.rows === expectedCount && catalog.restored,
    `KB ZIP restore must update the open catalog without navigation:${JSON.stringify(catalog)}`);
  return catalog;
}

async function capture(client, fileName) {
  fs.mkdirSync(outputDir, { recursive: true });
  await evaluate(client, `document.activeElement instanceof HTMLElement && document.activeElement.blur(); true;`, 'blur_before_capture');
  await sleep(80);
  const screenshot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const filePath = path.join(outputDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(screenshot.data, 'base64'));
  assert(fs.statSync(filePath).size > 1000, `empty screenshot:${fileName}`);
  return filePath;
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
}

async function cleanupPortableDir(portableDir) {
  const resolved = path.resolve(portableDir);
  const tempRoot = `${path.resolve(os.tmpdir())}${path.sep}`;
  assert(resolved.startsWith(tempRoot), `refusing cleanup outside temp root:${resolved}`);
  assert(path.basename(resolved).startsWith(portablePrefix), `unexpected portable directory:${resolved}`);
  for (let attempt = 0; attempt < 10 && fs.existsSync(resolved); attempt += 1) {
    try { fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); } catch { /* retry */ }
    if (fs.existsSync(resolved)) await sleep(200);
  }
  assert(!fs.existsSync(resolved), `portable directory remained:${resolved}`);
}

async function run(port, kbRestoreZipPath) {
  await waitForDebugger(port);
  const page = await pickPageTarget(port);
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  let seeded = false;
  const captures = [];
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Page.reload');
    await waitForReady(client);
    const fixture = await seedFixture(client);
    seeded = true;
    assert(fixture.count === fixtureDocs.length, `fixture count changed:${JSON.stringify(fixture)}`);
    await client.send('Page.reload');
    await waitForReady(client);
    await setViewport(client, 1586, 992);
    await openKnowledgeCatalog(client);

    const scrollRaces = await exerciseCatalogScrollRaces(client);
    if (process.argv.includes('--scroll-restore-only')) return { ok: true, scrollRaces };

    await evaluate(client, `document.querySelector('[data-theme-choice="dark"]').click(); document.documentElement.dataset.theme;`, 'select_dark');
    const catalogDark = await collectCatalogEvidence(client);
    assert(catalogDark.theme === 'dark', `dark theme missing:${catalogDark.theme}`);
    assert(catalogDark.surface === 'catalog' && catalogDark.rowCount >= fixtureDocs.length, `catalog default missing:${JSON.stringify(catalogDark)}`);
    assert(catalogDark.columnCount === 3, `catalog title/collection/updated columns changed:${catalogDark.columnCount}`);
    assert(catalogDark.libraryRail.width >= 220 && catalogDark.libraryRail.width <= 260, `library rail width changed:${JSON.stringify(catalogDark.libraryRail)}`);
    assert(catalogDark.utilityRail.width >= 288 && catalogDark.utilityRail.width <= 320, `utility rail width changed:${JSON.stringify(catalogDark.utilityRail)}`);
    assert(catalogDark.documentOverflowX <= 1, `desktop catalog overflow:${catalogDark.documentOverflowX}`);
    assert(catalogDark.questionActions.length === 2, `handoff actions missing:${JSON.stringify(catalogDark.questionActions)}`);
    captures.push(await capture(client, 'knowledge-catalog-dark-1586x992.png'));

    const interaction = await exerciseCatalogAndReader(client);
    assert(interaction.selectedPath === selectedPath && interaction.readerSurface === 'reader', `reader did not open:${JSON.stringify(interaction)}`);
    assert(interaction.contextTab === 'outline' && interaction.outlineCount >= 3, `context tabs did not respond:${JSON.stringify(interaction)}`);
    assert(interaction.citationRevealed, `reader citation did not reveal its legacy original:${JSON.stringify(interaction)}`);
    assert(interaction.citationReadOnly && interaction.citationModalAbsent, `original citation must be read-only and close cleanly:${JSON.stringify(interaction)}`);
    assert(interaction.recentCount >= 1, `recent history missing:${JSON.stringify(interaction)}`);
    assert(interaction.restoredScrollTop >= 180, `catalog scroll was not restored:${JSON.stringify(interaction)}`);
    assert(interaction.focusRestored && interaction.navRestored, `catalog focus/navigation was not restored:${JSON.stringify(interaction)}`);

    await openSelectedReader(client);
    await evaluate(client, `document.querySelector('[data-knowledge-open-context]').click(); document.querySelector('[data-knowledge-context-tab="related"]')?.click(); true;`, 'select_reader_related');
    await sleep(100);
    const readerDark = await collectReaderEvidence(client);
    assert(readerDark.surface === 'reader' && readerDark.title === '검색과 근거 설계', `reader surface changed:${JSON.stringify(readerDark)}`);
    assert(readerDark.hasTable && readerDark.contextTabs.length === 2, `reader content/context missing:${JSON.stringify(readerDark)}`);
    assert(!readerDark.contextTabs.some((label) => /^출처/.test(String(label || ''))), `retired Source tab remains:${JSON.stringify(readerDark)}`);
    assert(readerDark.documentOverflowX <= 1, `desktop reader overflow:${readerDark.documentOverflowX}`);
    captures.push(await capture(client, 'knowledge-reader-dark-1586x992.png'));

    documentTheme: {
      await evaluate(client, `document.querySelector('[data-theme-toggle]')?.click(); document.documentElement.dataset.theme;`, 'toggle_light');
    }
    await sleep(120);
    const readerLight = await collectReaderEvidence(client);
    for (const reader of [readerDark, readerLight]) {
      assert(reader.headerHeight === 48 && reader.reader.width <= 760 && reader.proseSize === '15px' && reader.proseLine === '24px',
        `Wiki reading layout changed: ${JSON.stringify(reader)}`);
    }
    assert(readerLight.theme === 'light', `light theme did not apply:${readerLight.theme}`);
    captures.push(await capture(client, 'knowledge-reader-light-1586x992.png'));
    await evaluate(client, `document.querySelector('[data-knowledge-back-catalog]')?.click(); true;`, 'return_light_catalog');
    await sleep(180);
    const catalogLight = await collectCatalogEvidence(client);
    assert(catalogLight.theme === 'light' && catalogLight.surface === 'catalog', `light catalog missing:${JSON.stringify(catalogLight)}`);
    captures.push(await capture(client, 'knowledge-catalog-light-1586x992.png'));

    await openSelectedReader(client);
    const responsive1024 = await collectResponsiveEvidence(client, 1024, 800);
    assert(responsive1024.contextToggleVisible, `1024 context trigger hidden:${JSON.stringify(responsive1024)}`);
    assert(responsive1024.documentOverflowX <= 1, `1024 reader overflow:${JSON.stringify(responsive1024)}`);
    await evaluate(client, `document.querySelector('[data-knowledge-open-context]')?.click(); true;`, 'open_1024_context');
    await sleep(120);
    const context1024 = await collectResponsiveEvidence(client, 1024, 800);
    assert(context1024.contextDrawer === 'open' && context1024.utility.width > 280, `1024 context sheet missing:${JSON.stringify(context1024)}`);
    captures.push(await capture(client, 'knowledge-reader-light-1024x800.png'));
    await evaluate(client, `document.querySelector('[data-knowledge-close-context]')?.click(); document.querySelector('[data-knowledge-back-catalog]')?.click(); true;`, 'close_context_return_catalog');
    await sleep(160);

    const responsive760 = await collectResponsiveEvidence(client, 760, 900);
    assert(responsive760.mobilePane === 'detail' && responsive760.sidebar.display === 'none', `760 catalog pane changed:${JSON.stringify(responsive760)}`);
    assert(responsive760.documentOverflowX <= 1, `760 catalog overflow:${JSON.stringify(responsive760)}`);
    await evaluate(client, `document.querySelector('[data-knowledge-open-document-list]')?.click(); true;`, 'open_760_library');
    await sleep(120);
    const library760 = await collectResponsiveEvidence(client, 760, 900);
    assert(library760.mobilePane === 'list' && library760.sidebar.display !== 'none' && library760.detail.display === 'none', `760 library pane missing:${JSON.stringify(library760)}`);
    captures.push(await capture(client, 'knowledge-library-light-760x900.png'));
    await evaluate(client, `document.querySelector('[data-knowledge-open-document-list]')?.click(); true;`, 'close_760_library');
    await sleep(100);

    const responsive390 = await collectResponsiveEvidence(client, 390, 844);
    assert(responsive390.documentOverflowX <= 1, `390 catalog overflow:${JSON.stringify(responsive390)}`);
    captures.push(await capture(client, 'knowledge-catalog-light-390x844.png'));

    const chatHandoff = await exerciseChatHandoff(client);
    assert(chatHandoff.activeView === 'workspace' && chatHandoff.prompt.includes('개인 Knowledge Base 전체'), `Chat handoff lost its Knowledge Base context:${JSON.stringify(chatHandoff)}`);
    assert(chatHandoff.prompt.includes('검색 설계의 핵심 원칙은 무엇인가요?'), `Chat handoff lost the question draft:${JSON.stringify(chatHandoff)}`);
    assert(chatHandoff.focused, `Chat handoff did not focus the composer:${JSON.stringify(chatHandoff)}`);

    const kbRestore = await exerciseKbZipRestore(client, kbRestoreZipPath);

    fs.writeFileSync(path.join(outputDir, 'evidence.json'), `${JSON.stringify({
      catalogDark,
      scrollRaces,
      interaction,
      readerDark,
      readerLight,
      catalogLight,
      responsive1024,
      context1024,
      responsive760,
      library760,
      responsive390,
      chatHandoff,
      kbRestore,
      captures
    }, null, 2)}\n`);
    return { ok: true, captures, kbRestore };
  } finally {
    if (seeded) await cleanupFixture(client).catch(() => null);
    await client.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
    client.close();
  }
}

function seedLegacyFixture(dataRoot) {
  seedLegacyRawDocs(dataRoot, [{
    path: fixtureSourcePath,
    title: 'Private Archive 검색 근거',
    summary: '구버전 원문 링크의 읽기 전용 호환성을 검증합니다.',
    tags: ['living-catalog-smoke', 'source'],
    bodyMarkdown: '# Private Archive 검색 근거\n\nWiki 검색과 근거 연결 원칙을 기록한 원문입니다.'
  }]);
}

async function main() {
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv(portablePrefix);
  const kbRestoreZipPath = path.join(isolated.portableDir, 'catalog-restore.zip');
  writeZipArchive(kbRestoreZipPath, [
    { name: 'kb-export.json', data: JSON.stringify({ schemaVersion: 2, docs: [{ layer: 'wiki', path: kbRestorePath, title: '복원한 Wiki' }] }) },
    { name: kbRestorePath, data: '# 복원한 Wiki\n\nKB ZIP 복원 목록 검증 본문입니다.\n' }
  ]);
  seedLegacyFixture(isolated.dataRoot);
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, ...ELECTRON_UI_SMOKE_FLAGS, '.'], {
    cwd: repoRoot,
    env: { ...isolated.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = `${stderr}${String(chunk || '')}`.slice(-12000); });
  let result;
  try {
    result = await run(port, kbRestoreZipPath);
  } catch (err) {
    if (stderr) console.error(stderr);
    throw err;
  } finally {
    await stopElectron(child);
    await cleanupPortableDir(isolated.portableDir);
  }
  console.log(JSON.stringify({ ...result, isolatedPortableCleanup: true }));
}

module.exports = { main, seedLegacyFixture, seedFixture, openKnowledgeCatalog, openSelectedReader, waitForReady, setViewport, stopElectron, cleanupPortableDir };

if (require.main === module) main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message || err}`);
  process.exit(1);
});
