// The existing BM25 index uses a simple tokenizer, so Korean particles and
// question endings are separate spellings, not equivalent search terms.
// Expand conversational queries at read time without loading another model or
// rebuilding the index. Keep the surface spelling alongside each alternative.
const QUESTION_WORD = /^(?:어떻게|어떤|무엇(?:인가요|인지|을|이)?|뭐(?:야|예요|죠)?|왜|어디(?:서|에)?|언제|얼마나|알려(?:줘|주세요|줄래|줄래요|주실래요)|설명해(?:줘|주세요)|가르쳐(?:줘|주세요))$/;
const QUESTION_ENDING = /(?:하나요|할까요|하는지|하려면|해야|해주세요|해줘|되나요|될까요|인가요|인지)$/;
const QUESTION_FILLER = /^(?:좀|요|대해|대한|관해|관한|대해서|관해서|에|을|를)$/;
const VERB_ENDING = /(?:해주세요|해줘|하나요|할까요|하는지|하려면|하는|하기|해야|하면|되나요|될까요|되는|인가요|인지)$/;
const PARTICLE = /(?:으로부터|에서부터|에게서|에서는|으로는|이라고|이라는|으로|에서|에게|까지|부터|처럼|보다|에는|에도|은|는|이|가|을|를|의|에|도|만|과|와)$/;
const QUOTED_TERM = /[`"'“”‘’]/;
const STRUCTURED_TERM = /[\p{L}\p{N}][._:/\\-]+[\p{L}\p{N}]|[\p{L}](?:\+\+|#)(?=[\p{N}\s,!?]|$)/u;

function hasLiteralWikiSearchTerm(query: string) {
  const normalized = query.normalize('NFKC');
  return QUOTED_TERM.test(normalized) || STRUCTURED_TERM.test(normalized);
}

function prepareWikiLexicalQuery(value) {
  const original = String(value || '').slice(0, 4000).normalize('NFKC').toLowerCase().trim();
  // Quoted phrases and code remain literal. ANN always receives the original
  // question separately, preserving its meaning and negation.
  if (!/[가-힣]/.test(original) || QUOTED_TERM.test(original)) {
    return { text: original, expanded: false, termGroups: [] };
  }
  const tokens = original.split(/[\s,!?()[\]{};]+/).filter(Boolean);
  if (!tokens.some((token) => QUESTION_WORD.test(token) || QUESTION_ENDING.test(token))) {
    return { text: original, expanded: false, termGroups: [] };
  }
  const termGroups = [];
  for (const token of tokens) {
    if (QUESTION_WORD.test(token) || QUESTION_FILLER.test(token)) continue;
    // Remove one ending only: e.g. 어린이에 -> 어린이, never 어린.
    const stem = token.replace(VERB_ENDING.test(token) ? VERB_ENDING : PARTICLE, '');
    const alternatives = [token];
    if (stem !== token && [...stem].length >= 2 && /[a-z0-9가-힣]/.test(stem)) alternatives.push(stem);
    termGroups.push(alternatives);
  }
  // A question with no subject must not become an empty/match-all query.
  if (!termGroups.length) return { text: original, expanded: false, termGroups: [] };
  const text = [...new Set(termGroups.flat())].join(' ');
  return { text, expanded: text !== original, termGroups };
}

module.exports = { hasLiteralWikiSearchTerm, prepareWikiLexicalQuery };
