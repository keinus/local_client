function findWikiEditorMatches(body, query, caseSensitive = false) {
  if (!query) return [];
  const escaped = String(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, caseSensitive ? 'gu' : 'giu');
  return Array.from(String(body || '').matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length }));
}

function createKnowledgeEditorFind({ state = {}, esc, escAttr }: any = {}) {
  let host = null;
  let observedEditor = null;
  let resizeObserver = null;
  let renderSnapshot = null;
  let find = { key: '', open: false, query: '', caseSensitive: false, activeIndex: -1, matches: [] };

  function reset(key = '') {
    find = { key, open: false, query: '', caseSensitive: false, activeIndex: -1, matches: [] };
    renderSnapshot = null;
    resizeObserver?.disconnect();
    observedEditor = null;
  }

  function renderBody(body, key, label) {
    if (find.key !== key) reset(key);
    return `
      <div class="knowledge-markdown-head">
        <label for="wikiDetailBody">${esc(label)}</label>
        <button type="button" class="secondary slim-btn wiki-editor-find-open" data-wiki-editor-find-open aria-expanded="${find.open}" aria-controls="wikiEditorFindBar" title="본문 찾기 (Ctrl+F)">본문 찾기 <kbd>Ctrl+F</kbd></button>
      </div>
      <div id="wikiEditorFindBar" class="wiki-editor-find-bar" role="search" aria-label="Wiki 편집 본문 검색" ${find.open ? '' : 'hidden'}>
        <input id="wikiEditorFindInput" data-wiki-editor-find-input type="search" value="${escAttr(find.query)}" placeholder="본문에서 찾기" aria-label="본문 검색어" aria-controls="wikiDetailBody" autocomplete="off" spellcheck="false" />
        <output class="wiki-editor-find-count" data-wiki-editor-find-count aria-live="polite" aria-atomic="true">0/0</output>
        <button type="button" class="secondary wiki-editor-find-button" data-wiki-editor-find-case aria-label="대소문자 구분" aria-pressed="${find.caseSensitive}" title="대소문자 구분">Aa</button>
        <button type="button" class="secondary wiki-editor-find-button" data-wiki-editor-find-prev aria-label="이전 검색 결과" title="이전 결과 (Shift+Enter / Shift+F3)" disabled>↑</button>
        <button type="button" class="secondary wiki-editor-find-button" data-wiki-editor-find-next aria-label="다음 검색 결과" title="다음 결과 (Enter / F3)" disabled>↓</button>
        <button type="button" class="secondary wiki-editor-find-button" data-wiki-editor-find-close aria-label="본문 검색 닫기" title="닫기 (Esc)">×</button>
      </div>
      <div class="wiki-editor-body-wrap">
        <div class="wiki-editor-find-highlight" data-wiki-editor-find-highlight aria-hidden="true" hidden></div>
        <textarea id="wikiDetailBody" data-wiki-editor-find-key="${escAttr(key)}" spellcheck="false">${esc(body)}</textarea>
      </div>`;
  }

  function elements() {
    const editor = host?.querySelector('[data-wiki-editor-find-key]');
    const field = editor?.closest('.knowledge-body-field');
    return {
      editor,
      field,
      input: field?.querySelector('[data-wiki-editor-find-input]'),
      count: field?.querySelector('[data-wiki-editor-find-count]'),
      highlight: field?.querySelector('[data-wiki-editor-find-highlight]')
    };
  }

  function syncHighlightGeometry() {
    const { editor, highlight } = elements();
    if (!editor || !highlight || highlight.hidden) return;
    const style = editor.ownerDocument.defaultView.getComputedStyle(editor);
    for (const property of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textIndent', 'textTransform', 'tabSize', 'wordSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'textAlign', 'direction']) {
      highlight.style[property] = style[property];
    }
    highlight.style.width = `${editor.clientWidth}px`;
    highlight.style.height = `${editor.clientHeight}px`;
    highlight.style.left = `${editor.offsetLeft + editor.clientLeft}px`;
    highlight.style.top = `${editor.offsetTop + editor.clientTop}px`;
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }

  function updateControls() {
    const { field, input, count: counter } = elements();
    if (!field) return;
    field.querySelector('#wikiEditorFindBar').hidden = !find.open;
    field.querySelector('[data-wiki-editor-find-open]').setAttribute('aria-expanded', String(find.open));
    field.querySelector('[data-wiki-editor-find-case]').setAttribute('aria-pressed', String(find.caseSensitive));
    if (input.value !== find.query) input.value = find.query;
    const count = find.matches.length;
    counter.textContent = !find.query ? '0/0' : count ? `${find.activeIndex + 1}/${count}` : '결과 없음';
    counter.setAttribute('aria-label', count ? `검색 결과 ${count}개 중 ${find.activeIndex + 1}번째` : find.query ? '검색 결과 없음' : '검색어를 입력하세요');
    field.querySelectorAll('[data-wiki-editor-find-prev], [data-wiki-editor-find-next]').forEach((button) => { button.disabled = !count; });
  }

  function paint(options = {}) {
    const { editor, highlight } = elements();
    if (!editor || !highlight) return;
    const match = find.open ? find.matches[find.activeIndex] : null;
    highlight.hidden = !match;
    editor.parentElement.classList.toggle('has-find-match', Boolean(match));
    if (!match) {
      highlight.replaceChildren();
      return;
    }
    const document = editor.ownerDocument;
    const marker = document.createElement('mark');
    marker.textContent = editor.value.slice(match.start, match.end);
    marker.dataset.wikiEditorFindActive = 'true';
    highlight.replaceChildren(document.createTextNode(editor.value.slice(0, match.start)), marker, document.createTextNode(`${editor.value.slice(match.end)}\n`));
    syncHighlightGeometry();
    if (options.select) editor.setSelectionRange(match.start, match.end);
    if (options.scroll) {
      const rect = marker.getClientRects()[0];
      if (rect) {
        const top = rect.top - highlight.getBoundingClientRect().top + highlight.scrollTop;
        if (top < editor.scrollTop || top + rect.height > editor.scrollTop + editor.clientHeight) {
          editor.scrollTop = Math.max(0, top - editor.clientHeight / 2);
        }
        syncHighlightGeometry();
      }
    }
  }

  function refresh(options = {}) {
    const { editor } = elements();
    if (!editor) return;
    find.matches = find.open ? findWikiEditorMatches(editor.value, find.query, find.caseSensitive) : [];
    find.activeIndex = find.matches.length ? Math.max(0, Math.min(find.activeIndex, find.matches.length - 1)) : -1;
    updateControls();
    paint(options);
  }

  function open() {
    const { editor, input, field } = elements();
    if (!editor) return;
    const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    if (!find.open && selected && selected.length <= 500 && !/[\r\n]/.test(selected)) find.query = selected;
    find.open = true;
    find.activeIndex = 0;
    refresh({ select: true, scroll: true });
    field.scrollIntoView({ block: 'start' });
    input.focus({ preventScroll: true });
    input.select();
  }

  function close() {
    find.open = false;
    refresh();
    elements().editor?.focus({ preventScroll: true });
  }

  function move(delta) {
    refresh();
    if (!find.matches.length) return;
    find.activeIndex = (find.activeIndex + delta + find.matches.length) % find.matches.length;
    updateControls();
    paint({ select: true, scroll: true });
  }

  function capture() {
    const { editor, input } = elements();
    if (!editor) return;
    const active = editor.ownerDocument.activeElement;
    const control = ['open', 'case', 'prev', 'next', 'close'].find((name) => active?.hasAttribute(`data-wiki-editor-find-${name}`));
    renderSnapshot = {
      key: find.key,
      focus: active === input ? 'input' : active === editor ? 'editor' : control ? 'control' : '',
      control,
      selection: [editor.selectionStart, editor.selectionEnd],
      inputSelection: [input.selectionStart, input.selectionEnd],
      scrollTop: editor.scrollTop,
      scrollLeft: editor.scrollLeft
    };
  }

  function sync() {
    const { editor, input, field } = elements();
    if (observedEditor !== editor) {
      resizeObserver?.disconnect();
      observedEditor = editor;
      const Observer = editor?.ownerDocument.defaultView.ResizeObserver;
      if (Observer) {
        resizeObserver = new Observer(() => {
          syncHighlightGeometry();
          if (find.open && editor.ownerDocument.activeElement === input) paint({ scroll: true });
        });
        resizeObserver.observe(editor);
      }
    }
    if (!editor) return;
    refresh();
    if (renderSnapshot?.key === find.key) {
      editor.setSelectionRange(...renderSnapshot.selection);
      editor.scrollTop = renderSnapshot.scrollTop;
      editor.scrollLeft = renderSnapshot.scrollLeft;
      if (state.view === 'knowledge' && renderSnapshot.focus) {
        const target = renderSnapshot.focus === 'input' ? input
          : renderSnapshot.focus === 'control' ? field.querySelector(`[data-wiki-editor-find-${renderSnapshot.control}]`) : editor;
        target.focus({ preventScroll: true });
        if (target === input) input.setSelectionRange(...renderSnapshot.inputSelection);
        const match = find.matches[find.activeIndex];
        if (find.open && (target !== editor || (editor.selectionStart === match?.start && editor.selectionEnd === match?.end))) {
          field.scrollIntoView({ block: 'start' });
          paint({ scroll: true });
        }
      }
      syncHighlightGeometry();
    }
    renderSnapshot = null;
  }

  function bind(nextHost) {
    if (!nextHost || host) return;
    host = nextHost;
    host.addEventListener('click', (event) => {
      if (event.target.closest('[data-wiki-editor-find-open]')) open();
      else if (event.target.closest('[data-wiki-editor-find-close]')) close();
      else if (event.target.closest('[data-wiki-editor-find-prev]')) move(-1);
      else if (event.target.closest('[data-wiki-editor-find-next]')) move(1);
      else if (event.target.closest('[data-wiki-editor-find-case]')) {
        find.caseSensitive = !find.caseSensitive;
        find.activeIndex = 0;
        refresh({ select: true, scroll: true });
      }
    });
    const onInput = (event) => {
      if (event.isComposing) return;
      if (event.target.matches('[data-wiki-editor-find-input]')) {
        find.query = event.target.value;
        find.activeIndex = 0;
        refresh({ select: true, scroll: true });
      } else if (event.target.matches('[data-wiki-editor-find-key]')) refresh();
    };
    host.addEventListener('input', onInput);
    host.addEventListener('compositionend', onInput);
    host.addEventListener('scroll', (event) => {
      if (event.target.matches?.('[data-wiki-editor-find-key]')) syncHighlightGeometry();
    }, true);
    host.ownerDocument.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || state.view !== 'knowledge'
        || state.knowledgeAddData?.open || state.knowledgeOrganizer || !elements().editor) return;
      const openShortcut = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f';
      const searchInput = event.target.matches?.('[data-wiki-editor-find-input]');
      if (openShortcut) open();
      else if (find.open && (event.key === 'F3' || (searchInput && event.key === 'Enter'))) move(event.shiftKey ? -1 : 1);
      else if (find.open && event.key === 'Escape') close();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  return { renderBody, bind, capture, sync, reset };
}

module.exports = { createKnowledgeEditorFind, findWikiEditorMatches };
