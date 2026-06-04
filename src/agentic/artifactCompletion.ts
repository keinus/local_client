const path = require('node:path');
const { pathKey } = require('./toolResultClassification');

const ARTIFACT_PATH_RE = /((?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_.-]+\.(?:md|markdown|html|htm|txt|json|csv|tsv|js|jsx|ts|tsx|css|scss|py|ps1|sh|yml|yaml|xml|toml|ini|log|sql))/g;
const WRITE_INTENT_RE = new RegExp('\\b(write|create|generate|save|make|build|implement|modify|edit|update)\\b|\\uC791\\uC131|\\uC0DD\\uC131|\\uB9CC\\uB4E4|\\uC800\\uC7A5|\\uAD6C\\uD604|\\uC218\\uC815|\\uACE0\\uCCD0|\\uC368', 'iu');
const APPROVAL_STATUS_RE = new RegExp('\\b(approval|approve|permission|waiting|required|pending)\\b|\\uC2B9\\uC778|\\uD5C8\\uAC00|\\uB300\\uAE30|\\uD544\\uC694', 'u');
const COMPLETION_CLAIM_RE = new RegExp('\\b(done|complete|completed|created|written|saved|finished)\\b|\\uC644\\uB8CC|\\uC791\\uC131\\uD588\\uC2B5\\uB2C8\\uB2E4|\\uC0DD\\uC131\\uD588\\uC2B5\\uB2C8\\uB2E4|\\uC800\\uC7A5\\uD588\\uC2B5\\uB2C8\\uB2E4', 'u');

function normalizeArtifactPath(value) {
  let text = String(value || '').trim();
  text = text.replace(/^["'`]+|["'`]+$/g, '');
  text = text.replace(/[),.;:]+$/g, '');
  text = text.replaceAll('\\', '/').replace(/^\.\/+/, '');
  if (!text || text.includes('://')) return '';
  if (path.isAbsolute(text)) return '';
  const segments = text.split('/').filter(Boolean);
  if (!segments.length || segments.includes('..')) return '';
  return segments.join('/');
}

function extractRequestedArtifactPathsFromText(text) {
  const value = String(text || '');
  if (!WRITE_INTENT_RE.test(value)) return [];
  const out = [];
  const seen = new Set();
  for (const match of value.matchAll(ARTIFACT_PATH_RE)) {
    const normalized = normalizeArtifactPath(match[1]);
    const key = pathKey(normalized);
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function extractRequestedArtifactPathsFromMessages(messages) {
  const out = [];
  const seen = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (String(message?.role || '') !== 'user') continue;
    const content = String(message?.content || '');
    if (content.includes('Tool result JSON')) continue;
    for (const target of extractRequestedArtifactPathsFromText(content)) {
      const key = pathKey(target);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path: target, key });
    }
  }
  return out;
}

function isApprovalStatusFinal(text) {
  const value = String(text || '');
  return APPROVAL_STATUS_RE.test(value) && !COMPLETION_CLAIM_RE.test(value);
}

function artifactRecoveryInstruction(pendingTargets) {
  const targets = (Array.isArray(pendingTargets) ? pendingTargets : [])
    .map((target) => String(target?.path || '').trim())
    .filter(Boolean);
  const list = targets.length ? targets.join(', ') : 'the requested file artifact';
  return [
    `The user explicitly requested file artifact(s): ${list}.`,
    'Do not finalize yet.',
    'Use write_file or patch to create or update the missing artifact(s), then rely on read_file verification before the final answer.',
    'If a write tool returned approval_required, say that approval is required instead of claiming the file was created.'
  ].join(' ');
}

module.exports = {
  extractRequestedArtifactPathsFromMessages,
  extractRequestedArtifactPathsFromText,
  isApprovalStatusFinal,
  artifactRecoveryInstruction
};
