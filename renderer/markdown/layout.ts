export function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function pickResponsiveLayout(width) {
  const safeWidth = Math.max(320, Math.round(Number(width) || 0));
  const typography = { proseSize: '14px', proseLineHeight: '1.7', blockGap: '12px' };
  const layoutName =
    safeWidth >= 1500 ? 'cinema' : safeWidth >= 1120 ? 'wide' : safeWidth >= 760 ? 'cozy' : 'compact';

  if (layoutName === 'cinema') {
    return {
      ...typography,
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 64, 1040, 1480)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.62), 420, 900)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 160, 920, 1040)}px`,
      blockPadding: '20px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'wide') {
    return {
      ...typography,
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 40, 900, 1260)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.64), 400, 800)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 120, 840, 960)}px`,
      blockPadding: '18px',
      tableMinWidth: '520px',
      mermaidWidth: '100%'
    };
  }

  if (layoutName === 'cozy') {
    return {
      ...typography,
      name: layoutName,
      assistantMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      userMaxWidth: `${clampNumber(Math.round(safeWidth * 0.68), 360, 620)}px`,
      proseMaxWidth: `${clampNumber(safeWidth - 20, 640, 900)}px`,
      blockPadding: '16px',
      tableMinWidth: '420px',
      mermaidWidth: '100%'
    };
  }

  return {
    ...typography,
    name: layoutName,
    assistantMaxWidth: `${clampNumber(safeWidth - 16, 300, 720)}px`,
    userMaxWidth: `${clampNumber(safeWidth - 20, 260, 620)}px`,
    proseMaxWidth: '100%',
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
  if (container.id === 'chatMessages') {
    layout.proseSize = '15px';
    layout.proseLineHeight = '1.6';
  }
  if (container.closest('.workspace-focus-canvas, .agentic-run-canvas')) {
    layout.assistantMaxWidth = '100%';
    layout.userMaxWidth = 'min(88%, 580px)';
    layout.proseMaxWidth = '100%';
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
