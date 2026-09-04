const ERROR_LABELS = {
  knowledge_image_model_required: '선택된 모델이 이미지 입력을 지원하지 않습니다. Admin에서 이미지 입력 모델을 선택하거나 이미지 분석 없이 생성을 선택하세요.',
  knowledge_image_analysis_invalid: '모델의 이미지 설명이 올바른 형식이 아니거나 잘렸습니다. 모델 설정을 확인하고 다시 시도하세요.',
  knowledge_image_analysis_failed: '이미지를 분석하지 못했습니다. 이미지 입력 모델과 서버 연결을 확인하고 이어서 진행하세요.',
  knowledge_image_analysis_timeout: '이미지 분석 시간이 초과되었습니다. 완료한 이미지 결과는 재사용할 수 있습니다.',
  knowledge_image_analysis_unsupported: '모델에 전달할 수 없는 이미지 형식입니다. PNG·JPEG·WebP·GIF로 다시 가져오세요.',
  knowledge_image_model_context: '이미지와 설명이 모델의 입력 한도를 넘었습니다. 더 큰 입력을 지원하는 모델을 선택하세요.',
  knowledge_image_request_limit: '이미지 요청 용량 한도를 넘었습니다. 이미지를 나누거나 wiki.imageAnalysisMaxRequestBytes 설정을 확인하세요.',
  knowledge_image_analysis_output_limit: '이미지 설명을 합친 문서가 한도를 넘었습니다. Source를 나누어 생성하세요.',
  knowledge_invalid_pdf: '유효한 PDF 파일이 아닙니다. 원본 파일을 확인하세요.',
  knowledge_pdf_password_required: '암호로 보호된 PDF입니다. 암호를 해제한 사본을 가져오세요.',
  knowledge_pdf_render_limit: 'PDF의 전체 이미지 처리 한도를 넘었습니다. 파일을 나누어 가져오세요.',
  knowledge_pdf_complexity: 'PDF 페이지가 너무 복잡합니다. 단순화하거나 페이지를 나누어 가져오세요.',
  knowledge_pdf_page_size: 'PDF 페이지 크기가 올바르지 않습니다. 파일을 다시 저장해 주세요.',
  knowledge_pdf_geometry_missing: 'PDF 그림의 위치를 읽지 못했습니다. 파일을 다시 저장해 주세요.',
  knowledge_pdf_parse_failed: 'PDF를 읽거나 그림을 추출하지 못했습니다. 손상 여부를 확인하거나 PDF로 다시 저장해 주세요.',
  knowledge_download_url: 'HTTP 또는 HTTPS 문서 주소를 입력하세요. 주소 안의 사용자명·비밀번호는 지원하지 않습니다.',
  knowledge_download_private_address: '로컬·사설 네트워크 주소는 다운로드할 수 없습니다. 파일을 직접 선택해 가져오세요.',
  knowledge_download_size_limit: '다운로드 한도를 넘었습니다. PDF·DOCX는 50 MiB, 텍스트는 4 MiB까지 지원합니다.',
  knowledge_download_timeout: '다운로드 시간이 초과되었습니다. 연결 상태를 확인하고 다시 시도하세요.',
  knowledge_download_network: '주소에 연결하지 못했습니다. 공개된 다운로드 주소인지 확인하세요.',
  knowledge_download_format_mismatch: '주소의 파일 형식과 실제 응답이 다릅니다. 로그인 화면 대신 문서 파일의 직접 주소를 입력하세요.',
  knowledge_download_unsupported_type: '지원하지 않는 응답 형식입니다. PDF·DOCX·텍스트 또는 HTML 주소를 입력하세요.',
  knowledge_download_redirect_limit: '주소가 너무 많이 이동됩니다. 최종 다운로드 주소를 입력하세요.',
  knowledge_download_redirect: '안전하지 않거나 잘못된 이동 주소입니다. 최종 HTTPS 다운로드 주소를 입력하세요.',
  knowledge_download_encoding: '서버가 지원하지 않는 압축 응답을 보냈습니다. 파일을 내려받아 직접 가져오세요.',
  knowledge_download_incomplete: '다운로드가 완료되지 않았습니다. 다시 시도하세요.',
  knowledge_download_busy: '다른 다운로드가 진행 중입니다. 완료하거나 중지한 뒤 다시 시도하세요.',
  knowledge_download_http_401: '로그인이 필요한 주소입니다. 파일을 내려받아 직접 가져오세요.',
  knowledge_download_http_403: '다운로드 권한이 없거나 링크가 만료되었습니다. 새 공개 주소를 사용하세요.',
  knowledge_download_http_404: '주소에서 문서를 찾을 수 없습니다.',
  knowledge_feature_disabled: '설정에서 문서 가져오기를 비활성화했습니다. 기존 문서와 초안은 계속 확인할 수 있습니다.',
  knowledge_capture_quota: '임시 업로드 한도에 도달했습니다. 10분 뒤 다시 시도하세요.',
  knowledge_block_count_limit: '원문 블록이 50,000개를 넘습니다. 문서를 나누어 가져오세요.',
  knowledge_llm_not_configured: '설정에서 LLM 서버와 모델을 선택하세요. 또는 구조 기준 분할을 선택할 수 있습니다.',
  knowledge_atomic_block_too_large: '나눌 수 없는 문단·표·코드가 모델 또는 페이지 한도를 넘습니다. 원본에 문단 경계를 추가한 뒤 다시 가져오거나 Source만 저장하세요.',
  knowledge_plan_validation_failed: '모델의 분할 결과가 원문 범위를 충족하지 못했습니다. 다시 시도하거나 구조 기준 분할을 선택하세요.',
  knowledge_call_budget_exhausted: '이번 실행의 LLM 호출 한도에 도달했습니다. 다시 시작하면 저장된 분석 결과부터 이어집니다.',
  knowledge_revision_conflict: '다른 작업에서 초안이 변경되었습니다. 다시 열어 최신 내용을 확인하세요.',
  knowledge_source_changed: '원문이 변경되거나 삭제되어 저장을 중단했습니다. 변경된 원문으로 새로 가져오세요.',
  knowledge_destination_exists: '같은 경로의 Wiki가 이미 있습니다. 초안의 저장 경로를 변경하세요.',
  knowledge_writer_busy: '이전 문서 작업의 종료를 확인하고 있습니다. 잠시 후 다시 열어 주세요.',
  knowledge_canceled: '작업을 중지했습니다. 저장된 원문과 초안은 이어서 검토할 수 있습니다.',
  knowledge_process_exited: '문서 처리 프로세스가 종료되었습니다. 저장된 작업을 다시 열어 이어갈 수 있습니다.',
  knowledge_extraction_confirmation_required: '변환 경고와 연결되지 않은 이미지를 확인해 주세요.',
  knowledge_split_edited_body: '본문을 편집한 페이지는 원문 블록 기준으로 나눌 수 없습니다. 편집 전에 분할해 주세요.',
  knowledge_review_changed: '저장할 초안이 바뀌었습니다. 검토 결과를 새로 확인해 주세요.'
};
function readableError(error) {
  const raw = String(error?.message || error || '');
  const code = raw.match(/knowledge_[a-z0-9_]+/)?.[0] || '';
  return ERROR_LABELS[code] || (code ? '처리하지 못했습니다: ' + code : '작업을 완료하지 못했습니다. 다시 시도해 주세요.');
}
async function textHash(text) {
  const value = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function uploadKnowledgeFile(api, file, kind) {
  const {captureId} = await api.knowledgeCaptureBegin({name: file.name || '붙여넣기', size: file.size, kind});
  let sequence = 0;
  for (let offset = 0; offset < file.size; offset += 1024 * 1024) {
    const bytes = new Uint8Array(await file.slice(offset, offset + 1024 * 1024).arrayBuffer());
    await api.knowledgeCaptureAppend({captureId, sequence: sequence++, bytes});
  }
  await api.knowledgeCaptureFinish({captureId});
  return captureId;
}
function createKnowledgeRichImport(dependencies: any = {}) {
  const api = () => dependencies.getAppApi?.() || window.appApi;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  let dialog = null, session = null, selected = '', error = '', busy = false, timer = null, polling = null;
  let paste = {text: '', html: '', files: [], warnings: []}, title = '', accepted = false, organization = 'wiki_draft', granularity = 'standard', mode = 'llm';
  let sessions = [], source = null, applyRequest = null, returnFocus = null;
  let pending = new Map<string, any>(), saving = null;
  let clipboardImages = [];
  let downloadUrl = '', downloadId = '';
  let sourceTags = '', imageMode = 'auto';
  let boundHost = null;
  const currentItem = () => session?.draft?.items?.find((item) => item.id === selected) || session?.draft?.items?.[0];
  const viewer = () => window.ChatMarkdownViewer;
  function unmount() {
    dialog?.querySelectorAll('[data-rich-preview]').forEach((host) => viewer()?.unmountMarkdown?.(host));
  }
  function showError(err) { error = readableError(err); render(); }
  async function loadSession(id) {
    await flush();
    session = await api().knowledgeGetImport({sessionId: id});
    const options = session.draft?.generationOptions;
    if (options) {mode = options.mode; granularity = options.granularity; imageMode = options.imageMode;}
    if (session.state === 'reviewing') session = await api().knowledgeReview({sessionId: id});
    selected = session.draft?.items?.[0]?.id || '';
    source = null; applyRequest = null; error = ''; accepted = false;
    render();
  }
  async function open() {
    if (dialog?.open) return;
    returnFocus = document.activeElement;
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'knowledge-rich-dialog';
      dialog.setAttribute('aria-label', '문서 가져오기와 KB 분할');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => { void click(event).catch(showError); });
      dialog.addEventListener('input', input);
      dialog.addEventListener('change', (event) => { void change(event).catch(showError); });
      dialog.addEventListener('paste', pasted);
      dialog.addEventListener('focusout', () => { void flush().catch((err) => { error = readableError(err); updateStatus(); }); });
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); void close().catch(showError); });
    }
    dialog.showModal();
    render();
    try { sessions = await api().knowledgeListImports(); } catch (err) { error = readableError(err); }
    render();
    dialog.querySelector('input,textarea,button')?.focus();
  }
  async function openFromSource(docOrId) {
    if (busy) {error = '진행 중인 가져오기를 완료하거나 중지한 뒤 Source를 여세요.'; render(); return;}
    await flush();
    const doc = typeof docOrId === 'string' ? await api().wikiGetDoc({id:docOrId}) : docOrId;
    session = await api().knowledgeCreateFromSource({docId:doc.id,expectedRevision:doc.revision,requestId:crypto.randomUUID()});
    source = null; selected = ''; applyRequest = null; error = '';
    mode = 'llm'; imageMode = 'auto'; organization = 'wiki_draft';
    await open(); render();
  }
  async function close() {
    await flush(); unmount(); dialog.close();
    returnFocus?.focus?.();
  }
  function statusLabel() {
    return busy ? '처리 중…' : saving || pending.size ? '초안 저장 중…' : error ? error : '변경 사항 저장됨';
  }
  function updateStatus() {
    const status = dialog?.querySelector('[data-rich-status]');
    if (status) status.textContent = statusLabel();
  }
  async function flush() {
    clearTimeout(timer);
    if (saving) { await saving; if (pending.size) return flush(); return; }
    if (!pending.size || session?.state !== 'reviewing') return;
    const edits = pending; pending = new Map();
    saving = (async () => {
      const operations = [];
      for (const [itemId, fields] of edits) {
        const item = session.draft.items.find((row) => row.id === itemId);
        if (!item) continue;
        const {body, included, ...metadata} = fields;
        if (Object.keys(metadata).length) operations.push({type: 'metadata', itemId, ...metadata});
        if (body != null && body !== item.body) operations.push({type: 'body', itemId, body, expectedBodyHash: await textHash(item.body)});
        if (included != null) operations.push({type: 'included', itemId, included});
      }
      if (!operations.length) return;
      const result = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
      session = result; applyRequest = null; error = '';
    })();
    try { await saving; }
    catch (err) {
      for (const [itemId, fields] of edits) pending.set(itemId, {...fields, ...pending.get(itemId)});
      throw err;
    } finally { saving = null; updateStatus(); }
    if (pending.size) return flush();
  }
  function queueEdit(field, value) {
    const item = currentItem();
    if (!item) return;
    pending.set(item.id, {...pending.get(item.id), [field]: value});
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch((err) => {error = readableError(err); updateStatus();}); }, 500);
    updateStatus();
  }
  async function patch(operations) {
    await flush();
    session = await api().knowledgePatchDraft({sessionId: session.id, expectedDraftRevision: session.draft.draftRevision, operations});
    applyRequest = null; error = ''; render();
  }
  async function withProgress(operation) {
    busy = true; error = ''; render();
    polling = setInterval(async () => {
      try {
        const status = dialog?.querySelector('[data-rich-progress]');
        if (downloadId) {
          const current = await api().knowledgeDownloadStatus({requestId:downloadId});
          if (status) status.textContent = '다운로드 ' + (current.received/1024/1024).toFixed(1) + ' MiB' +
            (current.total ? ' / ' + (current.total/1024/1024).toFixed(1) + ' MiB' : '');
        } else if (session?.id) {
          const current = await api().knowledgeGetImport({sessionId: session.id});
          if (status) status.textContent = current.progress ? current.progress.phase + ' ' + current.progress.current + '/' + current.progress.total : current.phase;
        }
      } catch {}
    }, 1500);
    try { await operation(); }
    finally { clearInterval(polling); polling = null; busy = false; render(); }
  }
  async function createFromCapture(captureId, attachments = []) {
    session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments});
    await withProgress(async () => { session = await api().knowledgeExtract({sessionId: session.id}); });
  }
  async function importPaste() {
    if (!paste.text.trim() && !paste.html) throw new Error('knowledge_empty_document');
    if (!title) title = (paste.text.split(/\r?\n/).find((line) => line.trim()) || '붙여넣은 문서').trim().slice(0, 120);
    await withProgress(async () => {
      const attachments = [];
      let html = paste.html;
      if (html) {
        clipboardImages = [];
        for (let index = 0; index < paste.files.length; index++) {
          const captureId = await uploadKnowledgeFile(api(), paste.files[index], 'image');
          const key = 'clipboard-image:' + (index + 1);
          attachments.push({key, captureId});
          clipboardImages.push({captureId, name: '클립보드 이미지 ' + (index + 1)});
        }
        // The isolated parser resolves a single unambiguous image. Imported HTML
        // is never parsed in a browser document that could load remote resources.
      }
      const file = new File([html || paste.text], html ? 'clipboard.html' : 'clipboard.txt', {type: 'text/plain'});
      const captureId = await uploadKnowledgeFile(api(), file, html ? 'html' : 'text');
      session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments, captureWarnings: paste.warnings});
      render();
      session = await api().knowledgeExtract({sessionId: session.id});
    });
  }
  function pasted(event) {
    if (!event.target.matches('[data-rich-paste]') || !event.clipboardData) return;
    const html = event.clipboardData.getData('text/html');
    const text = event.clipboardData.getData('text/plain');
    const files = Array.from(event.clipboardData.files || []).filter((file: any) => file.type.startsWith('image/'));
    const rtfOnly = !html && Array.from(event.clipboardData.types || []).includes('text/rtf');
    if (!html && !files.length && !rtfOnly) return;
    event.preventDefault();
    const warnings = [];
    if (!html && files.length) warnings.push('clipboard_image_positions_unknown');
    if (rtfOnly) warnings.push('clipboard_rtf_not_supported');
    const fallback = files.length ? '<p>' + esc(text).replace(/\r?\n/g, '<br>') + '</p>' +
      files.map((_file, index) => '<p><img src="clipboard-image:' + (index + 1) + '"></p>').join('') : '';
    paste = {text, html: html || fallback, files, warnings};
    render();
  }
  function input(event) {
    const target = event.target;
    if (target.matches('[data-rich-title]')) title = target.value;
    if (target.matches('[data-rich-url]')) downloadUrl = target.value;
    if (target.matches('[data-rich-source-tags]')) sourceTags = target.value;
    if (target.matches('[data-rich-paste]')) paste = {text: target.value, html: '', files: [], warnings: []};
    const field = target.dataset.richField;
    if (field) queueEdit(field, field === 'tags' ? target.value.split(',').map((tag) => tag.trim()).filter(Boolean) : target.value);
  }
  async function change(event) {
    const target = event.target;
    if (target.matches('[data-rich-extraction-accept]')) accepted = target.checked;
    if (target.matches('[data-rich-organization]')) organization = target.value;
    if (target.matches('[data-rich-granularity]')) granularity = target.value;
    if (target.matches('[data-rich-mode]')) mode = target.value;
    if (target.matches('[data-rich-image-mode]')) imageMode = target.value;
    if (target.matches('[data-rich-included]')) { queueEdit('included', target.checked); await flush(); render(); }
    if (target.matches('[data-rich-file]') && target.files?.[0]) {
      const file = target.files[0];
      await withProgress(async () => {
        if (!title) title = file.name.replace(/\.[^.]+$/, '');
        const captureId = await uploadKnowledgeFile(api(), file, /\.pdf$/i.test(file.name) ? 'pdf' : /\.docx$/i.test(file.name) ? 'docx' : /\.(png|jpe?g|webp|gif)$/i.test(file.name) ? 'image' : 'text');
        session = await api().knowledgeCreateImport({requestId: crypto.randomUUID(), title, captureId, attachments: []});
        render();
        session = await api().knowledgeExtract({sessionId: session.id});
      });
    }
    if (target.dataset.richResolve && target.files?.[0]) {
      const file = target.files[0], occurrenceId = target.dataset.richResolve;
      await withProgress(async () => {
        const captureId = await uploadKnowledgeFile(api(), file, 'image');
        session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId, captureId});
      });
    }
    if (target.dataset.richClipboardResolve && target.value) {
      session = await api().knowledgeResolveImage({sessionId: session.id, expectedRevision: session.revision, occurrenceId: target.dataset.richClipboardResolve, captureId: target.value});
      render();
    }
  }
  async function click(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const action = target.dataset.richAction;
    if (action === 'close') return close();
    if (action === 'original' && session?.original) return api().knowledgeDownloadAsset({owner: {sessionId: session.id}, blobId: session.original.blobId});
    if (action === 'cancel') {
      if (downloadId) await api().knowledgeCancelDownload({requestId:downloadId});
      else if (session?.id) await api().knowledgeCancelImport({sessionId: session.id});
      return;
    }
    if (busy) return;
    if (target.dataset.richSession) return loadSession(target.dataset.richSession);
    if (target.dataset.richItem) { await flush(); selected = target.dataset.richItem; render(); return; }
    if (action === 'new') {
      await flush(); session = null; selected = ''; source = null; error = ''; applyRequest = null; paste = {text: '', html: '', files: [], warnings: []}; title = '';
      downloadUrl = '';
      sourceTags = '';
      sessions = await api().knowledgeListImports(); render();
    }
    if (action === 'paste') await importPaste();
    if (action === 'from-source') await openFromSource(session.sourceDocId);
    if (action === 'url') {
      downloadId = crypto.randomUUID();
      try {
        await withProgress(async () => {
          const capture = await api().knowledgeDownloadDocument({requestId:downloadId,url:downloadUrl.trim()});
          downloadId = '';
          if (!title) title = capture.name.replace(/\.[^.]+$/,'');
          session = await api().knowledgeCreateImport({requestId:crypto.randomUUID(),title,captureId:capture.captureId,attachments:[]});
          session = await api().knowledgeExtract({sessionId:session.id});
        });
      } finally {downloadId = '';}
    }
    if (action === 'pick') {
      const capture = await api().knowledgeChooseDocument();
      if (!capture.canceled) { if (!title) title = capture.name.replace(/\.[^.]+$/, ''); await createFromCapture(capture.captureId); }
    }
    if (action === 'save-source') {
      await withProgress(async () => {
        session = await api().knowledgeSaveSource({sessionId: session.id, expectedRevision: session.revision, acceptExtraction: accepted, organization,
          tags:sourceTags.split(',').map((tag) => tag.trim()).filter(Boolean)});
        if (organization !== 'source_only') {
          session = await api().knowledgePlan({sessionId: session.id, expectedRevision: session.revision, granularity, mode,imageMode});
          session = await api().knowledgeReview({sessionId: session.id});
          selected = session.draft.items[0]?.id;
        }
      });
      await dependencies.refresh?.();
    }
    if (action === 'resume') {
      await withProgress(async () => {
        session = await api().knowledgeResumeImport({sessionId: session.id});
        if (session.changeSetId) session = await api().knowledgeReview({sessionId: session.id});
        else if (session.snapshotId) {
          session = await api().knowledgePlan({sessionId: session.id, expectedRevision: session.revision, granularity, mode,imageMode});
          session = await api().knowledgeReview({sessionId: session.id});
        } else if (session.state !== 'input_review') session = await api().knowledgeExtract({sessionId: session.id});
        selected = session.draft?.items?.[0]?.id || '';
      });
    }
    if (action === 'discard') { session = await api().knowledgeDiscardImport({sessionId: session.id}); render(); }
    if (action === 'merge') await patch([{type: 'merge', itemId: currentItem().id}]);
    if (action === 'split') await patch([{type: 'split', itemId: currentItem().id, beforeBlock: Number(dialog.querySelector('[data-rich-split-boundary]').value)}]);
    if (action === 'confirm-edit') await patch([{type: 'confirm', itemId: currentItem().id}]);
    if (action === 'preview') {
      await flush(); renderPreview(currentItem().body, session.id);
    }
    if (action === 'source' || action === 'source-next' || action === 'source-prev') {
      await flush();
      const offset = action === 'source-next' ? (source?.offset || 0) + 20000 : action === 'source-prev' ? Math.max(0, (source?.offset || 0) - 20000) : 0;
      source = await api().knowledgeSourcePreview({sessionId: session.id, offset}); render();
    }
    if (action === 'hide-source') { source = null; render(); }
    if (action === 'apply') {
      await flush();
      session = await api().knowledgeReview({sessionId: session.id});
      if (!session.coverage.valid) { error = '페이지별 안내를 확인하세요. 제목·본문·크기와 변경·제외 확인이 필요합니다.'; render(); return; }
      if (!applyRequest) applyRequest = {
        requestId: crypto.randomUUID(), sessionId: session.id, includedItemIds: session.draft.items.filter((item) => item.included !== false).map((item) => item.id),
        expectedDraftRevision: session.draft.draftRevision, expectedPlanRevision: session.draft.planRevision,
        expectedSnapshotDigest: session.draft.snapshotDigest, reviewDigest: session.coverage.digest
      };
      await withProgress(async () => {
        await api().knowledgeApply(applyRequest);
        session = await api().knowledgeGetImport({sessionId: session.id});
      });
      await dependencies.refresh?.();
    }
    if (target.dataset.richOpen) {
      await close(); await dependencies.openDocument?.(target.dataset.richOpen);
    }
  }
  function renderPreview(body, sessionId) {
    const host = dialog?.querySelector('[data-rich-preview]');
    if (host) viewer()?.renderMarkdown?.(host, {content: body, assetOwner: {sessionId}, messageKey: sessionId});
  }
  function settings() {
    return `<div class="knowledge-rich-settings">
      ${session?.snapshotId ? '' : `<label>저장 방식<select data-rich-organization><option value="wiki_draft" ${organization === 'wiki_draft' ? 'selected' : ''}>Source와 여러 Wiki 초안</option><option value="source_only" ${organization === 'source_only' ? 'selected' : ''}>Source만 보관</option></select></label>`}
      <label>분할 방식<select data-rich-mode><option value="llm" ${mode === 'llm' ? 'selected' : ''}>LLM 의미 단위 분할</option><option value="structure" ${mode === 'structure' ? 'selected' : ''}>구조 기준 분할 (LLM 사용 안 함)</option></select></label>
      <label>크기<select data-rich-granularity>${[['coarse','크게'],['standard','보통'],['fine','잘게']].map(([value, label]) => `<option value="${value}" ${granularity === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>이미지 설명<select data-rich-image-mode><option value="auto" ${imageMode === 'auto' ? 'selected' : ''}>LLM 분할 시 이미지도 분석</option><option value="off" ${imageMode === 'off' ? 'selected' : ''}>이미지 분석 없이 생성</option></select><small>이미지 입력 모델이 필요합니다. Source만 저장할 때는 모델을 호출하지 않습니다.</small></label>
    </div>`;
  }
  function renderInput() {
    return `<div class="knowledge-rich-input">
      <p>PDF·Word 문서의 본문과 그림을 가져와 검토한 뒤, 여러 Wiki로 나눠 저장합니다.</p>
      <label>제목<input data-rich-title maxlength="200" value="${esc(title)}" placeholder="문서 제목"></label>
      <div class="knowledge-rich-actions"><button data-rich-action="pick">PDF · DOCX · 텍스트 · 이미지 선택</button><label class="secondary">파일 직접 추가<input type="file" data-rich-file accept=".pdf,.docx,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp,.gif"></label></div>
      <label>인터넷 문서 주소<input type="url" data-rich-url value="${esc(downloadUrl)}" maxlength="8192" placeholder="https://example.com/document.pdf"></label>
      <div class="knowledge-rich-actions"><button class="secondary" data-rich-action="url">주소에서 다운로드하여 가져오기</button><small>공개 HTTP/HTTPS 주소 · PDF/DOCX 최대 50 MiB</small></div>
      <label>Word 또는 텍스트 붙여넣기<textarea data-rich-paste rows="10" placeholder="이곳에 붙여넣으세요.">${esc(paste.text)}</textarea></label>
      ${paste.html ? '<p class="knowledge-rich-note">Word 서식과 이미지 정보를 캡처했습니다. 아래 내용 확인으로 진행하세요. 텍스트를 수정하면 서식 캡처가 해제됩니다.</p>' : ''}
      <button data-rich-action="paste">붙여넣은 내용 확인</button>
      <div class="knowledge-rich-history"><h3>최근 가져오기 · 이어서 작업</h3>${sessions.length ? sessions.map((item) => `<button class="secondary" data-rich-session="${esc(item.id)}">${esc(item.title)} <small>${esc(item.state)}</small></button>`).join('') : '<p>이전 작업이 없습니다.</p>'}</div>
    </div>`;
  }
  function renderInputReview() {
    const extraction = session.draft.extraction || {};
    return `<div class="knowledge-rich-input"><h3>${esc(session.title)}</h3>
      <label>Source 태그 (쉼표로 구분)<input data-rich-source-tags value="${esc(sourceTags)}" maxlength="1200" placeholder="예: 네트워크, 시스템 구성도"></label>
      <p>원본은 함께 보관합니다. ${extraction.pageCount ? 'PDF ' + extraction.pageCount + '페이지 · ' : ''}이미지 ${extraction.imageCount || 0}개 · 연결 필요 ${extraction.unresolved?.length || 0}개</p>
      ${extraction.source ? '<p class="knowledge-rich-note">출처: ' + esc(extraction.source.requestedUrl) + (extraction.source.queryOmitted ? ' (보안을 위해 주소의 쿼리 매개변수는 보관하지 않습니다.)' : '') + '</p>' : ''}
      ${(extraction.warnings || []).map((warning) => '<p class="knowledge-rich-warning">' + esc(warning) + '</p>').join('')}
      ${(extraction.unresolved || []).map((image) => `<div class="knowledge-rich-warning"><strong>${esc(image.alt)}</strong><p>${esc(image.reason)} DOCX 원본을 가져오거나 이미지를 연결하세요.</p>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-rich-resolve="${esc(image.occurrenceId)}" aria-label="이미지 연결">
      ${clipboardImages.length ? `<select data-rich-clipboard-resolve="${esc(image.occurrenceId)}" aria-label="클립보드 이미지 연결"><option value="">이미지 직접 선택</option>${clipboardImages.map((image) => `<option value="${esc(image.captureId)}">${esc(image.name)}</option>`).join('')}</select>` : ''}</div>`).join('')}
      <div data-rich-preview class="knowledge-rich-preview"></div>
      ${session.draft.body.length > 40000 ? '<p>미리보기는 앞 40,000자입니다. 원문 비교에서 전체 내용을 확인할 수 있습니다.</p><button class="secondary" data-rich-action="source">전체 원문 확인</button>' : ''}
      ${extraction.warnings?.length || extraction.unresolved?.length ? `<label><input type="checkbox" data-rich-extraction-accept ${accepted ? 'checked' : ''}>변환 경고와 미연결 이미지의 상태를 확인했으며, 표시된 내용으로 저장합니다.</label>` : ''}
      ${settings()}<button data-rich-action="save-source">${organization === 'source_only' ? 'Source 저장' : 'Source 저장 후 분할 초안 만들기'}</button>
    </div>`;
  }
  function renderReview() {
    const item = currentItem();
    if (!item) return '<p>검토할 페이지가 없습니다.</p>';
    const coverage = session.coverage || {};
    const issues = (coverage.issues || []).filter((issue) => issue.itemId === item.id);
    const boundaries = (session.blocks || []).filter((block) => block.ordinal > item.first && block.ordinal <= item.last);
    return `<div class="knowledge-rich-review"><nav aria-label="분할 페이지 목록">
      <p>${session.draft.items.length}개 Wiki · ${session.draft.mode === 'llm' ? 'LLM 분할' : '구조 기준 분할'}</p>
      ${session.draft.items.map((page, index) => `<button class="secondary ${page.id === item.id ? 'is-selected' : ''}" data-rich-item="${esc(page.id)}">${index + 1}. ${esc(page.title)}${page.included === false ? ' (제외)' : ''}</button>`).join('')}
      <button class="secondary" data-rich-action="source">원문 비교</button></nav>
      <section><div class="knowledge-rich-coverage" role="status">원문 블록 ${coverage.totalBlocks || 0}개: 보존 ${coverage.preserved || 0} · 편집 ${coverage.edited || 0} · 제외 ${coverage.excluded || 0}</div>
      ${session.draft.imageAnalysis?.length ? '<p class="knowledge-rich-note">원본 이미지 ' + session.draft.imageAnalysis.length + '개의 설명을 생성했습니다. Source 원본은 보존됩니다. 페이지별 설명·판독 텍스트와 확인 필요 항목을 검토한 뒤 승인하세요.</p>' : ''}
      <label>제목<input data-rich-field="title" value="${esc(item.title)}"></label>
      <label>저장 경로<input data-rich-field="path" value="${esc(item.path)}"></label>
      <label>요약<input data-rich-field="summary" value="${esc(item.summary)}"></label>
      <label>태그 (쉼표로 구분)<input data-rich-field="tags" value="${esc(item.tags.join(', '))}"></label>
      <label><input type="checkbox" data-rich-included ${item.included !== false ? 'checked' : ''}>이 Wiki를 저장에 포함</label>
      <label>본문<textarea rows="12" data-rich-field="body" spellcheck="false">${esc(item.body)}</textarea></label>
      <div class="knowledge-rich-actions"><button class="secondary" data-rich-action="preview">본문 미리보기</button>
      <button class="secondary" data-rich-action="merge">다음 페이지와 합치기</button>
      ${boundaries.length ? `<select data-rich-split-boundary aria-label="나눌 원문 블록">${boundaries.map((block) => `<option value="${block.ordinal}">${esc(block.heading || block.preview || '블록 ' + block.ordinal)}</option>`).join('')}</select><button class="secondary" data-rich-action="split">선택 블록 앞에서 나누기</button>` : ''}</div>
      ${issues.length ? `<p class="knowledge-rich-warning">${issues.map((issue) => esc(({image_analysis_confirmation_required: 'AI 이미지 설명·판독 결과 확인 필요', edit_confirmation_required: '본문 편집 확인 필요', exclusion_confirmation_required: '원문 제외 확인 필요', page_too_large: '페이지가 너무 큽니다', empty_page: '본문이 비어 있습니다', empty_title: '제목을 입력하세요'})[issue.code] || issue.code)).join(' · ')}</p><button class="secondary" data-rich-action="confirm-edit">이 페이지의 생성 내용·변경·제외 확인</button>` : ''}
      <div data-rich-preview class="knowledge-rich-preview"></div>
      <button data-rich-action="apply">검토한 Wiki 일괄 저장</button></section></div>`;
  }
  function render() {
    if (!dialog?.open) return;
    unmount();
    let content = !session ? renderInput() : '';
    if (session?.state === 'input_review') content = renderInputReview();
    else if (session?.state === 'reviewing') content = renderReview();
    else if (session?.state === 'committed') content = `<div class="knowledge-rich-input"><h3>저장했습니다</h3><p>${session.receipt.kind === 'source_only' ? 'Source 원본을 보관했습니다.' : session.receipt.wikiIds?.length + '개 Wiki를 저장했습니다. 검색 인덱스는 백그라운드에서 반영됩니다.'}</p>${(session.receipt.paths || []).map((value) => `<button class="secondary" data-rich-open="${esc(value)}">${esc(value)}</button>`).join('')}${session.sourceDocId ? '<button data-rich-action="from-source">이 Source로 Wiki 생성</button>' : ''}<button data-rich-action="new">다른 문서 가져오기</button></div>`;
    else if (session && !busy) content = `<div class="knowledge-rich-input"><h3>${esc(session.title)}</h3><p>${esc(session.error ? readableError(session.error) : session.state === 'discarded' ? '초안을 폐기했습니다.' : '저장된 진행 상태에서 이어갈 수 있습니다.')}</p>${settings()}${session.state !== 'discarded' ? '<button data-rich-action="resume">이어서 진행</button><button class="secondary" data-rich-action="discard">미적용 초안 폐기</button>' : ''}</div>`;
    if (busy) content = `<div class="knowledge-rich-input" role="status"><p>문서를 처리하고 있습니다.</p><p data-rich-progress>${esc(downloadId ? '다운로드' : session?.phase || '업로드')}</p>${downloadId || session?.id ? '<button class="secondary" data-rich-action="cancel">작업 중지</button>' : ''}</div>`;
    if (source) content += `<section class="knowledge-rich-source"><div class="knowledge-rich-actions"><strong>원문 비교</strong><button class="secondary" data-rich-action="source-prev">이전</button><button class="secondary" data-rich-action="source-next" ${source.offset + 20000 >= source.total ? 'disabled' : ''}>다음</button><button class="secondary" data-rich-action="hide-source">접기</button></div><pre>${esc(source.body)}</pre><small>${source.offset + 1}–${Math.min(source.total, source.offset + 20000)} / ${source.total}자</small></section>`;
    dialog.innerHTML = `<header><h2>문서 가져오기 · 여러 KB로 분할</h2><div>${session?.original ? '<button class="secondary" data-rich-action="original">원본 다운로드</button>' : ''}<button class="secondary" data-rich-action="new" ${busy ? 'disabled' : ''}>가져오기 목록</button><button class="secondary" data-rich-action="close" aria-label="닫기">닫기</button></div></header><div class="knowledge-rich-content">${error ? '<p role="alert" class="knowledge-rich-warning">' + esc(error) + '</p>' : ''}${content}</div><footer data-rich-status role="status">${esc(statusLabel())}</footer>`;
    if (!busy && session?.state === 'input_review') renderPreview(session.draft.body.slice(0, 40000), session.id);
  }
  function bind(host) {
    if (!host || boundHost === host) return;
    boundHost = host;
    host.addEventListener('click', (event) => {
      if (event.target.closest('[data-knowledge-rich-import]')) { event.preventDefault(); void open().catch(showError); }
    });
  }
  return {bind, open, close, openFromSource};
}
module.exports = { createKnowledgeRichImport, uploadKnowledgeFile, readableError };
