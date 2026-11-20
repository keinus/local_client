const { esc } = require('../../shared/format');

function replaceAdminHtml(host, html) {
  if (!host || host.__adminHtml === html) return;
  const active = document.activeElement;
  const focused = host.contains(active) ? active : null;
  const id = focused?.id;
  const start = focused?.selectionStart;
  const end = focused?.selectionEnd;
  host.innerHTML = html;
  host.__adminHtml = html;
  const next = id ? document.getElementById(id) : null;
  if (next) {
    next.focus({ preventScroll: true });
    if (typeof start === 'number' && typeof next.setSelectionRange === 'function') next.setSelectionRange(start, end);
  }
}

function syncAdminResourceDialog(dialog, { active, focusId, returnFocusId, fallbackFocusId }) {
  if (!dialog) return;
  const target = active && focusId ? document.getElementById(focusId) : null;
  if (target && !dialog.open) {
    dialog.dataset.returnFocusId = returnFocusId;
    const notice = dialog.querySelector('[data-admin-resource-notice]');
    if (notice) notice.hidden = true;
    dialog.oncancel = event => {
      event.preventDefault();
      dialog.querySelector('[data-admin-resource-dismiss]')?.click();
    };
    dialog.showModal();
    target.focus();
  } else if (!target && dialog.open) {
    dialog.close();
    if (active) {
      const trigger = document.getElementById(dialog.dataset.returnFocusId) || document.getElementById(fallbackFocusId);
      trigger?.focus({ preventScroll: true });
    }
  }
}

function confirmAdminAction({ title, message, confirmLabel = '계속', danger = false }) {
  if (document.querySelector('dialog.admin-confirm-dialog[open]')) return Promise.resolve(false);
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'admin-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'adminConfirmTitle');
    dialog.setAttribute('aria-describedby', 'adminConfirmMessage');
    dialog.innerHTML = `<form method="dialog"><p class="eyebrow">작업 확인</p><h2 id="adminConfirmTitle">${esc(title)}</h2><p id="adminConfirmMessage">${esc(message)}</p><div class="toolbar"><button value="cancel" class="secondary" autofocus>취소</button><button value="confirm" class="${danger ? 'danger' : ''}">${esc(confirmLabel)}</button></div></form>`;
    dialog.addEventListener('close', () => {
      const accepted = dialog.returnValue === 'confirm';
      dialog.remove();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      resolve(accepted);
    }, { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

function adminSkillHasDraft(state) {
  const editor = state.adminSkillEditor;
  return Boolean(editor && (editor.mode === 'create' || editor.mode === 'edit')
    && (editor.name !== (editor.originalName || '') || editor.content !== (editor.originalContent || '')));
}

async function confirmAdminSkillDiscard(state) {
  return !adminSkillHasDraft(state) || await confirmAdminAction({ title: '작성 중인 스킬을 닫을까요?', message: '저장하지 않은 이름과 본문은 사라집니다.', confirmLabel: '초안 버리기', danger: true });
}

// Update only the status and controls while typing; never replace the textarea.
function updateAdminSkillDraftUi(state) {
  const editor = state.adminSkillEditor;
  const editable = editor?.mode === 'create' || editor?.mode === 'edit';
  const dirty = adminSkillHasDraft(state);
  const status = document.getElementById('adminSkillDraftStatus');
  if (status) {
    status.textContent = state.adminSkillSaving ? '저장 중…' : dirty ? '미저장 변경' : editable ? '변경사항 없음' : '저장됨';
    status.classList.toggle('is-dirty', dirty);
  }
  const save = document.getElementById('adminSkillSaveBtn');
  if (save) {
    save.disabled = !editable || !dirty || !String(editor?.name || '').trim() || !String(editor?.content || '').trim() || state.adminSkillSaving === true;
    save.textContent = state.adminSkillSaving ? '저장 중…' : '스킬 저장';
  }
  const feedback = document.getElementById('adminSkillEditorFeedback');
  if (feedback) {
    feedback.textContent = state.adminSkillEditorError || '';
    feedback.hidden = !state.adminSkillEditorError;
  }
}

module.exports = { replaceAdminHtml, syncAdminResourceDialog, confirmAdminAction, adminSkillHasDraft, confirmAdminSkillDiscard, updateAdminSkillDraftUi };
