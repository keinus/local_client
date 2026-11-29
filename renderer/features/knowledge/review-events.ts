function createKnowledgeReviewEvents({ state, library, actions }: any) {
  const {
    applyChangeSet: applyWikiChangeSet,
    clearEditorMode: clearWikiEditorMode,
    confirmNavigation: confirmWikiNavigation,
    isStackMode: isKnowledgeStackMode,
    loadDocument: loadWikiDocDetail,
    openChangeSet: openWikiChangeSet,
    rejectChangeSet: rejectWikiChangeSet,
    renderWorkbench: renderKnowledgeWorkbench,
    runLint: runWikiLint,
    setMobilePane: setKnowledgeMobilePane,
    showNotice: showIngestNotice,
    withUiBusy
  } = actions;

  function handleChangeSetClick(event) {
    const wikiOpenChangeSetButton = event.target.closest('[data-wiki-open-change-set]');
    if (wikiOpenChangeSetButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      void openWikiChangeSet(wikiOpenChangeSetButton.dataset.wikiOpenChangeSet || '');
      return true;
    }

    const wikiApplyChangeSetButton = event.target.closest('[data-wiki-apply-change-set]');
    if (wikiApplyChangeSetButton) {
      const id = wikiApplyChangeSetButton.dataset.wikiApplyChangeSet || '';
      void Promise.resolve(applyWikiChangeSet(id)).then(() => {
        if (state.knowledgeAddData?.open) renderKnowledgeWorkbench();
      });
      return true;
    }

    const wikiRejectChangeSetButton = event.target.closest('[data-wiki-reject-change-set]');
    if (wikiRejectChangeSetButton) {
      const id = wikiRejectChangeSetButton.dataset.wikiRejectChangeSet || '';
      void Promise.resolve(rejectWikiChangeSet(id)).then(() => {
        if (state.knowledgeAddData?.open) renderKnowledgeWorkbench();
      });
      return true;
    }
    return false;
  }

  function handleLintClick(event) {
    const wikiOpenLintFindingButton = event.target.closest('[data-wiki-open-lint-finding]');
    if (wikiOpenLintFindingButton) {
      const findingPath = String(wikiOpenLintFindingButton.dataset.wikiOpenLintFinding || '').trim();
      if (!findingPath || !confirmWikiNavigation(findingPath)) return true;
      void withUiBusy(async () => {
        const findingDoc = await loadWikiDocDetail(findingPath);
        if (!findingDoc) throw new Error(`문서를 찾을 수 없습니다: ${findingPath}`);
        state.knowledgeTab = findingDoc.layer === 'raw' ? 'raw' : 'wiki';
        state.knowledgeSurface = 'reader';
        state.wikiSelectedPath = findingPath;
        library.rememberSelection(findingPath, findingDoc.layer === 'raw' ? 'raw' : 'wiki');
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Lint 문서 열기 실패: ${err.message}`, 'danger'));
      return true;
    }

    const wikiRunLintButton = event.target.closest('[data-wiki-run-lint]');
    if (wikiRunLintButton) {
      void runWikiLint(wikiRunLintButton.dataset.wikiRunLint || '');
      return true;
    }
    return false;
  }

  return {
    handleChangeSetClick,
    handleLintClick
  };
}

module.exports = { createKnowledgeReviewEvents };
