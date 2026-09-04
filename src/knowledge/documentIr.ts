const { hash, LIMITS, fail, boundedText, managedImages } = require('./contracts');

function documentIr(body) {
  boundedText(body, LIMITS.textBytes, 'canonical_text');
  const lines = body.match(/[^\n]*\n|[^\n]+$/g) || [];
  const blocks = [];
  let offset = 0;
  let start = 0;
  let fence = '';
  function emit(end) {
    if (end <= start) return;
    if (blocks.length >= 50000) fail('knowledge_block_count_limit');
    const text = body.slice(start, end);
    const heading = text.match(/^\s{0,3}(#{1,6})\s+(.+)/);
    blocks.push({
      id: 'b' + blocks.length + '_' + hash(text).slice(0, 12),
      ordinal: blocks.length, startUtf16: start, endUtf16: end,
      kind: heading ? 'heading' : /^\s*(!\[|<figure)/.test(text) ? 'figure' : 'block',
      heading: heading ? heading[2].trim() : '', hash: hash(text),
      estimatedTokens: Math.max(1, Math.ceil(Buffer.byteLength(text) / 3))
    });
    start = end;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const marker = line.match(/^\s{0,3}(\x60{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = '';
    }
    if (!fence && /^\s{0,3}#{1,6}\s+/.test(line) && offset > start) emit(offset);
    offset += line.length;
    if (!fence && !line.trim() && lines[i + 1]?.trim()) {
      const next = lines[i + 1];
      const current = body.slice(start, offset);
      if (/^\s{0,3}#{1,6}[^\n]+\s*$/.test(current)) continue;
      // Keep a figure with an immediately following caption. Tables, lists, code
      // and paragraphs without blank lines remain indivisible.
      if (!(/!\[.*\]\(kb-asset:/.test(current) && /^\s*(?:그림|도표|Figure|Fig\.|표)\s*\d/i.test(next))) emit(offset);
    }
  }
  emit(body.length);
  if (!blocks.length || !body.trim()) fail('knowledge_empty_document');
  if (blocks.map((b) => body.slice(b.startUtf16, b.endUtf16)).join('') !== body) fail('knowledge_ir_partition');
  return { version: 1, canonicalHash: hash(body), blocks, images: managedImages(body) };
}
function sliceBlocks(body, ir, first, last) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || !ir.blocks[last]) fail('knowledge_invalid_boundary');
  return body.slice(ir.blocks[first].startUtf16, ir.blocks[last].endUtf16);
}
module.exports = { documentIr, sliceBlocks };
