const assert=require('node:assert/strict');
const {packWritingUnits,serializedWiki}=require('../src/knowledge/wikiPacking');
const {withinWikiTokenLimit,qualitySummary}=require('../src/knowledge/wikiComposerSimple');
const {hash}=require('../src/knowledge/contracts');

async function run() {
  const units=Array.from({length:6},(_,index)=>({title:'Topic '+index,summary:'Conditions and failures '+index,tags:['topic-'+index],
    body:'## Mechanism '+index+'\n\n'+('A precise statement 🧪 '+index+'\n').repeat(300),writingScope:'Scope '+index,
    first:index,last:index,sourceRanges:[{first:index,last:index}],sourceSpans:[{startUtf16:index*10,endUtf16:(index+1)*10,hash:hash('source '+index)}]}));
  let calls=0;
  const client={countText:async value=>{calls++;return {tokens:Math.ceil(value.length/4),model:'fixture',modelPath:'fixture/model',endpointHash:hash('local')};}};
  const packed=await packWritingUnits(units,client,{title:'Complete reference',summary:'All topics'});
  assert.equal(packed.items.length,1);assert.equal(calls,1,'measure the whole candidate first; packing makes no generation calls');
  const wiki=packed.items[0];
  for (const unit of units) {assert(wiki.body.includes(unit.body));assert(wiki.body.includes(unit.summary));}
  assert.equal(wiki.writingUnits.length,6);assert.deepEqual(wiki.sourceRanges,[{first:0,last:5}]);
  assert.equal(wiki.sourceSpans.length,6);assert(withinWikiTokenLimit(wiki));
  assert.equal(qualitySummary([wiki]).status,'unreviewed','merged content must be checked after assembly');
  const changed=structuredClone(wiki);changed.summary+=' changed';assert(!withinWikiTokenLimit(changed),'measurement binds metadata as well as body');
  changed.summary=wiki.summary;changed.body+=' changed';assert(!withinWikiTokenLimit(changed));

  const split=await packWritingUnits(units,{countText:async value=>({...await client.countText(value),tokens:value.length})},{title:'Complete reference'});
  assert(split.items.length>1);assert(split.items.every(withinWikiTokenLimit));
  assert.equal(new Set(split.items.map(item=>item.title)).size,split.items.length);
  assert.deepEqual(split.items.flatMap(item=>item.writingUnits.map(unit=>unit.bodyHash)),units.map(unit=>hash(unit.body)));
  for (const unit of units) assert.equal(split.items.filter(item=>item.body.includes(unit.body)).length,1,'no duplicated or lost body');

  const boundary={countText:async()=>({...await client.countText(''),tokens:20000})};
  assert.equal((await packWritingUnits(units,boundary)).items.length,1,'exactly 20K fits');
  await assert.rejects(packWritingUnits([units[0]],{countText:async()=>({...await client.countText(''),tokens:20001})}),/knowledge_composition_output_limit/);
  const conservative=await packWritingUnits(units,{countText:async()=>null});
  assert(conservative.conservative);assert(conservative.items.length>1,'tokenizer outage never permits an estimated oversized merge');
  const manyTags=units.map((unit,index)=>({...unit,tags:Array.from({length:10},(_,i)=>'tag-'+index+'-'+i)}));
  const tagged=(await packWritingUnits(manyTags,client)).items[0];
  assert.equal(tagged.tags.length,20);
  assert(manyTags.every(unit=>unit.tags.every(tag=>tagged.body.includes(tag))),'metadata overflow remains preserved');
  const repeatedSpans=units.map(unit=>({...unit,sourceSpans:units[0].sourceSpans}));
  assert.equal((await packWritingUnits(repeatedSpans,client)).items[0].sourceSpans.length,1,'shared source spans are deduplicated');
  const abort=new AbortController();abort.abort();await assert.rejects(packWritingUnits(units,client,{},abort.signal),/knowledge_canceled/);
  assert(serializedWiki(wiki).includes('Complete reference'));
  const medium=units.slice(0,3).map((unit,index)=>({...unit,summary:'',body:('Paragraph '+index+' '+('x'.repeat(1050))+'\n\n').repeat(10)}));
  const content=medium.map(unit=>'## '+unit.title+'\n\n'+unit.body).join('\n\n');
  const dense=await packWritingUnits(medium,{countText:async value=>({...await client.countText(value),tokens:value.length})});
  assert.equal(dense.items.length,2,'three medium writing units must not force three Wiki pages');
  assert.equal(dense.items.map(item=>item.body).join(''),content,'Markdown block packing preserves every character and its order');
  assert(dense.items.every(withinWikiTokenLimit));
  assert.equal(new Set(dense.items.map(item=>item.title)).size,2);
  assert(dense.items.every(item=>item.writingSlices.length && item.qualityReport.complete===false));
  const math='$$\na = b\n\n'+('c + d '.repeat(600))+'\n$$';
  const code='```text\n'+('code\n\n'.repeat(500))+'```';
  const structured=medium.map((unit,index)=>index===1 ? {...unit,body:math+'\n\n'+code+'\n\n'+unit.body.slice(0,2000)} : unit);
  const safe=await packWritingUnits(structured,{countText:async value=>({...await client.countText(value),tokens:value.length})});
  assert.equal(safe.items.filter(item=>item.body.includes(math)).length,1,'display math remains intact across blank lines');
  assert.equal(safe.items.filter(item=>item.body.includes(code)).length,1,'fenced code remains intact across blank lines');
  console.log(JSON.stringify({ok:true,suite:'wiki-packing',cases:13}));
}
if (require.main===module) run().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
module.exports={run};
