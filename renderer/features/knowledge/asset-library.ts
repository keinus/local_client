const {uploadKnowledgeFile, readableError} = require('./rich-import');

function createKnowledgeAssetLibrary(dependencies: any = {}) {
  const api = () => dependencies.getAppApi?.() || window.appApi;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  let dialog = null, rows = [], error = '', offset = 0, boundHost = null, selected = '', focus = null;
  const ownerFor = (asset) => {
    if (asset?.owner) return asset.owner;
    const ref = asset.references.find((r) => r.doc_id) || asset.references.find((r) => r.session_id);
    return ref?.doc_id ? {docId: ref.doc_id} : ref?.session_id ? {sessionId: ref.session_id} : null;
  };
  function unmount() { dialog?.querySelectorAll('[data-asset-preview]').forEach((host) => window.ChatMarkdownViewer?.unmountMarkdown?.(host)); }
  async function refresh() { rows = await api().knowledgeListAssets({offset}); render(); }
  async function open() {
    focus = document.activeElement;
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.className = 'knowledge-rich-dialog'; dialog.setAttribute('aria-label', '이미지 관리');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => { void click(event).catch((err) => {error = readableError(err); render();}); });
      dialog.addEventListener('cancel', () => {unmount(); focus?.focus?.();});
      dialog.addEventListener('change', (event) => {
        if (event.target.matches('[data-asset-replace]') && event.target.files?.[0]) {
          void update(event.target.dataset.assetReplace, {file: event.target.files[0]}).catch((err) => {error = readableError(err); render();});
        }
      });
    }
    dialog.showModal(); await refresh();
  }
  async function update(refKey, extra: any = {}) {
    const [blobId, indexValue] = refKey.split(':');
    const asset = rows.find((r) => r.id === blobId);
    const ref = asset?.references[Number(indexValue)];
    if (!ref?.doc_id) return;
    const doc = await api().wikiGetDoc({id: ref.doc_id});
    if (doc.layer !== 'wiki') { error = 'Source 원본 이미지는 문서를 다시 가져와 변경하세요. 연결된 Wiki 이미지는 각각 편집할 수 있습니다.'; render(); return; }
    const alt = dialog.querySelector('[data-asset-alt="' + refKey + '"]')?.value;
    const captureId = extra.file ? await uploadKnowledgeFile(api(), extra.file, 'image') : undefined;
    await api().knowledgeUpdateAsset({docId: doc.id, expectedRevision: doc.revision, blobId, occurrenceId: ref.occurrence_id, alt, captureId, unlink: extra.unlink === true});
    error = ''; await refresh(); await dependencies.refresh?.();
  }
  async function click(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const action = target.dataset.assetAction;
    if (action === 'close') { unmount(); dialog.close(); focus?.focus?.(); }
    if (action === 'next') {offset += 100; await refresh();}
    if (action === 'prev') {offset = Math.max(0, offset - 100); await refresh();}
    if (action === 'collect') {
      const result = await api().knowledgeCollectAssets();
      error = '미사용 원본 스냅샷 ' + result.snapshots + '개 정리, 휴지통 이동 ' + result.trashed + '개, 삭제 ' + result.deleted + '개. 미사용 파일은 7일 뒤 휴지통으로 이동하고 7일 더 보관합니다.';
      await refresh();
    }
    if (target.dataset.assetEnlarge) {selected = selected === target.dataset.assetEnlarge ? '' : target.dataset.assetEnlarge; render();}
    if (target.dataset.assetDownload) {
      const asset = rows.find((r) => r.id === target.dataset.assetDownload);
      await api().knowledgeDownloadAsset({owner: ownerFor(asset), blobId: asset.id});
    }
    if (target.dataset.assetSave) await update(target.dataset.assetSave);
    if (target.dataset.assetUnlink) await update(target.dataset.assetUnlink, {unlink: true});
    if (target.dataset.assetOpen) {unmount(); dialog.close(); await dependencies.openDocument?.(target.dataset.assetOpen);}
  }
  function render() {
    if (!dialog?.open) return;
    unmount();
    dialog.innerHTML = `<header><h2>이미지 관리</h2><div><button class="secondary" data-asset-action="collect">미사용 파일 정리</button><button class="secondary" data-asset-action="close">닫기</button></div></header><div class="knowledge-rich-content">
      <p>이미지 원본과 사용 문서를 확인합니다. Wiki에서 연결을 제거해도 다른 문서와 보관된 원본은 유지됩니다.</p>
      ${error ? '<p role="alert" class="knowledge-rich-warning">' + esc(error) + '</p>' : ''}
      <div class="knowledge-asset-grid">${rows.map((asset) => `<article class="knowledge-asset-card ${selected === asset.id ? 'is-enlarged' : ''}">
        <div data-asset-preview="${asset.id}" class="knowledge-asset-thumbnail"></div>
        <p>${esc(asset.mime)} · ${(asset.bytes / 1024).toFixed(1)} KB · 참조 ${asset.referenceCount}개</p>
        ${asset.metadata?.provenance?.format === 'pdf' ? '<p>PDF ' + esc(asset.metadata.provenance.page) + '페이지 · 그림 ' + esc(asset.metadata.provenance.figure) + ' (영역 추출)</p>' : ''}
        <button class="secondary" data-asset-enlarge="${asset.id}">${selected === asset.id ? '작게 보기' : '크게 보기'}</button>
        <button class="secondary" data-asset-download="${asset.id}">원본 내려받기</button>
        <details><summary>사용 위치 · 설명 · 교체</summary>${asset.references.map((ref, index) => ref.doc_id ? `<div class="knowledge-asset-reference">
          <button class="secondary" data-asset-open="${esc(ref.path)}">${esc(ref.title || ref.path)}</button><small>${esc(ref.occurrence_id)}</small>
          <label>이미지 설명<input data-asset-alt="${asset.id}:${index}" value="${esc(ref.alt || '')}"></label>
          <button class="secondary" data-asset-save="${asset.id}:${index}">설명 저장</button>
          <label>이 위치의 이미지 교체<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-asset-replace="${asset.id}:${index}"></label>
          <button class="secondary" data-asset-unlink="${asset.id}:${index}">이 위치의 연결 제거</button>
          </div>` : '<p>' + (ref.snapshot_id ? '보관된 원문 스냅샷' : '가져오기 작업') + '</p>').join('')}</details>
        </article>`).join('')}</div>${rows.length ? '' : '<p>보관된 이미지가 없습니다.</p>'}
      </div><footer><button class="secondary" data-asset-action="prev" ${offset === 0 ? 'disabled' : ''}>이전</button><span>${offset + 1}–${offset + rows.length}</span><button class="secondary" data-asset-action="next" ${rows.length < 100 ? 'disabled' : ''}>다음</button></footer>`;
    dialog.querySelectorAll('[data-asset-preview]').forEach((host) => {
      const asset = rows.find((r) => r.id === host.dataset.assetPreview);
      window.ChatMarkdownViewer?.renderMarkdown?.(host, {content: '![이미지](kb-asset:' + asset.id + ')', assetOwner: ownerFor(asset), messageKey: asset.id});
    });
  }
  function bind(host) {
    if (!host || boundHost === host) return;
    boundHost = host;
    host.addEventListener('click', (event) => {
      if (event.target.closest('[data-knowledge-asset-library]')) void open().catch((err) => {error = readableError(err); render();});
    });
  }
  return {bind, open};
}
module.exports = {createKnowledgeAssetLibrary};
