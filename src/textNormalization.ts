const LOW_SIGNAL_TOKENS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'to', 'of', 'for', 'on', 'in', 'at', 'by',
  'from', 'and', 'or', 'with', 'without', 'about', 'into', 'over', 'under', 'where', 'what', 'when', 'why', 'how',
  'do', 'does', 'did', 'should', 'could', 'would', 'tomorrow', 'today', 'yesterday',
  '은', '는', '이', '가', '을', '를', '에', '의', '도', '와', '과', '로', '으로', '에서'
]);

function isLowSignalToken(token) {
  const normalized = normalizeUnicodeText(token, { lowercase: true, collapseWhitespace: true });
  if (!normalized) return true;
  if (LOW_SIGNAL_TOKENS.has(normalized)) return true;
  if (normalized.length === 1 && !/[0-9]/.test(normalized)) return true;
  return false;
}

function normalizeUnicodeText(text, options: any = {}) {
  const lowercase = options.lowercase !== false;
  const collapseWhitespace = options.collapseWhitespace !== false;
  let normalized = String(text || '').normalize('NFKC').replace(/\r\n?/g, '\n');
  if (collapseWhitespace) normalized = normalized.replace(/\s+/g, ' ').trim();
  if (lowercase) normalized = normalized.toLocaleLowerCase();
  return normalized;
}

function compactWhitespace(text) {
  return normalizeUnicodeText(text, { lowercase: false, collapseWhitespace: true });
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter(Boolean))];
}

function splitIdentifier(token) {
  const normalized = normalizeUnicodeText(token, { lowercase: true, collapseWhitespace: false })
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[._:/\\-]+/g, ' ');
  return normalized.split(/\s+/).filter(Boolean);
}

function tokenizeForSearch(text, options: any = {}) {
  const maxTokens = Number(options.maxTokens || 256);
  const includeIdentifierParts = options.includeIdentifierParts !== false;
  const dropStopwords = options.dropStopwords === true;
  const normalized = normalizeUnicodeText(text, { lowercase: true, collapseWhitespace: false });
  const out = [];
  const matcher = /[\p{L}\p{N}]+(?:[._:/\\-][\p{L}\p{N}]+)*/gu;
  let match = matcher.exec(normalized);
  while (match && out.length < maxTokens) {
    const token = String(match[0] || '').trim();
    if (token && (!dropStopwords || !isLowSignalToken(token))) out.push(token);
    if (includeIdentifierParts && out.length < maxTokens) {
      for (const part of splitIdentifier(token)) {
        if (part && part !== token && (!dropStopwords || !isLowSignalToken(part))) out.push(part);
        if (out.length >= maxTokens) break;
      }
    }
    match = matcher.exec(normalized);
  }
  return unique(out).slice(0, maxTokens);
}

function charNgramArray(text, size = 3, options: any = {}) {
  const maxNgrams = Number(options.maxNgrams || 256);
  const normalized = normalizeUnicodeText(text, { lowercase: true, collapseWhitespace: true });
  if (!normalized) return [];
  if (normalized.length <= size) return [normalized];
  const out = [];
  for (let i = 0; i + size <= normalized.length; i += 1) {
    out.push(normalized.slice(i, i + size));
    if (out.length >= maxNgrams) break;
  }
  return out;
}

function buildSearchFingerprint(text, options: any = {}) {
  const normalized = normalizeUnicodeText(text, { lowercase: true, collapseWhitespace: true });
  const tokens = tokenizeForSearch(normalized, options);
  const ngramSize = normalized.length >= 10 ? 3 : 2;
  const ngrams = charNgramArray(normalized, ngramSize, options);
  return {
    raw: String(text || ''),
    normalized,
    tokens,
    tokenSet: new Set(tokens),
    ngrams,
    ngramSet: new Set(ngrams)
  };
}

function countTokenMatches(source, terms) {
  const fingerprint = buildSearchFingerprint(source);
  const matched = [];
  for (const term of Array.isArray(terms) ? terms : []) {
    if (!term) continue;
    if (fingerprint.tokenSet.has(term) || fingerprint.normalized.includes(term)) {
      matched.push(term);
    }
  }
  return unique(matched);
}

function charNgramOverlapScore(source, queryFingerprint, weight = 0.08) {
  const sourceNgrams = charNgramArray(source, queryFingerprint.normalized.length >= 10 ? 3 : 2, { maxNgrams: 384 });
  if (!sourceNgrams.length || !queryFingerprint?.ngramSet?.size) return 0;
  let overlap = 0;
  for (const gram of sourceNgrams) {
    if (queryFingerprint.ngramSet.has(gram)) overlap += 1;
  }
  return overlap * weight;
}

function scoreTextQuery(source, queryFingerprint, weights: any = {}) {
  const tokenWeight = Number(weights.tokenWeight ?? 1);
  const exactWeight = Number(weights.exactWeight ?? 0);
  const ngramWeight = Number(weights.ngramWeight ?? 0.08);
  const matchedTokens = countTokenMatches(source, queryFingerprint?.tokens || []);
  const normalizedSource = normalizeUnicodeText(source, { lowercase: true, collapseWhitespace: true });
  const exact = queryFingerprint?.normalized && normalizedSource.includes(queryFingerprint.normalized) ? 1 : 0;
  return {
    score: matchedTokens.length * tokenWeight + exact * exactWeight + charNgramOverlapScore(source, queryFingerprint, ngramWeight),
    matchedTokens
  };
}

function findBestMatchOffsets(text, queryFingerprint) {
  const source = compactWhitespace(text);
  if (!source) return { start: 0, end: 0 };
  const normalizedSource = normalizeUnicodeText(source, { lowercase: true, collapseWhitespace: true });
  const normalizedQuery = String(queryFingerprint?.normalized || '');
  if (normalizedQuery) {
    const exactIndex = normalizedSource.indexOf(normalizedQuery);
    if (exactIndex >= 0) {
      return { start: exactIndex, end: exactIndex + normalizedQuery.length };
    }
  }

  const tokens = [...(queryFingerprint?.tokens || [])].sort((a, b) => b.length - a.length);
  for (const token of tokens) {
    const index = normalizedSource.indexOf(token);
    if (index >= 0) return { start: index, end: index + token.length };
  }

  if (queryFingerprint?.ngrams?.length) {
    for (const gram of queryFingerprint.ngrams) {
      const index = normalizedSource.indexOf(gram);
      if (index >= 0) return { start: index, end: index + gram.length };
    }
  }

  return { start: 0, end: Math.min(source.length, 1) };
}

function buildCenteredExcerpt(text, matchOffsets, maxChars = 240) {
  const source = compactWhitespace(text);
  const safeMax = Math.max(1, Math.floor(Number(maxChars || 0) || 240));
  if (!source) return '';
  if (source.length <= safeMax) return source;
  const start = Math.max(0, Number(matchOffsets?.start || 0));
  const end = Math.max(start + 1, Number(matchOffsets?.end || start + 1));
  const matchCenter = Math.floor((start + end) / 2);
  const half = Math.max(40, Math.floor(safeMax / 2));
  let sliceStart = Math.max(0, matchCenter - half);
  let sliceEnd = Math.min(source.length, sliceStart + safeMax);
  if (sliceEnd - sliceStart < safeMax) {
    sliceStart = Math.max(0, sliceEnd - safeMax);
  }
  let prefix = sliceStart > 0 ? '... ' : '';
  let suffix = sliceEnd < source.length ? ' ...' : '';
  let bodyMax = Math.max(1, safeMax - prefix.length - suffix.length);
  sliceEnd = Math.min(source.length, sliceStart + bodyMax);
  if (sliceEnd - sliceStart < bodyMax) {
    sliceStart = Math.max(0, sliceEnd - bodyMax);
  }
  prefix = sliceStart > 0 ? '... ' : '';
  suffix = sliceEnd < source.length ? ' ...' : '';
  bodyMax = Math.max(1, safeMax - prefix.length - suffix.length);
  const excerpt = source.slice(sliceStart, Math.min(source.length, sliceStart + bodyMax)).trim();
  const output = `${prefix}${excerpt}${suffix}`.trim();
  return output.length <= safeMax ? output : output.slice(0, safeMax).trimEnd();
}

module.exports = {
  normalizeUnicodeText,
  compactWhitespace,
  unique,
  splitIdentifier,
  tokenizeForSearch,
  charNgramArray,
  buildSearchFingerprint,
  isLowSignalToken,
  countTokenMatches,
  scoreTextQuery,
  findBestMatchOffsets,
  buildCenteredExcerpt
};
