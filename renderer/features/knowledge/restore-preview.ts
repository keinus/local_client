const {esc} = require('../../shared/format');

function confirmRestore(preview, filename) {
  return new Promise(resolve => {
    const focus = document.activeElement as HTMLElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'wiki-composer-dialog wiki-restore-dialog';
    dialog.setAttribute('aria-labelledby','wiki-restore-title');
    const conflicts = Number(preview.conflictCount);
    dialog.innerHTML = `<header class="wiki-composer-header"><h2 id="wiki-restore-title">KB 백업 복원</h2></header>
      <section class="wiki-composer-scroll wiki-restore-content">
        <p class="wiki-restore-file">${esc(filename)}</p>
        <p>추가할 문서 <strong>${Number(preview.newCount)}개</strong>${conflicts ? ` · 같은 경로 <strong>${conflicts}개</strong>` : ''}</p>
        ${conflicts ? `<label>같은 경로의 문서 처리<select data-restore-policy>
          <option value="skip">기존 문서 유지</option><option value="overwrite">백업 내용으로 덮어쓰기</option></select></label>
          <p data-restore-warning role="status" hidden>기존 문서 ${conflicts}개의 내용을 백업 내용으로 교체합니다.</p>
          <details><summary>충돌 경로 보기${conflicts > 20 ? ' · 처음 20개' : ''}</summary>
            <ul>${preview.conflictPaths.map(p => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}
      </section>
      <footer class="wiki-composer-footer"><div class="wiki-composer-actions">
        <button type="button" class="secondary" data-restore-cancel>취소</button>
        <button type="button" data-restore-confirm>복원 실행</button></div></footer>`;
    const policy = dialog.querySelector<HTMLSelectElement>('[data-restore-policy]');
    const warning = dialog.querySelector<HTMLElement>('[data-restore-warning]');
    policy?.addEventListener('change', () => { warning.hidden = policy.value !== 'overwrite'; });
    const finish = value => {
      dialog.close();
      dialog.remove();
      const target = focus?.getClientRects().length ? focus : focus?.closest('details')?.querySelector('summary');
      (target as HTMLElement)?.focus();
      resolve(value);
    };
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    dialog.addEventListener('click', event => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-restore-cancel]')) finish(null);
      if (target.closest('[data-restore-confirm]')) finish(policy?.value || 'skip');
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-restore-cancel]').focus();
  });
}

module.exports = {confirmRestore};
