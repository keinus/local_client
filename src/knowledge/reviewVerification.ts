const {hash,fail}=require('./contracts');
const {quoteEvidence,verifiedQuote}=require('./quoteEvidence');

const MAX_CHECKS=20;
const MAX_INPUT_TOKENS=32000;
const normalize=text=>String(text).normalize('NFKC').replace(/[−–]/g,'-').replace(/\s+/g,' ').trim();
const stop=new Set('the and for that this with from into are was were have has had not but its their which than then also only each all can may will our using used under over per value values model models layer layers token tokens in it of an as by be on at to we is or so do if us'.split(' '));
function terms(text) {
  return [...new Set((normalize(text).toLowerCase().match(/[a-z][a-z0-9_-]{1,}|\d+(?:\.\d+)+/g)||[]).filter(word=>!stop.has(word)))];
}
function spans(text,max=1100) {
  const out=[];let start=0;
  while(start<text.length){
    let end=Math.min(text.length,start+max);
    if(end<text.length){
      const blank=text.lastIndexOf('\n\n',end),line=text.lastIndexOf('\n',end);
      end=blank>start+max/3 ? blank+2 : line>start+max/2 ? line+1 : end;
    }
    out.push({startUtf16:start,endUtf16:end,text:text.slice(start,end)});
    start=end;
  }
  return out;
}
function excerpt(text,at,end=at+1,budget=900) {
  let start=Math.max(0,at-Math.floor((budget-(end-at))/3));
  let finish=Math.min(text.length,Math.max(end,start+budget));
  const before=text.lastIndexOf('\n',start);
  if(before>=0 && start-before<160)start=before+1;
  const after=text.indexOf('\n',Math.max(end,finish-120));
  if(after>=end && after<finish+120)finish=after;
  return {startUtf16:start,endUtf16:finish,text:text.slice(start,finish)};
}
function numericValues(text) {
  // Candidate discovery only. Format-equivalent numbers must not be called missing.
  const normalized=String(text).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]/g,c=>({'⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9','⁻':'-','⁺':'+'}[c])).replace(/−/g,'-');
  return [...normalized.matchAll(/[+-]?\d+(?:\.\d+)?(?:\s*(?:[eE]|[×·]\s*10\s*\^?)\s*[+-]?\s*\d+)?/g)].filter(match=>{
    // Adjacent extracted cells and dotted version/section numbers cannot be
    // unambiguously parsed as scalar values. Leave these to semantic review.
    const before=normalized[match.index-1]||'',after=normalized.slice(match.index+match[0].length,match.index+match[0].length+2);
    return before!=='.' && !/^\.\d/.test(after);
  }).map(match=>{
    const raw=match[0],value=Number(raw.replace(/\s/g,'').replace(/[×·]10\^?/,'e'));
    return {startUtf16:match.index,endUtf16:match.index+raw.length,raw:String(text).slice(match.index,match.index+raw.length),
      value:Number.isFinite(value) ? value.toPrecision(12) : raw,distinctive:/\.\d|[eE×·]/.test(raw)};
  });
}
function bestMatches(query,rows,limit=2,focusText='') {
  const keys=terms(query);
  const focus=new Set(terms(focusText));
  const equations=[...query.matchAll(/\((\d{1,3})\)/g)].map(match=>match[0]);
  const indexed=rows.map(row=>({row,tokens:new Set(terms(row.text))}));
  const counts=new Map(keys.map(key=>[key,indexed.filter(item=>item.tokens.has(key)).length]));
  return indexed.map(({row,tokens})=>{
    const text=normalize(row.text).toLowerCase();
    const score=keys.reduce((sum,key)=>sum+(tokens.has(key) ? (focus.has(key) ? 5 : 1)/Math.sqrt(counts.get(key)||1) : 0),0)+
      equations.reduce((sum,key)=>sum+(text.includes(key) ? 3 : 0),0);
    return {...row,score};
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score||a.startUtf16-b.startUtf16).slice(0,limit);
}
function buildReviewChecks(source,wikis,findings,comparisonPairs=null) {
  const sourceRows=spans(source),wikiRows=wikis.flatMap(wiki=>spans(wiki.body,1200).map(row=>({...row,wiki:wiki.id})));
  const matchTranslation=(src,focusText='')=>{
    const pair=comparisonPairs?.find(pair=>src.startUtf16>=pair.sourceWindow.startUtf16 && src.startUtf16<pair.sourceWindow.endUtf16);
    const allowed=pair ? wikiRows.filter(row=>pair.translations.some(part=>part.wiki===row.wiki && row.endUtf16>part.startUtf16 && row.startUtf16<part.startUtf16+part.body.length)) : wikiRows;
    // Recorded assignments constrain search; lexical matches are navigation,
    // never proof that two passages are equivalent.
    return bestMatches(src.text,allowed,2,focusText);
  };
  const buckets={finding:[],numbers:[],relation:[],language:[]};
  const add=(bucket,sourcePart,wikiParts,hint,score=1,findingIndex=null,extra={})=>{
    if(!sourcePart?.text || !wikiParts.length)return;
    buckets[bucket].push({category:bucket,source:sourcePart,translations:wikiParts.map(({score,...row})=>row),hint,score,findingIndex,...extra});
  };
  findings.forEach((finding,index)=>{
    const evidence=quoteEvidence(finding.sourceQuote,[{text:source,offset:0}]);
    const at=evidence.matches?.[0];
    if(!at)return;
    const src=excerpt(source,at.startUtf16,at.endUtf16);
    const quoted=[];
    for(const wiki of wikis.filter(wiki=>!finding.wiki || wiki.id===finding.wiki)){
      const match=quoteEvidence(finding.wikiQuote,[{text:wiki.body,offset:0}]).matches?.[0];
      if(match)quoted.push({...excerpt(wiki.body,match.startUtf16,match.endUtf16,1100),wiki:wiki.id});
    }
    const translations=quoted.length ? quoted : matchTranslation(src);
    add('finding',src,translations,'An earlier reviewer proposed this issue. Independently accept or reject it; it is not evidence.',10,index,
      {proposed:{kind:finding.kind,reason:finding.reason},focus:{sourceQuote:finding.sourceQuote,wikiQuote:finding.wikiQuote},
        sourceAlternatives:bestMatches(translations.map(row=>row.text).join('\n'),sourceRows,1)});
  });
  const wikiNumbers=new Set(wikis.flatMap(wiki=>numericValues(wiki.body).map(row=>row.value)));
  const missing=numericValues(source).filter(row=>row.distinctive && !wikiNumbers.has(row.value));
  for(let index=0;index<missing.length;){
    const group=[missing[index++]];
    while(index<missing.length && missing[index].startUtf16-group[0].startUtf16<650)group.push(missing[index++]);
    const src=excerpt(source,group[0].startUtf16,group.at(-1).endUtf16,1250);
    // Captions often follow extracted plot labels; include them for alignment.
    const next=source.slice(src.endUtf16,src.endUtf16+600).match(/(?:Figure|Table|그림|표)\s+\d+[^\r\n]*(?:\r?\n[^\r\n]+)?/i);
    if(next){src.endUtf16+=next.index+next[0].length;src.text=source.slice(src.startUtf16,src.endUtf16);}
    const refs=/\b(?:arxiv|doi|https?:|proceedings|journal)\b/i.test(src.text);
    if(refs)continue;
    add('numbers',src,matchTranslation(src),'These numerical values were not found anywhere in the Wikis after numeric-format normalization. Check units, equivalent expressions and context before judging omission.',
      Math.min(10,new Set(group.map(row=>row.value)).size)/(refs ? 10 : 1),null,
      {missingNumbers:[...new Set([...group].sort((a,b)=>Number(/[eE×·]/.test(b.raw))-Number(/[eE×·]/.test(a.raw))).map(row=>row.raw.trim()))].slice(0,16)});
  }
  const relation=/\brather than\b|\breplac(?:e|es|ed|ing)\b|\bleav(?:e|es|ing)\b|\bno (?:better|worse|more|less|longer)\b|corresponding authors?|\bequal contribution\b|\b(?:only|unless|without|never)\b/gi;
  const relationHits=[...source.matchAll(relation)];
  for(const match of relationHits){
    const src=excerpt(source,match.index,match.index+match[0].length,720);
    const score=/rather than|corresponding|equal contribution/i.test(match[0]) ? 6 : /replac|leav|no /i.test(match[0]) ? 5 : 1;
    const lineStart=source.lastIndexOf('\n',match.index)+1;
    const lineEnd=source.indexOf('\n',match.index+match[0].length);
    const focusText=source.slice(lineStart,lineEnd<0 ? source.length : lineEnd);
    add('relation',src,matchTranslation(src,focusText),'Compare the actual assertions, including subject, action, polarity, replacement/addition, conditions and roles. A shared topic is not evidence of equivalence.',score,null,
      {focus:{sourceQuote:source.slice(Math.max(src.startUtf16,match.index-100),Math.min(src.endUtf16,match.index+200))}});
  }
  for(const wiki of wikis){
    let inReferences=false,inSourceFence=false;
    for(const match of wiki.body.matchAll(/[^\r\n]+/g)){
      const line=match[0],latin=line.match(/[A-Za-z]+/g)||[];
      if(/^#{1,6}\s*(?:References|Bibliography|참고\s*문헌)(?=\s|$|\()/i.test(line))inReferences=true;
      else if(/^#{1,6}\s/.test(line))inReferences=false;
      if(/^\s*`{3,}/.test(line)){inSourceFence=!inSourceFence;continue;}
      if(inReferences||inSourceFence)continue;
      const mixed=/[가-힣]/.test(line)&&/[\u4e00-\u9fff]{2,}/.test(line);
      const prose=latin.length>=9 && !/[가-힣]/.test(line) && /\b(?:the|with|under|denotes|are|is)\b/i.test(line) && !/https?:|arxiv|doi|^\s*\||\b(?:proceedings|journal)\b/i.test(line);
      if(!mixed&&!prose)continue;
      const found=quoteEvidence(line,[{text:source,offset:0}]).matches?.[0];
      const src=found ? excerpt(source,found.startUtf16,found.endUtf16,700) : bestMatches(line,sourceRows,1)[0];
      add('language',src,[{...excerpt(wiki.body,match.index,match.index+line.length,850),wiki:wiki.id}],
        'Check whether prose is actually translated. Technical names, bibliographic entries and explicitly preserved damaged source blocks are allowed.',mixed ? 8 : 3,null,
        {focus:{wikiQuote:line}});
    }
  }
  for(const rows of Object.values(buckets))rows.sort((a,b)=>b.score-a.score||a.source.startUtf16-b.source.startUtf16);
  // Spread relational checks across the document, rather than exhausting the
  // budget on many near-identical claims in the opening sections.
  const regionCounts=[0,0,0,0],relations=[];
  const region=row=>Math.min(3,Math.floor(row.source.startUtf16/source.length*4));
  while(buckets.relation.length) {
    buckets.relation.sort((a,b)=>(b.score-2*regionCounts[region(b)])-(a.score-2*regionCounts[region(a)])||a.source.startUtf16-b.source.startUtf16);
    const row=buckets.relation.shift();
    if(relations.some(other=>Math.abs(other.source.startUtf16-row.source.startUtf16)<300))continue;
    relations.push(row);regionCounts[region(row)]++;
  }
  buckets.relation=relations;
  const deferred=buckets.numbers.slice(3).length+buckets.language.slice(4).length;
  buckets.numbers=buckets.numbers.slice(0,3);buckets.language=buckets.language.slice(0,4);
  const selected=[],seen=[];
  // Give each class a share of the bounded follow-up; a large numeric table or
  // bibliography must not crowd out relational checks and earlier findings.
  while(selected.length<MAX_CHECKS && Object.values(buckets).some(rows=>rows.length)){
    for(const category of ['finding','relation','numbers','language']){
      const rows=buckets[category];let row;
      while(rows.length){
        const candidate=rows.shift();
        if(!seen.some(other=>other.category===category && Math.abs(other.source.startUtf16-candidate.source.startUtf16)<300)){row=candidate;break;}
      }
      if(!row)continue;
      seen.push(row);selected.push({...row,id:selected.length+1});
      if(selected.length===MAX_CHECKS)break;
    }
  }
  return {checks:selected.map(({score,...row})=>row),candidateLimit:MAX_CHECKS,
    remainingCandidates:deferred+Object.values(buckets).reduce((sum,rows)=>sum+rows.length,0)};
}

function verificationPayload(checks,source) {
  const guidance={};
  return {checks:checks.map(({findingIndex,hint,source:part,translations:parts,sourceAlternatives,...row})=>{
    guidance[row.category]=hint;
    // Keep each comparison self-contained. Reference dictionaries saved tokens
    // but caused the reviewer to mix passages belonging to different cases.
    return {...row,source:part.text,translations:parts.map(part=>({wiki:part.wiki,text:part.text})),
      ...(sourceAlternatives ? {sourceAlternatives:sourceAlternatives.map(part=>part.text)} : {})};
  }),guidance,scope:'selected excerpts; numbers checked against all Wikis',sourceHash:hash(source)};
}

async function verifyReview(client,source,wikis,findings,comparisonPairs=null) {
  const discovery=buildReviewChecks(source,wikis,findings,comparisonPairs);
  if(!discovery.checks.length)return {issues:findings.map(finding=>({...finding,kind:'uncertain',reason:'확인 가능한 원문·번역 근거가 부족한 검수 후보: '+finding.reason})),verification:{status:'not-needed',checks:0}};
  const selected=[...discovery.checks];
  let payload=verificationPayload(selected,source);
  // One batch, never a call per candidate. Unchecked candidates are not passes.
  while(payload.checks.length){
    const m=client.measureAsync ? await client.measureAsync(client.build('review_verify',payload)) : null;
    if((!m||m.inputUpperBound<=MAX_INPUT_TOKENS) && await (client.fitsAsync||client.fits)('review_verify',payload))break;
    selected.pop();payload=verificationPayload(selected,source);
  }
  if(!payload.checks.length)fail('knowledge_review_verification_budget');
  const result=await client.request('review-verify:'+hash(JSON.stringify(payload)),'review_verify',payload,value=>{
    if(!Array.isArray(value.checks) || value.checks.length!==payload.checks.length)fail('knowledge_invalid_composition_json','Return exactly one decision for every supplied check id.');
    const ids=new Set(payload.checks.map(row=>row.id)),seen=new Set();
    for(const row of value.checks){
      if(!ids.has(row.id)||seen.has(row.id)||!['confirmed','rejected','uncertain'].includes(row.verdict)||typeof row.reason!=='string'||!row.reason.trim())fail('knowledge_invalid_composition_json','Each supplied id needs one confirmed, rejected or uncertain decision and a reason.');
      seen.add(row.id);
    }
    return value;
  });
  const checkedFindingIds=new Set(),issues=[];
  for(const decision of result.checks){
    const check=discovery.checks.find(row=>row.id===decision.id);
    if(check.findingIndex!==null)checkedFindingIds.add(check.findingIndex);
    if(decision.verdict==='rejected')continue;
    const allowed=new Set(check.translations.map(row=>row.wiki));
    const wiki=allowed.has(decision.wiki) ? decision.wiki : check.translations[0].wiki;
    const resolvedWiki=allowed.has(decision.wiki)||(decision.wiki===undefined&&allowed.size===1);
    const supplied=[check.source,...(check.sourceAlternatives||[])];
    const sourceEvidence=quoteEvidence(decision.sourceQuote,supplied.map(row=>({text:row.text,offset:row.startUtf16})));
    const fromFocus=!decision.wikiQuote&&check.category==='language'&&Boolean(check.focus?.wikiQuote);
    const wikiEvidence=quoteEvidence(fromFocus ? check.focus.wikiQuote : decision.wikiQuote,check.translations.filter(row=>row.wiki===wiki).map(row=>({text:row.text,offset:row.startUtf16,location:{wiki,field:'body'}})));
    const kind=['omission','distortion','unsupported','duplication','uncertain'].includes(decision.kind) ? decision.kind : 'uncertain';
    const missingValues=new Set((check.missingNumbers||[]).flatMap(raw=>numericValues(raw).map(row=>row.value)));
    const numericEvidence=kind!=='omission'||check.category!=='numbers'||numericValues(decision.sourceQuote||'').some(row=>missingValues.has(row.value));
    const grounded=resolvedWiki && sourceEvidence.matches.length>0 && numericEvidence &&
      (kind==='omission'||wikiEvidence.matches.length>0);
    // A cropped passage cannot prove global absence. Only candidates whose
    // numerical absence was checked against all Wikis can establish omission.
    const scopeSufficient=kind==='distortion'||kind==='uncertain'||kind==='omission'&&check.category==='numbers';
    const confirmed=decision.verdict==='confirmed'&&grounded&&scopeSufficient;
    // Keep unverifiable candidates distinct from asserted errors in the UI.
    const reason=(!numericEvidence ? '누락 수치를 원문 인용에서 확인 불가: ' : !grounded ? '인용 근거 확인 불가: ' : !scopeSufficient ? '전체 원문·Wiki에 대한 추가 확인 필요: ' : '')+String(decision.reason).slice(0,2400);
    if(issues.some(issue=>issue.reason===reason&&issue.wiki===wiki))continue;
    const issue={wiki,kind:confirmed ? kind : 'uncertain',reason,
      sourceQuote:verifiedQuote(sourceEvidence)||sourceEvidence.matches[0]?.text||'',wikiQuote:verifiedQuote(wikiEvidence)||wikiEvidence.matches[0]?.text||'',sourceEvidence,wikiEvidence,
      reviewFocus:'verification',verification:{verdict:decision.verdict,category:check.category,grounded,scopeSufficient,numericEvidence,wikiQuoteOrigin:fromFocus?'candidate-focus':'model'}};
    const duplicate=issues.find(other=>issue.sourceQuote&&issue.wikiQuote&&other.wiki===wiki&&other.kind===issue.kind&&other.sourceQuote===issue.sourceQuote&&other.wikiQuote===issue.wikiQuote);
    if(duplicate)duplicate.reason=(duplicate.reason+' / '+reason).slice(0,2400);else issues.push(issue);
  }
  findings.forEach((finding,index)=>{
    if(!checkedFindingIds.has(index))issues.push({...finding,kind:'uncertain',reason:'추가 확인하지 못한 검수 후보: '+finding.reason});
  });
  const candidates=issues.filter(issue=>issue.kind!=='uncertain');
  const candidateIssues=structuredClone(candidates);
  let confirmation={status:'not-needed',checks:0,decisions:[]};
  if(candidates.length) {
    const checks=candidates.map((issue,index)=>({id:index+1,kind:issue.kind,sourceQuote:issue.sourceQuote,wikiQuote:issue.wikiQuote,
      proposedReason:issue.reason,numericAbsenceChecked:issue.kind==='omission'&&issue.verification.numericEvidence,
      sourceContext:issue.kind==='omission' ? excerpt(source,issue.sourceEvidence.matches[0].startUtf16,issue.sourceEvidence.matches[0].endUtf16,500).text : undefined}));
    const confirmed=await client.request('review-confirm:'+hash(JSON.stringify(checks)),'review_confirm',{checks},value=>{
      if(!Array.isArray(value.checks)||value.checks.length!==checks.length)fail('knowledge_invalid_composition_json','Return one decision per supplied id.');
      const seen=new Set();
      for(const row of value.checks){
        if(!Number.isInteger(row.id)||row.id<1||row.id>checks.length||seen.has(row.id)||!['confirmed','rejected','uncertain'].includes(row.verdict)||typeof row.reason!=='string'||!row.reason.trim())fail('knowledge_invalid_composition_json','Use each supplied id once with a verdict and reason.');
        seen.add(row.id);
      }
      return value;
    });
    confirmation={status:'completed',checks:checks.length,decisions:confirmed.checks.map(({id,verdict,reason})=>({id,verdict,reason}))};
    for(const decision of confirmed.checks){
      const issue=candidates[decision.id-1];
      if(decision.verdict!=='confirmed'){
        issue.kind='uncertain';
        issue.reason=(decision.verdict==='rejected' ? '검수 간 판단 불일치: ' : '재판정에서 확인 필요: ')+decision.reason+' / 최초 지적: '+issue.reason;
      }
    }
  }
  return {issues,verification:{status:'completed',checks:payload.checks.length,confirmation,candidateIssues,
    remainingCandidates:discovery.remainingCandidates+discovery.checks.length-payload.checks.length,
    decisions:result.checks.map(({id,verdict,reason})=>({id,verdict,reason})),scope:'selected-candidates'}};
}
module.exports={buildReviewChecks,verifyReview,numericValues,verificationPayload};
