const {esc}=require('../../shared/format');
function confirmWikiDelete(doc) {
  const docs = Array.isArray(doc) ? doc : [doc];
  const title = Array.isArray(doc) ? `선택한 Wiki ${docs.length}개 삭제` : 'Wiki 삭제';
  return new Promise(resolve=>{
    const focus=document.activeElement as HTMLElement;
    const dialog=document.createElement('dialog');
    dialog.className='wiki-composer-dialog wiki-confirm-dialog';
    dialog.setAttribute('aria-labelledby','wiki-delete-title');
    dialog.setAttribute('aria-describedby','wiki-delete-impact');
    dialog.innerHTML=`<header class="wiki-composer-header"><h2 id="wiki-delete-title">${esc(title)}</h2></header><section class="wiki-review-content wiki-composer-scroll">${docs.map(row=>`<p><strong>${esc(row.title || row.path)}</strong></p><p class="wiki-delete-path">${esc(row.path)}</p>`).join('')}<p id="wiki-delete-impact">이 문서가 KB와 검색 결과에서 제거됩니다. 삭제 후 앱에서 되돌릴 수 없습니다.</p></section><footer class="wiki-composer-footer"><span></span><div class="wiki-composer-actions"><button type="button" class="secondary" data-delete-cancel>취소</button><button type="button" class="danger" data-delete-confirm>Wiki 삭제</button></div></footer>`;
    let settled=false;
    const finish=value=>{if(settled)return;settled=true;dialog.close();dialog.remove();
      const target=focus?.getClientRects().length ? focus : focus?.closest('details')?.querySelector('summary');
      (target as HTMLElement)?.focus();resolve(value);};
    dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
    dialog.addEventListener('click',event=>{const target=event.target as HTMLElement;
      if(target.closest('[data-delete-cancel]'))finish(false);
      if(target.closest('[data-delete-confirm]'))finish(true);
    });
    document.body.appendChild(dialog);dialog.showModal();(dialog.querySelector('[data-delete-cancel]') as HTMLElement).focus();
  });
}
module.exports={confirmWikiDelete};
