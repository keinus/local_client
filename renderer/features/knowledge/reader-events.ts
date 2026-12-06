function createKnowledgeReaderEvents({ host, document, resizeHost, state, layout, library, actions, focusKnowledgeControlAfterRender }: any) {
  const {
    clearEditorMode: clearWikiEditorMode,
    openReader: openKnowledgeReader,
    returnToCatalog: returnToKnowledgeCatalog,
    captureCatalogReturnState,
    confirmNavigation: confirmWikiNavigation,
    docByPath: wikiDocByPath,
    isExplorerDrawerMode: isKnowledgeExplorerDrawerMode,
    isStackMode: isKnowledgeStackMode,
    loadDocument: loadWikiDocDetail,
    pathLayer: wikiPathLayer,
    renderWorkbench: renderKnowledgeWorkbench,
    handoffToAssistant,
    setMobilePane: setKnowledgeMobilePane,
    showNotice: showIngestNotice,
    withUiBusy
  } = actions;

  const focusDrawerTrigger = () => {
    focusKnowledgeControlAfterRender(() => host.querySelector('[data-wiki-toggle-document-info]') || host.querySelector('[data-knowledge-open-context]'));
  };

  function returnFromKnowledgeReader() {
    if (state.view !== 'knowledge' && document.body?.dataset?.activeView !== 'knowledge') return false;
    if (state.knowledgeSurface !== 'reader' || state.knowledgeAddData?.open) return false;
    if (!confirmWikiNavigation('', { force: true })) return true;
    const snapshot = returnToKnowledgeCatalog?.();
    clearWikiEditorMode();
    layout.toggleDocumentInfo?.(false);
    renderKnowledgeWorkbench();
    const scroll = host.querySelector('.knowledge-catalog-scroll');
    if (scroll) {
      scroll.scrollTop = Math.max(0, Number(snapshot?.scrollTop || 0));
      scroll.scrollLeft = Math.max(0, Number(snapshot?.scrollLeft || 0));
    }
    const focusPath = String(snapshot?.focusedPath || '');
    const row = focusPath ? [...host.querySelectorAll('[data-wiki-catalog-open]')]
      .find((item) => String(item.dataset?.wikiCatalogOpen || '') === focusPath) : null;
    (row || host.querySelector('#knowledgeCatalogTitle'))?.focus?.({ preventScroll: true });
    return true;
  }

  const handleReaderBackInput = (event) => {
    const keyboardBack = event.type === 'keydown'
      && (event.key === 'BrowserBack' || event.key === 'GoBack' || event.code === 'BrowserBack'
        || (event.altKey && (event.key === 'ArrowLeft' || event.code === 'ArrowLeft')));
    const mouseBack = (event.type === 'auxclick' || event.type === 'mousedown') && Number(event.button) === 3;
    if (!keyboardBack && !mouseBack) return;
    if (!returnFromKnowledgeReader()) return;
    event.preventDefault?.();
    event.stopPropagation?.();
  };

  function handleCatalogReaderClick(event) {
    const backToCatalogButton = event.target.closest('[data-knowledge-back-catalog]');
    if (backToCatalogButton) {
      returnFromKnowledgeReader();
      return true;
    }
    const catalogRow = event.target.closest('[data-wiki-catalog-open]');
    if (catalogRow) {
      const nextPath = String(catalogRow.dataset.wikiCatalogOpen || '');
      if (!nextPath || !confirmWikiNavigation(nextPath)) return true;
      const scrollTop = host.querySelector('.knowledge-catalog-scroll')?.scrollTop || state.knowledgeCatalogScrollTop || 0;
      captureCatalogReturnState?.({ scrollTop, focusedPath: nextPath });
      openKnowledgeReader?.(nextPath, { scrollTop, focusedPath: nextPath });
      state.wikiDocLoadingPath = state.wikiDocDetails?.[nextPath] ? '' : nextPath;
      clearWikiEditorMode();
      layout.toggleExplorerDrawer?.(false);
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(nextPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return true;
    }
    return false;
  }

  function handleContextClick(event) {
    const contextOpenButton = event.target.closest('[data-knowledge-open-context]');
    if (contextOpenButton) {
      const opening = !state.wikiDocumentInfoDrawerOpen;
      layout.toggleDocumentInfo?.(opening);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(opening
        ? '.knowledge-utility-drawer-head [data-knowledge-close-context]'
        : '[data-knowledge-open-context]'));
      return true;
    }
    const contextCloseButton = event.target.closest('[data-knowledge-close-context]');
    if (contextCloseButton) {
      layout.toggleDocumentInfo?.(false);
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector('[data-knowledge-open-context]'));
      return true;
    }
    const contextTabButton = event.target.closest('[data-knowledge-context-tab]');
    if (contextTabButton) {
      state.knowledgeReaderContextTab = contextTabButton.dataset.knowledgeContextTab || 'outline';
      renderKnowledgeWorkbench();
      focusKnowledgeControlAfterRender(() => host.querySelector(`[data-knowledge-context-tab="${state.knowledgeReaderContextTab}"]`));
      return true;
    }
    const handoffButton = event.target.closest('[data-knowledge-handoff]');
    if (handoffButton) {
      handoffToAssistant?.(handoffButton.dataset.knowledgeHandoff || 'chat');
      return true;
    }
    return false;
  }

  function handleReaderLayoutClick(event) {
    const openListButton = event.target.closest('[data-knowledge-open-document-list]');
    if (openListButton) {
      let opening = true;
      if (isKnowledgeStackMode()) {
        opening = host.querySelector('.knowledge-stage-body')?.getAttribute('data-mobile-pane') !== 'list';
        setKnowledgeMobilePane(opening ? 'list' : 'detail');
      } else if (isKnowledgeExplorerDrawerMode()) {
        opening = !state.wikiExplorerDrawerOpen;
        layout.toggleExplorerDrawer?.(opening);
      } else {
        opening = Boolean(state.wikiExplorerCollapsed);
        layout.toggleExplorer?.(!opening);
      }
      renderKnowledgeWorkbench();
      if (opening) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('.knowledge-sidebar button, .knowledge-sidebar input')?.focus());
      } else {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      }
      return true;
    }
    const closeListButton = event.target.closest('[data-wiki-close-explorer-drawer]');
    if (closeListButton) {
      layout.toggleExplorerDrawer?.(false);
      renderKnowledgeWorkbench();
      resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      return true;
    }
    const wikiToggleExplorerButton = event.target.closest('[data-wiki-toggle-explorer]');
    if (wikiToggleExplorerButton) {
      const collapse = wikiToggleExplorerButton.dataset.wikiToggleExplorer !== 'expand';
      if (collapse && isKnowledgeStackMode()) {
        setKnowledgeMobilePane('detail');
      } else if (collapse && isKnowledgeExplorerDrawerMode()) {
        layout.toggleExplorerDrawer?.(false);
      } else {
        layout.toggleExplorer?.(collapse);
      }
      renderKnowledgeWorkbench();
      if (collapse && (isKnowledgeStackMode() || isKnowledgeExplorerDrawerMode())) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('[data-knowledge-open-document-list]')?.focus());
      } else if (!collapse) {
        resizeHost.requestAnimationFrame?.(() => host.querySelector('#wikiDocSearch')?.focus());
      }
      return true;
    }
    const wikiToggleDocumentInfoButton = event.target.closest('[data-wiki-toggle-document-info]');
    if (wikiToggleDocumentInfoButton) {
      const opening = !state.wikiDocumentInfoDrawerOpen;
      layout.toggleDocumentInfo?.();
      renderKnowledgeWorkbench();
      if (opening) {
        focusKnowledgeControlAfterRender(() => host.querySelector('.wiki-document-info-drawer [data-wiki-close-overlays]'));
      } else {
        focusDrawerTrigger();
      }
      return true;
    }
    const wikiCloseOverlaysButton = event.target.closest('[data-wiki-close-overlays]');
    if (wikiCloseOverlaysButton) {
      layout.closeOverlays?.();
      renderKnowledgeWorkbench();
      focusDrawerTrigger();
      return true;
    }
    const wikiOutlineLink = event.target.closest('[data-wiki-scroll-heading]');
    if (wikiOutlineLink) {
      const index = Number(wikiOutlineLink.dataset.wikiScrollHeading || 0);
      if (wikiOutlineLink.closest('[data-context-layout="drawer"]')) {
        layout.toggleDocumentInfo(false);
        actions.syncLayout();
      }
      const headings = host.querySelectorAll('.wiki-page-markdown-section h1, .wiki-page-markdown-section h2, .wiki-page-markdown-section h3, .wiki-page-markdown-section h4');
      headings[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      headings[index]?.setAttribute?.('tabindex', '-1');
      headings[index]?.focus?.({ preventScroll: true });
      return true;
    }
    return false;
  }

  function handleRetryDocumentClick(event) {
    const wikiRetryDocumentButton = event.target.closest('[data-wiki-retry-document]');
    if (wikiRetryDocumentButton) {
      const pathValue = String(wikiRetryDocumentButton.dataset.wikiRetryDocument || '').trim();
      if (!pathValue) return true;
      state.wikiDocErrorByPath = { ...(state.wikiDocErrorByPath || {}), [pathValue]: '' };
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(pathValue)
        .catch(() => null)
        .finally(() => renderKnowledgeWorkbench());
      return true;
    }
    return false;
  }

  function handleOpenSystemDocClick(event) {
    const wikiOpenSystemDocButton = event.target.closest('[data-wiki-open-system-doc]');
    if (wikiOpenSystemDocButton) {
      if (!confirmWikiNavigation('', { force: true })) return true;
      const systemPath = String(wikiOpenSystemDocButton.dataset.wikiOpenSystemDoc || '').trim();
      if (!['index.md', 'log.md'].includes(systemPath)) return true;
      void withUiBusy(async () => {
        const doc = await loadWikiDocDetail(systemPath);
        if (!doc) throw new Error(`${systemPath}를 찾을 수 없습니다.`);
        state.knowledgeTab = 'wiki';
        state.knowledgeSurface = 'reader';
        state.wikiSelectedPath = systemPath;
        library.rememberSelection(systemPath, 'wiki');
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`System 문서 열기 실패: ${err.message}`, 'danger'));
      return true;
    }
    return false;
  }

  function handleLinkedDocumentClick(event) {
    const wikiOpenSourceButton = event.target.closest('[data-wiki-open-source]');
    if (wikiOpenSourceButton) {
      const rawPath = wikiOpenSourceButton.dataset.wikiOpenSource || '';
      if (!rawPath) return true;
      if (!confirmWikiNavigation(rawPath)) return true;
      state.knowledgeTab = 'wiki';
      state.knowledgeNavKey = 'all';
      state.knowledgeSurface = 'reader';
      state.wikiSelectedPath = rawPath;
      library.rememberSelection(rawPath, 'raw');
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(rawPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return true;
    }

    const wikiOpenLinkedWikiButton = event.target.closest('[data-wiki-open-linked-wiki]');
    if (wikiOpenLinkedWikiButton) {
      const wikiPath = wikiOpenLinkedWikiButton.dataset.wikiOpenLinkedWiki || '';
      if (!wikiPath) return true;
      if (!confirmWikiNavigation(wikiPath)) return true;
      state.knowledgeTab = 'wiki';
      openKnowledgeReader?.(wikiPath, { capture: false });
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(wikiPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return true;
    }
    return false;
  }

  function handleSelectDocumentClick(event) {
    const wikiSelectDocButton = event.target.closest('[data-wiki-select-doc], [data-wiki-search-result]');
    if (wikiSelectDocButton) {
      const nextPath = wikiSelectDocButton.dataset.wikiSelectDoc || wikiSelectDocButton.dataset.wikiSearchResult || '';
      if (!confirmWikiNavigation(nextPath)) return true;
      if (wikiPathLayer(nextPath) === 'wiki') {
        openKnowledgeReader?.(nextPath, { capture: state.knowledgeSurface === 'catalog', focusedPath: nextPath });
      } else {
        state.wikiSelectedPath = nextPath;
        state.knowledgeSurface = 'reader';
      }
      state.wikiDocLoadingPath = state.wikiDocDetails?.[nextPath] ? '' : nextPath;
      library.rememberSelection?.(nextPath, wikiDocByPath(nextPath)?.layer || wikiPathLayer(nextPath));
      clearWikiEditorMode();
      layout.toggleExplorerDrawer?.(false);
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(state.wikiSelectedPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return true;
    }
    return false;
  }

  return {
    focusDrawerTrigger,
    handleReaderBackInput,
    returnFromKnowledgeReader,
    handleCatalogReaderClick,
    handleContextClick,
    handleReaderLayoutClick,
    handleRetryDocumentClick,
    handleOpenSystemDocClick,
    handleLinkedDocumentClick,
    handleSelectDocumentClick
  };
}

module.exports = { createKnowledgeReaderEvents };
