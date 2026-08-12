/* eslint-disable no-console */
const path = require('node:path');
const { loadRendererModule } = require('./renderer-module-runtime');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const repoRoot = path.resolve(__dirname, '..', '..');
  const { createKnowledgeAddData } = loadRendererModule(
    repoRoot,
    'renderer/features/knowledge/add-data.ts'
  );
  const state = { knowledgeAddData: null };
  const flow = createKnowledgeAddData({
    state,
    esc: String,
    escAttr: String,
    slugifyClient: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-')
  });

  assert(flow.renderWorkspace() === '', 'data-add should remain closed until explicitly opened');
  flow.open();
  assert(flow.active().step === 'select', 'data-add should open at selection');
  assert(flow.active().mode === 'files', 'supported file input should be first');
  const selectionHtml = flow.renderWorkspace();
  const renderedModes = selectionHtml.match(/data-knowledge-add-data-mode=/g) || [];
  assert(renderedModes.length === 5, 'data-add should render exactly five entry modes');
  for (const mode of ['files', 'paste', 'markdown_folder', 'kb_zip', 'blank_wiki']) {
    assert(selectionHtml.includes(`data-knowledge-add-data-mode="${mode}"`), `data-add mode missing:${mode}`);
  }
  assert(selectionHtml.includes('role="dialog"') && selectionHtml.includes('aria-modal="true"'), 'data-add dialog semantics missing');
  assert(selectionHtml.includes('class="knowledge-add-data-backdrop"') && selectionHtml.includes('tabindex="-1"'), 'data-add backdrop must stay out of the keyboard tab order');

  const candidates = await flow.readFiles([
    { name: 'Guide.md', text: async () => '# Guide\nready' },
    { name: 'binary.exe', text: async () => 'blocked' },
    { name: 'empty.txt', text: async () => '' }
  ]);
  assert(candidates[0].status === 'ready', 'Markdown file should be ready');
  assert(candidates[1].status === 'unsupported', 'unsupported file should be blocked');
  assert(candidates[2].status === 'empty', 'empty text file should be blocked');
  const review = flow.reviewRows([{ layer: 'raw', path: 'raw/guide.md', title: 'Guide' }]);
  assert(review[0].status === 'duplicate', 'existing Source duplicate should be shown');
  assert(review[0].included === false, 'duplicate Source should be excluded');

  flow.goTo('review');
  flow.close();
  flow.open('blank_wiki');
  assert(flow.active().step === 'review', 'reopening should preserve the file review step');
  assert(flow.active().mode === 'files', 'reopening should preserve the selected file mode');
  assert(flow.active().candidates.length === 3, 'reopening should preserve file candidates');

  state.knowledgeAddData = null;
  flow.open('paste');
  flow.setPasteDraft({ title: 'Pasted note', bodyMarkdown: 'body', tags: ['note'] });
  assert(flow.reviewRows([])[0].title === 'Pasted note', 'paste candidate missing');
  flow.goTo('organize');
  flow.close();
  flow.open();
  assert(flow.active().step === 'organize', 'reopening should preserve the paste step');
  assert(flow.active().mode === 'paste', 'reopening should preserve the paste mode');
  assert(flow.active().paste.bodyMarkdown === 'body', 'reopening should preserve the paste draft');

  state.knowledgeAddData = null;
  flow.open('blank_wiki');
  flow.goTo('wiki_review');
  flow.close();
  flow.open();
  assert(flow.active().mode === 'blank_wiki', 'reopening should preserve the blank Wiki mode');
  assert(flow.active().step === 'wiki_review', 'reopening should preserve the blank Wiki step');

  const progressContext = {
    importStatusHtml: '<p data-import-status>Markdown import</p>',
    kbStatusHtml: '<p data-kb-status>KB import</p>'
  };
  flow.setMode('markdown_folder');
  flow.markProgress();
  const markdownProgressHtml = flow.renderWorkspace(progressContext);
  assert(markdownProgressHtml.includes('data-import-status') && !markdownProgressHtml.includes('data-kb-status'), 'Markdown folder progress must use only Markdown import status');
  flow.setMode('kb_zip');
  flow.markProgress();
  const kbProgressHtml = flow.renderWorkspace(progressContext);
  assert(kbProgressHtml.includes('data-kb-status') && !kbProgressHtml.includes('data-import-status'), 'KB ZIP progress must use only KB import status');
  for (const mode of ['files', 'paste', 'blank_wiki']) {
    flow.setMode(mode);
    flow.markProgress();
    const genericProgressHtml = flow.renderWorkspace(progressContext);
    assert(genericProgressHtml.includes('자료를 처리하고 있습니다.'), `generic progress copy missing:${mode}`);
    assert(!genericProgressHtml.includes('data-import-status') && !genericProgressHtml.includes('data-kb-status'), `unrelated import status leaked into progress:${mode}`);
  }

  flow.setOrganization('source_only');
  flow.setGrouping('combined');
  flow.setCombinedTitle('Collection');
  assert(flow.active().organization === 'source_only', 'Source-only organization should remain distinct');
  assert(flow.active().grouping === 'combined' && flow.active().combinedTitle === 'Collection', 'combined organization draft missing');
  flow.markProgress();
  assert(flow.active().step === 'progress' && flow.active().busy === true, 'progress transition missing');
  flow.markResult({ paths: ['raw/pasted-note.md'] });
  assert(flow.active().step === 'result' && flow.active().busy === false, 'result transition missing');
  assert(flow.renderWorkspace().includes('data-knowledge-open-add-data-result="raw/pasted-note.md"'), 'result path action missing');

  console.log(JSON.stringify({ ok: true, suite: 'knowledge-add-data-flow-ui' }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
