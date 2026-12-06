function createKnowledgeAddDataEvents({ host, document, resizeHost, state, addData, actions, focusKnowledgeControlAfterRender }: any) {
  const {
    advanceAddData: advanceKnowledgeAddData,
    advanceKnowledgeAddData: legacyAdvanceKnowledgeAddData,
    cancelJob,
    exportKbZip,
    importKbZip,
    openAddDataResult: openKnowledgeAddDataResult,
    renderWorkbench: renderKnowledgeWorkbench,
    startMarkdownImport,
    selectImportFolder,
    submitAddData: submitKnowledgeAddData,
    submitKnowledgeAddData: legacySubmitKnowledgeAddData
  } = actions;

  function trapAddDataFocus(event) {
    const layer = host.querySelector('[data-knowledge-add-data-layer]');
    if (!layer || event.key !== 'Tab') return false;
    const focusable = Array.from(layer.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
      .filter((element: any) => !element.hidden && element.getAttribute?.('tabindex') !== '-1' && (element.getClientRects?.().length || 0) > 0);
    if (!focusable.length) return false;
    const first: any = focusable[0];
    const last: any = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
      return true;
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }

  const focusAddDataControl = (findControl, fallbackSelector = '') => {
    focusKnowledgeControlAfterRender(() => {
      const layer = host.querySelector('[data-knowledge-add-data-layer]');
      if (!layer) return null;
      return findControl?.(layer)
        || (fallbackSelector ? layer.querySelector?.(fallbackSelector) : null)
        || layer.querySelector?.('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])');
    });
  };

  function syncAddDataInputs() {
    if (!state.knowledgeAddData?.open) return;
    const context = {};
    const action = host.querySelector('[data-knowledge-add-data-next], [data-knowledge-submit-add-data]');
    if (action) action.disabled = !addData.canContinue?.(context);
    const hint = host.querySelector('[data-knowledge-add-data-action-hint]');
    if (hint) hint.textContent = addData.actionHint?.(addData.active(), context) || '';
  }

  function advanceAddDataWithFocus(action) {
    const pending = action?.();
    const focusStep = () => {
      if (state.knowledgeAddData?.open) focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-add-data-step-title]'));
    };
    focusStep();
    void Promise.resolve(pending).then(focusStep);
  }

  function closeAddData() {
    const returnSelector = addData.active().returnFocusSelector;
    addData.close();
    renderKnowledgeWorkbench();
    resizeHost.requestAnimationFrame?.(() => host.querySelector(returnSelector)?.focus());
  }

  function handleAddDataClick(event) {
    const addDataOpen = event.target.closest('[data-knowledge-add-data]');
    if (addDataOpen) {
      if (actions.openAddData) { void actions.openAddData(); return true; }
      addData.open();
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector('.knowledge-add-data-workspace button, .knowledge-add-data-workspace input, .knowledge-add-data-workspace textarea, .knowledge-add-data-workspace select')?.focus());
      return true;
    }
    const addDataClose = event.target.closest('[data-knowledge-close-add-data]');
    if (addDataClose) {
      closeAddData();
      return true;
    }

    const addDataBack = event.target.closest('[data-knowledge-add-data-back]');
    if (addDataBack) {
      addData.back();
      renderKnowledgeWorkbench();
      focusAddDataControl((layer) => layer.querySelector?.('[data-knowledge-add-data-step-title]'));
      return true;
    }
    const addDataNext = event.target.closest('[data-knowledge-add-data-next]');
    if (addDataNext) {
      advanceAddDataWithFocus(advanceKnowledgeAddData || legacyAdvanceKnowledgeAddData);
      return true;
    }
    const addDataSubmit = event.target.closest('[data-knowledge-submit-add-data]');
    if (addDataSubmit) {
      advanceAddDataWithFocus(submitKnowledgeAddData || legacySubmitKnowledgeAddData);
      return true;
    }
    const addDataResult = event.target.closest('[data-knowledge-open-add-data-result]');
    if (addDataResult) {
      void openKnowledgeAddDataResult(addDataResult.dataset.knowledgeOpenAddDataResult || '').then(() => {
        resizeHost.requestAnimationFrame?.(() => {
          const heading = host.querySelector('.wiki-source-read-header h2, .wiki-page-header h2');
          if (!heading) return;
          heading.setAttribute('tabindex', '-1');
          heading.focus();
        });
      });
      return true;
    }
    return false;
  }

  function handleImportClick(event) {
    const wikiJobCancelButton = event.target.closest('[data-job-cancel]');
    if (wikiJobCancelButton) {
      const addDataLayer = wikiJobCancelButton.closest('[data-knowledge-add-data-layer]');
      void Promise.resolve(cancelJob(wikiJobCancelButton.dataset.jobCancel || '')).then(() => {
        if (addDataLayer && state.knowledgeAddData?.open) {
          addData.markResult({ error: '작업을 취소했습니다.' });
          renderKnowledgeWorkbench();
        }
      });
      return true;
    }

    const kbExportZipButton = event.target.closest('[data-kb-export-zip]');
    if (kbExportZipButton) {
      const menu = kbExportZipButton.closest('details');
      menu?.removeAttribute('open');
      void Promise.resolve(exportKbZip()).finally(() => menu?.querySelector('summary')?.focus());
      return true;
    }

    const kbImportZipButton = event.target.closest('[data-kb-import-zip]');
    if (kbImportZipButton) {
      const menu = kbImportZipButton.closest('details');
      menu?.removeAttribute('open');
      void Promise.resolve(importKbZip()).finally(() => menu?.querySelector('summary')?.focus());
      return true;
    }

    const wikiImportMarkdownButton = event.target.closest('[data-wiki-import-markdown-folder]');
    if (wikiImportMarkdownButton) {
      void startMarkdownImport();
      return true;
    }

    const wikiImportPickFolderButton = event.target.closest('[data-wiki-import-pick-folder]');
    if (wikiImportPickFolderButton) {
      void selectImportFolder();
      return true;
    }

    const wikiImportRunButton = event.target.closest('[data-wiki-import-run]');
    if (wikiImportRunButton) {
      void startMarkdownImport();
      return true;
    }
    return false;
  }

  return {
    closeAddData,
    focusAddDataControl,
    syncAddDataInputs,
    trapAddDataFocus,
    handleAddDataClick,
    handleImportClick
  };
}

module.exports = { createKnowledgeAddDataEvents };
