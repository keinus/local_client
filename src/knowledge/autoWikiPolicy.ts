const {LIMITS, fail} = require('./contracts');
const {sliceBlocks} = require('./documentIr');
const AUTO_WIKI_TARGET_TOKENS = 2400;

function automaticWikiSizing(body, maxChars = 40000) {
  const estimatedTokens = Math.ceil(Buffer.byteLength(body) / 3);
  return {estimatedTokens, targetTokens: AUTO_WIKI_TARGET_TOKENS,
    split: estimatedTokens > AUTO_WIKI_TARGET_TOKENS || body.length > maxChars};
}

function automaticWikiSections(body, ir, sections, maxChars = 40000, title = '') {
  if (!automaticWikiSizing(body, maxChars).split) {
    return [{first:0, last:ir.blocks.length - 1, title:title || sections[0].title,
      summary:[...new Set(sections.map((section) => section.summary).filter(Boolean))].join(' ').slice(0,600),
      tags:[...new Set(sections.flatMap((section) => section.tags))].slice(0,20)}];
  }
  const result = [];
  for (const section of sections) {
    let first = section.first, tokens = 0, part = 0;
    const emit = (last) => {
      const heading = ir.blocks[first].heading;
      result.push({...section,first,last,title:heading || section.title + (part ? ' · ' + (part + 1) : '')});
      first = last + 1; tokens = 0; part++;
    };
    for (let index = first; index <= section.last; index++) {
      const block = ir.blocks[index];
      if (block.endUtf16 - block.startUtf16 > maxChars) fail('knowledge_atomic_block_too_large');
      if (index > first && (tokens + block.estimatedTokens > AUTO_WIKI_TARGET_TOKENS ||
          sliceBlocks(body,ir,first,index).length > maxChars)) emit(index - 1);
      tokens += block.estimatedTokens;
    }
    emit(section.last);
  }
  if (result.length > LIMITS.pages) fail('knowledge_page_count_limit');
  return result;
}
module.exports = {AUTO_WIKI_TARGET_TOKENS, automaticWikiSizing, automaticWikiSections};
