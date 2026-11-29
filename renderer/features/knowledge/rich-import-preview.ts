const { readableError } = require('./rich-import-errors');

function createKnowledgeImportPreview({ api, getDialog, getSession, currentItem, setError, render }: any) {
  let source = null, sourceScope = 'item', sourceKey = '', sourceLoadingKey = '', sourceBusy = false, sourceRequest = 0;
  let paneRatio = 50;

  function invalidateSourceRequest() {
    sourceRequest++;
    sourceLoadingKey = '';
    sourceBusy = false;
  }

  function reset() {
    invalidateSourceRequest();
    source = null;
    sourceKey = '';
    sourceScope = 'item';
  }

  function changeScope(scope) {
    sourceScope = scope;
    source = null;
    sourceKey = '';
    sourceLoadingKey = '';
    render();
  }

  function resizePane(value) {
    paneRatio = Math.max(30,Math.min(70,Math.round(value)));
    getDialog().querySelector('.knowledge-rich-workbench')?.style.setProperty('--rich-source-width',paneRatio + '%');
    getDialog().querySelector('[data-rich-divider]')?.setAttribute('aria-valuenow',String(paneRatio));
  }

  function desiredSourceKey() {
    const session = getSession();
    const item = session?.state === 'reviewing' && sourceScope === 'item' ? currentItem() : null;
    return [session?.id,session?.snapshotId || session?.revision,item?.id,item?.first,item?.last,JSON.stringify(item?.sourceRanges || []),sourceScope].join(':');
  }
  async function loadSource(offset = 0) {
    const session = getSession();
    if (!session || (!session.snapshotId && !session.draft?.body)) return;
    const request = ++sourceRequest, key = desiredSourceKey(), sessionId = session.id;
    const itemId = session.state === 'reviewing' && sourceScope === 'item' ? currentItem()?.id : undefined;
    sourceLoadingKey = key; sourceBusy = true;
    try {
      const next = await api().knowledgeSourcePreview({sessionId,itemId,offset});
      if (request !== sourceRequest || key !== desiredSourceKey()) return;
      const changedPage = source?.offset !== next.offset;
      source = next; sourceKey = key; sourceBusy = false; render();
      if (changedPage) getDialog()?.querySelector('.wiki-composer-tools-body')?.scrollTo(0,0);
    } catch (err) {
      if (request !== sourceRequest) return;
      sourceBusy = false; setError(readableError(err)); render();
    }
  }

  async function navigateSource(action) {
    if (action === 'retry-source') { if (!sourceBusy) { setError(''); await loadSource(source?.offset || 0); } return; }
    if (action === 'source-next' || action === 'source-prev') {
      if (sourceBusy || !source) return;
      const offset = Math.max(0,Math.min(Math.floor((source.total-1)/20000)*20000,source.offset + (action === 'source-next' ? 20000 : -20000)));
      if (offset === source.offset) return;
      const loading = loadSource(offset);
      render();
      await loading;
      getDialog()?.querySelector('[data-rich-action="' + action + '"]')?.focus({preventScroll:true});
      return;
    }
  }

  function downloadOriginal() {
    const session = getSession();
    return api().knowledgeDownloadAsset({ owner: { sessionId: session.id }, blobId: session.original.blobId });
  }

  function sourceView(visible) {
    const session = getSession();
    const needsSource = visible && Boolean(session?.snapshotId || session?.draft?.body) && !['committed', 'discarded'].includes(session?.state);
    const key = desiredSourceKey();
    const current = sourceKey === key ? source : null;
    return { key, current, needsSource, busy: sourceBusy || (needsSource && !current && sourceLoadingKey !== key) };
  }

  function ensureSource({ key, current, needsSource }) {
    if (needsSource && !current && sourceLoadingKey !== key) void loadSource();
  }

  const viewer = () => window.ChatMarkdownViewer;
  function unmount() {
    getDialog()?.querySelectorAll('[data-rich-preview], [data-rich-source-preview]').forEach((host) => viewer()?.unmountMarkdown?.(host));
  }

  function renderPreview(body, sessionId, selector = '[data-rich-preview]') {
    const host = getDialog()?.querySelector(selector);
    if (host) viewer()?.renderMarkdown?.(host, {content: body, assetOwner: {sessionId}, messageKey: sessionId + selector});
  }

  function renderEditorPreview(manualDraft, inputDraft) {
    const session = getSession();
    const preview = getDialog().querySelector('[data-rich-preview]');
    viewer()?.renderMarkdown?.(preview, {
      content: manualDraft?.body ?? inputDraft.body ?? session?.draft?.body ?? '',
      assetOwner: manualDraft?.doc ? { docId: manualDraft.doc.id } : session?.id ? { sessionId: session.id } : undefined
    });
  }

  return {
    reset, invalidateSourceRequest, changeScope, resizePane, navigateSource, downloadOriginal,
    sourceView, ensureSource, unmount, renderPreview, renderEditorPreview,
    get paneRatio() { return paneRatio; },
    get sourceScope() { return sourceScope; }
  };
}

module.exports = { createKnowledgeImportPreview };
