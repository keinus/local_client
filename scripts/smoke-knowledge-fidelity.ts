const assert=require('node:assert/strict');
const {quoteEvidence,verifiedQuote}=require('../src/knowledge/quoteEvidence');
const {resolveWritingRanges}=require('../src/knowledge/writingRanges');
const {reviewWikis,qualitySummary}=require('../src/knowledge/wikiComposerSimple');
const {createReviewPairs,restoreReviewPairs}=require('../src/knowledge/reviewPairs');
const {hash}=require('../src/knowledge/contracts');

async function run() {
  const {validateRewriteMarkdown}=require('../src/knowledge/rewriteValidation');
  const table='| Model | Score |\n| --- | --- |\n| One | 5 | 6 |';
  assert.throws(()=>validateRewriteMarkdown(table,''),/2 header cells, other rows have 3 cells/,'renderers can silently discard excess cells');
  assert.throws(()=>validateRewriteMarkdown('| A | B |\n| --- |\n| 1 | 2 |',''),/header|separator|cells/);
  assert.throws(()=>validateRewriteMarkdown([table,table,table].join('\n\n'),''),error=>{
    assert.equal(error.message.split('Preserve ALL source cells').length,2,'one shared correction keeps guidance within the retry budget');
    assert(error.message.length<800);
    return true;
  });
  validateRewriteMarkdown('| Model | Score |\n| --- | --- |\n| One \\| Two | 5 |','');
  validateRewriteMarkdown('```\n'+table+'\n```','');
  assert.throws(()=>validateRewriteMarkdown('![Caption](invented.png)','Caption only'),/Image target is absent/);
  assert.throws(()=>validateRewriteMarkdown('![Caption](Figure 2: Source caption.)','Figure 2: Source caption.'),/Image target is absent/,'source caption words do not authorize an image target');
  assert.throws(()=>validateRewriteMarkdown('![Paper](https://example.test/paper.pdf)','Paper: https://example.test/paper.pdf'),/Image target is absent/,'an ordinary source URL is not an image');
  validateRewriteMarkdown('![Caption](image.png)','![Original caption](image.png)');
  validateRewriteMarkdown('```\n![Example](example.png)\n```','');
  validateRewriteMarkdown('$$\\text{Filter}(x) + \\beta$$','Filter(x) + β');
  for(const damaged of ['\text{Filter}(x)','\beta','\frac{1}{2}','\rho']) {
    assert.throws(()=>validateRewriteMarkdown('$$'+damaged+'$$','Formula'),/JSON escape corruption/,'valid JSON must not silently corrupt TeX');
    validateRewriteMarkdown('```\n'+damaged+'\n```','Formula');
    validateRewriteMarkdown(damaged,damaged);
  }
  validateRewriteMarkdown('$$\tx + \ty$$','x + y');
  validateRewriteMarkdown('Name\ttheta\nItem\text','Name theta Item text');
  assert.throws(()=>validateRewriteMarkdown('\\[\text{Filter}\\]','Formula'),/JSON escape corruption/);
  assert.throws(()=>validateRewriteMarkdown('값은 $\\alpha + \beta$ 이다.','α + β'),/JSON escape corruption/);
  const literalTable='Group A B\r\nSample 7.25 8.50\r\nOther 4.00 9.10';
  validateRewriteMarkdown('```source\n'+literalTable.replace(/\r\n/g,'\n')+'\n```',literalTable);
  assert.throws(()=>validateRewriteMarkdown('```source\nGroup A B\nSample 7.25\nOther 4.00\n```',literalTable),/unchanged contiguous source block/,'a claimed raw table cannot drop its trailing cells');
  assert.throws(()=>validateRewriteMarkdown('```source\nGroup A B\nSample 7.26 8.50\nOther 4.00 9.10\n```',literalTable),/unchanged contiguous source block/);
  assert.throws(()=>validateRewriteMarkdown('```source\n'+literalTable,literalTable),/Close the source fence/);
  validateRewriteMarkdown('````source\n```json\n{"a":1}\n```\n````','```json\n{"a":1}\n```');
  const source='Opening 🧪.\r\n\r\nA value stays below\r\n30 units.\r\n\r\nFinal conditions.';
  const found=quoteEvidence('A value stays below 30 units.',[{text:source,offset:71}]);
  assert.equal(found.status,'normalized');
  assert.equal(source.slice(found.matches[0].startUtf16-71,found.matches[0].endUtf16-71),verifiedQuote(found),'offsets restore the raw CRLF source');
  for (const quote of ['A value stays above 30 units.','A value stays below 31 units.','a value stays below 30 units.','A value stays below units.']) {
    assert.equal(quoteEvidence(quote,[{text:source}]).status,'not_found','whitespace normalization cannot repair a semantic or numeric difference');
  }
  assert.equal(quoteEvidence('🧪',[{text:source}]).matches[0].endUtf16-source.indexOf('🧪'),2,'UTF-16 offsets preserve astral Unicode');
  assert.equal(quoteEvidence('x + y',[{text:'x − y'}]).status,'not_found','do not normalize mathematical symbols');
  assert.equal(quoteEvidence('A C',[{text:'A B C'}]).status,'not_found','do not join noncontiguous headings');
  assert.equal(quoteEvidence('same',[{text:'same / same'}]).status,'ambiguous');
  assert.equal(verifiedQuote(quoteEvidence('same',[{text:'same / same'}])),'','ambiguous evidence must not invent one location');
  assert.equal(quoteEvidence('',[{text:source}]).status,'not_provided');
  const plan=[{title:'Opening',startQuote:''},{title:'Results',startQuote:'A value stays below 30 units.'},{title:'End',startQuote:'Final conditions.'}];
  const ranges=resolveWritingRanges(plan,source);
  assert.equal(ranges.map(r=>source.slice(r.startUtf16,r.endUtf16)).join(''),source);
  assert.equal(ranges[0].startUtf16,0);assert.equal(ranges.at(-1).endUtf16,source.length);
  assert.throws(()=>resolveWritingRanges([{},{startQuote:'missing'}],source),/knowledge_invalid_composition_plan/);
  assert.throws(()=>resolveWritingRanges([{},{startQuote:'same'}],'same same'),/knowledge_invalid_composition_plan/);
  assert.throws(()=>resolveWritingRanges([{},plan[2],plan[1]],source),/knowledge_invalid_composition_plan/);
  // Recursive planning uses offsets relative to its supplied slice.
  const outer=source.slice(ranges[1].startUtf16);
  const inner=resolveWritingRanges([{},plan[2]],outer);
  assert.equal(ranges[1].startUtf16+inner[1].startUtf16,source.indexOf('Final conditions.'));

  const calls=[],item={title:'조건',tags:[],summary:'',body:'값은 30 단위 이상이다.'};
  const client={fits:async()=>true,request:async(key,stage,payload,validate)=>{
    calls.push(payload);
    assert(!JSON.stringify(payload).includes('earlier review'),'independent reviews do not inherit a verdict');
    return validate({issues:payload.reviewFocus==='coverage' ? [] : [
      {wiki:1,kind:'distortion',reason:'상한을 하한으로 바꿨습니다.',sourceQuote:'A value stays below 30 units.',wikiQuote:item.body},
      {wiki:1,kind:'omission',reason:'인용을 확인해야 합니다.',sourceQuote:'fabricated quote',wikiQuote:''}
    ],summary:'추가 확인 필요'});
  }};
  const report=(await reviewWikis(client,source,[item],{reviewMode:'dual'}))[0];
  assert.deepEqual(calls.map(p=>p.reviewFocus),['coverage','fidelity']);
  assert(report.complete);assert.equal(report.issues[0].sourceEvidence.status,'normalized');
  assert.equal(report.issues[0].wikiEvidence.matches[0].field,'body');
  assert.equal(report.issues[1].sourceEvidence.status,'not_found');assert.equal(report.issues[1].sourceQuote,'');
  assert.equal(qualitySummary([{...item,qualityReport:report}]).status,'needs_review');
  const failed={...client,request:async(key,stage,payload,validate)=>{
    if(payload.reviewFocus==='fidelity') throw Object.assign(new Error('timeout'),{code:'knowledge_llm_timeout'});
    return validate({issues:[],summary:'Finished'});
  }};
  const incomplete=(await reviewWikis(failed,source,[item],{reviewMode:'dual'}))[0];
  assert(!incomplete.complete,'one failed pass cannot become a completed dual review');
  assert.equal(qualitySummary([{...item,qualityReport:incomplete}]).status,'unreviewed');
  const pairSource='First source.\nSecond source.';
  const boundary=pairSource.indexOf('Second');
  const pairUnits=[
    {body:'첫 번째 본문 🧪.',sourceSpans:[{startUtf16:0,endUtf16:boundary,hash:hash(pairSource.slice(0,boundary))}]},
    {body:'두 번째 본문.',sourceSpans:[{startUtf16:boundary,endUtf16:pairSource.length,hash:hash(pairSource.slice(boundary))}]}
  ];
  const assembled='## First\n'+pairUnits[0].body+'\n\n## Second\n'+pairUnits[1].body;
  const cut=assembled.indexOf('본문',assembled.indexOf('Second'));
  const pairWikis=[{title:'Page 1',summary:'',tags:[],body:assembled.slice(0,cut)},{title:'Page 2',summary:'',tags:[],body:assembled.slice(cut)}];
  const pairs=createReviewPairs(pairSource,pairWikis,pairUnits);
  assert(pairs);
  assert.equal(pairs.map(p=>p.source).join(''),pairSource);
  assert.equal(pairs.flatMap(p=>p.translations.map(t=>t.body)).join(''),assembled,'a unit split across pages retains every output character');
  assert.equal(createReviewPairs(pairSource,[{...pairWikis[0],body:pairWikis[0].body.replace('첫','다른')},pairWikis[1]],pairUnits),null,'edited output cannot reuse assignments');
  assert.equal(createReviewPairs(pairSource+'extra',pairWikis,pairUnits),null,'stale source must fall back');
  assert.equal(createReviewPairs(pairSource,[{body:'same same'}],pairUnits.map(unit=>({...unit,body:'same'}))),null,'ambiguous repeated bodies cannot invent alignment');
  const replayPayload={sourceWindow:{startUtf16:0,endUtf16:pairSource.length,partial:false},wikiWindow:{partial:false},comparisonPairs:pairs,
    wikis:pairWikis.map(({body,...wiki},i)=>({...wiki,id:i+1}))};
  const restored=restoreReviewPairs(replayPayload);
  assert.equal(restored.body,pairSource);assert.deepEqual(restored.wikis.map(w=>w.body),pairWikis.map(w=>w.body));
  assert.deepEqual(createReviewPairs(restored.body,restored.wikis,restored.writingUnits),pairs,'saved requests reproduce the same comparison layout');
  const tampered=structuredClone(replayPayload);tampered.comparisonPairs[0].translations[0].startUtf16++;
  assert.throws(()=>restoreReviewPairs(tampered),/Invalid paired Wiki range/);
  const pairedCalls=[];
  const pairedClient={fitsAsync:async()=>true,request:async(key,stage,payload,validate)=>{
    pairedCalls.push(payload);
    return validate({issues:[{wiki:2,kind:'uncertain',reason:'위치 확인',sourceQuote:'Second source.',wikiQuote:pairWikis[1].body}],summary:'위치 확인'});
  }};
  const pairedReports=await reviewWikis(pairedClient,pairSource,pairWikis,{writingUnits:pairUnits,reviewMode:'baseline'});
  assert.equal(pairedCalls.length,1,'pairing never adds a review call');
  assert(pairedCalls[0].comparisonPairs && !pairedCalls[0].source && !pairedCalls[0].wikis[0].body,'do not duplicate the long text');
  assert.equal(pairedReports[1].issues[0].sourceEvidence.matches[0].startUtf16,boundary);
  assert.equal(pairedReports[1].issues[0].wikiEvidence.matches[0].startUtf16,0);
  pairedCalls.length=0;
  await reviewWikis({...pairedClient,fitsAsync:async(stage,payload)=>!payload.comparisonPairs},pairSource,pairWikis,{writingUnits:pairUnits,reviewMode:'baseline'});
  assert.equal(pairedCalls.length,1);assert.equal(pairedCalls[0].source,pairSource,'if pairing overhead does not fit, retain the ordinary single call');
  const {composeWikisSimple:composeWikis}=require('../src/knowledge/wikiComposerSimple');
  const {documentIr}=require('../src/knowledge/documentIr');
  const entire='Opening date.\n\nFirst conditions.\n\nSecond conditions.\n\nFinal reference.';
  const written=[];
  const runtime={baseUrl:'http://127.0.0.1:1/v1',model:'fixture',modelMeta:{context_length:40000,max_output_tokens:20000},
    fetchImpl:async(url,init)=>{
      const payload=JSON.parse(JSON.parse(init.body).messages.at(-1).content);
      const units=[
        {title:'Opening and first conditions',scope:'Opening through first conditions',startQuote:''},
        {title:'Second conditions and reference',scope:'Second conditions through the end',startQuote:'Second conditions.'}
      ];
      let value,finish='stop';
      if(payload.stage==='generate') value={mode:'plan',units};
      else if(payload.stage==='review') value={issues:[],summary:'Finished'};
      else if(payload.unit.title===units[0].title) {
        assert(!payload.source.includes('Second conditions.'),'a recursive split sees only its assigned source');
        if(payload.stage==='write') {value={};finish='length';}
        else {
          assert.equal(payload.stage,'plan','only actual output-limit failure opens a smaller plan');
          value={mode:'plan',units:[{title:'Opening',scope:'Opening metadata',startQuote:''},{title:'First conditions',scope:'All first conditions',startQuote:'First conditions.'}]};
        }
      } else {
        written.push(payload.source);
        value={title:payload.unit.title,tags:[],body:payload.source};
      }
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:finish}]}));
    }};
  const composed=await composeWikis({body:entire,ir:documentIr(entire),runtime,imageMode:'off'});
  assert.equal(written.join(''),entire,'recursive plans neither repeat their parent nor lose its final text');
  assert.equal(composed.writingUnitCount,3);assert.equal(composed.items.length,1);
  assert.equal(composed.items[0].qualityReport.windows[0].layout,'paired','the production generation path supplies its recorded assignments');
  const spans=composed.items[0].sourceSpans;
  assert.equal(spans.map(s=>entire.slice(s.startUtf16,s.endUtf16)).join(''),entire,'nested slice offsets are stored against the original source');
  let requests=0,writes=0;
  const correctedRuntime={...runtime,fetchImpl:async(url,init)=>{
    requests++;
    const payload=JSON.parse(JSON.parse(init.body).messages.at(-1).content);
    if(payload.stage==='review') return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({issues:[],summary:'Finished'})},finish_reason:'stop'}]}));
    writes++;
    if(writes===2) assert.match(payload.correction,/header cells/);
    const body=writes===1 ? table : '| Model | Score | Count |\n| --- | --- | --- |\n| One | 5 | 6 |';
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({mode:'single',wiki:{title:'Data',tags:[],body}})},finish_reason:'stop'}]}));
  }};
  const fixed=await composeWikis({body:'Model One: score 5, count 6.',ir:documentIr('Model One: score 5, count 6.'),runtime:correctedRuntime,imageMode:'off'});
  assert.equal(requests,3,'structural errors use the existing single correction, not another review loop');
  assert(fixed.items[0].body.includes('| One | 5 | 6 |'),'the correction preserves the excess cell instead of trimming it');
  console.log('SMOKE PASS: Source partition, quote locations, independent fidelity reviews');
}
if(require.main===module) run().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
module.exports={run};
