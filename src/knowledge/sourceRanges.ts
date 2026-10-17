const {fail} = require('./contracts');
const {sliceBlocks} = require('./documentIr');

function sourceRanges(item) {
  return item.sourceRanges || [{first:item.first,last:item.last}];
}
function ordinalRanges(ordinals) {
  const ranges=[];
  for (const ordinal of [...new Set<number>(ordinals)].sort((a,b)=>a-b)) {
    const last=ranges.at(-1);
    if (last && ordinal===last.last+1) last.last=ordinal;
    else ranges.push({first:ordinal,last:ordinal});
  }
  return ranges;
}
function sourceText(body, ir, item) {
  if (item.sourceSpans?.length) return item.sourceSpans.filter((s) => s.role==='primary').sort((a,b) => a.startUtf16-b.startUtf16).map((s) => body.slice(s.startUtf16,s.endUtf16)).join('');
  return sourceRanges(item).map((range) => sliceBlocks(body,ir,range.first,range.last)).join('\n\n');
}
function validateSourceRanges(ranges, ir) {
  if (!Array.isArray(ranges) || !ranges.length || ranges.length > ir.blocks.length) fail('knowledge_invalid_source_ranges');
  let previous = -1;
  for (const range of ranges) {
    if (!Number.isInteger(range.first) || !Number.isInteger(range.last) || range.first <= previous ||
        range.last < range.first || !ir.blocks[range.first] || !ir.blocks[range.last]) fail('knowledge_invalid_source_ranges');
    previous = range.last;
  }
  return ranges;
}
module.exports = {sourceRanges,sourceText,validateSourceRanges,ordinalRanges};
