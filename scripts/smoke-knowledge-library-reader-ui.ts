/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function functionSource(text, name, nextName) {
  const start = text.indexOf(`function ${name}(`);
  const end = text.indexOf(`function ${nextName}(`, start + 1);
  assert(start >= 0 && end > start, `unable to inspect ${name}`);
  return text.slice(start, end);
}

function markdownSection(text, startHeading, nextHeading) {
  const start = text.indexOf(startHeading);
  const end = text.indexOf(nextHeading, start + startHeading.length);
  assert(start >= 0 && end > start, `unable to inspect ${startHeading}`);
  return text.slice(start, end);
}

function main() {
  const view = read('renderer/features/knowledge/view.ts');
  const styles = read('renderer/styles-v3/60-knowledge.css');
  const markdownStyles = read('renderer/styles-v3/80-markdown.css');
  const responsive = read('renderer/styles-v3/90-responsive.css');
  const controller = read('renderer/features/knowledge/controller.ts');
  const events = read('renderer/features/knowledge/events.ts');
  const editor = read('renderer/features/knowledge/editor.ts');
  const readmeKnowledge = markdownSection(read('README.md'), '### Knowledge', '### Agentic');
  const manualKnowledge = markdownSection(read('manual.md'), '## 3.2 Knowledge', '## 3.3 Admin');
  const testSpecKnowledge = markdownSection(read('qs-test-spec.md'), '### QS-KNOW-001', '### QS-ADMIN-001');
  for (const phrase of ['데이터 추가', '문서 정보', '268px', '1180px', '760px']) {
    assert(readmeKnowledge.includes(phrase), `README Knowledge section missing ${phrase}`);
  }
  for (const phrase of ['데이터 추가', '문서 정보', '.md', '.markdown', '.txt']) {
    assert(manualKnowledge.includes(phrase), `manual Knowledge section missing ${phrase}`);
  }
  for (const phrase of ['데이터 추가', '문서 정보', '268px', '1180px', '760px']) {
    assert(testSpecKnowledge.includes(phrase), `QS-KNOW-001 missing ${phrase}`);
  }
  assert(view.includes('data-knowledge-open-document-list'), 'document-list action missing');
  assert(responsive.includes('@media (max-width: 1179px)'), '1180px explorer breakpoint missing');
  assert(responsive.includes('@media (max-width: 760px)'), '760px pane breakpoint missing');
  assert(responsive.includes("[data-explorer-drawer='open']"), 'responsive explorer open state missing');
  assert(view.includes('data-explorer-drawer'), 'stage explorer state missing');
  assert(view.includes('data-mobile-pane'), 'mobile list/detail state missing');
  assert(responsive.includes('#view-knowledge .wiki-document-info-drawer'), 'mobile Document Info drawer override missing');
  assert(responsive.includes('width: 100%;'), 'mobile Document Info drawer must use full width');
  assert(editor.includes("'(min-width: 761px) and (max-width: 899px)'"), 'explorer drawer mode must exclude mobile stack widths');
  assert(view.includes('data-knowledge-add-data'), 'single data-add action missing');
  assert(!view.includes('data-wiki-import-markdown-folder>'), 'Markdown import must leave the permanent header');
  assert(view.includes('renderWikiExplorer'), 'compact Wiki explorer renderer missing');
  assert(view.includes('renderSourceExplorer'), 'secondary Sources explorer renderer missing');
  assert(view.includes('wiki-library-skeleton'), 'library loading skeleton missing');
  assert(view.includes('data-wiki-retry-document'), 'document retry action missing');
  assert(styles.includes('--wiki-explorer-width: 268px'), 'desktop explorer default must match the 268px reference width');
  assert(styles.includes('minmax(0, 1fr)'), 'reader track must remain fluid');
  const searchResultsStart = styles.indexOf('#view-knowledge .wiki-search-results {');
  const searchResultsEnd = styles.indexOf('}', searchResultsStart);
  const searchResults = styles.slice(searchResultsStart, searchResultsEnd);
  assert(searchResults.includes('align-content: start;'), 'search results must pack rows from the top');
  assert(searchResults.includes('grid-auto-rows: max-content;'), 'search result rows must preserve multi-line content height');
  const searchResultStart = styles.indexOf('#view-knowledge .wiki-search-result {');
  const searchResultEnd = styles.indexOf('}', searchResultStart);
  const searchResult = styles.slice(searchResultStart, searchResultEnd);
  assert(searchResult.includes('color: var(--v3-text);'), 'search result rows must use readable slate text');
  const compactBadgeStart = styles.indexOf('#view-knowledge .wiki-search-result .wiki-status-badge.compact {');
  const compactBadgeEnd = styles.indexOf('}', compactBadgeStart);
  const compactBadge = styles.slice(compactBadgeStart, compactBadgeEnd);
  assert(compactBadge.includes('background: var(--v3-surface-soft);'), 'search result freshness badge must use a dark slate surface');
  assert(compactBadge.includes('color: var(--v3-text-soft);'), 'search result freshness badge must use slate text');
  const headerStart = styles.indexOf('.knowledge-shell-header {');
  const headerEnd = styles.indexOf('}', headerStart);
  const header = styles.slice(headerStart, headerEnd);
  assert(header.includes('min-height: 70px;'), 'command bar must have the exact 70px reference height');
  assert(header.includes('padding: 0 31px 0 25px;'), 'command bar must use the measured reference insets');
  assert(!view.includes('<summary aria-label="Knowledge 관리">관리</summary>'), 'command bar must not expose the redundant management group');
  const loadDocument = functionSource(controller, 'loadWikiDocDetail', 'refreshSelectedWikiDocDetail');
  const loadingState = loadDocument.indexOf('state.wikiDocLoadingPath = pathValue;');
  const loadingRender = loadDocument.indexOf('renderKnowledgeWorkbench();');
  const request = loadDocument.indexOf('await knowledgeAppApi().wikiGetDoc');
  assert(loadingState >= 0 && loadingRender > loadingState && request > loadingRender, 'document load must render the intermediate reader skeleton before requesting data');
  const enterStart = events.indexOf("if (wikiSearchInput && event.key === 'Enter')");
  const enterSelection = events.slice(enterStart, events.indexOf("if (event.target.id === 'wikiRawSearch' && event.key === 'Enter')", enterStart));
  assert(enterSelection.indexOf('renderKnowledgeWorkbench();') < enterSelection.indexOf('void loadWikiDocDetail(target.path)'), 'Enter selection must render its closed drawer/loading state before detail loading settles');
  assert(events.includes('const wikiRetryDocumentButton'), 'retry should route through document loading');
  assert(events.includes('const wikiSelectDocButton'), 'selection should route through document loading');
  assert(view.includes('role="listbox"'), 'Wiki search results should expose a listbox');
  assert(view.includes('role="option"'), 'Wiki search results should expose options');
  assert(view.includes('aria-activedescendant'), 'Wiki search input should expose active result');
  assert(view.includes('role="combobox"'), 'Wiki search input should expose combobox semantics');
  assert(view.includes('aria-autocomplete="none"'), 'Wiki search must expose manual submission rather than automatic suggestions');
  assert(view.includes('data-wiki-search-result'), 'Wiki search results should expose direct selection actions');
  assert(view.includes('data-knowledge-open-context'), 'reader context action missing');
  assert(view.includes('role="complementary"'), 'document info must be a complementary region');
  assert(view.includes('aria-label="문서 정보"'), 'document-info accessible name missing');
  assert(view.includes('wiki-editor-sticky-actions'), 'editor sticky actions missing');
  assert(styles.includes('width: auto;'), 'reader must use the full reference surface');
  assert(!styles.includes('--chat-prose-size:'), 'reader must not override the shared responsive Markdown font size');
  assert(!styles.includes('--chat-prose-line-height:'), 'reader must not override the shared responsive Markdown line height');
  assert(markdownStyles.includes('--markdown-prose-max-width'), 'reader must inherit the shared Markdown auto-layout contract');
  for (const key of ['ArrowUp', 'ArrowDown', 'Enter', 'Escape']) {
    assert(events.includes(`'${key}'`), `Wiki search keyboard handler missing ${key}`);
  }
  console.log(JSON.stringify({ ok: true, suite: 'knowledge-library-reader-ui' }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
