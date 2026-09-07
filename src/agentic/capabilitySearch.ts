// Deterministic, offline capability matching. No embeddings or external catalog.
const STOP_WORDS = new Set('a an and are as at be by for from in is it of on or the to use with please this that task skill skills tool tools'.split(' '));
const ALIASES: Array<[RegExp, string[]]> = [
  [/디버깅|디버그|오류|버그|\bdebug(?:ging)?\b/i, ['debugging', 'debug', 'bug']],
  [/화면|디자인|레이아웃|프론트|\b(ui|ux|frontend|layout|visual)\b/i, ['ui', 'frontend', 'design']],
  [/브라우저|스크린샷|\b(browser|playwright|screenshot)\b/i, ['browser', 'screenshot']],
  [/보안|취약점|\b(security|vulnerability|sast)\b/i, ['security', 'vulnerability']],
  [/리뷰|검토|감사|\b(review|audit)\b/i, ['review', 'audit']],
  [/테스트|검증|\b(test|testing|verification)\b/i, ['test', 'testing', 'verification']],
  [/계획|설계|\b(plan|planning)\b/i, ['plan', 'planning']],
  [/구현|개발|\b(implement|implementation|development)\b/i, ['implementation', 'development']],
  [/문서|매뉴얼|\b(document|documentation|docs)\b/i, ['documentation', 'docs']],
  [/검색|찾아|\b(search|find)\b/i, ['search']],
  [/커밋|브랜치|병합|깃|\b(git|commit|branch|merge)\b/i, ['git']],
  [/지식|룰북|\b(rag|wiki|knowledge)\b/i, ['rag', 'wiki']],
  [/피디에프|\bpdf\b/i, ['pdf']],
  [/위임|분담|\b(delegation|delegate|subagent)\b/i, ['delegation', 'subagent']]
];

function capabilityTokens(value, expand = true) {
  const text = String(value || '').normalize('NFKC')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  const words = (text.match(/[\p{L}\p{N}]+/gu) || [])
    .filter((word) => !STOP_WORDS.has(word) && word.length > 1);
  if (expand) for (const [pattern, aliases] of ALIASES) if (pattern.test(text)) words.push(...aliases);
  return [...new Set(words)].slice(0, 100);
}

function capabilityDomain(value) {
  const text = String(value || '');
  if (/보안|취약점|\b(security|vulnerability|sast|misra)\b/i.test(text)) return 'security';
  if (/브라우저|화면|디자인|스크린샷|\b(browser|playwright|screenshot|frontend|ui|ux|layout|visual)\b/i.test(text)) return 'browser';
  return '';
}

module.exports = { capabilityTokens, capabilityDomain };
