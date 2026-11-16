const { normalizeRagSettings } = require('../ragOptions');
const { buildSearchFingerprint, compactWhitespace, findBestMatchOffsets, normalizeUnicodeText } = require('../textNormalization');

const englishContinuations = new Set([
  'continue', 'continue on', 'continue working', 'continue where you left off', 'continue from where you left off',
  'resume', 'go on', 'go ahead', 'keep going', 'carry on', 'pick up where you left off',
  'proceed', 'try again', 'start again', 'retry', 'again', 'one more time'
]);

function isContinuationOnly(query) {
  const text = normalizeUnicodeText(query, { lowercase: true, collapseWhitespace: true })
    .replace(/[.,!?…]+$/u, '').trim();
  const english = text.replace(/^(?:ok(?:ay)?,? )?(?:please )?/u, '').replace(/,? please$/u, '');
  if (englishContinuations.has(english) || /^(?:continue|resume) (?:the )?(?:(?:previous|current|remaining) )?(?:task|work)$/u.test(english)) {
    return true;
  }
  // Match the whole request so "다시 Wiki에서 …" still searches.
  const korean = text.replace(/\s+/gu, '')
    .replace(/^(?:그럼|그러면|네|좋아요|좋아),?/u, '')
    .replace(/^(?:(?:이|하던|이전|기존|중단된|남은)(?:작업|일|것|거)|작업)(?:을|를|부터)?/u, '')
    .replace(/(?:해주세요|해주십시오|해줘요|해줘|해봐요|해봐|하세요|해요|합시다|하자|부탁드려요|부탁해요|부탁해|바랍니다|주세요|줘요|줘|해|요)$/u, '');
  if (/^(?:이어가(?:기|자)?|계속하기|계속해서|진행(?:하기)?|재개|재시도|재실행)$/u.test(korean)) return true;
  return /^(?:계속|이어서|이어|다시(?:한번(?:더)?)?|마저|그대로|한번더){1,3}(?:진행|실행|시작|시도|작업|재개|재시도|이어가(?:자)?)?$/u.test(korean);
}

function clipReference(text, { start, end }, maxChars) {
  if (text.length <= maxChars) return text;
  const bodyChars = Math.max(1, maxChars - 2);
  const center = Math.floor((start + end) / 2);
  const from = Math.min(text.length - bodyChars, Math.max(0, center - Math.floor(bodyChars / 2)));
  const to = from + bodyChars;
  const excerpt = text.slice(from, to).replace(/[\uD800-\uDFFF]/gu, '').trim();
  if (!excerpt || maxChars < 3) return excerpt;
  return (from > 0 ? '…' : '') + excerpt + (to < text.length ? '…' : '');
}

function fitReference(row, source, queryFingerprint, docCharsLeft, jsonCharsLeft) {
  const envelopeChars = JSON.stringify(row).length;
  const jsonTextBudget = jsonCharsLeft - envelopeChars;
  let maxChars = Math.min(docCharsLeft, jsonTextBudget);
  let compactSource;
  let matchOffsets;
  while (maxChars > 0) {
    let content = source;
    if (content.length > maxChars) {
      compactSource ??= compactWhitespace(source);
      matchOffsets ??= findBestMatchOffsets(compactSource, queryFingerprint);
      content = clipReference(compactSource, matchOffsets, maxChars);
    }
    if (!content) return null;
    const json = JSON.stringify({ ...row, content });
    if (json.length <= jsonCharsLeft) return { json, content };
    // Quotes and backslashes consumed extra space after JSON serialization.
    const serializedTextChars = json.length - envelopeChars;
    maxChars = Math.min(maxChars - 1, Math.floor(maxChars * jsonTextBudget / serializedTextChars));
  }
  return null;
}

function packCodexRagReferences(hits, query, ragConfig) {
  if (!hits.length) return '';
  const { contextMaxCharsTotal, contextDocsMaxChars } = normalizeRagSettings(ragConfig);
  const prefix = '{"reference_data":[';
  const suffix = ']}';
  const references: string[] = [];
  const seen = new Set<string>();
  const fingerprint = buildSearchFingerprint(query);
  let jsonCharsLeft = contextMaxCharsTotal - prefix.length - suffix.length;
  let docCharsLeft = contextDocsMaxChars;
  for (const hit of hits) {
    if (jsonCharsLeft <= 0 || docCharsLeft <= 0) break;
    if (!hit) continue;
    const matched = (Array.isArray(hit.matched_chunks) ? hit.matched_chunks : [])
      .filter(chunk => String(chunk?.text || chunk?.chunk_text || '').trim());
    // Wiki retrieval_text is assembled from these same chunks.
    const excerpts = matched.length ? matched : [{ text: hit.retrieval_text || hit.text || hit.excerpt }];
    const row = { source_uri: String(hit.source_uri || ''), title: String(hit.title || ''), content_scope: 'retrieved_excerpt', content: '' };
    for (const excerpt of excerpts) {
      const text = String(excerpt.text || excerpt.chunk_text || '').replace(/\r\n?/g, '\n').trim();
      if (!text || seen.has(text)) continue;
      const heading = String(excerpt.heading || '').trim();
      const source = heading ? `## ${heading}\n\n${text}` : text;
      const separator = references.length ? 1 : 0;
      const fit = fitReference(row, source, fingerprint, docCharsLeft, jsonCharsLeft - separator);
      if (!fit || seen.has(fit.content)) continue;
      seen.add(text);
      seen.add(fit.content);
      references.push(fit.json);
      jsonCharsLeft -= fit.json.length + separator;
      docCharsLeft -= fit.content.length;
    }
  }
  return references.length ? prefix + references.join(',') + suffix : '';
}

module.exports = { isContinuationOnly, packCodexRagReferences };
