const assert = require('node:assert/strict');
const {validateEvidence,validateEdits,reviewSection,finalizeMetadata,retainDocumentContext,validateBoundaryEvidence} = require('../src/knowledge/compositionReview');

async function runReviewSmoke() {
  const original=[[0,'This is a fictional observation, not an approved policy.'],[1,'The red tray contains four samples.'],[2,'A second tray contains six.']];
  const body='## Observations\n\nThe red tray contains three samples.\n\nA second tray contains six.';
  const evidence=[{sourceBlock:1,quote:'The red tray contains four samples.'}];
  assert.equal(retainDocumentContext({evidence:[{sourceBlock:0,quote:original[0][1]}]},{evidence}).evidence.length,2,'a later organization review cannot drop verified source context');
  const correction={before:'three samples',after:'four samples',reason:'The recorded count is four.',evidence};
  assert.throws(()=>validateEvidence([{sourceBlock:1,quote:'The tray contains 40 samples.'}],original),/quote_mismatch/);
  assert.throws(()=>validateEvidence([{sourceBlock:2,quote:evidence[0].quote}],original),/quote_mismatch/);
  assert.throws(()=>validateBoundaryEvidence({evidence},2,original),/boundary_evidence/,'boundary review must cite both sides');
  assert.equal(validateBoundaryEvidence({evidence:[...evidence,{sourceBlock:2,quote:original[2][1]}]},2,original).length,2);
  const boundaryEvidence={before:evidence[0],after:{sourceBlock:2,quote:original[2][1]}};
  assert.deepEqual(validateBoundaryEvidence({evidence:boundaryEvidence},2,original),[boundaryEvidence.before,boundaryEvidence.after],
    'explicit before/after citations normalize to the persisted audit format; block at belongs to the after side');
  assert.throws(()=>validateBoundaryEvidence({evidence:{before:boundaryEvidence.after,after:boundaryEvidence.before}},2,original),/boundary_evidence/,
    'swapping the named sides is invalid even though the two quotes cover both sides');
  for (const incomplete of [{before:boundaryEvidence.before},{after:boundaryEvidence.after},{before:boundaryEvidence.before,after:boundaryEvidence.before},[boundaryEvidence.after]])
    assert.throws(()=>validateBoundaryEvidence({evidence:incomplete},2,original),error=>error.code==='knowledge_boundary_evidence' &&
      error.message.includes('sourceBlock < 2 from [0,1]') && error.message.includes('sourceBlock >= 2 from [2]'),
    'repair feedback identifies the exact source blocks and the off-by-one boundary rule');
  assert.throws(()=>validateBoundaryEvidence({evidence:{...boundaryEvidence,after:{sourceBlock:2,quote:'A fabricated count.'}}},2,original),/quote_mismatch/,
    'requiring both sides never relaxes verbatim source matching');
  assert.equal(validateEvidence([{sourceBlock:3,quote:'multi line'}],[[3,'multi\n line']]).length,1);
  assert.equal(validateEvidence([{sourceBlock:3,quote:'multi line'}],[[3,'multi\u0000line']]).length,1,'NUL layout separators are normalized as whitespace');
  assert.throws(()=>validateEvidence([{sourceBlock:3,quote:'multi line'}],[[3,'multi\\0line']]),/quote_mismatch/,'literal escape sequences remain exact');
  assert.throws(()=>validateEdits({body:'A destructive replacement',edits:[],uncertainties:[]},body,original),/source_review_required/);
  assert.equal(validateEdits({edits:[{...correction,before:'missing anchor'}],uncertainties:[]},body,original).edits[0].status,'rejected');
  assert(validateEdits({edits:[correction,{...correction,before:'contains three samples'}],uncertainties:[]},body,original).edits.every(edit=>edit.status==='rejected'));
  const run=async (edits,decide,validator=()=>{}) => {
    let judgeCalls=0;
    const result=await reviewSection({base:{sourceTitle:'Observation',original,documentContext:{text:original[0][1],evidence:[{sourceBlock:0,quote:original[0][1]}]}},
      initial:{body,uncertainties:[]},key:'test',phase:'',fits:()=>true,validateBody:validator,
      request:async (_key,kind,payload,validate)=>{
        if(kind==='review') return validate({edits,uncertainties:[]});
        judgeCalls++;assert.equal(payload.previousBody,body,'adjudication sees the entire unchanged draft');
        return validate({decisions:payload.edits.map(edit=>({id:edit.id,decision:decide,reason:'Compared with the whole source.'}))});
      }});
    return {...result,judgeCalls};
  };
  const corrected=await run([correction],'accept');
  assert.equal(corrected.body,body.replace('three samples','four samples'),'only the accepted span changes; the following complete example survives');
  assert.equal(corrected.findings[0].status,'accepted');
  const invented=await run([{...correction,evidence:[{sourceBlock:2,quote:'The red tray contains four samples.'}]}],'accept');
  assert.equal(invented.body,body);assert.equal(invented.judgeCalls,0,'fabricated citations never reach semantic acceptance');
  assert(invented.uncertainties.length);
  for (const decision of ['reject','uncertain']) assert.equal((await run([correction],decision)).body,body);
  assert.equal((await run([],'accept')).body,body,'an empty review cannot silently delete correct draft content');
  const invalid=await run([correction],'accept',()=>{throw new Error('invalid asset');});
  assert.equal(invalid.body,body);assert.equal(invalid.findings[0].status,'rejected');
  const metadata=await finalizeMetadata({parts:[{body:corrected.body}],documentContext:{text:original[0][1],evidence:[]},sourceTitle:'Old scope',key:0,fits:()=>true,
    request:async (_key,kind,payload,validate)=>{
      assert.equal(kind,'metadata');assert(payload.sections[0][1].includes('four samples'));
      assert(!JSON.stringify(payload).includes('old planned summary'));
      return validate({title:'Fictional tray observation',summary:'A fictional observation of four samples.',tags:[],evidence:[{sourceBlock:0,quote:'four samples'}]});
    }});
  assert.equal(metadata.title,'Fictional tray observation');
  let metadataCalls=0;
  const combined=await finalizeMetadata({parts:[{body:'First actual result. '+'.'.repeat(200)},{body:'Second actual result. '+'.'.repeat(200)}],
    documentContext:{text:'Fictional observations',evidence:[]},sourceTitle:'Experiment',key:1,
    fits:payload=>payload.sections.length===1 || payload.sections.every(([,text])=>text.length<200),
    request:async (_key,_kind,payload,validate)=>{
      metadataCalls++;
      return validate({title:'Recorded results',summary:payload.sections.map(([,text])=>text.split('.')[0]).join('; '),tags:[],
        evidence:payload.sections.map(([sourceBlock,text])=>({sourceBlock,quote:text.slice(0,20)}))});
    }});
  assert.equal(metadataCalls,3,'oversized completed Wikis get bounded section descriptions followed by combined metadata');
  assert.equal(combined.metadataAudit.length,2,'metadata provenance retains the intermediate descriptions and quotes');
  console.log(JSON.stringify({ok:true,suite:'knowledge-composition-review'}));
}
module.exports={runReviewSmoke};
if(require.main===module) runReviewSmoke().catch(error=>{console.error('SMOKE FAIL:',error.stack || error);process.exitCode=1;});
