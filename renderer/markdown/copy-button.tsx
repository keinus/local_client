import { useEffect, useState } from 'react';

async function copyText(text) {
  const normalized = String(text == null ? '' : text);
  if (!normalized) return false;

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(normalized);
      return true;
    } catch {
      // Fall back to selection-based copy below.
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = normalized;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  const origin = document.activeElement;
  (origin?.closest('dialog[open]') || document.body).appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, normalized.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  textarea.remove();
  origin?.focus?.({ preventScroll: true });
  return copied;
}

export function CopyButton({ text, label = '코드 복사', doneLabel = '복사됨', className = '' }) {
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    setFeedback('');
  }, [text]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 1600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function handleClick() {
    const ok = await copyText(text);
    setFeedback(ok ? doneLabel : '복사 실패');
  }

  return (
    <button
      type="button"
      className={['markdown-copy-btn', className].filter(Boolean).join(' ')}
      onClick={handleClick}
      aria-live="polite"
      aria-label={feedback ? `${label} · ${feedback}` : label}
    >
      {feedback || label}
    </button>
  );
}
