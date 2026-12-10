import React, { createElement, useEffect, useRef, useState } from 'react';
import icons from './lucide.json'; // Subset covered by renderer/assets/icons/lucide/LICENSE.

export function Icon({ name, size = '1.22em', className = '' }: { name: string, size?: string | number, className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={'icon ' + className}>
    {icons[name].map(([element, attrs], i) => createElement(element, { ...attrs, key: i }))}
  </svg>;
}

export function Btn({ icon, label, children, className = '', ...props }: any) {
  return <button type="button" className={(!children ? 'square ' : '') + className} title={label} aria-label={label} {...props}>
    {icon && <Icon name={icon} />}{children}
  </button>;
}

export function Search({ value, set, label }) {
  return <div className="search">
    <Icon name="Search" />
    <input aria-label={label} type="text" placeholder={label} spellCheck="false" value={value} onChange={e => set(e.target.value)} />
    {value && <Btn icon="X" label={label + ' 지우기'} onClick={() => set('')} />}
  </div>;
}

export function Menu({ trigger, label, children, side = 'right', className = '', disabled = false }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Events crossing the shadow boundary retarget to the host element.
    const close = event => {
      if (!event.composedPath().includes(ref.current)) setOpen(false);
    };
    const escape = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        ref.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('focusin', close, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('focusin', close, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  return <div className={'menu ' + className} ref={ref}>
    <button type="button" aria-label={label} title={label} aria-expanded={open} disabled={disabled}
      className="trigger" onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div className={'popup ' + side} onClick={e => {
      if ((e.target as Element).closest('button')) setOpen(false);
    }}>{children}</div>}
  </div>;
}

export function Modal({ title, children, close }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="dialog-in">
      <header><h2>{title}</h2><Btn icon="X" label="닫기" onClick={close} /></header>
      {children}
    </div>
  </dialog>;
}

export function FileType({ file }) {
  const ext = file.name.split('.').pop().toLowerCase();
  return /^[a-z0-9]{1,4}$/.test(ext)
    ? <span aria-hidden="true" className={'filetype ' + ext}>{ext.toUpperCase()}</span>
    : <Icon name="FileText" />;
}

export function Delta({ files }) {
  if (files.length === 1 && files[0].binary) return <span className="path">바이너리</span>;
  const added = files.reduce((sum, f) => sum + (f.added || 0), 0);
  const deleted = files.reduce((sum, f) => sum + (f.deleted || 0), 0);
  return <span className="delta" aria-label={added + '줄 추가, ' + deleted + '줄 삭제'}>
    <span>+{added}</span><span>−{deleted}</span>
  </span>;
}

export function Fold({ name, count, action, open = true, icon, children, force, className = '' }: any) {
  const [expanded, setExpanded] = useState(open);
  const active = force || expanded;
  return <section className={'fold ' + className}>
    <div className="foldhead">
      <button aria-expanded={!!active} onClick={() => setExpanded(!expanded)}>
        <Icon name={active ? 'ChevronDown' : 'ChevronRight'} />
        {icon && <Icon name={icon} />}
        <strong className="clip">{name}{count !== undefined && ' (' + count + ')'}</strong>
      </button>
      {action}
    </div>
    {active && children}
  </section>;
}
