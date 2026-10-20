const {hash,fail,checkAbort,LIMITS}=require('./contracts');
const {ordinalRanges}=require('./sourceRanges');
const {documentIr}=require('./documentIr');

const MAX_WIKI_TOKENS=20000;
const metadataHash=item=>hash(JSON.stringify([item.title,item.summary,item.tags]));
const serializedWiki=item=>JSON.stringify({title:item.title,summary:item.summary,tags:item.tags,body:item.body});
const unitBody=(unit,tags)=>'## '+unit.title+'\n\n'+(unit.summary ? unit.summary+'\n\n' : '')+
  (tags.length>20 && unit.tags.length ? unit.tags.join(', ')+'\n\n' : '')+unit.body;
function shorten(value,bytes) {
  let result='';
  for (const char of value) {if (Buffer.byteLength(result+char)>bytes) break;result+=char;}
  return result;
}
function assemble(units,document,whole) {
  const descriptors=units.map(unit=>({title:unit.title,summary:unit.summary,tags:unit.tags,bodyHash:hash(unit.body),scope:unit.writingScope || ''}));
  if (units.length===1) return {...units[0],writingUnits:descriptors};
  const first=units[0],last=units.at(-1);
  const title=whole && document.title ? document.title : shorten(first.title,280)+' / '+shorten(last.title,280);
  const tags=[...new Set(units.flatMap(unit=>unit.tags))];
  // Keep every body and summary verbatim; headings are additive. Excess tags
  // remain in the body as well as the unit metadata rather than being discarded.
  const body=units.map(unit=>unitBody(unit,tags)).join('\n\n');
  const ordinals=units.flatMap(unit=>unit.sourceRanges.flatMap(range=>Array.from({length:range.last-range.first+1},(_,i)=>range.first+i)));
  const ranges=ordinalRanges(ordinals);
  const spans=[...new Map(units.flatMap(unit=>unit.sourceSpans).map(span=>[JSON.stringify(span),span])).values()];
  return {title,summary:whole && document.summary ? document.summary : first.summary,tags:tags.slice(0,20),body,
    first:ranges[0].first,last:ranges.at(-1).last,sourceRanges:ranges,sourceSpans:spans,
    writingScope:units.map(unit=>unit.writingScope).filter(Boolean).join('\n'),writingUnits:descriptors,
    qualityReport:{version:4,bodyHash:hash(body),metadataHash:metadataHash({title,summary:whole && document.summary ? document.summary : first.summary,tags:tags.slice(0,20)}),complete:false,issues:[]}};
}
async function packWritingUnits(units,client,document={},signal?) {
  let conservative=false,wholeTokens=null;
  async function candidate(group,whole=false) {
    checkAbort(signal);
    const item=assemble(group,document,whole),serialized=serializedWiki(item);
    const measured=await client.countText(serialized);
    if (measured) {
      if(whole) wholeTokens=measured.tokens;
      if (measured.tokens>MAX_WIKI_TOKENS) return null;
      item.tokenMeasurement={...measured,version:1,bodyHash:hash(item.body),metadataHash:metadataHash(item)};
    } else {
      conservative=true;
      // Single completed responses retain their provider output-limit receipt.
      // Never use a guessed bytes/token ratio to authorize a larger merge.
      if (group.length>1 && Buffer.byteLength(serialized)>MAX_WIKI_TOKENS) return null;
    }
    return item;
  }
  const whole=await candidate(units,true);
  if (whole) return {items:[whole],conservative};
  const items=[];
  let start=0;
  while (start<units.length) {
    let best=await candidate(units.slice(start,start+1)),end=start+1;
    if (!best) fail('knowledge_composition_output_limit');
    // Adjacent complete units stay in reading order. Only a measured overflow
    // (or unavailable tokenizer's safe bound) opens another Wiki.
    while (end<units.length) {
      const next=await candidate(units.slice(start,end+1));
      if (!next) break;
      best=next;end++;
    }
    items.push(best);start=end;
  }
  // A writing boundary is not a page boundary. Repack at intact Markdown
  // blocks if keeping entire writing units demonstrably wastes a page.
  if(!conservative && wholeTokens!==null && Math.ceil(wholeTokens/MAX_WIKI_TOKENS)<items.length) {
    const repacked=await packMarkdownBlocks(units,client,document,signal);
    if(repacked && repacked.length<items.length) return {items:repacked,conservative:false};
  }
  return {items,conservative};
}
async function packMarkdownBlocks(units,client,document,signal) {
  const whole=assemble(units,document,true),body=whole.body,tags=[...new Set(units.flatMap(unit=>unit.tags))];
  if(Buffer.byteLength(body)>LIMITS.textBytes) return null;
  let cursor=0;
  const positions=units.map((unit,index)=>{
    const start=cursor;
    cursor+=(units.length===1 ? unit.body : unitBody(unit,tags)).length+(index<units.length-1 ? 2 : 0);
    return {unit,start,end:cursor};
  });
  // documentIr keeps code fences and contiguous tables together. Additionally
  // exclude cuts inside display math and HTML blocks, which can contain blanks.
  const cuts=new Set<number>(documentIr(body).blocks.map(block=>block.endUtf16));
  let offset=0,math='',htmlDepth=0,fence='';
  for(const line of body.match(/[^\n]*\n|[^\n]+$/g) || []) {
    const marker=line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if(marker) {if(!fence) fence=marker[1];else if(marker[1][0]===fence[0] && marker[1].length>=fence.length) fence='';}
    if(!fence && !marker) {
      for(const match of line.matchAll(/\$\$|\\\[|\\\]/g)) {
        if(!math && match[0]!=='\\]') math=match[0];
        else if(math==='$$' && match[0]==='$$' || math==='\\[' && match[0]==='\\]') math='';
      }
      for(const match of line.matchAll(/<(\/?)(?:table|pre|div|details|figure|ul|ol|dl|blockquote)\b[^>]*>/gi)) {
        if(!match[0].endsWith('/>')) htmlDepth=Math.max(0,htmlDepth+(match[1] ? -1 : 1));
      }
    }
    offset+=line.length;
    if(math || htmlDepth || fence) cuts.delete(offset);
  }
  const ends=[...cuts].filter(end=>end>0).sort((a,b)=>a-b);
  if(ends.at(-1)!==body.length) return null;
  const pages=[];
  let start=0;
  async function candidate(end) {
    checkAbort(signal);
    const overlaps=positions.filter(pos=>pos.start<end && pos.end>start),group=overlaps.map(pos=>pos.unit);
    const item=assemble(group,document,false);
    item.body=body.slice(start,end);
    const heading=item.body.match(/^#{1,6}\s+(.+)/m)?.[1];
    if(pages.some(page=>page.title===item.title)) item.title=shorten(item.title,350)+' / '+shorten(heading || '이어지는 내용 '+(pages.length+1),200);
    item.qualityReport={version:4,bodyHash:hash(item.body),metadataHash:metadataHash(item),complete:false,issues:[]};
    item.writingSlices=overlaps.map(pos=>({unitBodyHash:hash(pos.unit.body),assembledBodyHash:hash(body),
      assembledStartUtf16:Math.max(start,pos.start),assembledEndUtf16:Math.min(end,pos.end)}));
    const measured=await client.countText(serializedWiki(item));
    if(!measured) return {unavailable:true};
    if(measured.tokens>MAX_WIKI_TOKENS) return null;
    item.tokenMeasurement={...measured,version:1,bodyHash:hash(item.body),metadataHash:metadataHash(item)};
    return {item};
  }
  while(start<body.length) {
    const available=ends.filter(end=>end>start);
    let lo=0,hi=available.length-1,best=null,bestEnd=start;
    while(lo<=hi) {
      const mid=Math.floor((lo+hi)/2),result=await candidate(available[mid]);
      if(result?.unavailable) return null;
      if(result?.item) {best=result.item;bestEnd=available[mid];lo=mid+1;}else hi=mid-1;
    }
    if(!best) return null;
    pages.push(best);start=bestEnd;
    if(pages.length>=units.length) return null;
  }
  // Splitting only slices the complete assembled Markdown, never reauthors it.
  if(pages.map(page=>page.body).join('')!==body) fail('knowledge_packing_content_changed');
  return pages;
}
module.exports={packWritingUnits,serializedWiki,MAX_WIKI_TOKENS,metadataHash};
