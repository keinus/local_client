const AGENTIC_HISTORY_DOCK_QUERY = '(min-width: 761px) and (orientation: landscape)';
const AGENTIC_REVIEW_DOCK_QUERY = '(min-width: 1300px) and (orientation: landscape)';

function agenticLayoutMode() {
  const { innerWidth: width, innerHeight: height } = window;
  if (height >= width) {
    if (width >= 1200) return 'portrait-wide';
    return width >= 720 ? 'portrait' : 'compact';
  }
  if (width >= 3000) return 'ultrawide';
  if (width >= 2200) return 'wide';
  return width >= 1300 ? 'desktop' : 'compact';
}

function agenticHistoryDocked() {
  return window.innerWidth >= 761 && window.innerWidth > window.innerHeight;
}

function agenticReviewDocked() {
  return window.innerWidth >= 1300 && window.innerWidth > window.innerHeight;
}

function agenticDiffPlacement(mode) {
  if (mode === 'ultrawide') return 'dock';
  return agenticHistoryDocked() ? 'inline' : 'center';
}

module.exports = { AGENTIC_HISTORY_DOCK_QUERY, AGENTIC_REVIEW_DOCK_QUERY, agenticLayoutMode, agenticHistoryDocked, agenticReviewDocked, agenticDiffPlacement };
