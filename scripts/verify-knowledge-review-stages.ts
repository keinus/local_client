const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {hash}=require('../src/knowledge/contracts');
const {loadPrompt}=require('../src/promptResources');
const {createRuntimeState}=require('../src/runtimeState');
const {composeWikisV3,validateAudit,wikiUnits,reviewEditorial}=require('../src/knowledge/wikiComposerV3');
const {createCompositionClient}=require('../src/knowledge/compositionClient');
const {documentIr}=require('../src/knowledge/documentIr');
const {safeDiagnosticValue}=require('../src/errorDiagnostics');

async function main() {
  const output=path.resolve(process.env.KNOWLEDGE_VERIFY_OUTPUT || 'output/knowledge-separated-review');fs.mkdirSync(output,{recursive:true});
  const protocolFiles=['src/knowledge/wikiComposerV3.ts','src/knowledge/sourceChecklist.ts','src/knowledge/compositionClient.ts','src/knowledge/compositionReferences.ts','src/knowledge/compositionV3Schema.ts','resources/prompts/wiki/compose-v3.system.md'];
  const fingerprint=Object.fromEntries(protocolFiles.map(file=>[file,hash(fs.readFileSync(file))]));
  const promptVersion=hash(loadPrompt('wiki/compose-v3.system.md')+'\nreferenceEncoding:1');
  const manifestFile=path.join(output,'frozen-protocol.json');
  if (process.argv.includes('--freeze')) {
    fs.writeFileSync(manifestFile,JSON.stringify({frozenAt:new Date().toISOString(),promptVersion,fingerprint},null,2));
    console.log(JSON.stringify({frozen:true,promptVersion,output}));return;
  }
  const frozen=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  assert.deepEqual(fingerprint,frozen.fingerprint,'The protocol changed after freezing; do not silently tune it on verification documents.');
  assert.equal(promptVersion,frozen.promptVersion);
  const documentsFile=path.resolve(process.env.KNOWLEDGE_VERIFY_DOCUMENTS || 'scripts/fixtures/knowledge-review-documents.json');
  const dataset=JSON.parse(fs.readFileSync(documentsFile,'utf8'));
  assert(Array.isArray(dataset.documents) && dataset.documents.length);
  const root=path.resolve(process.env.KNOWLEDGE_EVAL_DATA_ROOT || 'node_modules/electron/dist/data');
  const config=JSON.parse(fs.readFileSync(path.join(root,'app-config.json'),'utf8')),state=createRuntimeState(root,config);
  const runtime={...config.upstream,token:state.upstreamToken,apiPaths:config.apiPaths,maxBodyBytes:config.rag?.upstreamMaxBytes || 33000};
  const results=[],measurements=[];const startedAt=Date.now();
  const controller=new AbortController();process.once('SIGINT',()=>controller.abort());
  for (const document of dataset.documents) {
    if (controller.signal.aborted) break;
    assert(/^[a-z0-9-]+$/.test(document.id));
    const directory=path.join(output,document.id);fs.mkdirSync(directory,{recursive:true});
    const cacheFile=path.join(directory,'checkpoints.json'),entries=fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile,'utf8')) : {};
    const checkpoint={get:(key,digest)=>entries[key]?.digest===digest ? entries[key].value : undefined,put:(key,digest,value)=>{entries[key]={digest,value};fs.writeFileSync(cacheFile,JSON.stringify(entries));}};
    const events=[];let lastPulse=Date.now();
    const onActivity=event=>{
      if (event.type==='delta') {
        if (Date.now()-lastPulse>15000) {lastPulse=Date.now();console.log(JSON.stringify({document:document.id,stage:event.phase,event:'streaming'}));}return;
      }
      events.push({...event,at:new Date().toISOString()});fs.writeFileSync(path.join(directory,'activity.json'),JSON.stringify(events,null,2));
      if (['start','error','note'].includes(event.type)) console.log(JSON.stringify({document:document.id,stage:event.phase,event:event.type}));
    };
    try {
      const composed=await composeWikisV3({body:document.source,ir:documentIr(document.source),title:document.title,runtime,signal:controller.signal,imageMode:'off',checkpoint,onActivity});
      assert.equal(composed.promptVersion,promptVersion);
      fs.writeFileSync(path.join(directory,'composition.json'),JSON.stringify(composed,null,2));
      fs.writeFileSync(path.join(directory,'wikis.md'),composed.items.map(i=>'# '+i.title+'\n\n'+i.body).join('\n\n---\n\n'));
      measurements.push(...composed.audit);
      const checklist=composed.items.flatMap(i=>i.qualityReport.sourceChecklist),primary=composed.documentElements.elements.map(e=>({...e,text:document.source.slice(e.startUtf16,e.endUtf16)}));
      const client=await createCompositionClient({runtime,signal:controller.signal,checkpoint,onActivity});
      const defectUnits=wikiUnits(document.defect.wiki),targetIds=primary.filter(e=>e.text.includes(document.defect.sourceNeedle)).map(e=>e.id);
      assert(targetIds.length,'The proposed defect must identify actual source evidence.');
      const defects=await client.request('verification-omission','audit',{primary,context:[],checklist,wikiUnits:defectUnits.map(({id,text})=>({id,text}))},v=>validateAudit(v,primary,[],defectUnits,checklist));
      const omissionDetected=defects.coverage.some(r=>targetIds.includes(r.id)&&['partial','changed'].includes(r.status));
      const editorial=await reviewEditorial(client,composed.items[0].body,{title:document.defect.title,summary:composed.items[0].summary,tags:composed.items[0].tags});
      measurements.push(...client.audit);
      fs.writeFileSync(path.join(directory,'defect-reviews.json'),JSON.stringify({targetIds,omissionDetected,defects,editorial},null,2));
      results.push({id:document.id,wikis:composed.items.length,quality:composed.qualityReport,checklistFacts:checklist.reduce((n,e)=>n+e.facts.length,0),omissionDetected,editorialDefectDetected:editorial.status==='issues' && editorial.issues.some(issue=>issue.field==='title'),stages:[...new Set(composed.audit.map(a=>a.stage))]});
    } catch (error) {
      results.push({id:document.id,error:safeDiagnosticValue(error)});
      if (controller.signal.aborted) break;
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  }
  for (const item of measurements) if (item.measurement) {
    const m=item.measurement;
    assert(m.wireBytes<=m.maxBytes && m.inputUpperBound<=m.inputTokens);
    assert(m.inputUpperBound+m.outputTokens+2048<=Math.min(100000,m.contextTokens));
  }
  assert.deepEqual(Object.fromEntries(protocolFiles.map(file=>[file,hash(fs.readFileSync(file))])),frozen.fingerprint,'The protocol changed during verification.');
  const metrics={model:runtime.model,promptVersion,frozenAt:frozen.frozenAt,documentsHash:hash(fs.readFileSync(documentsFile)),proposedLabels:true,humanAdjudicated:false,acceptanceEstablished:false,
    planned:dataset.documents.length,completed:results.filter(r=>!r.error).length,failed:results.filter(r=>r.error).length,results,
    requests:measurements.filter(m=>!m.cached).length,cached:measurements.filter(m=>m.cached).length,elapsedMs:Date.now()-startedAt,
    maxWireBytes:Math.max(0,...measurements.map(m=>m.measurement?.wireBytes || 0)),maxReservedContext:Math.max(0,...measurements.map(m=>m.measurement ? m.measurement.inputUpperBound+m.measurement.outputTokens+2048 : 0)),
    measurementScope:'Completed documents and probe calls; provider-failed documents retain their activity/checkpoints but may not return a completed audit.'};
  fs.writeFileSync(path.join(output,'metrics.json'),JSON.stringify(metrics,null,2));console.log(JSON.stringify(metrics));
  if (metrics.failed || metrics.completed!==metrics.planned || results.some(r=>r.omissionDetected===false || r.editorialDefectDetected===false)) process.exitCode=1;
}
main().catch(error=>{console.error('VERIFY FAIL:',JSON.stringify(safeDiagnosticValue(error)));process.exitCode=1;});
