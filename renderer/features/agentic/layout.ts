const AGENTIC_HISTORY_DOCK_MIN = 761;
const AGENTIC_REVIEW_DOCK_MIN = 1300;
const AGENTIC_HISTORY_DOCK_QUERY = `(min-width: ${AGENTIC_HISTORY_DOCK_MIN}px)`;
const AGENTIC_REVIEW_DOCK_QUERY = `(min-width: ${AGENTIC_REVIEW_DOCK_MIN}px)`;

function agenticHistoryDocked() {
  return window.innerWidth >= AGENTIC_HISTORY_DOCK_MIN;
}

function agenticReviewDocked() {
  return window.innerWidth >= AGENTIC_REVIEW_DOCK_MIN;
}

module.exports = { AGENTIC_HISTORY_DOCK_QUERY, AGENTIC_REVIEW_DOCK_QUERY, agenticHistoryDocked, agenticReviewDocked };
