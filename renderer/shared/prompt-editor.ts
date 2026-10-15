// Keep the document out of the native IME buffer. The host exposes the small
// textarea API used by composer drafts; CodeMirror owns editing and undo history.
function registerPromptEditor() {
  if (customElements.get('pa-prompt-editor')) return;
  const CodeMirror = require('codemirror');
  const baseStyle = require('codemirror/lib/codemirror.css');
  require('codemirror/addon/display/placeholder');

  class PromptEditor extends HTMLElement {
    static observedAttributes = ['disabled', 'placeholder', 'tabindex', 'aria-label', 'aria-description', 'aria-expanded', 'aria-controls', 'aria-activedescendant', 'data-input-role'];
    editor = null;
    cachedValue = '';
    silent = false;
    observer = null;
    refreshFrame = 0;
    lastWidth = 0;
    sizeOptions = null;

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open', delegatesFocus: true });
      const style = document.createElement('style');
      style.textContent = baseStyle + `
        :host { display: block; overflow: hidden; }
        .CodeMirror { height: 100%; font: inherit; line-height: inherit; color: inherit; background: transparent; }
        .CodeMirror-lines { padding: 0; }
        .CodeMirror pre.CodeMirror-line, .CodeMirror pre.CodeMirror-line-like { padding: 0; }
        .CodeMirror-cursor { border-left-color: currentColor; }
        .CodeMirror-selected { background: var(--v3-line, #34435e); }
        .CodeMirror-focused .CodeMirror-selected { background: var(--v3-accent-soft, #344b78); }
        .CodeMirror-placeholder { color: var(--v3-text-faint, #8590a3); }
        .CodeMirror-scrollbar-filler { background: transparent; }
      `;
      root.appendChild(style);
      // Only document changes emit the host's input event. The native buffer's
      // input event would otherwise bubble too, with a partial value.
      root.addEventListener('input', (event) => event.stopPropagation());
      this.addEventListener('compositionstart', () => { this.dataset.composing = 'true'; });
      this.addEventListener('compositionend', () => { delete this.dataset.composing; });
      this.addEventListener('keydown', (event) => {
        if (event.isComposing || event.keyCode === 229 || this.dataset.composing === 'true') {
          event.codemirrorIgnore = true;
        }
      }, true);
    }

    connectedCallback() {
      if (!this.editor) {
        const initial = this.textContent || this.cachedValue;
        this.textContent = '';
        this.editor = CodeMirror(this.shadowRoot, {
          value: initial,
          inputStyle: 'textarea',
          lineWrapping: true,
          viewportMargin: 10,
          dragDrop: false,
          spellcheck: false,
          extraKeys: { Tab: false, 'Shift-Tab': false, 'Shift-Enter': (cm) => cm.replaceSelection('\n', 'end', '+input') }
        });
        this.cachedValue = initial;
        this.editor.on('change', () => { this.cachedValue = null; });
        this.editor.on('changes', () => {
          if (!this.silent) this.dispatchEvent(new Event('input', { bubbles: true }));
        });
        this.editor.on('cursorActivity', () => {
          if (!this.silent) this.dispatchEvent(new Event('select', { bubbles: true }));
        });
        this.editor.on('scroll', () => this.dispatchEvent(new Event('scroll')));
        this.editor.on('blur', () => this.dispatchEvent(new Event('blur')));
      }
      this.syncAttributes();
      this.observer ||= new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width;
        if (!width || width === this.lastWidth) return;
        this.lastWidth = width;
        this.scheduleRefresh();
      });
      this.observer.observe(this);
      this.scheduleRefresh();
    }

    disconnectedCallback() {
      this.observer?.disconnect();
      cancelAnimationFrame(this.refreshFrame);
      this.refreshFrame = 0;
      // Stop CodeMirror's input polling when an editor is removed while focused.
      this.editor?.getInputField().dispatchEvent(new FocusEvent('blur'));
    }

    connectedMoveCallback() { this.scheduleRefresh(); }

    scheduleRefresh() {
      if (this.refreshFrame) return;
      this.refreshFrame = requestAnimationFrame(() => {
        this.refreshFrame = 0;
        if (this.isConnected && this.clientWidth) {
          this.editor.refresh();
          if (this.sizeOptions) this.resizeTo(...this.sizeOptions);
        }
      });
    }

    attributeChangedCallback() { this.syncAttributes(); }

    syncAttributes() {
      if (!this.editor) return;
      const input = this.editor.getInputField();
      const readOnly = this.disabled ? 'nocursor' : false;
      if (this.editor.getOption('readOnly') !== readOnly) this.editor.setOption('readOnly', readOnly);
      const placeholder = this.getAttribute('placeholder') || '';
      if (this.editor.getOption('placeholder') !== placeholder) this.editor.setOption('placeholder', placeholder);
      input.disabled = this.disabled;
      input.tabIndex = this.hasAttribute('tabindex') ? this.tabIndex : 0;
      input.setAttribute('role', this.getAttribute('data-input-role') || 'textbox');
      input.setAttribute('aria-multiline', 'true');
      input.setAttribute('aria-label', this.getAttribute('aria-label') || this.getAttribute('placeholder') || '입력');
      for (const name of ['aria-description', 'aria-expanded', 'aria-controls', 'aria-activedescendant']) {
        if (this.hasAttribute(name)) input.setAttribute(name, this.getAttribute(name));
        else input.removeAttribute(name);
      }
      // Element references let the focused input refer to the popup outside its shadow root.
      const controls = document.getElementById(this.getAttribute('aria-controls') || '');
      const active = document.getElementById(this.getAttribute('aria-activedescendant') || '');
      input.ariaControlsElements = controls ? [controls] : [];
      input.ariaActiveDescendantElement = active;
      if (input.getAttribute('role') === 'combobox') {
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-haspopup', 'listbox');
      }
    }

    get value() {
      if (this.cachedValue == null) this.cachedValue = this.editor.getValue();
      return this.cachedValue;
    }

    set value(value) {
      const text = String(value ?? '').replace(/\r\n?/g, '\n');
      if (text === this.value) return;
      if (!this.editor) { this.cachedValue = text; return; }
      this.silent = true;
      try {
        this.editor.setValue(text);
        this.editor.clearHistory();
        this.editor.setCursor(this.editor.posFromIndex(text.length));
      } finally { this.silent = false; }
    }

    get textLength() { return this.value.length; }
    get disabled() { return this.hasAttribute('disabled'); }
    set disabled(value) { this.toggleAttribute('disabled', Boolean(value)); }
    get selectionStart() { return this.editor ? this.editor.indexFromPos(this.editor.getCursor('from')) : 0; }
    get selectionEnd() { return this.editor ? this.editor.indexFromPos(this.editor.getCursor('to')) : 0; }
    get selectionDirection() {
      if (!this.editor || this.selectionStart === this.selectionEnd) return 'none';
      return this.editor.indexFromPos(this.editor.getCursor('anchor')) > this.editor.indexFromPos(this.editor.getCursor('head')) ? 'backward' : 'forward';
    }

    setSelectionRange(start, end, direction = 'none') {
      if (!this.editor) return;
      const from = this.editor.posFromIndex(Math.max(0, Math.min(Number(start) || 0, Number(end) || 0)));
      const to = this.editor.posFromIndex(Math.max(0, Number(end) || 0));
      const wasSilent = this.silent;
      this.silent = true;
      try {
        this.editor.setSelection(direction === 'backward' ? to : from, direction === 'backward' ? from : to, { scroll: false });
      } finally { this.silent = wasSilent; }
    }

    setRangeText(text, start = this.selectionStart, end = this.selectionEnd, mode = 'preserve') {
      if (start > end) throw new DOMException('The start must not exceed the end.', 'IndexSizeError');
      start = Math.max(0, Math.min(this.textLength, start));
      end = Math.max(start, Math.min(this.textLength, end));
      const replacement = String(text).replace(/\r\n?/g, '\n');
      const oldStart = this.selectionStart, oldEnd = this.selectionEnd;
      this.editor.operation(() => {
        this.editor.replaceRange(replacement, this.editor.posFromIndex(start), this.editor.posFromIndex(end), '+input');
        const nextEnd = start + replacement.length;
        if (mode === 'end') this.setSelectionRange(nextEnd, nextEnd);
        else if (mode === 'start') this.setSelectionRange(start, start);
        else if (mode === 'select') this.setSelectionRange(start, nextEnd);
        else {
          const delta = nextEnd - end;
          this.setSelectionRange(oldStart > end ? oldStart + delta : oldStart > start ? start : oldStart,
            oldEnd > end ? oldEnd + delta : oldEnd > start ? nextEnd : oldEnd);
        }
      });
    }

    focus(options = {}) {
      if (!this.editor || this.disabled) return;
      this.editor.getInputField().focus(options);
    }

    get scrollTop() { return this.editor?.getScrollInfo().top || 0; }
    set scrollTop(value) { this.editor?.scrollTo(null, Number(value) || 0); }
    get scrollLeft() { return this.editor?.getScrollInfo().left || 0; }
    set scrollLeft(value) { this.editor?.scrollTo(Number(value) || 0, null); }

    resizeTo(maxHeight, minHeight, expanded = false) {
      if (!this.editor) return;
      this.sizeOptions = [maxHeight, minHeight, expanded];
      const style = getComputedStyle(this);
      const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const contentHeight = this.textLength >= 8192 ? maxHeight : this.editor.heightAtLine(this.editor.lastLine() + 1, 'local') + padding;
      const height = expanded ? maxHeight : Math.max(minHeight, Math.min(maxHeight, Math.ceil(contentHeight)));
      this.style.setProperty('--workspace-prompt-max-height', `${maxHeight}px`);
      if (this.style.height !== `${height}px`) this.style.height = `${height}px`;
      const editorHeight = Math.max(1, height - padding);
      if (this.editor.getWrapperElement().style.height !== `${editorHeight}px`) this.editor.setSize(null, editorHeight);
    }
  }

  customElements.define('pa-prompt-editor', PromptEditor);
  document.addEventListener('click', (event) => {
    const label = event.target.closest?.('label[for]');
    const prompt = label && document.getElementById(label.htmlFor);
    if (prompt instanceof PromptEditor) prompt.focus({ preventScroll: true });
  });
}

module.exports = { registerPromptEditor };
