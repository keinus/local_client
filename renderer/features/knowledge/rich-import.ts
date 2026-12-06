const {renderDocumentEntry, renderImportHistory} = require('./rich-import-view');
const {renderWikiWorkspace: renderImportWorkspace} = require('./wiki-workspace-view');
const { esc } = require('../../shared/format');
const {qualityBadgeLabel,qualityIssues,qualityAnchor,renderQualitySummary,renderQualityPanel} = require('./quality-view');
const { textHash, uploadKnowledgeFile } = require('./rich-import-assets');
const { readableError } = require('./rich-import-errors');
const { createKnowledgeImportDrafts } = require('./rich-import-drafts');
const { createKnowledgeImportProgress, progressLabel } = require('./rich-import-progress');
const { createKnowledgeImportPreview } = require('./rich-import-preview');

function createKnowledgeRichImport(dependencies: any = {}) {
  const api = () => dependencies.getAppApi?.() || window.appApi;
  let dialog = null, session = null, selected = '', error = '';
  let paste: any = {text: '', html: '', files: [], warnings: []}, title = '', accepted = false, granularity = 'standard', mode = 'auto';
  let sessions = [], applyRequest = null, returnFocus = null;
  let clipboardImages = [];
  let downloadUrl = '', downloadId = '';
  let sourceTags = '', imageMode = 'auto';
  let inputMethod = 'file', wikiView = 'edit', mobilePane = 'wiki', metadataOpen = false;
  let lastRenderKey = '';
  let boundHost = null;
  let entryVisible = false, pendingDocuments = [];
  let generatingBatch = false, batchProgress = null;
  let entryTitles = {paste:'', url:''}, starting = false, staging = false;
  let pasteTags = '';
  let wikiListOpen = false;
  let importCollectionPath = '';
  let manualDraft = null, inputDraft = {}, instructions = '', undoGeneration = null;
  let sourceVisible = false, showImportEntry = false, aiOpen = false;
  let importReturnDraft = null;
  let qualityOpen = false, qualitySource = null, rechecking = false, fieldErrors: any = {};
  const dirtyQuality = new Set();
  const getDialog = () => dialog;
  const getSession = () => session;
  const setSession = (next) => { session = next; };
  const setError = (message) => { error = message; };
  const currentItem = () => session?.draft?.items?.find((item) => item.id === selected) || session?.draft?.items?.[0];
  const drafts = createKnowledgeImportDrafts({
    api, getDialog, getSession, currentItem, dirtyQuality, showError, updateStatus, updateQuality,
    getManualDraft: () => ({ manualDraft, instructions }),
    getInputDraft: () => inputDraft,
    onSave(next, draftChanged) {
      session = next;
      if (draftChanged) applyRequest = null;
      error = '';
    },
    onQueueError(err) { error = readableError(err); updateStatus(); }
  });
  const { flush, persistManual, queueEdit, savedDrafts } = drafts;
  const progress = createKnowledgeImportProgress({
    api, getDialog, getSession, setSession, setError, render,
    getDownloadId: () => downloadId,
    isStaging: () => staging,
    isRechecking: () => rechecking
  });
  const { withProgress } = progress;
  const preview = createKnowledgeImportPreview({ api, getDialog, getSession, currentItem, setError, render });

  function itemQualities() {
    const result={...(session?.coverage?.itemQuality || {})};
    for (const itemId of dirtyQuality) result[String(itemId)]={status:'unreviewed',statuses:{unreviewed:session?.draft?.items?.find(item=>item.id===itemId)?.primaryElementIds?.length || 1}};
    return result;
  }
  function updateQuality() {
    if (!dialog?.open || session?.state!=='reviewing' || ![3,4,5].includes(session?.draft?.compositionVersion)) return;
    const item=currentItem(),shown={...item,...drafts.itemEdits(item?.id)},qualities=itemQualities(),quality=qualities[item?.id];
    const summary=dialog.querySelector('[data-wiki-quality-summary]');
    if (summary) summary.innerHTML=renderQualitySummary(quality,shown,session.draft.compositionVersion===5);
    const panel=dialog.querySelector('[data-wiki-quality-panel]');
    if (panel) panel.innerHTML=renderQualityPanel({item:shown,quality,source:qualitySource,rechecking,agentDraft:session?.draft?.compositionVersion===5});
    dialog.querySelectorAll('[data-wiki-quality-item]').forEach(el=>{
      const page=session.draft.items.find(p=>p.id===el.dataset.wikiQualityItem);
      el.textContent=qualityBadgeLabel(qualities[page?.id],page);
    });
    const total=dialog.querySelector('[data-wiki-quality-total]'),included=session.draft.items.filter(p=>p.included!==false);
    if (total) total.textContent=`전체 저장 대상 ${included.length}개 · 확인 필요 ${included.filter(p=>qualities[p.id]?.status!=='reviewed').length}개`;
  }

  async function openWiki(doc = null, resumeKey = '') {
    if (progress.busy || starting) return;
    await flush(); persistManual();
    resetEntry(); inputMethod = 'file'; importReturnDraft = null;
    const key = resumeKey || (doc?.id ? 'doc:' + doc.id : crypto.randomUUID());
    manualDraft = savedDrafts()[key] || {key,doc,title:doc?.title || '',body:doc?.body_markdown || '',tags:doc?.tags || [],summary:doc?.summary || '',
      collectionPath:doc?.path ? doc.path.split('/').slice(0,-1).join('/') : dependencies.getCollectionPath?.() || 'wiki'};
    session = null; selected = ''; inputDraft = {}; instructions = manualDraft.instructions || ''; undoGeneration = null;
    pendingDocuments = []; importCollectionPath = manualDraft.collectionPath;
    resetSource(); sourceVisible = false; aiOpen = false; wikiView = 'edit'; metadataOpen = false; error = ''; showImportEntry = false;
    await open(); render(); dialog.querySelector('[data-wiki-draft-field="title"]')?.focus();
  }
  async function saveManual() {
    fieldErrors={};
    if (!manualDraft?.title.trim()) fieldErrors.title='제목을 입력하세요.';
    if (!manualDraft?.body.trim()) fieldErrors.body='본문을 입력하세요.';
    if (Object.keys(fieldErrors).length) {
      error=''; aiOpen=false; metadataOpen=false; qualityOpen=false; wikiView='edit';
      render(); dialog.querySelector('[data-wiki-draft-field="'+Object.keys(fieldErrors)[0]+'"]')?.focus(); return;
    }
    persistManual();
    let saved;
    await withProgress(async () => {
      const doc = manualDraft.doc;
      const payload = {title:manualDraft.title.trim(),bodyMarkdown:manualDraft.body,tags:manualDraft.tags,summary:manualDraft.summary,
        managementMode:'human_curated',freshnessStatus:'current',status:'active',editOrigin:'human_edit',changeSummary:'Wiki 편집기에서 저장'};
      saved = doc ? await api().wikiUpdateDoc({...payload,id:doc.id,path:doc.path,expectedPath:doc.path,expectedRevision:doc.revision,baseContentHash:doc.content_hash})
        : await api().wikiCreateDoc({...payload,layer:'wiki',type:'concept',path:manualDraft.collectionPath + '/' + dependencies.slugify(manualDraft.title) + '.md'});
      if (saved?.status === 'split_required') throw new Error('knowledge_wiki_too_large');
      if (!saved?.path) throw new Error('Wiki 저장 결과를 확인하지 못했습니다.');
      persistManual(true); manualDraft = null; undoGeneration = null;
      session = {state:'committed',title:saved.title,receipt:{kind:'wiki_batch',paths:[saved.path]}};
    }, 'save');
    await dependencies.refresh?.(session.receipt);
  }
  async function generateFromEditor() {
    await flush(); persistManual();
    const previous = {manualDraft:manualDraft ? {...manualDraft} : null, session, selected, inputDraft:{...inputDraft}};
    const target = manualDraft?.doc || session?.targetWiki;
    const body = manualDraft?.body || session?.draft?.items?.filter((item) => item.included !== false).map((item) => item.body).join('\n\n');
    if (!body?.trim()) throw new Error('knowledge_wiki_body_required');
    const draftTitle = manualDraft?.title || session?.title || '새 Wiki';
    const assetOwner = session?.id ? {sessionId:session.id} : target?.id ? {docId:target.id} : undefined;
    try {
      await withProgress(async () => {
        session = await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),title:draftTitle,bodyMarkdown:body,assetOwner,
          tags:manualDraft?.tags || currentItem()?.tags || [],summary:manualDraft?.summary || currentItem()?.summary || '',
          collectionPath:manualDraft?.collectionPath || session?.collectionPath || 'wiki',docId:target?.id,expectedRevision:target?.revision});
        manualDraft = null; inputDraft = {}; resetSource();
        session = await api().knowledgePrepareImportSnapshot({sessionId:session.id,expectedRevision:session.revision,acceptExtraction:true});
        session = await api().knowledgePlan({sessionId:session.id,expectedRevision:session.revision,mode:'auto',imageMode,instructions});
        session = await api().knowledgeReview({sessionId:session.id});
        selected = session.draft.items[0]?.id; wikiView = 'edit'; aiOpen = false;
      });
      undoGeneration = previous;
    } catch (err) {
      // The failed job remains resumable, and the edited text stays immediately available.
      session = previous.session; manualDraft = previous.manualDraft; selected = previous.selected; inputDraft = previous.inputDraft;
      throw err;
    } finally {render();}
  }
  function showError(err) { error = readableError(err); render(); }
  function canStart(method) {
    if (progress.busy || starting) return false;
    return method === 'url' ? Boolean(downloadUrl.trim()) : Boolean(paste.text.trim() || paste.html || paste.imageHtml || paste.rtf || paste.files.length);
  }
  function renderEntry(method) {
    return renderDocumentEntry({esc, inputMethod: method, paste, title:entryTitles[method] || '', downloadUrl, error, pasteTags});
  }
  function resetEntry() {
    paste = {text:'',html:'',files:[],warnings:[]}; title = ''; downloadUrl = ''; sourceTags = '';
    entryTitles = {paste:'',url:''}; pasteTags = ''; error = '';
  }

  function selectedImportCollection() {
    if (dialog?.open && showImportEntry && !session && !manualDraft) return importCollectionPath;
    return dependencies.getCollectionPath?.() || 'wiki';
  }

  async function openAddData(showDrafts = false) {
    try {
      if (!progress.busy && !starting && !showDrafts) return await openWiki();
      if (!progress.busy && !starting) {
        await flush(); persistManual(); manualDraft = null; session = null; selected = ''; inputDraft = {}; undoGeneration = null;
        resetSource(); sourceVisible = false; aiOpen = false; metadataOpen = false; showImportEntry = false; error = ''; wikiView = 'edit';
      }
      await open(); render();
      sessions = await api().knowledgeListImports(); render();
    } catch (err) {showError(err);}
  }
  async function loadSession(id, restoreQueue = true) {
    await flush();
    session = await api().knowledgeGetImport({sessionId: id});
    manualDraft = null; inputDraft = session.inputMetadata || {}; drafts.resetInput(); instructions = session.draft?.generationOptions?.instructions || ''; undoGeneration = null;
    importCollectionPath = session.collectionPath || '';
    const options = session.draft?.generationOptions;
    mode = options?.mode || 'auto'; granularity = options?.granularity || 'standard'; imageMode = options?.imageMode || 'auto';
    wikiListOpen = false;
    sourceTags = '';
    if (session.snapshotId && session.sourceDocId && session.state !== 'reviewing') {
      const doc = await api().wikiGetDoc({id:session.sourceDocId}).catch(() => null);
      if (Array.isArray(doc?.tags)) sourceTags = doc.tags.join(', ');
    }
    if (session.state === 'reviewing') session = await api().knowledgeReview({sessionId: id});
    selected = session.draft?.items?.[0]?.id || '';
    if(restoreQueue && session.importBatch && !generatingBatch) {
      const batch=await api().knowledgeListImports({batchId:session.importBatch.id});
      pendingDocuments=batch.filter(row=>row.id!==session.id && row.state!=='committed').map(row=>({id:row.id,tags:row.inputMetadata?.tags || []}));
    }
    resetSource(); applyRequest = null; error = ''; accepted = false; wikiView = 'edit'; metadataOpen = false; aiOpen = false; sourceVisible = false;
    render();
  }
  async function open() {
    if (dialog?.open) return;
    if (!session) importCollectionPath = manualDraft?.collectionPath || importCollectionPath || dependencies.getCollectionPath?.() || 'wiki';
    entryVisible = false;
    returnFocus = document.querySelector('[data-knowledge-add-data]') || document.activeElement;
    dependencies.beforeOpen?.();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'wiki-composer-dialog wiki-authoring-dialog';
      dialog.setAttribute('aria-labelledby', 'wiki-composer-heading');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => { void click(event).catch(showError); });
      dialog.addEventListener('input', input);
      dialog.addEventListener('change', (event) => { void change(event).catch(showError); });
      dialog.addEventListener('paste', pasted);
      dialog.addEventListener('dragover', (event) => {
        if (event.target.closest('[data-rich-drop]') && !progress.busy) {event.preventDefault(); event.dataTransfer.dropEffect = 'copy';}
      });
      dialog.addEventListener('drop', (event) => {
        if (event.target.closest('[data-rich-drop]') && !progress.busy) {
          event.preventDefault();
          const files = Array.from(event.dataTransfer.files);
          if (files.length) void openFiles(files.map((file: any) => ({file,title:file.name.replace(/\.[^.]+$/, '')}))).catch(showError);
        }
      });
      dialog.addEventListener('keydown', (event) => {
        const wikiItem = event.target.closest('[data-rich-item]');
        if (wikiItem && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
          event.preventDefault();
          const items = session.draft.items, index = items.findIndex((item) => item.id === wikiItem.dataset.richItem);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1 : Math.max(0,Math.min(items.length-1,index + (['ArrowDown','ArrowRight'].includes(event.key) ? 1 : -1)));
          void selectWiki(items[next].id,true).catch(showError);
        }
        const method = event.target.closest('[data-rich-method]');
        if (method && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
          event.preventDefault();
          const keys = ['file','url','paste'], index = keys.indexOf(inputMethod);
          inputMethod = keys[event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3];
          error = '';
          render(); dialog.querySelector('[data-rich-method="' + inputMethod + '"]')?.focus();
        }
        if (event.target.matches('[data-rich-divider]') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
          event.preventDefault(); preview.resizePane(event.key === 'Home' ? 30 : event.key === 'End' ? 70 : preview.paneRatio + (event.key === 'ArrowLeft' ? -5 : 5));
        }
      });
      dialog.addEventListener('pointerdown', (event) => {
        if (!event.target.matches('[data-rich-divider]')) return;
        const divider = event.target, bounds = divider.parentElement.getBoundingClientRect();
        divider.setPointerCapture(event.pointerId);
        const move = (next) => preview.resizePane((next.clientX - bounds.left) / bounds.width * 100);
        const done = () => {divider.removeEventListener('pointermove',move); divider.removeEventListener('pointerup',done); divider.removeEventListener('lostpointercapture',done);};
        divider.addEventListener('pointermove',move); divider.addEventListener('pointerup',done); divider.addEventListener('lostpointercapture',done);
      });
      dialog.addEventListener('focusout', () => { void flush().catch((err) => { error = readableError(err); updateStatus(); }); });
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (!progress.busy && !starting && (sourceVisible || aiOpen || metadataOpen || qualityOpen)) {
          sourceVisible = false; aiOpen = false; metadataOpen = false; qualityOpen=false; render();
          dialog.querySelector('.wiki-composer-body textarea, [data-rich-preview]')?.focus({preventScroll:true});
        } else void close().catch(showError);
      });
    }
    dialog.showModal();
    render();
    try { sessions = await api().knowledgeListImports(); } catch (err) { error = readableError(err); }
    render();
    dialog.querySelector('input,textarea,button')?.focus();
  }

  async function close() {
    await flush(); persistManual();
    if (drafts.storageError) {error = drafts.storageError; render(); return;}
    preview.unmount(); dialog.close();
    preview.invalidateSourceRequest();
    (document.querySelector('[data-knowledge-add-data]') || returnFocus)?.focus?.();
  }
  function statusLabel() {
    if (drafts.storageError || error) return drafts.storageError || error.split('\n')[0];
    if (drafts.saving) return '초안 저장 중…';
    return manualDraft && !manualDraft.doc && (manualDraft.title.trim() || manualDraft.body.trim()) ? '초안 보관됨' : '';
  }
  function resetSource() {
    preview.reset();
    qualityOpen = false;
    qualitySource = null;
    fieldErrors = {};
    dirtyQuality.clear();
  }
  function updateStatus() {
    const status = dialog?.querySelector('[data-rich-status]');
    if (status && !progress.busy && !starting) {
      const message = statusLabel();
      status.textContent = dialog.querySelector('.wiki-composer-error')?.textContent === message ? '' : message;
    }
  }
  async function patch(operations) {
    await flush();
    session = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
    applyRequest = null; error = ''; render();
  }
  async function createFromCapture(captureId, attachments = []) {
    resetSource(); accepted = false;
    inputDraft = {};
    session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments, collectionPath:importCollectionPath, wikiOnly:true});
    await withProgress(generateCurrentImport);
  }
  async function generateCurrentImport(resume = false) {
    if(progress.operationCanceled) {
      await api().knowledgeCancelImport({sessionId:session.id});
      throw new Error('knowledge_canceled');
    }
    const importedTags = sourceTags.split(',').map(tag=>tag.trim()).filter(Boolean);
    session=await api().knowledgeGenerateImport({sessionId:session.id,expectedRevision:session.revision,
      acceptExtraction:accepted,resume,imageMode,instructions,
      ...(inputDraft.body !== undefined ? {bodyMarkdown:inputDraft.body} : {}),
      ...(inputDraft.title !== undefined ? {title:inputDraft.title} : {}),
      tags:inputDraft.tags ?? (importedTags.length ? importedTags : session.inputMetadata?.tags || [])});
    selected=session.draft?.items?.[0]?.id || '';
    manualDraft=null;aiOpen=false;sourceVisible=false;metadataOpen=false;
    render();
  }
  async function importPaste() {
    const captured = paste;
    if (!captured.text.trim() && !captured.html && !captured.imageHtml && !captured.files.length && !captured.rtf) throw new Error('knowledge_empty_document');
    if (!title) title = (paste.text.split(/\r?\n/).find((line) => line.trim()) || '붙여넣은 문서').trim().replace(/^#{1,6}\s+/, '').slice(0, 120);
    resetSource(); accepted = false;
    await withProgress(async () => {
      const supplement = captured.supplement ? await captured.supplement : {attachments: []};
      const attachments = [...supplement.attachments];
      const warnings = [...captured.warnings, ...(supplement.warning || supplement.changed ? ['clipboard_native_unavailable'] : [])];
      if (captured.rtf && !attachments.some((attachment) => attachment.key === 'clipboard-rtf')) {
        const captureId = await uploadKnowledgeFile(api(), new File([captured.rtf], 'clipboard.rtf'), 'rtf');
        attachments.push({key: 'clipboard-rtf', captureId});
      }
      if (captured.imageHtml) {
        const captureId = await uploadKnowledgeFile(api(), new File([captured.text || '\n'], 'edited-clipboard.txt'), 'text');
        attachments.push({key: 'clipboard-text', captureId});
      }
      let html = captured.html || captured.imageHtml;
      if (!html && (captured.files.length || attachments.length)) {
        html = '<p>' + esc(captured.text).replace(/\r?\n/g, '<br>') + '</p>' +
          captured.files.map((_file, index) => '<p><img src="clipboard-image:' + (index + 1) + '"></p>').join('');
      }
      if (html) {
        clipboardImages = attachments.filter((item) => item.kind === 'image').map((item) => ({captureId:item.captureId,name:'클립보드 이미지'}));
        for (let index = 0; index < captured.files.length; index++) {
          const captureId = await uploadKnowledgeFile(api(), captured.files[index], 'image');
          const key = 'clipboard-image:' + (index + 1);
          attachments.push({key, captureId});
          clipboardImages.push({captureId, name: '클립보드 이미지 ' + (index + 1)});
        }
        // HTML and RTF correspondence is resolved only in the isolated parser.
      }
      const file = new File([html || captured.text], html ? 'clipboard.html' : 'clipboard.txt', {type: 'text/plain'});
      const captureId = await uploadKnowledgeFile(api(), file, html ? 'html' : 'text');
      inputDraft = {};
      session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments, captureWarnings: warnings, collectionPath:importCollectionPath, wikiOnly:true});
      render();
      await generateCurrentImport();
    });
  }
  function pasted(event) {
    if (progress.busy || !event.target.matches('[data-rich-paste]') || !event.clipboardData) return;
    const html = event.clipboardData.getData('text/html');
    const text = event.clipboardData.getData('text/plain');
    const files = Array.from(event.clipboardData.files || []).filter((file: any) => file.type.startsWith('image/'));
    for (const item of Array.from(event.clipboardData.items || []) as any[]) {
      if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
      const file = item.getAsFile();
      if (file && !files.some((known: any) => known === file || (known.name === file.name && known.size === file.size && known.type === file.type && known.lastModified === file.lastModified))) files.push(file);
    }
    const rtf = event.clipboardData.getData('text/rtf') || event.clipboardData.getData('application/rtf');
    const native = event.isTrusted && typeof api().knowledgeCaptureClipboard === 'function';
    // Plain-text pastes keep the textarea's normal insertion and selection.
    if (!html && !files.length && !rtf) return;
    const warnings = [];
    if (!html && files.length) warnings.push('clipboard_image_positions_unknown');
    const fallback = files.length ? '<p>' + esc(text).replace(/\r?\n/g, '<br>') + '</p>' +
      files.map((_file, index) => '<p><img src="clipboard-image:' + (index + 1) + '"></p>').join('') : '';
    const supplement = native ? Promise.all([
      text ? textHash(text.replace(/\r\n?/g, '\n').replace(/\0+$/, '')) : '',
      html ? textHash((html.match(/<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i)?.[1] || html)
        .replace(/\r\n?/g, '\n').replace(/\0+$/, '').replace(/^\s*<meta\s+charset=[^>]+>/i, '').trim()) : ''
    ]).then(([textHash, htmlHash]) => api().knowledgeCaptureClipboard({textHash, htmlHash, includeImage: !files.length}))
      .catch(() => ({attachments: [], warning: true})) : null;
    event.preventDefault();
    paste = {text, html: html || fallback, files, rtf, warnings, supplement};
    render();
  }
  function input(event) {
    const target = event.target;
    if (target.matches('[data-wiki-instructions]')) {instructions = target.value; persistManual(); updateStatus();}
    if (target.dataset.wikiDraftField && manualDraft) {
      const field = target.dataset.wikiDraftField;
      delete fieldErrors[field];target.removeAttribute('aria-invalid');target.removeAttribute('aria-describedby');target.closest('label')?.querySelector('.wiki-field-error')?.remove();
      manualDraft[field] = field === 'tags' ? target.value.split(',').map((value) => value.trim()).filter(Boolean) : target.value;
      if (field === 'body') dialog.querySelectorAll('[data-wiki-needs-body]').forEach(button => {button.hidden = !target.value.trim();});
      persistManual(); updateStatus(); return;
    }
    if (target.dataset.wikiInputField) {
      const field = target.dataset.wikiInputField;
      inputDraft[field] = field === 'tags' ? target.value.split(',').map((value) => value.trim()).filter(Boolean) : target.value;
      drafts.scheduleInputSave();
      return;
    }
    if (target.matches('[data-rich-title]')) {
      title = target.value;
      const method = target.closest('[data-rich-entry-method]')?.dataset.richEntryMethod;
      if (method === 'paste' || method === 'url') entryTitles[method] = target.value;
    }
    if (target.matches('[data-rich-url]')) downloadUrl = target.value;
    if (target.matches('[data-rich-entry-tags]')) pasteTags = target.value;
    if (target.matches('[data-rich-source-tags]')) sourceTags = target.value;
    if (target.matches('[data-rich-paste]')) {
      // Editing text must not discard image bytes captured by the paste event.
      paste = {...paste, text: target.value, imageHtml: paste.imageHtml || paste.html, html: '', warnings: paste.html || paste.rtf || paste.files.length
        ? [...new Set([...paste.warnings, 'clipboard_image_positions_unknown'])] : paste.warnings};
    }
    if (target.matches('[data-rich-paste], [data-rich-url]')) {
      const host = dialog?.open ? dialog : entryVisible ? boundHost : null;
      host?.querySelectorAll('[data-rich-action="paste"], [data-rich-action="url"]').forEach(button => {button.disabled = !canStart(button.dataset.richAction);});
    }
    const field = target.dataset.richField;
    if (field) queueEdit(field, field === 'tags' ? target.value.split(',').map((tag) => tag.trim()).filter(Boolean) : target.value);
  }
  async function change(event) {
    const target = event.target;
    if (target.matches('[data-rich-extraction-accept]')) {
      accepted = target.checked;
      const generate = dialog.querySelector('[data-rich-action="save-input"]');
      if (generate) generate.disabled = !accepted;
    }
    if (target.matches('[data-rich-image-mode]')) imageMode = target.checked ? 'auto' : 'off';
    if (target.matches('[data-rich-source-scope]')) preview.changeScope(target.value);
    if (target.matches('[data-rich-image-mode]')) render();
    if (target.matches('[data-rich-included]')) { queueEdit('included', target.checked); await flush(); render(); }
    if (target.matches('[data-rich-file]') && target.files?.[0]) {
      await openFiles(Array.from(target.files).map((file: any) => ({file,title:file.name.replace(/\.[^.]+$/, '')})));
    }
    if (target.dataset.richResolve && target.files?.[0]) {
      await flush();
      const file = target.files[0], occurrenceId = target.dataset.richResolve;
      await withProgress(async () => {
        const captureId = await uploadKnowledgeFile(api(), file, 'image');
        session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId, captureId});
        inputDraft = session.inputMetadata || {};
      });
    }
    if (target.dataset.richClipboardResolve && target.value) {
      session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId: target.dataset.richClipboardResolve, captureId: target.value});
      render();
    }
  }
  async function importFile(file) {
    if (progress.busy) return;
    resetSource(); accepted = false;
    await withProgress(async () => {
      if (!title) title = file.name.replace(/\.[^.]+$/, '');
      const captureId = await uploadKnowledgeFile(api(), file, fileKind(file.name));
      inputDraft = {};
      session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments: [], collectionPath:importCollectionPath, wikiOnly:true});
      render(); await generateCurrentImport();
    });
  }
  function fileKind(name) {
    if (/\.zip$/i.test(name)) throw new Error('knowledge_archive_restore_required');
    return /\.pdf$/i.test(name) ? 'pdf' : /\.docx$/i.test(name) ? 'docx' : /\.html?$/i.test(name) ? 'html' : /\.(png|jpe?g|webp|gif)$/i.test(name) ? 'image' : 'text';
  }
  async function generateDocuments(rows) {
    const completed=[];
    let failed='',waiting='';
    generatingBatch = true;
    progress.resetBatchCancellation();
    try {
      for(let index=0;index<rows.length;index++) {
        if(progress.batchCanceled)break;
        const row=rows[index];
        batchProgress={current:index+1,total:rows.length};
        await loadSession(row.id,false);
        inputDraft={tags:row.tags || session.inputMetadata?.tags || []};
        if(!['reviewing','committed'].includes(session.state)) {
          try {await withProgress(()=>generateCurrentImport(false));}
          catch(err) {failed=readableError(err);waiting=session.id;break;}
        }
        if(session.state==='input_review' && !waiting)waiting=session.id;
        completed.push(row);
      }
    } finally {
      generatingBatch=false;batchProgress=null;
      const first=waiting || completed[0]?.id || session?.id;
      pendingDocuments=rows.filter(row=>row.id!==first);
      if(first)await loadSession(first,false);
      if(failed)error=failed;
      else if(progress.batchCanceled)error='가져오기를 중지했습니다. 원문과 완료된 Wiki는 초안 목록에 보관했습니다.';
      render();
    }
  }
  async function openSource(kind) {
    if(progress.busy || starting)return;
    starting=true;progress.resetStagingCancellation();
    try {
      importCollectionPath=selectedImportCollection();
      await flush();persistManual();session=null;manualDraft=null;pendingDocuments=[];
      await open();staging=true;
      let result;
      await withProgress(async()=>{result=await api().knowledgeChooseImportSource({kind,requestId:crypto.randomUUID(),collectionPath:importCollectionPath});});
      staging=false;
      if(!result?.canceled && result?.sessions?.length) {
        pendingDocuments=result.sessions;
        if(!progress.stagingCanceled)await generateDocuments(result.sessions);
        else {await loadSession(result.sessions[0].id);error='원문을 초안에 보관했습니다. 초안 목록에서 생성을 이어갈 수 있습니다.';}
      } else showImportEntry=true;
    } catch(err) {showError(err);}
    finally {starting=false;staging=false;render();}
  }
  async function openFiles(rows, options: any = {}) {
    if (progress.busy || starting || !rows?.length) return;
    starting = true;
    try {
      importCollectionPath = selectedImportCollection();
      await flush();
      pendingDocuments = [];
      session = null; manualDraft=null; error = ''; resetSource();
      await open();
      staging = true; progress.resetStagingCancellation();
      const batchId=rows.length>1 ? crypto.randomUUID() : '';
      const batchFolder=batchId && importCollectionPath+'/import-'+batchId.slice(0,12);
      await withProgress(async () => {
        for (const [index,row] of rows.entries()) {
          if (progress.stagingCanceled) break;
          title = row.title || '';
          const file = row.file || new File([row.bodyMarkdown], (row.title || '문서') + '.md', {type:'text/markdown'});
          const captureId = await uploadKnowledgeFile(api(), file, fileKind(file.name));
          try {
            if (progress.stagingCanceled) break;
            const created = await api().knowledgeCreateImport({requestId:crypto.randomUUID(), title, captureId, attachments:[], collectionPath:importCollectionPath, wikiOnly:true,
              ...(batchId ? {importBatch:{id:batchId,label:'선택한 파일',index,targetPath:batchFolder+'/'+String(index+1).padStart(3,'0')+'.md'}} : {})});
            pendingDocuments.push({id:created.id, tags:row.tags || []});
            session = created;
          } finally {
            await api().knowledgeCaptureRelease({captureId});
          }
        }
      });
      staging = false;
      if (!progress.stagingCanceled) await generateDocuments([...pendingDocuments]);
      else {error = '파일 가져오기를 중지했습니다. 이미 가져온 문서는 작업 목록에서 이어갈 수 있습니다.'; render();}
    } catch (err) {showError(err);}
    finally {starting = false; staging = false; render();}
  }
  async function nextDocument() {
    const next = pendingDocuments[0];
    if (!next) return;
    await loadSession(next.id,false);
    pendingDocuments.shift();
    sourceTags = (next.tags || []).join(', ');
    if(!['reviewing','committed','input_review'].includes(session.state))await withProgress(generateCurrentImport);
    render();
  }
  async function saveAndGenerate() {
    await flush();
    await withProgress(generateCurrentImport);
    await dependencies.refresh?.(session?.receipt);
  }
  async function selectWiki(id, focus = false) {
    await flush(); selected = id; qualitySource=null; wikiView = 'edit'; metadataOpen = false; aiOpen = false; sourceVisible = false; wikiListOpen = false; render();
    if (focus) {
      const button = dialog.querySelector('[data-rich-item="' + CSS.escape(id) + '"]');
      const target = button?.getClientRects().length ? button : dialog.querySelector('[data-rich-field=title]');
      target?.focus({preventScroll:true});
    }
  }
  async function click(event) {
    const details = event.target.closest('summary')?.parentElement;
    progress.rememberActivityFold(details);
    const target = event.target.closest('button');
    if (!target) return;
    const action = target.dataset.richAction;
    if (action === 'close') return close();
    if (action === 'entry' && !progress.busy && !starting) return openAddData(true);
    if (['toggle-quality','toggle-source','toggle-ai','toggle-metadata','close-tools'].includes(action) && !progress.busy && !starting) {
      await flush();
      const nextSource = action === 'toggle-source' && !sourceVisible;
      const nextAi = action === 'toggle-ai' && !aiOpen;
      const nextMetadata = action === 'toggle-metadata' && !metadataOpen;
      qualityOpen = action === 'toggle-quality' && !qualityOpen;
      sourceVisible = nextSource; aiOpen = nextAi; metadataOpen = nextMetadata;
      render();
      const focus = qualityOpen || nextSource || nextAi || nextMetadata
        ? '.wiki-composer-tools-body input, .wiki-composer-tools-body textarea, .wiki-composer-tools-body button'
        : '.wiki-composer-body textarea, [data-rich-preview]';
      (dialog.querySelector(focus) || dialog.querySelector('[data-rich-action="close-tools"]'))?.focus({preventScroll:true});
      return;
    }
    if (action === 'original' && session?.original) return preview.downloadOriginal();
    if (action === 'cancel') return progress.cancel();
    // Reading is safe while the model is running; only draft mutations wait.
    if (action === 'mobile-source' || action === 'mobile-wiki') {mobilePane = action === 'mobile-source' ? 'source' : 'wiki'; render(); return;}
    if (['retry-source', 'source-next', 'source-prev'].includes(action)) return preview.navigateSource(action);
    if (progress.busy || starting) return;
    if (target.dataset.richQualityJump!=null) {
      await flush();const item=currentItem(),issue=qualityIssues(item)[Number(target.dataset.richQualityJump)];
      const at=qualityAnchor(item,issue);if (at<0) return;
      wikiView='edit';render();
      const body=dialog.querySelector('[data-rich-field="body"]');
      body?.focus();body?.setSelectionRange(at,at+issue.wikiQuote.length);return;
    }
    if (target.dataset.richQualitySource!=null) {
      const item=currentItem(),index=Number(target.dataset.richQualitySource),issue=qualityIssues(item)[index];
      const result=await api().knowledgeSourcePreview({sessionId:session.id,itemId:item.id,elementId:issue.elementId});
      if (item.id===currentItem()?.id) {qualitySource={index,body:result.body};updateQuality();dialog.querySelector('.wiki-quality-source')?.focus();}return;
    }
    if (action==='recheck') {
      if (rechecking) return;
      if (manualDraft?.doc?.sizePolicy || session?.draft?.compositionVersion===5) {
        let sessionId=session?.id;
        rechecking=true;qualityOpen=true;render();
        try {
          if (manualDraft?.doc?.sizePolicy) {
            await flush();
            const current=manualDraft;
            const restored=await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),reviewExisting:true,
              docId:current.doc.id,expectedRevision:current.doc.revision,title:current.title,bodyMarkdown:current.body,
              tags:current.tags,summary:current.summary,collectionPath:current.collectionPath});
            if (manualDraft!==current) return;
            session=restored;sessionId=session.id;selected=session.draft.items[0]?.id;
            // Preserve edits made while the original-source draft was being prepared.
            drafts.setItemEdits(selected,{title:current.title,body:current.body,tags:current.tags,summary:current.summary});
            persistManual(true);manualDraft=null;inputDraft={};resetSource();qualityOpen=true;render();
          }
          await flush();
          if (session?.id!==sessionId || session.state!=='reviewing') return;
          const itemId=currentItem().id;
          await api().knowledgeRecheck({sessionId,itemId,expectedDraftRevision:session.draft.draftRevision});
          if (session?.id===sessionId) {
            await flush();
            if (session?.id===sessionId && session.state==='reviewing') {
              const reviewed=await api().knowledgeReview({sessionId});
              if (session?.id===sessionId && session.state==='reviewing') session=reviewed;
            }
          }
        } finally {
          rechecking=false;
          if (session?.id===sessionId) {qualitySource=null;render();}
          else dialog?.querySelectorAll('[data-rich-action="recheck"]').forEach(button=>{button.disabled=false;});
        }
        return;
      }
      await flush();rechecking=true;session={...session,activity:null};
      try {await withProgress(async()=>{session=await api().knowledgeRecheck({sessionId:session.id,itemId:currentItem().id,expectedDraftRevision:session.draft.draftRevision});});}
      catch(err) {session=await api().knowledgeReview({sessionId:session.id});throw err;}
      finally {rechecking=false;qualityOpen=true;qualitySource=null;render();dialog.querySelector('[data-rich-action="recheck"]')?.focus();}return;
    }
    if (target.dataset.richCompleted!=null || target.dataset.richPreviousCompleted!=null) {
      const previous=target.dataset.richPreviousCompleted!=null;
      const index=Number(previous ? target.dataset.richPreviousCompleted : target.dataset.richCompleted);
      const completed=(previous ? session?.draft?.previousCompletedWikis : session?.draft?.completedWikis)?.[index];
      if (!completed) return;
      const parent=session;
      await withProgress(async()=>{session=await api().knowledgeCreateWikiDraft({requestId:crypto.randomUUID(),...(completed.sizePolicy ? {recoverCompleted:{sessionId:parent.id,index,previous}} : {}),title:completed.title,bodyMarkdown:completed.body,
        tags:completed.tags || [],summary:completed.summary || '',collectionPath:parent.collectionPath || 'wiki',assetOwner:{sessionId:parent.id}});});
      manualDraft=null;inputDraft={};selected=session.draft?.items?.[0]?.id || '';resetSource();wikiView='edit';render();dialog.querySelector('[data-wiki-input-field="title"], [data-rich-field="title"]')?.focus();return;
    }
    if (action === 'new-manual' || target.dataset.wikiResumeDraft) return openWiki(null,target.dataset.wikiResumeDraft || '');
    if (action === 'discard-current') {
      if (!window.confirm('작성 중인 초안을 버릴까요? 이미 저장된 Wiki와 첨부 자료는 유지됩니다.')) return;
      await flush();
      if (manualDraft) {persistManual(true); if (drafts.storageError) throw new Error(drafts.storageError); manualDraft = null;}
      else if (session) await api().knowledgeDiscardImport({sessionId:session.id});
      session = null; inputDraft = {}; undoGeneration = null; return openAddData();
    }
    if (action === 'import-entry') {
      await flush(); persistManual();
      if (drafts.storageError) throw new Error(drafts.storageError);
      importReturnDraft = manualDraft;
      importCollectionPath = manualDraft.collectionPath;
      showImportEntry = true; aiOpen = false; metadataOpen = false; sourceVisible = false;
      error='';fieldErrors={};qualityOpen=false;
      session = null; manualDraft = null; title = ''; inputDraft = {}; render();
      dialog.querySelector('[data-rich-method][aria-selected="true"]')?.focus(); return;
    }
    if (action === 'import-back') {
      if (!importReturnDraft) return openWiki();
      manualDraft = importReturnDraft; importReturnDraft = null; showImportEntry = false; render();
      dialog.querySelector('[data-wiki-draft-field="title"]')?.focus();
      return;
    }
    if (action === 'markdown-folder') {await openSource('folder');return;}
    if (action === 'save-manual') {await saveManual(); return;}
    if (action === 'generate-manual' || action === 'regenerate') {await generateFromEditor(); return;}
    if (action === 'undo-generation' && undoGeneration) {
      await flush();
      ({session,manualDraft,selected,inputDraft} = undoGeneration); undoGeneration = null; resetSource(); wikiView = 'edit'; render(); return;
    }
    if (action === 'save-input') {await saveAndGenerate();return;}
    if (target.dataset.richMethod) {
      inputMethod = target.dataset.richMethod; error=''; render();
      dialog.querySelector('[data-rich-method][aria-selected="true"]')?.focus(); return;
    }
    if (target.dataset.richSession) {
      starting = true;
      try {
        await open();
        await loadSession(target.dataset.richSession);
        pendingDocuments = pendingDocuments.filter((row) => row.id !== session.id);
      } finally {starting = false; render();}
      return;
    }
    if (action === 'next-document') {
      starting = true; render();
      try {await nextDocument();} finally {starting = false; render();}
      return;
    }
    if (action === 'wiki-list') {wikiListOpen = !wikiListOpen; render(); return;}
    if (target.dataset.richItem) {await selectWiki(target.dataset.richItem, true); return;}
    if (action === 'wiki-prev' || action === 'wiki-next') {
      const items = session.draft.items, index = items.findIndex((item) => item.id === currentItem().id);
      const next = items[index + (action === 'wiki-next' ? 1 : -1)];
      if (next) await selectWiki(next.id);
      dialog.querySelector('[data-rich-action="' + action + '"]')?.focus({preventScroll:true});
      return;
    }
    if (action === 'new') return openAddData();
    if (action === 'paste') {
      if (!canStart('paste')) return;
      starting = true;
      try {
        inputMethod = 'paste'; title = entryTitles.paste; sourceTags = pasteTags; session = null; mode = 'auto';
        await open(); await importPaste();
      } finally {starting = false; render();}
    }
    if (action === 'url') {
      if (!canStart('url')) return;
      starting = true;
      inputMethod = 'url';
      title = entryTitles.url; sourceTags = ''; session = null; mode = 'auto';
      try {
        await open();
        resetSource(); accepted = false;
        downloadId = crypto.randomUUID();
        await withProgress(async () => {
          const capture = await api().knowledgeDownloadDocument({requestId:downloadId,url:downloadUrl.trim()});
          downloadId = '';
          if (!title) title = capture.name.replace(/\.[^.]+$/,'');
          inputDraft = {};
          session = await api().knowledgeCreateImport({requestId:crypto.randomUUID(),title,captureId:capture.captureId,attachments:[],collectionPath:importCollectionPath,wikiOnly:true});
          await generateCurrentImport();
        });
      } finally {downloadId = ''; starting = false; render();}
    }
    if (action === 'pick') {
      const capture = await api().knowledgeChooseDocument();
      if (!capture.canceled) { if (!title) title = capture.name.replace(/\.[^.]+$/, ''); await createFromCapture(capture.captureId); }
    }
    if (action === 'resume') {
      if(session?.original || session?.importBatch) {
        await withProgress(()=>generateCurrentImport(true));return;
      }
      await withProgress(async () => {
        session = await api().knowledgeResumeImport({sessionId: session.id});
        if (session.changeSetId) session = await api().knowledgeReview({sessionId: session.id});
        else if (session.snapshotId) {
          session = await api().knowledgePlan({sessionId: session.id, expectedRevision: session.revision, granularity, mode,imageMode,instructions});
          session = await api().knowledgeReview({sessionId: session.id});
        } else if (session.state !== 'input_review') session = await api().knowledgeExtract({sessionId: session.id});
        selected = session.draft?.items?.[0]?.id || '';
      });
    }
    if (action === 'discard') {await api().knowledgeDiscardImport({sessionId:session.id}); session = null; return openAddData();}
    if (action === 'merge') await patch([{type: 'merge', itemId: currentItem().id}]);
    if (action === 'split') await patch([{type: 'split', itemId: currentItem().id, beforeBlock: Number(dialog.querySelector('[data-rich-split-boundary]').value)}]);
    if (action === 'confirm-edit') {
      await patch([{type: 'confirm', itemId: currentItem().id}]);
      const next = session.draft.items.find((item) => session.coverage.issues.some((issue) => issue.itemId === item.id));
      if (next) selected = next.id;
      wikiView = 'preview'; render();
    }
    if (action === 'next-review') {
      await flush();
      selected = session.draft.items.find((item) => session.coverage.issues.some((issue) => issue.itemId === item.id))?.id || selected;
      wikiView = 'preview'; render();
    }
    if (action === 'preview' || action === 'edit') {
      await flush(); wikiView = action === 'edit' ? 'edit' : 'preview';
      sourceVisible = false; aiOpen = false; metadataOpen = false; qualityOpen = false; render();
      dialog.querySelector(wikiView === 'preview' ? '[data-rich-preview]' : '.wiki-composer-body textarea')?.focus({preventScroll:true});
    }
    if (action === 'apply') {
      await applyWikiDraft();
    }
    if (target.dataset.richOpen || target.dataset.richOpenSource) {
      await close(); await dependencies.openDocument?.(target.dataset.richOpen || target.dataset.richOpenSource);
    }
  }
  async function applyWikiDraft() {
      await flush();
      session = await api().knowledgeReview({sessionId: session.id});
      if (session.draft.compositionVersion===5 && session.state==='reviewing' &&
          session.coverage.issues.some(issue=>issue.code==='wiki_token_limit')) {
        session=await api().knowledgePatchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,operations:[]});
      }
      if (!session.wikiOnly) {
        // Saving is the one explicit confirmation for legacy drafts as well.
        session = await api().knowledgePatchDraft({sessionId:session.id,expectedDraftRevision:session.draft.draftRevision,
          operations:session.draft.items.map((item) => ({type:'confirm',itemId:item.id}))});
      }
      if (!session.coverage.valid) { error = '페이지별 안내를 확인하세요. 제목·본문·크기와 변경·제외 확인이 필요합니다.'; render(); return; }
      if (!applyRequest || applyRequest.sessionId !== session.id || applyRequest.expectedDraftRevision !== session.draft.draftRevision
          || applyRequest.reviewDigest !== session.coverage.digest) applyRequest = {
        requestId: crypto.randomUUID(), sessionId: session.id, includedItemIds: session.draft.items.filter((item) => item.included !== false).map((item) => item.id),
        expectedDraftRevision: session.draft.draftRevision, expectedPlanRevision: session.draft.planRevision,
        expectedSnapshotDigest: session.draft.snapshotDigest, reviewDigest: session.coverage.digest
      };
      await withProgress(async () => {
        await api().knowledgeApply(applyRequest);
        session = await api().knowledgeGetImport({sessionId: session.id});
      }, 'save');
      await dependencies.refresh?.(session?.receipt);
      if (undoGeneration?.manualDraft) {
        const previous = manualDraft; manualDraft = undoGeneration.manualDraft; persistManual(true); manualDraft = previous;
      }
      undoGeneration = null;
  }
  function render() {
    if (!dialog?.open) {
      if (entryVisible) dependencies.renderEntry?.();
      return;
    }
    const item = currentItem();
    const renderKey = [session?.id,manualDraft?.key,selected,wikiView].join(':');
    const preserve = lastRenderKey === renderKey;
    const listScroll = dialog.querySelector('.wiki-composer-pages')?.scrollLeft || 0;
    const scrolls = preserve ? Array.from(dialog.querySelectorAll('.wiki-composer-scroll')).map((el: any) => ({top:el.scrollTop,left:el.scrollLeft})) : [];
    const focused: any = dialog.contains(document.activeElement) ? document.activeElement : null;
    const focusAttribute = focused?.getAttributeNames().find((name) => name.startsWith('data-rich-') || name.startsWith('data-wiki-'));
    const focusValue = focusAttribute ? focused.getAttribute(focusAttribute) : '';
    const focusRadioValue = focused?.type === 'radio' ? focused.value : '';
    const pasteOptionsOpen = preserve && dialog.querySelector('[data-rich-paste-options]')?.open;
    const selection = typeof focused?.selectionStart === 'number' ? [focused.selectionStart,focused.selectionEnd] : null;
    const shownItem = item ? {...item,...drafts.itemEdits(item.id)} : null;
    const sourceView = preview.sourceView(sourceVisible);
    preview.unmount();
    dialog.innerHTML = renderImportWorkspace({esc,session,item:shownItem,source:sourceView.current,busy:progress.busy || starting,error,
      savingWiki:progress.savingWiki, importCollectionPath, canStartImport:canStart(inputMethod),
      qualityOpen,qualitySource,rechecking,itemQuality:itemQualities(),fieldErrors,
      manualDraft,inputDraft,instructions,undoAvailable:Boolean(undoGeneration),sourceVisible,showImportEntry,draftStorageError:drafts.storageError,savedDrafts:Object.values(savedDrafts()),
      inputMethod,wikiView,mobilePane,metadataOpen,aiOpen,paneRatio:preview.paneRatio,sourceScope:preview.sourceScope,wikiListOpen,sourceBusy:sourceView.busy,
      sessions,paste,title,pasteTags,downloadUrl,downloadId,sourceTags,granularity,mode,imageMode,accepted,clipboardImages,
      readableError,progressLabel,saving:drafts.saving,statusLabel:statusLabel(),remainingDocuments:pendingDocuments.length,batchProgress});
    if (pasteOptionsOpen) {
      const options = dialog.querySelector('[data-rich-paste-options]');
      if (options) options.open = true;
    }
    progress.renderActivity();
    lastRenderKey = renderKey;
    const list = dialog.querySelector('.wiki-composer-pages');
    if (list) {list.scrollLeft = listScroll; if (!preserve) list.querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest',inline:'nearest'});}
    if (sourceView.current) preview.renderPreview(sourceView.current.body, session.id, '[data-rich-source-preview]');
    if (session?.state === 'reviewing' && !progress.busy && wikiView === 'preview' && shownItem) preview.renderPreview(shownItem.body, session.id);
    if (wikiView === 'preview' && !progress.busy && (manualDraft || session?.state === 'input_review')) {
      preview.renderEditorPreview(manualDraft, inputDraft);
    }
    if (preserve) {
      dialog.querySelectorAll('.wiki-composer-scroll').forEach((el,index) => {
        if (scrolls[index]) {el.scrollTop = scrolls[index].top; el.scrollLeft = scrolls[index].left;}
      });
      if (focusAttribute) {
        const selector = '[' + focusAttribute + '="' + CSS.escape(focusValue) + '"]' + (focusRadioValue ? '[value="' + CSS.escape(focusRadioValue) + '"]' : '');
        const target: any = dialog.querySelector(selector);
        if (target && !target.closest('[hidden]')) {
          target.focus({preventScroll:true});
          if (selection) target.setSelectionRange?.(...selection);
        }
      }
    }
    if (document.activeElement === document.body) dialog.querySelector('#wiki-composer-heading')?.focus({preventScroll:true});
    preview.ensureSource(sourceView);
  }
  function bind(host) {
    if (!host || boundHost === host) return;
    boundHost = host;
    host.addEventListener('click', (event) => {
      if (event.target.closest('[data-rich-action], [data-rich-session]')) {event.preventDefault(); void click(event).catch(showError);}
    });
    host.addEventListener('input', input);
    host.addEventListener('paste', (event) => {
      pasted(event);
      if (event.defaultPrevented && entryVisible) boundHost.querySelector('[data-rich-paste]')?.focus();
    });
  }
  return {bind, open, close, openWiki, openAddData, openFiles, openSource, canStart, renderEntry, resetEntry, renderHistory: () => renderImportHistory({esc,sessions})};
}
module.exports = { createKnowledgeRichImport, uploadKnowledgeFile, readableError };
