const assert = require('node:assert/strict');
const {composeWikisV2:composeWikis} = require('../src/knowledge/wikiComposer');
const {documentIr} = require('../src/knowledge/documentIr');
const {createCompositionFixture} = require('./knowledge-composition-smoke');

async function runBoundaryReviewSmoke() {
  const body='First topic introduction.\n\nFirst topic example.\n\nSecond topic introduction.\n\nSecond topic example.';
  const ir=documentIr(body);
  const page=(first,last)=>({title:'Topic '+first,summary:'Topic summary',tags:[],reason:'A distinct topic',sourceRanges:[{first,last}]});
  for (const scope of ['wiki','section']) for (const mode of ['repair','plain','persistent']) {
    const fixture=createCompositionFixture(),checkpoints=new Map(),events=[];
    let calls=0,boundaryCalls=0,formatRejected=false;
    const runtime={model:'qwen3.8-27b',baseUrl:'http://127.0.0.1:1/v1',maxBodyBytes:100000,
      fetchImpl:async (_url,options)=>{
        calls++;
        const request=JSON.parse(options.body),message=request.messages.at(-1).content;
        const payload=JSON.parse(message.split('\nCorrect the previous')[0]);
        if (mode==='plain' && request.response_format) {
          formatRejected=true;
          return new Response(JSON.stringify({error:'response_format unsupported'}),{status:400});
        }
        let value=fixture.reply(payload);
        if (payload.source) value={...value,pages:scope==='wiki'?[page(0,1),page(2,3)]:[page(0,3)]};
        if (scope==='section' && payload.maxSectionSourceBytes && !payload.boundariesToReview)
          value={sections:[{title:'First topic',sourceRanges:[{first:0,last:1}]},{title:'Second topic',sourceRanges:[{first:2,last:3}]}]};
        if (payload.boundariesToReview) {
          boundaryCalls++;
          const at=payload.boundariesToReview[0];
          const quote=([sourceBlock,text])=>({sourceBlock,quote:text.trim()});
          const before=payload.boundaryEvidence.filter(([ordinal])=>ordinal<at).map(quote);
          const after=payload.boundaryEvidence.filter(([ordinal])=>ordinal>=at).map(quote);
          const repaired=mode!=='persistent' && message.includes('sourceBlock < '+at) && message.includes('sourceBlock >= '+at);
          const evidence=repaired ? {before:before.at(-1),after:after[0]} : before;
          if (repaired) {
            assert.deepEqual(payload.boundaryEvidenceSides,{at,before:[0,1],after:[2,3]},'plain JSON requests also identify the two sides');
            if (request.response_format?.type==='json_schema') {
              const schema=request.response_format.json_schema.schema.properties.boundaryReviews.items;
              assert.deepEqual(schema.properties.at.enum,[at]);
              assert.deepEqual(schema.properties.evidence.required,['before','after']);
              assert.deepEqual(schema.properties.evidence.properties.before.properties.sourceBlock.enum,[0,1]);
              assert.deepEqual(schema.properties.evidence.properties.after.properties.sourceBlock.enum,[2,3]);
            }
          }
          value={...(payload.previousPlan || payload.previousOutline),boundaryReviews:[{at,decision:'keep',reason:'The examples stay with their topics.',evidence}]};
        }
        return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
      }};
    const args={body,ir,title:'Boundary evidence',runtime,onActivity:event=>events.push(event),
      checkpoint:{get:(key,digest)=>checkpoints.get(key+digest),put:(key,digest,value)=>checkpoints.set(key+digest,structuredClone(value))}};
    if (mode==='persistent') {
      await assert.rejects(composeWikis(args),error=>error.code==='knowledge_boundary_evidence');
      assert.equal(boundaryCalls,4,'persistent one-sided evidence stops after bounded retries');
      assert.equal(fixture.phases.write,undefined,'a boundary without both sides is never approved');
      continue;
    }
    const result=await composeWikis(args);
    assert.equal(boundaryCalls,2,'a one-sided response receives a specific repair request');
    assert.equal(result.items.length,scope==='wiki'?2:1);
    assert.equal(result.items.flatMap(item=>item.outline).length,2);
    if (mode==='plain') assert(formatRejected,'servers without response_format still repair both sides');
    const saved=[...checkpoints.values()].filter(row=>row.value?.boundaryReviews);
    assert(saved.length);
    for (const row of saved) {
      const review=row.value.boundaryReviews[0];
      assert(Array.isArray(review.evidence),'stored audits retain the existing flat evidence contract');
      assert(review.evidence.some(item=>item.sourceBlock<review.at) && review.evidence.some(item=>item.sourceBlock>=review.at));
    }
    const before=calls;
    await composeWikis(args);
    assert.equal(calls,before,'validated boundary checkpoints are reusable');
  }
  console.log(JSON.stringify({ok:true,suite:'knowledge-boundary-review'}));
}
module.exports={runBoundaryReviewSmoke};
if(require.main===module) runBoundaryReviewSmoke().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
