const path = require('node:path');
const { pathKey } = require('./toolResultClassification');

const ARTIFACT_PATH_RE = /((?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_.-]+\.(?:md|markdown|html|htm|txt|json|csv|tsv|js|jsx|ts|tsx|css|scss|py|ps1|sh|yml|yaml|xml|toml|ini|log|sql))/g;
const WRITE_INTENT_RE = new RegExp('\\b(write|create|generate|save|make|build|implement|modify|edit|update|add|append)\\b|\\uC791\\uC131|\\uC0DD\\uC131|\\uB9CC\\uB4E4|\\uC800\\uC7A5|\\uAD6C\\uD604|\\uC218\\uC815|\\uACE0\\uCCD0|\\uC368|\\uC5C5\\uB370\\uC774\\uD2B8|\\uCD94\\uAC00', 'iu');
const PASSIVE_OR_REVIEW_RE = new RegExp('\\b(read|review|check|inspect|analy[sz]e|compare|summari[sz]e|audit|verify|explain|describe|plan)\\b|how\\s+to|\\uC77D|\\uAC80\\uD1A0|\\uBD84\\uC11D|\\uD655\\uC778|\\uB300\\uC870|\\uBE44\\uAD50|\\uC694\\uC57D|\\uAC10\\uC0AC|\\uC124\\uBA85|\\uACC4\\uD68D', 'iu');
const PASSIVE_WRITE_RE = new RegExp('\\b(written|already\\s+written)\\b|\\uC791\\uC131\\uB418|\\uC791\\uC131\\uB410|\\uC791\\uC131\\uB41C|\\uC791\\uC131\\uB418\\uC5C8', 'iu');
const APPROVAL_STATUS_RE = new RegExp('\\b(approval|approve|permission|waiting|required|pending)\\b|\\uC2B9\\uC778|\\uD5C8\\uAC00|\\uB300\\uAE30|\\uD544\\uC694', 'iu');
const COMPLETION_CLAIM_RE = new RegExp('\\b(done|complete|completed|created|written|saved|finished)\\b|\\uC644\\uB8CC|\\uC791\\uC131\\uD588\\uC2B5\\uB2C8\\uB2E4|\\uC0DD\\uC131\\uD588\\uC2B5\\uB2C8\\uB2E4|\\uC800\\uC7A5\\uD588\\uC2B5\\uB2C8\\uB2E4', 'iu');
const NEGATED_COMPLETION_RE = new RegExp("\\b(?:not|never|hasn['’]?t|haven['’]?t|wasn['’]?t|isn['’]?t|didn['’]?t)\\b[^.\\n]{0,32}\\b(?:done|complete|completed|created|written|saved|finished)\\b|\\bnot\\s+yet\\s+(?:done|complete|completed|created|written|saved|finished)\\b|(?:\\uC644\\uB8CC|\\uC791\\uC131|\\uC0DD\\uC131|\\uC800\\uC7A5)[^.!?\\n]{0,24}(?:\\uB418\\uC9C0|\\uD558\\uC9C0|\\uBABB|\\uC54A)", 'iu');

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

function looksLikeArtifactTarget(text, match) {
  const value = String(text || '');
  const start = Math.max(0, Number(match?.index || 0));
  const raw = String(match?.[1] || '');
  const end = Math.min(value.length, start + raw.length);
  const before = value.slice(Math.max(0, start - 96), start);
  const after = value.slice(end, Math.min(value.length, end + 96));

  if (PASSIVE_WRITE_RE.test(before) || PASSIVE_WRITE_RE.test(after)) return false;

  if (/(?:^|[.!?\n]\s*|\b(?:please|then|and)\s+)(?:write|create|generate|save|make|build|implement|modify|edit|update|add|append)\s+(?:a\s+|the\s+)?(?:new\s+)?(?:file\s+)?(?:to\s+|as\s+|at\s+|in\s+)?$/i.test(before)) {
    return true;
  }
  if (/(?:\uC791\uC131|\uC0DD\uC131|\uB9CC\uB4E4|\uC800\uC7A5|\uAD6C\uD604|\uC218\uC815|\uACE0\uCCD0|\uC368|\uC5C5\uB370\uC774\uD2B8|\uCD94\uAC00)[^\r\n.!?]{0,32}$/iu.test(before)) {
    return true;
  }
  if (/^\s*(?:file|\uD30C\uC77C)?\s*(?:\uB85C|\uC73C\uB85C|\uC5D0|\uC744|\uB97C)\s*(?:\uC791\uC131|\uC0DD\uC131|\uB9CC\uB4E4|\uC800\uC7A5|\uAD6C\uD604|\uC218\uC815|\uACE0\uCCD0|\uC368|\uC5C5\uB370\uC774\uD2B8|\uCD94\uAC00)/iu.test(after)) {
    return true;
  }
  if (/^\s*(?:file\s+)?to\s+(?:write|create|generate|save|make|build|implement|modify|edit|update|add|append)\b/i.test(after)) {
    return true;
  }
  if (/^\s*(?:write|create|generate|save|make|build|implement|modify|edit|update|add|append)\s*(?:\uD574|\uD574\uC918|\uD574\uC8FC|\uD558\uB77C|\uD558\uC138\uC694|\uD574\uB77C)/iu.test(after)) {
    return true;
  }
  if (/^\s*(?:(?:and|then)\s+)(?:modify|edit|update|add\s+to|append\s+to)(?:\s+(?:it|this|that|the\s+file))?\b/i.test(after)) {
    return true;
  }
  if (!PASSIVE_OR_REVIEW_RE.test(value) && WRITE_INTENT_RE.test(value)) {
    return true;
  }
  return false;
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
    if (!looksLikeArtifactTarget(value, match)) continue;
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
    if (/tool result JSON/i.test(content)) continue;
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
  if (!APPROVAL_STATUS_RE.test(value)) return false;
  if (!COMPLETION_CLAIM_RE.test(value)) return true;
  return NEGATED_COMPLETION_RE.test(value);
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
