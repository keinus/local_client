// Only whitespace is interchangeable. Symbols, case, numbers, punctuation and
// word order must remain identical. These checks establish location, not truth.
function folded(value) {
  let text='';
  const starts=[],ends=[];
  for (const match of value.matchAll(/\s+|[^\s]/gu)) {
    const whitespace=/^\s/u.test(match[0]),start=match.index,end=start+match[0].length;
    text+=whitespace ? ' ' : match[0];
    for (let i=0;i<(whitespace ? 1 : match[0].length);i++) {starts.push(start);ends.push(end);}
  }
  return {text,starts,ends};
}
function quoteEvidence(requested,segments) {
  if (typeof requested!=='string' || !requested.trim()) return {status:'not_provided',requested:'',matches:[]};
  if (requested.length>3000) return {status:'not_found',requested:requested.slice(0,3000),matches:[]};
  function locate(normalized) {
    const needle=normalized ? folded(requested).text.trim() : requested, matches=[];
    for (const segment of segments) {
      const mapped=normalized ? folded(segment.text) : null,haystack=mapped?.text ?? segment.text;
      let at=haystack.indexOf(needle);
      while (at>=0) {
        const start=normalized ? mapped.starts[at] : at,end=normalized ? mapped.ends[at+needle.length-1] : at+needle.length;
        matches.push({...segment.location,startUtf16:(segment.offset || 0)+start,endUtf16:(segment.offset || 0)+end,text:segment.text.slice(start,end)});
        if (matches.length===20) return matches;
        at=haystack.indexOf(needle,at+1);
      }
    }
    return matches;
  }
  let matches=locate(false),method='exact';
  if (!matches.length) {matches=locate(true);method='normalized';}
  return {status:matches.length>1 ? 'ambiguous' : matches.length===1 ? method : 'not_found',requested,matches};
}
function verifiedQuote(evidence) {
  return ['exact','normalized'].includes(evidence.status) ? evidence.matches[0].text : '';
}
module.exports={quoteEvidence,verifiedQuote};
