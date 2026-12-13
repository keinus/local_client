const { hasLiteralWikiSearchTerm } = require('./wikiSearchQuery');

// Only reorder evidence already selected by the hybrid ranker. Keep graph
// expansion, literal identifiers and archived-version comparisons intact.
function rerankWikiEvidence(query, hits) {
  const text = String(query).normalize('NFKC').toLowerCase();
  const first = hits.slice(0, 5);
  if (first.length < 2 || !/[가-힣]{2}/.test(text) || hasLiteralWikiSearchTerm(text)) return hits;
  if (first.some(h => h.search_tier === 'graph_expand'
    || /폐기|지원\s*종료|구버전|\b(archived|deprecated|obsolete|retired|superseded|rejected|withdrawn)\b/i.test(h.title))) return hits;
  const grams = new Set<string>();
  for (const word of text.match(/[가-힣]{2,}/g) || []) {
    for (let i = 1; i < word.length; ++i) grams.add(word.slice(i - 1, i + 1));
  }
  const date = /언제|몇\s*년|어느\s*해|몇\s*월|몇\s*일/.test(text);
  const count = /몇\s*[명개회번마건종배층곳대권]|얼마|몇\s*퍼센트/.test(text);
  const ordered = first.map((hit, position) => {
    const passage = String(hit.matched_chunks?.[0]?.text || '').normalize('NFKC');
    let matches = 0;
    for (const pair of grams) if (passage.includes(pair)) matches++;
    const clue = date ? /\d+\s*(년|월|일|세기)/.test(passage) : count && /\d/.test(passage);
    return { hit, score: matches / grams.size + (clue ? 0.25 : 0) - 0.12 * position };
  }).sort((a, b) => b.score - a.score);
  return ordered.map(({ hit }, index) => ({
    ...hit,
    search_order: index + 1,
    search_score: 1 / (index + 1),
    search_score_kind: 'retrieval_order'
  })).concat(hits.slice(5));
}

module.exports = { rerankWikiEvidence };
