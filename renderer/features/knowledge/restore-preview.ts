const {esc} = require('../../shared/format');
function confirmRestore(preview,filename) {
  return new Promise(resolve=>{
    const focus=document.activeElement as HTMLElement;
    const dialog=document.createElement('dialog');dialog.className='wiki-composer-dialog wiki-review-dialog';
    dialog.setAttribute('aria-label','KB 복원 확인');
    dialog.innerHTML=`<header class="wiki-composer-header"><h2>KB 복원 확인</h2></header><section class="wiki-composer-scroll wiki-review-content"><p>${esc(filename)}</p><p>파일 검사를 마쳤습니다. 아직 KB는 변경되지 않았습니다.</p><dl class="wiki-restore-counts"><dt>추가할 문서</dt><dd>${Number(preview.newCount)}개</dd><dt>기존 경로와 충돌</dt><dd>${Number(preview.conflictCount)}개</dd><dt>전체 문서</dt><dd>${Number(preview.scanned)}개</dd></dl>${preview.conflictCount ? `<label>같은 경로의 문서 처리<select data-restore-policy><option value="skip">기존 문서 유지 (건너뛰기)</option><option value="overwrite">백업 내용으로 덮어쓰기</option></select></label><p>덮어쓰기를 선택하면 현재 문서의 내용을 백업 내용으로 교체합니다.</p><details><summary>충돌 경로 ${preview.conflictCount}개${preview.conflictCount>20 ? ' · 처음 20개' : ''}</summary><ul>${preview.conflictPaths.map(p=>`<li>${esc(p)}</li>`).join('')}</ul></details>` : '<p>기존 문서와 충돌하는 경로가 없습니다.</p>'}</section><footer class="wiki-composer-footer"><span>복원 후 검색 색인이 갱신됩니다.</span><div class="wiki-composer-actions"><button class="secondary" data-restore-cancel>취소</button><button data-restore-confirm>복원 실행</button></div></footer>`;
    let settled=false;
    const finish=value=>{if(settled)return;settled=true;dialog.close();dialog.remove();const target=focus?.getClientRects().length ? focus : focus?.closest('details')?.querySelector('summary');(target as HTMLElement)?.focus();resolve(value);};
    dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
    dialog.addEventListener('click',event=>{const target=event.target as HTMLElement;
      if(target.closest('[data-restore-cancel]')) finish(null);
      if(target.closest('[data-restore-confirm]')) finish((dialog.querySelector('[data-restore-policy]') as HTMLSelectElement)?.value || 'skip');
    });
    document.body.appendChild(dialog);dialog.showModal();(dialog.querySelector('[data-restore-cancel]') as HTMLElement).focus();
  });
}
module.exports={confirmRestore};
