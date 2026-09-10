const { selectedSkillCommand } = require('../../../src/agentic/skillCommand');

// Complete only the leading command token; prose, paths and the remaining draft stay editable.
function slashTokenAtCursor(value, start, end = start) {
  const text = String(value || '');
  const match = text.match(/^([ \t]*)\/([\p{L}\p{N}._:-]*)/u);
  if (!match || start !== end) return null;
  const tokenStart = match[1].length;
  const tokenEnd = match[0].length;
  if (start <= tokenStart || start > tokenEnd) return null;
  if (text[tokenEnd] && !/\s/.test(text[tokenEnd])) return null;
  return { start: tokenStart, end: tokenEnd, query: text.slice(tokenStart + 1, start).toLowerCase() };
}

function createAgenticSlashPicker({ state, getAppApi, commandOptions, capturePrompt, resizePrompt, esc, escAttr }) {
  let popup = null;
  let rows = [];
  let skills = [];
  let activeIndex = 0;
  let activeQuery = '';
  let scope = '';
  let loadedScope = '';
  let requestId = 0;
  let loading = false;
  let failed = false;
  let dismissed = '';
  let applying = false;
  let bound = false;
  const promptElement = () => document.getElementById('agenticTaskPrompt');
  const signature = (prompt) => `${scope}:${prompt?.value}:${prompt?.selectionStart}`;

  function close(dismiss = false) {
    const prompt = promptElement();
    if (dismiss) dismissed = signature(prompt);
    popup?.remove();
    popup = null;
    rows = [];
    activeIndex = 0;
    activeQuery = '';
    loadedScope = '';
    requestId += 1;
    loading = false;
    prompt?.setAttribute('aria-expanded', 'false');
    prompt?.removeAttribute('aria-activedescendant');
    prompt?.removeAttribute('aria-controls');
  }

  function position() {
    const prompt = promptElement();
    if (!popup || !prompt) return;
    const rect = prompt.getBoundingClientRect();
    const width = Math.min(600, rect.width, window.innerWidth - 16);
    const available = Math.max(rect.top - 16, window.innerHeight - rect.bottom - 16);
    popup.style.width = `${width}px`;
    popup.style.maxHeight = `${Math.max(120, Math.min(360, available, window.innerHeight - 16))}px`;
    popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    const height = popup.getBoundingClientRect().height;
    const top = rect.top >= height + 16 ? rect.top - height - 8 : rect.bottom + 8;
    popup.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
  }

  function selectIndex(index, scroll = false) {
    activeIndex = index;
    for (const option of popup?.querySelectorAll('[data-slash-index]') || []) {
      option.setAttribute('aria-selected', String(Number(option.dataset.slashIndex) === index));
    }
    const selected = popup?.querySelector(`[data-slash-index="${index}"]`);
    if (selected) {
      promptElement()?.setAttribute('aria-activedescendant', selected.id);
      if (scroll) selected.scrollIntoView({ block: 'nearest' });
    } else promptElement()?.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    const prompt = promptElement();
    const token = prompt && slashTokenAtCursor(prompt.value, prompt.selectionStart, prompt.selectionEnd);
    const row = rows[index];
    if (!prompt || !token || !row) return;
    const suffix = prompt.value.slice(token.end);
    const insert = row.token + (/^\s/.test(suffix) ? '' : ' ');
    applying = true;
    close();
    prompt.focus({ preventScroll: true });
    prompt.setSelectionRange(token.start, token.end);
    // Chromium's editing command keeps completion in the textarea's native Undo history.
    if (!document.execCommand('insertText', false, insert)) {
      prompt.setRangeText(insert, token.start, token.end, 'end');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const cursor = token.start + insert.length + (/^\s/.test(suffix) ? 1 : 0);
    prompt.setSelectionRange(cursor, cursor);
    state.agenticTaskDraft = prompt.value;
    capturePrompt();
    resizePrompt();
    applying = false;
  }

  async function loadSkills(workspaceId, expectedScope) {
    const id = ++requestId;
    loadedScope = expectedScope;
    loading = true;
    failed = false;
    skills = [];
    try {
      const result = await getAppApi().listAgenticComposerSkills({ workspaceId });
      if (id !== requestId || scope !== expectedScope) return;
      const seen = new Set();
      skills = (Array.isArray(result?.skills) ? result.skills : []).flatMap((skill) => {
        const command = selectedSkillCommand(skill.name);
        if (!command || skill.enabled === false || seen.has(command.token)) return [];
        seen.add(command.token);
        return [{ id: command.token, kind: 'skill', token: command.token, label: skill.name,
          description: String(skill.description || skill.title || '이 스킬의 지침을 현재 요청에 적용'),
          keywords: skill.title || '' }];
      });
    } catch {
      if (id !== requestId || scope !== expectedScope) return;
      failed = true;
    }
    if (id !== requestId || scope !== expectedScope) return;
    loading = false;
    sync();
  }

  function sync() {
    if (applying) return;
    const prompt = promptElement();
    const nextScope = JSON.stringify([state.agenticWorkspaceId, state.agenticThreadId]);
    if (scope !== nextScope) {
      close();
      scope = nextScope;
      dismissed = '';
    }
    const token = prompt && slashTokenAtCursor(prompt.value, prompt.selectionStart, prompt.selectionEnd);
    if (!prompt || prompt.disabled || state.view !== 'agentic' || document.activeElement !== prompt || prompt.dataset.composing === 'true' || !token || dismissed === signature(prompt)) {
      close();
      return;
    }
    if (loadedScope !== scope) void loadSkills(state.agenticWorkspaceId, scope);
    const previousId = rows[activeIndex]?.id;
    const query = token.query.normalize('NFKC');
    const scrollTop = query === activeQuery ? popup?.querySelector('.agentic-slash-options')?.scrollTop || 0 : 0;
    const terms = query.split(/[\s]+/).filter(Boolean);
    rows = [...commandOptions(), ...skills].filter((row) => {
      const haystack = `${row.token} ${row.label} ${row.description} ${row.keywords}`.normalize('NFKC').toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
    activeIndex = query === activeQuery ? Math.max(0, rows.findIndex((row) => row.id === previousId)) : 0;
    activeQuery = query;
    if (!popup) {
      popup = document.createElement('div');
      popup.className = 'agentic-slash-popup';
      popup.addEventListener('pointerdown', (event) => {
        if (event.target.closest('[data-slash-index]')) event.preventDefault();
      });
      popup.addEventListener('click', (event) => {
        const option = event.target.closest('[data-slash-index]');
        if (option) choose(Number(option.dataset.slashIndex));
      });
      popup.addEventListener('pointermove', (event) => {
        const option = event.target.closest('[data-slash-index]');
        if (option) selectIndex(Number(option.dataset.slashIndex));
      });
      document.body.appendChild(popup);
    }
    popup.innerHTML = `<div class="agentic-slash-heading">명령과 스킬 <span>/ 로 검색</span></div>
      <div class="agentic-slash-options" id="agenticSlashOptions" role="listbox" aria-label="지원 명령과 스킬">
        ${['command', 'skill'].map((kind) => {
          const group = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.kind === kind);
          if (!group.length) return '';
          return `<div role="group" aria-label="${kind === 'command' ? '명령' : '스킬'}"><div class="agentic-slash-group">${kind === 'command' ? '명령' : '스킬'}</div>${group.map(({ row, index }) => `
            <button type="button" role="option" tabindex="-1" id="agenticSlashOption-${index}" data-slash-index="${index}" aria-selected="${index === activeIndex}">
              <span class="agentic-slash-icon" aria-hidden="true">${kind === 'command' ? '/' : 'S'}</span>
              <span class="agentic-slash-copy"><span class="agentic-slash-name">${esc(row.label)} <code>${esc(row.token)}</code></span><span class="agentic-slash-description" title="${escAttr(row.description)}">${esc(row.description)}</span></span>
            </button>`).join('')}</div>`;
        }).join('')}
        ${!rows.length ? '<p class="agentic-slash-empty">일치하는 항목이 없습니다. 텍스트를 그대로 작성할 수 있습니다.</p>' : ''}
      </div>
      ${loading || failed ? `<div class="agentic-slash-status" role="status">${loading ? '스킬을 불러오는 중…' : '스킬 목록을 불러오지 못했습니다. 팝업을 다시 열어 재시도하세요.'}</div>` : ''}
      <div class="agentic-slash-footer">↑↓ 이동 · Enter / Tab 선택 · Esc 닫기</div>`;
    prompt.setAttribute('aria-controls', 'agenticSlashOptions');
    prompt.setAttribute('aria-expanded', 'true');
    selectIndex(activeIndex);
    position();
    popup.querySelector('.agentic-slash-options').scrollTop = scrollTop;
  }

  function handleKeydown(event) {
    if (!popup || event.target?.id !== 'agenticTaskPrompt') return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return true;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || !rows.length) return false;
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      selectIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length, true);
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      choose(activeIndex);
      return true;
    }
    return false;
  }

  function bind(host) {
    if (bound || !host) return;
    bound = true;
    host.addEventListener('input', (event) => {
      if (event.target?.id !== 'agenticTaskPrompt') return;
      dismissed = '';
      sync();
    });
    for (const name of ['focusin', 'click', 'select', 'keyup', 'compositionend']) {
      host.addEventListener(name, (event) => {
        if (event.target?.id !== 'agenticTaskPrompt') return;
        if (name === 'focusin') dismissed = '';
        // Navigation already updates the list without rebuilding or resetting its scroll.
        if (name === 'keyup' && ['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(event.key)) return;
        sync();
      });
    }
    host.addEventListener('compositionstart', () => close());
    host.addEventListener('focusout', (event) => {
      if (event.target?.id === 'agenticTaskPrompt') close(true);
    });
    document.addEventListener('pointerdown', (event) => {
      if (popup && !popup.contains(event.target) && event.target !== promptElement()) close(true);
    });
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
  }

  return { bind, sync, handleKeydown };
}

module.exports = { createAgenticSlashPicker, slashTokenAtCursor };
