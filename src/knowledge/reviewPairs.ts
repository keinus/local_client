const {hash}=require('./contracts');

// Align recorded writing assignments, not inferred sentences or meanings.
// If any provenance is stale or ambiguous, the ordinary full-bundle review wins.
function createReviewPairs(source,items,units) {
  if(!Array.isArray(units) || units.length<2 || !items.length) return null;
  const body=items.map(item=>item.body).join(''),positions=[];
  let cursor=0,sourceCursor=0;
  for(const unit of units) {
    const span=unit.sourceSpans?.[0];
    if(unit.sourceSpans?.length!==1 || !span || span.startUtf16!==sourceCursor ||
      !Number.isSafeInteger(span.endUtf16) || span.endUtf16<=sourceCursor || span.endUtf16>source.length ||
      hash(source.slice(span.startUtf16,span.endUtf16))!==span.hash || !unit.body) return null;
    const start=body.indexOf(unit.body,cursor);
    if(start<cursor || body.indexOf(unit.body)!==start || body.indexOf(unit.body,start+1)>=0) return null;
    positions.push(start);cursor=start+unit.body.length;sourceCursor=span.endUtf16;
  }
  if(sourceCursor!==source.length) return null;
  const pages=[];cursor=0;
  items.forEach((item,i)=>{pages.push({wiki:i+1,start:cursor,end:cursor+item.body.length});cursor+=item.body.length;});
  const pairs=units.map((unit,i)=>{
    const start=i ? positions[i] : 0,end=positions[i+1] ?? body.length,span=unit.sourceSpans[0];
    return {assignment:i+1,sourceWindow:{startUtf16:span.startUtf16,endUtf16:span.endUtf16},
      source:source.slice(span.startUtf16,span.endUtf16),
      translations:pages.filter(page=>page.start<end && page.end>start).map(page=>({
        wiki:page.wiki,startUtf16:Math.max(start,page.start)-page.start,
        body:body.slice(Math.max(start,page.start),Math.min(end,page.end))
      }))};
  });
  if(pairs.map(pair=>pair.source).join('')!==source || pairs.flatMap(pair=>pair.translations.map(row=>row.body)).join('')!==body) return null;
  return pairs;
}

// Saved evaluation requests must reconstruct the same complete original and
// final Wiki bodies before the normal reviewer validates quotations.
function restoreReviewPairs(payload) {
  if(!Array.isArray(payload.comparisonPairs) || !Array.isArray(payload.wikis) ||
      payload.sourceWindow?.partial || payload.wikiWindow?.partial) throw new Error('Invalid paired review');
  const wikis=payload.wikis.map((wiki,i)=>{
    if(wiki.id!==i+1) throw new Error('Invalid paired Wiki id');
    return {...wiki,body:''};
  });
  let body='',previousWiki=1;
  const writingUnits=[];
  for(const pair of payload.comparisonPairs) {
    if(typeof pair.source!=='string' || !pair.source || pair.sourceWindow?.startUtf16!==body.length ||
      pair.sourceWindow.endUtf16!==body.length+pair.source.length || !Array.isArray(pair.translations) || !pair.translations.length) throw new Error('Invalid paired source range');
    let translated='';
    for(const row of pair.translations) {
      const wiki=wikis[row.wiki-1];
      if(!Number.isInteger(row.wiki) || !wiki || row.wiki<previousWiki || row.wiki>previousWiki+1 ||
        typeof row.body!=='string' || !row.body || row.startUtf16!==wiki.body.length) throw new Error('Invalid paired Wiki range');
      previousWiki=row.wiki;wiki.body+=row.body;translated+=row.body;
    }
    writingUnits.push({body:translated,sourceSpans:[{...pair.sourceWindow,hash:hash(pair.source)}]});
    body+=pair.source;
  }
  if(wikis.some(wiki=>!wiki.body) || payload.sourceWindow.startUtf16!==0 || payload.sourceWindow.endUtf16!==body.length) throw new Error('Incomplete paired review');
  return {body,wikis,writingUnits};
}
module.exports={createReviewPairs,restoreReviewPairs};
