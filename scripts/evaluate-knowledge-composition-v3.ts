const fs=require('node:fs');
const path=require('node:path');
const {createRuntimeState}=require('../src/runtimeState');
const {createCompositionClient}=require('../src/knowledge/compositionClient');
const {validateAudit,wikiUnits}=require('../src/knowledge/wikiComposerV3');
const {createSourceChecklist}=require('../src/knowledge/sourceChecklist');
const {documentIr}=require('../src/knowledge/documentIr');
const {documentElements}=require('../src/knowledge/documentElements');
const {corpus:proposedCorpus}=require('./fixtures/knowledge-coverage-corpus');
const {hash}=require('../src/knowledge/contracts');
const {safeDiagnosticValue}=require('../src/errorDiagnostics');
const {buildKnowledgeRuntime}=require('../src/knowledge/compositionRuntime');
const {loadRuntimeConfig}=require('../src/config');

async function main() {
  const output=path.resolve(process.env.KNOWLEDGE_EVAL_OUTPUT || 'output/knowledge-composition-v3');fs.mkdirSync(output,{recursive:true});
  if (process.argv.includes('--export-corpus')) {
    fs.writeFileSync(path.join(output,'corpus-for-adjudication.json'),JSON.stringify(proposedCorpus,null,2));
    console.log(JSON.stringify({cases:proposedCorpus.length,humanAdjudicated:false,output}));return;
  }
  const corpus=process.env.KNOWLEDGE_EVAL_CORPUS ? JSON.parse(fs.readFileSync(process.env.KNOWLEDGE_EVAL_CORPUS,'utf8')) : proposedCorpus;
  const root=path.resolve(process.env.KNOWLEDGE_EVAL_DATA_ROOT || 'node_modules/electron/dist/data');
  const config=loadRuntimeConfig(root);
  const state=createRuntimeState(root,config);
  const runtime=buildKnowledgeRuntime(config,state.upstreamToken);
  const limit=Number(process.env.KNOWLEDGE_EVAL_LIMIT || corpus.length);
  const mode=process.argv.includes('--compose') ? 'compose' : 'audit';
  const controller=new AbortController();process.once('SIGINT',() => controller.abort('evaluation_interrupted'));
  const checkpointFile=path.join(output,mode+'-checkpoints.json');
  const entries=fs.existsSync(checkpointFile) ? JSON.parse(fs.readFileSync(checkpointFile,'utf8')) : {};
  const checkpoint={get:(key,digest) => entries[key]?.digest===digest ? entries[key].value : undefined,put:(key,digest,value) => {
    entries[key]={digest,value};const next=checkpointFile+'.tmp';fs.writeFileSync(next,JSON.stringify(entries));fs.renameSync(next,checkpointFile);
  }};
  const startedAt=Date.now(),timings=new Map(),streamStats=new Map(),events=[];
  const onActivity=(event) => {
    if (event.type==='start') {timings.set(event.id,Date.now());streamStats.set(event.id,{contentChars:0,reasoningChars:0,lastPulse:Date.now()});}
    if (event.type==='delta') {
      const stats=streamStats.get(event.id);if (!stats) return;
      stats.contentChars+=String(event.content || '').length;stats.reasoningChars+=String(event.reasoning || '').length;
      if (Date.now()-stats.lastPulse>=15000) {stats.lastPulse=Date.now();console.log(JSON.stringify({phase:event.phase,event:'streaming',contentChars:stats.contentChars,reasoningChars:stats.reasoningChars,elapsedMs:Date.now()-timings.get(event.id)}));}
      return;
    }
    events.push({...event,at:new Date().toISOString(),elapsedMs:timings.has(event.id) ? Date.now()-timings.get(event.id) : null,...(streamStats.has(event.id) ? {streamStats:streamStats.get(event.id)} : {})});
    fs.writeFileSync(path.join(output,mode+'-activity.json'),JSON.stringify(events,null,2));
    if (['response','error','note'].includes(event.type)) console.log(JSON.stringify({phase:event.phase,event:event.type,elapsedMs:timings.has(event.id) ? Date.now()-timings.get(event.id) : null}));
  };
  const requestMetrics=(audit) => ({
    timeouts:runtime.compositionTimeouts,
    requests:audit.filter((r) => !r.cached).length,cached:audit.filter((r) => r.cached).length,
    maxWireBytes:Math.max(0,...audit.map((r) => r.measurement?.wireBytes || 0)),
    maxReservedContext:Math.max(0,...audit.map((r) => r.measurement ? r.measurement.inputUpperBound+r.measurement.outputTokens+2048 : 0))
  });
  if (process.argv.includes('--compose')) {
    const source='# 가상 연구 기록\n\n성인 120명을 4주간 관찰했다. 소아는 조사하지 않았다.\n\n두 집단의 차이는 12%였지만 통계적으로 유의하지 않았다.\n\n## 측정 절차\n\n매일 13시와 15시에 측정한다. 비가 오면 측정하지 않고 생략 사실을 기록한다.';
    const result=await require('../src/knowledge/wikiComposerV3').composeWikisV3({body:source,ir:documentIr(source),title:'가상 연구 기록',runtime,signal:controller.signal,imageMode:'off',budget:{used:0},checkpoint,onActivity,onProgress:(p) => console.log(JSON.stringify({phase:p.phase,calls:p.calls}))});
    fs.writeFileSync(path.join(output,'live-composition.json'),JSON.stringify(result,null,2));
    const metrics={mode:'compose',model:runtime.model,promptVersion:result.promptVersion,elapsedMs:Date.now()-startedAt,wikis:result.items.length,quality:result.qualityReport,...requestMetrics(result.audit)};
    fs.writeFileSync(path.join(output,'compose-metrics.json'),JSON.stringify(metrics,null,2));
    fs.writeFileSync(path.join(output,'live-wikis.md'),result.items.map((item,i) => '# Wiki '+(i+1)+': '+item.title+'\n\n'+item.body+'\n\n검수: '+JSON.stringify({coverage:item.qualityReport.coverage.map(({id,status}) => ({id,status})),independence:item.qualityReport.independence,metadata:item.qualityReport.metadataStatus})).join('\n\n---\n\n'));
    console.log(JSON.stringify({...metrics,output}));return;
  }
  const client=await createCompositionClient({runtime,checkpoint,onActivity,signal:controller.signal});const results=[];
  let consecutiveServerFailures=0,stoppedReason='';
  for (const row of corpus.slice(0,limit)) {
    if (controller.signal.aborted) {stoppedReason='interrupted';break;}
    const index=documentElements(row.source,documentIr(row.source));
    const primary=index.elements.map((e) => ({...e,text:row.source.slice(e.startUtf16,e.endUtf16)}));
    const units=wikiUnits(row.wiki);
    const rowStarted=Date.now();
    try {
      const checklist=await createSourceChecklist(client,{primary});
      const report=await client.request('eval:'+row.id,'audit',{primary,context:[],checklist,wikiUnits:units.map(({id,text}) => ({id,text}))},(v) => validateAudit(v,primary,[],units,checklist));
      const detected=report.coverage.some((r) => ['partial','changed'].includes(r.status)) || report.support.some((r) => r.status==='unsupported');
      results.push({id:row.id,expected:row.expected,detected,uncertain:checklist.some(e=>e.review.status!=='complete') || report.coverage.some((r) => r.status==='uncertain') || report.support.some((r) => r.status==='uncertain'),checklist,report,elapsedMs:Date.now()-rowStarted});
    } catch (error) {
      if (controller.signal.aborted) {stoppedReason='interrupted';break;}
      results.push({id:row.id,expected:row.expected,detected:null,uncertain:true,error:error.code || error.message,diagnostics:safeDiagnosticValue(error),elapsedMs:Date.now()-rowStarted});
    }
    fs.writeFileSync(path.join(output,'audit-results.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify({completed:results.length,total:Math.min(limit,corpus.length),id:row.id,detected:results.at(-1).detected,elapsedMs:Date.now()-rowStarted}));
    consecutiveServerFailures=/^(provider_stream_error|knowledge_model_degenerate_output|knowledge_llm_(?:first_response_|overall_)?timeout|knowledge_llm_http_5\d\d)$/.test(results.at(-1).error || '') ? consecutiveServerFailures+1 : 0;
    if (consecutiveServerFailures>=3) {stoppedReason='consecutive_server_failures';break;}
  }
  const good=results.filter((r) => r.expected==='faithful'),bad=results.filter((r) => r.expected==='defect');
  const metrics={sampleCount:results.length,plannedCount:Math.min(limit,corpus.length),incomplete:results.length<Math.min(limit,corpus.length),stoppedReason,normalCases:good.length,defectCases:bad.length,falsePositives:good.filter((r) => r.detected).length,detectedDefects:bad.filter((r) => r.detected).length,falsePositiveRate:good.length ? good.filter((r) => r.detected).length/good.length : null,
    detectionRate:bad.length ? bad.filter((r) => r.detected).length/bad.length : null,uncertain:results.filter((r) => r.uncertain).length,
    humanAdjudicated:corpus.slice(0,limit).every((r) => r.adjudication?.status==='accepted' && typeof r.adjudication.reviewer==='string' && r.adjudication.reviewer.trim()),
    failed:results.filter((r) => r.error).length,elapsedMs:Date.now()-startedAt,model:runtime.model,promptVersion:client.promptVersion,corpusHash:hash(JSON.stringify(corpus.slice(0,limit))),
    ...requestMetrics(client.audit),
    datasetRole:'development',acceptanceEstablished:false,targets:{falsePositiveRate:0.05,detectionRate:0.9}};
  // This runner's cases have been used in prompt development. Human labels do
  // not turn them into an independent acceptance evaluation.
  fs.writeFileSync(path.join(output,'metrics.json'),JSON.stringify(metrics,null,2));console.log(JSON.stringify(metrics));
  if (metrics.failed || metrics.incomplete) process.exitCode=1;
}
main().catch((error) => {console.error('EVALUATION FAIL:',JSON.stringify(safeDiagnosticValue(error)));process.exitCode=1;});
