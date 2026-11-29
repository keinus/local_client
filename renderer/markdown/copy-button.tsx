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
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, normalized.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}

export function CopyButton({ text, label = 'Copy', doneLabel = 'Copied', className = '' }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [text]);

  async function handleClick() {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button
      type="button"
      className={['markdown-copy-btn', className].filter(Boolean).join(' ')}
      onClick={handleClick}
      aria-label={label}
    >
      {copied ? doneLabel : label}
    </button>
  );
}
