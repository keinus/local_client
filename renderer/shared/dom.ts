function setInfo(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof value === 'string') {
    el.textContent = value;
    return;
  }
  el.textContent = JSON.stringify(value, null, 2);
}

function setValue(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.value = value == null ? '' : String(value);
}

function setChecked(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.checked = Boolean(value);
}

const noticeTimers = new WeakMap();

function setNotice(id, text, tone = 'neutral') {
  const el = document.getElementById(id);
  if (!el) return;
  clearTimeout(noticeTimers.get(el));
  noticeTimers.delete(el);
  el.textContent = text;
  el.className = `notice ${tone}`;
  if (id === 'ingestResultNotice') {
    const hasText = Boolean(String(text || '').trim());
    const panel = el.closest('.knowledge-status-panel');
    if (panel) {
      panel.hidden = !hasText;
      panel.classList.toggle('hidden', !hasText);
    }
    if (hasText) {
      const timer = setTimeout(() => {
        if (noticeTimers.get(el) !== timer) return;
        noticeTimers.delete(el);
        el.textContent = '';
        if (panel) {
          panel.hidden = true;
          panel.classList.toggle('hidden', true);
        }
      }, ['warning', 'danger'].includes(tone) ? 8000 : 5000);
      noticeTimers.set(el, timer);
    }
  }
}

function focusElementWithoutScroll(element) {
  if (!element || typeof element.focus !== 'function' || element.disabled) return false;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
  return document.activeElement === element;
}

function afterConversationRender(callback, frameCount = 2) {
  let remaining = Math.max(1, Math.min(12, Number(frameCount || 2)));
  const restore = () => {
    callback();
    remaining -= 1;
    if (remaining > 0) window.requestAnimationFrame(restore);
  };
  window.requestAnimationFrame(restore);
}

function scrollScrollableToBottom(el, options = {}) {
  if (!el) return;
  const smooth = Boolean(options.smooth);
  try {
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto'
    });
  } catch {
    el.scrollTop = el.scrollHeight;
  }
}

function scrollMaxTop(el) {
  if (!el) return 0;
  return Math.max(0, Number(el.scrollHeight || 0) - Number(el.clientHeight || 0));
}

function elementHasVerticalScroll(el) {
  return scrollMaxTop(el) > 1;
}

function elementAllowsVerticalScroll(el) {
  if (!el || typeof window.getComputedStyle !== 'function') return false;
  const style = window.getComputedStyle(el);
  return /(auto|scroll|overlay)/.test(String(style.overflowY || ''));
}

function scrollDistanceFromBottom(el) {
  if (!el) return 0;
  return Math.max(0, Number(el.scrollHeight || 0) - Number(el.scrollTop || 0) - Number(el.clientHeight || 0));
}

function shouldKeepScrollAtBottom(el, threshold = 8) {
  if (!el) return false;
  return scrollDistanceFromBottom(el) <= Math.max(0, Number(threshold || 0));
}

function restoreScrollablePosition(el, scrollTop) {
  if (!el) return;
  const maxTop = scrollMaxTop(el);
  el.scrollTop = Math.max(0, Math.min(Number(scrollTop || 0), maxTop));
}

module.exports = {
  setInfo,
  setValue,
  setChecked,
  setNotice,
  focusElementWithoutScroll,
  afterConversationRender,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  scrollDistanceFromBottom,
  shouldKeepScrollAtBottom,
  restoreScrollablePosition
};
