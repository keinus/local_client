const {hash, fail, managedImages} = require('./contracts');
const {ordinalRanges} = require('./sourceRanges');

const ELEMENT_VERSION = 1;
const KINDS = ['title','heading','paragraph','quote','footnote','annotation','table','figure','caption','formula','code','list','reference','page','header','footer','unknown'];
const PROTECTED = new Set(['quote','table','formula','code','figure']);

function splitOffsets(text, start, end, maxBytes) {
  const result = [];
  while (start < end) {
    let cursor = start, size = 0, boundary = start, lineBoundary=start;
    while (cursor < end) {
      const char = String.fromCodePoint(text.codePointAt(cursor));
      if (size + Buffer.byteLength(char) > maxBytes) break;
      size += Buffer.byteLength(char); cursor += char.length;
      if (char === '\n' || /[。！？.!?]/.test(char)) boundary = cursor;
      if (char==='\n') lineBoundary=cursor;
    }
    if (cursor === start) fail('knowledge_element_budget');
    const next = cursor === end ? end : lineBoundary>start ? lineBoundary : boundary > start + (cursor-start)/2 ? boundary : cursor;
    result.push({startUtf16:start,endUtf16:next}); start = next;
  }
  return result;
}

// Lossless spans over the canonical snapshot. Semantic labels never replace
// the source bytes. This index is separate from legacy block ordinals.
function documentElements(body, ir, extraction: any = {}, maxBytes = 1600) {
  const lines = [...body.matchAll(/[^\n]*\n|[^\n]+$/g)].map((m) => ({text:m[0],start:m.index,end:m.index+m[0].length}));
  const groups = [];
  let i = 0;
  while (i < lines.length) {
    const first = i, line = lines[i].text;
    let kind = 'paragraph', level = 0;
    const heading = line.match(/^\s{0,3}(#{1,6})\s+/);
    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)/);
    if (fence) {
      kind = 'code'; i++;
      while (i < lines.length && !new RegExp('^\\s{0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$').test(lines[i].text.trimEnd())) i++;
      if (i < lines.length) i++;
    } else if (/^\s*\$\$/.test(line)) {
      kind = 'formula'; i++;
      if (!/^\s*\$\$.+\$\$\s*$/.test(line)) {while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i].text)) i++; if (i < lines.length) i++;}
    } else {
      if (/^## PDF 페이지 \d+/.test(line)) kind = 'page';
      else if (heading) {kind = heading[1].length === 1 ? 'title' : 'heading'; level = heading[1].length;}
      else if (/^\s*!\[|^\s*<figure/.test(line)) kind = 'figure';
      else if (/^\s*\[\^comment[^\]]*\]:/.test(line)) kind = 'annotation';
      else if (/^\s*\[\^[^\]]+\]:/.test(line)) kind = 'footnote';
      else if (/^\s*> 주석/.test(line)) kind = 'annotation';
      else if (/^\s*>/.test(line)) kind = 'quote';
      else if (/^\s*\|/.test(line) || /^\s*<table\b/.test(line)) kind = 'table';
      else if (/^\s*(그림|표|도표|Figure|Fig\.|Table)\s*(?:\d|설명:)/i.test(line)) kind = 'caption';
      else if (/^\s*(?:[-*+] |\d+[.)] )/.test(line)) kind = 'list';
      else if (/^\s*\[\d+\]\s/.test(line)) kind = 'reference';
      i++;
      if (kind === 'table' && /^\s*<table\b/.test(line)) {
        let closed=/<\/table>/i.test(line);
        while (i<lines.length && !closed) {closed=/<\/table>/i.test(lines[i].text);i++;}
      } else if (!['title','heading','page','figure','caption'].includes(kind)) {
        while (i < lines.length && lines[i].text.trim() && !/^\s{0,3}(?:#{1,6}\s|`{3,}|~{3,}|!\[|\[\^[^\]]+\]:)/.test(lines[i].text)) {
          if (kind === 'quote' && !/^\s*>/.test(lines[i].text)) break;
          if (kind === 'table' && !/^\s*\|/.test(lines[i].text)) break;
          if (kind !== 'table' && /^\s*\|/.test(lines[i].text)) break;
          i++;
        }
      }
    }
    while (i < lines.length && !lines[i].text.trim()) i++;
    groups.push({kind,level,startUtf16:lines[first].start,endUtf16:lines[i-1].end,fence:fence?.[0]?.trimEnd()});
  }
  const elements = [], headingStack = [];
  const images=managedImages(body);
  const layoutRows=[...(extraction.layout || [])].sort((a,b) => a.startUtf16-b.startUtf16);
  let layoutCursor=0;
  let page = null, blockCursor = 0;
  for (const group of groups) {
    const raw = body.slice(group.startUtf16,group.endUtf16);
    const groupId = 'g_' + hash(group.startUtf16 + ':' + raw).slice(0,16);
    if (group.kind === 'page') page = Number(raw.match(/PDF 페이지 (\d+)/)?.[1]) || null;
    let spans = splitOffsets(body,group.startUtf16,group.endUtf16,maxBytes);
    const tableTags=group.kind==='table' && /^\s*<table\b/.test(raw) ? [...raw.matchAll(/<\/?(?:table|thead|tbody|tr|th|td)\b[^>]*>/gi)] : [];
    const boundaries=[group.startUtf16,...spans.map((s) => s.endUtf16).filter((end) => !images.some((image) => image.startUtf16<end && image.endUtf16>end) && !tableTags.some((tag) => group.startUtf16+tag.index<end && group.startUtf16+tag.index+tag[0].length>end))];
    spans=boundaries.slice(1).map((end,n) => ({startUtf16:boundaries[n],endUtf16:end}));
    let tagCursor=0;const tableStack=[];
    const headerCandidate=group.kind==='table' ? raw.split('\n',2).join('\n') : '';
    const tableHeader=Buffer.byteLength(headerCandidate)<=maxBytes ? headerCandidate : null;
    const advanceTable=(end) => {
      while (tableTags[tagCursor] && group.startUtf16+tableTags[tagCursor].index+tableTags[tagCursor][0].length<=end) {
        const tag=tableTags[tagCursor++][0],name=tag.match(/^<\/?(\w+)/)[1].toLowerCase();
        if (tag.startsWith('</')) {const at=tableStack.map((t) => t.name).lastIndexOf(name);if (at>=0) tableStack.splice(at);}
        else tableStack.push({name,tag});
      }
    };
    for (let part = 0; part < spans.length; part++) {
      const span = spans[part];
      advanceTable(span.startUtf16);
      const tablePrefix=tableStack.map((t) => t.tag).join('');
      advanceTable(span.endUtf16);
      const tableSuffix=[...tableStack].reverse().map((t) => '</'+t.name+'>').join('');
      while (ir.blocks[blockCursor]?.endUtf16 <= span.startUtf16) blockCursor++;
      const blocks = [];
      for (let b=blockCursor; ir.blocks[b] && ir.blocks[b].startUtf16<span.endUtf16; b++) blocks.push(b);
      while (layoutRows[layoutCursor]?.endUtf16<=span.startUtf16) layoutCursor++;
      const layout=[];
      for (let at=layoutCursor;layoutRows[at]?.startUtf16<span.endUtf16;at++) if (layoutRows[at].endUtf16>span.startUtf16) layout.push(layoutRows[at]);
      const native=(extraction.furniture || []).find((row) => row.startUtf16<span.endUtf16 && row.endUtf16>span.startUtf16 && !body.slice(span.startUtf16,Math.max(span.startUtf16,row.startUtf16)).trim() && !body.slice(Math.min(span.endUtf16,row.endUtf16),span.endUtf16).trim());
      const element: any = {id:'e_' + hash(span.startUtf16+':'+body.slice(span.startUtf16,span.endUtf16)).slice(0,20),...span,
        ordinal:elements.length,groupId,part,parts:spans.length,kind:native?.kind || group.kind,level:group.level,
        sourceRanges:ordinalRanges(blocks),hash:hash(body.slice(span.startUtf16,span.endUtf16)),page,
        parentId:headingStack.at(-1)?.id || null,relations:[],protected:PROTECTED.has(group.kind),
        ...(group.fence ? {fence:group.fence} : {}),...(tableTags.length && spans.length>1 ? {tablePrefix,tableSuffix} : {}),
        ...(native ? {furniture:{repeated:!!native.repeated,occurrences:native.occurrences || 1,sourcePart:native.sourcePart}} : {}),
        ...(layout.length ? {layout:layout.map(({page,bbox,fontSize,printedPageLabel}) => ({page,bbox,fontSize,printedPageLabel})),confidence:'layout'} : {confidence:'syntax'})};
      if (group.kind === 'table' && spans.length>1) {
        element.tableHeader = tableHeader;
        element.partialRow=(span.startUtf16>group.startUtf16 && body[span.startUtf16-1]!=='\n') || (span.endUtf16<group.endUtf16 && body[span.endUtf16-1]!=='\n');
      }
      if (['heading','title'].includes(group.kind) && part === 0) {
        while (headingStack.length && headingStack.at(-1).level >= group.level) headingStack.pop();
        element.parentId = headingStack.at(-1)?.id || null; headingStack.push(element);
      }
      if (part) element.relations.push({type:'continues',targetId:elements.at(-1).id});
      element.sourceKind=element.kind;element.sourceParentId=element.parentId;
      elements.push(element);
    }
  }
  const footnotes = new Map();
  for (const element of elements) {
    const text = body.slice(element.startUtf16,element.endUtf16);
    const note = text.match(/^\s*\[\^([^\]]+)\]:/);
    if (note) footnotes.set(note[1],element.id);
    if (element.kind === 'caption') {
      const prev = elements[element.ordinal-1];
      const next = elements[element.ordinal+1];
      const target = [prev,next].find((e) => e && ['figure','table'].includes(e.kind));
      if (target) {element.relations.push({type:'captionOf',targetId:target.id});target.relations.push({type:'caption',targetId:element.id});}
    }
  }
  for (const element of elements) {
    for (const match of body.slice(element.startUtf16,element.endUtf16).matchAll(/\[\^([^\]]+)\](?!:)/g)) {
      if (footnotes.has(match[1])) element.relations.push({type:'footnote',targetId:footnotes.get(match[1])});
    }
  }
  if (elements.map((e) => body.slice(e.startUtf16,e.endUtf16)).join('') !== body) fail('knowledge_element_partition');
  return {version:ELEMENT_VERSION,canonicalHash:hash(body),elements};
}

function renderElement(body, element) {
  const text = body.slice(element.startUtf16,element.endUtf16);
  if (element.parts === 1) return text;
  if (element.kind === 'code') {
    return (element.part ? (element.fence || '```') + '\n' : '') + text + (element.part < element.parts-1 ? '\n' + (element.fence?.match(/^(`{3,}|~{3,})/)?.[1] || '```') + '\n' : '');
  }
  if (element.kind === 'formula') return (element.part ? '$$\n' : '') + text + (element.part < element.parts-1 ? '\n$$\n' : '');
  if (element.kind === 'quote' && element.part && !/^\s*>/.test(text)) return '> ' + text;
  if (element.kind === 'table' && element.partialRow && element.tablePrefix==null) {
    // A cell can itself exceed the window. Keep the exact fragment visible,
    // labelled as a continuation, instead of presenting a malformed data row.
    const fence='`'.repeat(Math.max(3,...[...text.matchAll(/`+/g)].map((m) => m[0].length+1)));
    return '표 원문 연속 구간 '+(element.part+1)+'/'+element.parts+'\n\n'+fence+'text\n'+text+'\n'+fence+'\n';
  }
  if (element.kind === 'table' && element.part && element.tableHeader?.startsWith('|')) return element.tableHeader + '\n' + text;
  if (element.kind === 'table' && element.tablePrefix!=null) return element.tablePrefix+text+element.tableSuffix;
  return text;
}

function elementSpans(elements, ids, role = 'primary') {
  const selected = new Set(ids);
  return elements.filter((e) => selected.has(e.id)).map((e) => ({elementId:e.id,startUtf16:e.startUtf16,endUtf16:e.endUtf16,role,hash:e.hash}));
}

module.exports = {ELEMENT_VERSION,KINDS,PROTECTED,documentElements,splitOffsets,renderElement,elementSpans};
