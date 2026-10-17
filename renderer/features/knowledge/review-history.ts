const {esc}=require('../../shared/format');
const {renderQualityPanel,qualityIssues}=require('./quality-view');
async function openReviewHistory(api,doc) {
  const focus=document.activeElement as HTMLElement,dialog=document.createElement('dialog');
  dialog.className='wiki-composer-dialog wiki-review-dialog';dialog.setAttribute('aria-label','저장된 Wiki 내용 검수');
  let history=null,selected=0,source=null,error='';
  const render=()=>{const entry=history?.entries?.[selected];
    dialog.innerHTML=`<header class="wiki-composer-header"><div><h2>내용 검수</h2><p>${esc(doc.title)}</p></div><button class="secondary" data-history-close>닫기</button></header><section class="wiki-review-content wiki-composer-scroll">${error ? `<p role="alert">${esc(error)}</p>` : !history ? '<p role="status">검수 이력을 불러오고 있습니다.</p>' : entry ? `${history.entries.length>1 ? `<label>검수 기록<select data-history-entry>${history.entries.map((e,i)=>`<option value="${i}" ${i===selected ? 'selected' : ''}>기록 ${i+1}${e.reviewedAt ? ' · '+esc(e.reviewedAt) : ''}</option>`).join('')}</select></label>` : ''}${renderQualityPanel({item:entry.item,quality:entry.quality,readOnly:true,source})}` : '<p>이 Wiki에 보관된 내용 검수 결과가 없습니다.</p>'}</section>`;
  };
  const close=()=>{dialog.close();dialog.remove();const target=focus?.getClientRects().length ? focus : focus?.closest('details')?.querySelector('summary');(target as HTMLElement)?.focus();};
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('change',event=>{const target=event.target as HTMLSelectElement;if(target.matches('[data-history-entry]')){selected=Number(target.value);source=null;render();(dialog.querySelector('[data-history-entry]') as HTMLElement)?.focus();}});
  dialog.addEventListener('click',event=>{const target=event.target as HTMLElement;
    if(target.closest('[data-history-close]'))return close();
    const button=target.closest('[data-rich-quality-source]') as HTMLElement;if(!button)return;
    const index=Number(button.dataset.richQualitySource),entry=history.entries[selected],issue=qualityIssues(entry.item)[index];
    void api.knowledgeReviewHistory({docId:doc.id,snapshotId:entry.id,elementId:issue.elementId}).then(result=>{
      if(!dialog.open || entry!==history.entries[selected])return;source={index,body:result.body};render();(dialog.querySelector('.wiki-quality-source') as HTMLElement)?.focus();
    }).catch(()=>{error='원문 구간을 불러오지 못했습니다. 다시 열어 확인해 주세요.';render();});
  });
  document.body.appendChild(dialog);render();dialog.showModal();
  try {history=await api.knowledgeReviewHistory({docId:doc.id});} catch {error='검수 이력을 불러오지 못했습니다. 다시 시도해 주세요.';}
  if(dialog.open){render();(dialog.querySelector('[data-history-close]') as HTMLElement)?.focus();}
}
module.exports={openReviewHistory};
