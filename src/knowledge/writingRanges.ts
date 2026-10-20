const {fail}=require('./contracts');
const {quoteEvidence}=require('./quoteEvidence');

// The model chooses semantic boundaries. Code proves only that these boundaries
// exist, are ordered, and partition the supplied source without gaps or overlap.
function resolveWritingRanges(units,source) {
  const starts=[0];
  for (let i=1;i<units.length;i++) {
    const evidence=quoteEvidence(units[i].startQuote,[{text:source}]);
    if (!['exact','normalized'].includes(evidence.status)) fail('knowledge_invalid_composition_plan','Each unit after the first needs startQuote: a unique exact source phrase at the start of its range.');
    const start=evidence.matches[0].startUtf16;
    if (start<=starts.at(-1) || start>=source.length) fail('knowledge_invalid_composition_plan','startQuote boundaries must follow source reading order without overlap.');
    starts.push(start);
  }
  return units.map((unit,i)=>({...unit,startUtf16:starts[i],endUtf16:starts[i+1] ?? source.length}));
}
module.exports={resolveWritingRanges};
