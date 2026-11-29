export function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function pickResponsiveLayout(width) {
  const safeWidth = Math.max(320, Math.round(Number(width) || 0));
  const layoutName =
    safeWidth >= 1500 ? 'cinema' : safeWidth >= 1120 ? 'wide' : safeWidth >= 760 ? 'cozy' : 'compact';

  if (layoutName === 'cinema') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 64, 1040, 1480)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.62), 420, 900)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 160, 920, 1040)}px`,
      proseSize: '16.8px',
      proseLineHeight: '1.82',
      blockGap: '18px',
      blockPadding: '20px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'wide') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 40, 900, 1260)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.64), 400, 800)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 120, 840, 960)}px`,
      proseSize: '16px',
      proseLineHeight: '1.76',
      blockGap: '16px',
      blockPadding: '18px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'cozy') {
    return {
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.68), 360, 620)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      proseSize: '15px',
      proseLineHeight: '1.72',
      blockGap: '14px',
      blockPadding: '16px',
      tableMinWidth: '420px',
      mermaidWidth: '100%'
    };
  }

  return {
    name: layoutName,
    assistantMaxWidth: `${clampNumber(safeWidth - 16, 300, 720)}px`,
    userMaxWidth: `${clampNumber(safeWidth - 20, 260, 620)}px`,
    proseMaxWidth: '100%',
    proseSize: '14px',
    proseLineHeight: '1.68',
    blockGap: '12px',
    blockPadding: '14px',
    tableMinWidth: '360px',
    mermaidWidth: '100%'
  };
}

export function applyResponsiveLayout(container, width) {
  if (!container) return pickResponsiveLayout(width);
  const availableWidth = width || container.clientWidth || container.getBoundingClientRect().width || 0;
  const layout = pickResponsiveLayout(availableWidth);
  container.dataset.layout = layout.name;
  if (container.closest('.workspace-focus-canvas, .agentic-run-canvas')) {
    layout.assistantMaxWidth = '100%';
    layout.userMaxWidth = 'min(88%, 580px)';
    layout.proseMaxWidth = '100%';
    layout.proseSize = '15px';
    layout.proseLineHeight = '1.75';
    layout.blockGap = '15px';
  }
  container.style.setProperty('--assistant-message-max-width', layout.assistantMaxWidth);
  container.style.setProperty('--user-message-max-width', layout.userMaxWidth);
  container.style.setProperty('--markdown-content-max-width', layout.assistantMaxWidth);
  container.style.setProperty('--markdown-prose-max-width', layout.proseMaxWidth);
  container.style.setProperty('--chat-prose-size', layout.proseSize);
  container.style.setProperty('--chat-prose-line-height', layout.proseLineHeight);
  container.style.setProperty('--chat-block-gap', layout.blockGap);
  container.style.setProperty('--chat-block-padding', layout.blockPadding);
  container.style.setProperty('--markdown-table-min-width', layout.tableMinWidth);
  container.style.setProperty('--chat-mermaid-width', layout.mermaidWidth);
  return layout;
}
