// Generic real-model runner. No document/model-specific branches or limits.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {fetch: upstreamFetch} = require('undici');
const {loadRuntimeConfig} = require('../src/config');
const {createRuntimeState} = require('../src/runtimeState');
const {buildKnowledgeRuntime} = require('../src/knowledge/compositionRuntime');
const {createCompositionClient} = require('../src/knowledge/compositionClient');
const {reviewWikis} = require('../src/knowledge/wikiComposerSimple');
const {composeWikis} = require('../src/knowledge/wikiComposer');
const {documentIr} = require('../src/knowledge/documentIr');
const {parseDocument} = require('../src/knowledge/documentParser');
const {hash} = require('../src/knowledge/contracts');
const {safeDiagnosticValue} = require('../src/errorDiagnostics');
const {loadPrompt}=require('../src/promptResources');
const {restoreReviewPairs}=require('../src/knowledge/reviewPairs');
const {verifyReview}=require('../src/knowledge/reviewVerification');

async function main() {
  const arg = key => {const index = process.argv.indexOf(key);return index < 0 ? '' : process.argv[index + 1] || '';};
  const source = arg('--source'), reviewRequest = arg('--review-request');
  const reviewMode=arg('--review-mode') || 'single';
  const reviewReasoning=arg('--review-reasoning');
  const reviewModel=arg('--review-model');
  const verificationResult=arg('--verify-result');
  assert(!verificationResult || reviewRequest && reviewMode==='single','--verify-result requires --review-request and the default single mode');
  assert(!reviewModel || reviewRequest,'--review-model is only available with --review-request');
  assert(!reviewReasoning || ['none','low','medium','high'].includes(reviewReasoning),'Invalid review reasoning experiment');
  assert(['single','dual','baseline'].includes(reviewMode),'Use --review-mode single, dual or baseline');
  const promptName=reviewRequest ? 'wiki/compose-simple.system.md' : 'wiki/author-agent.system.md';
  const promptSource=fs.readFileSync(path.resolve(__dirname,'../../resources/prompts',promptName),'utf8').replace(/\r\n?/g,'\n').trimEnd();
  assert.equal(loadPrompt(promptName),promptSource,'Built prompts are stale: run npm run build:renderer before evaluating');
  assert(Boolean(source) !== Boolean(reviewRequest), 'Use either --source <text file> or --review-request <saved full-review request.json>');
  const dataRoot = path.resolve(arg('--data-root') || process.env.KNOWLEDGE_EVAL_DATA_ROOT || 'node_modules/electron/dist/data');
  assert(fs.existsSync(path.join(dataRoot,'app-config.json')), 'App configuration not found');
  const config = loadRuntimeConfig(dataRoot), state = createRuntimeState(dataRoot,config);
  const runtime = buildKnowledgeRuntime(config,state.upstreamToken);
  const configuredModel=runtime.model;
  // Evaluation-only selection: never persist it or carry the author's model
  // metadata to another reviewer. Model-keyed overrides remain applicable.
  if(reviewModel && reviewModel!==runtime.model) {
    runtime.model=reviewModel;
    runtime.modelMeta={id:reviewModel};
  }
  const output = path.resolve(arg('--output') || 'output/knowledge-document-' + new Date().toISOString().replace(/[:.]/g,'-'));
  fs.mkdirSync(output,{recursive:true});
  assert(!fs.existsSync(path.join(output,'metrics.json')), 'Choose a fresh output directory to preserve prior measurements');
  const save = (file,value) => fs.writeFileSync(path.join(output,file),JSON.stringify(value,null,2));
  const startedAt = Date.now(), controller = new AbortController();
  process.once('SIGINT',() => controller.abort('evaluation_interrupted'));
  let calls = 0, lastPhase = '', client, result;
  const authoringBudget={used:0};
  const events = [];
  const metrics: any = {model:runtime.model,configuredModel,reviewModel:reviewModel || 'app-default',mode:reviewRequest ? 'review-only' : 'compose',
    reviewMode,reviewReasoning:reviewReasoning || 'app-default',stageCalls:{},promptHash:hash(promptSource),configuredProviderIdleMs:runtime.timeoutMs,timeouts:runtime.compositionTimeouts,status:'running'};
  runtime.fetchImpl = async (url,init) => {
    if (init?.method === 'POST' && init.body) {
      if(reviewReasoning) {
        const wire=JSON.parse(init.body);
        if(['review','review_verify','review_confirm'].includes(JSON.parse(wire.messages.at(-1).content).stage)) init={...init,body:JSON.stringify({...wire,reasoning_effort:reviewReasoning})};
      }
      calls++;
      const stage=JSON.parse(JSON.parse(init.body).messages.at(-1).content).stage;
      metrics.stageCalls[stage]=(metrics.stageCalls[stage] || 0)+1;
      fs.writeFileSync(path.join(output,'request-' + calls + '.json'),init.body);
      metrics.lastRequestHash=hash(init.body);metrics.lastRequestBytes=Buffer.byteLength(init.body);
    }
    return upstreamFetch(url,init);
  };
  const onActivity = event => {
    lastPhase=event.phase;
    if (event.type === 'delta') return;
    events.push({...event,at:new Date().toISOString()});
    save('activity.json',events);
    console.log(JSON.stringify({event:event.type,phase:event.phase,calls,elapsedMs:Date.now()-startedAt}));
  };
  save('metrics.json',metrics);
  const pulse=setInterval(() => console.log(JSON.stringify({event:'waiting',phase:lastPhase,calls,elapsedMs:Date.now()-startedAt})),15000);
  try {
    if (reviewRequest) {
      const saved=JSON.parse(fs.readFileSync(path.resolve(reviewRequest),'utf8'));
      if(!reviewModel) assert.equal(saved.model,runtime.model,'Configured model differs from saved request; use --review-model for an explicit comparison');
      const payload=JSON.parse(saved.messages.at(-1).content);
      assert.equal(payload.stage,'review');
      assert(!payload.sourceWindow?.partial && !payload.wikiWindow?.partial,'Replay requires a complete source and Wiki bundle');
      const restored=payload.comparisonPairs ? restoreReviewPairs(payload) : {body:payload.source,wikis:payload.wikis,writingUnits:undefined};
      assert(typeof restored.body === 'string' && Array.isArray(restored.wikis));
      assert(payload.wikis.every((wiki,i) => wiki.id===i+1),'Wiki ids must be sequential');
      metrics.sourceHash=hash(restored.body);
      metrics.wikiContentHash=hash(JSON.stringify(restored.wikis));
      metrics.savedReviewModel=saved.model;
      metrics.savedRequestHash=hash(JSON.stringify({...saved,stream:true}));
      client=await createCompositionClient({runtime,protocolVersion:4,onActivity,signal:controller.signal});
      let reports;
      if(verificationResult){
        // Hold the baseline judge's decisions fixed for a controlled comparison.
        // Never reuse reports after an edit or silently count them as fresh calls.
        const previous=JSON.parse(fs.readFileSync(path.resolve(verificationResult),'utf8'));
        const baseline=previous.reports || previous.items?.map(item=>item.qualityReport);
        assert(Array.isArray(baseline) && baseline.length===restored.wikis.length,'Invalid baseline reports');
        baseline.forEach((report,index)=>{
          const wiki=restored.wikis[index];
          assert(report.complete && report.sourceHash===metrics.sourceHash && report.bodyHash===hash(wiki.body) &&
            report.metadataHash===hash(JSON.stringify([wiki.title,wiki.summary,wiki.tags])),'Baseline report belongs to different or incomplete content');
        });
        const findings=[...new Map(baseline.flatMap(report=>report.issues).map(issue=>[JSON.stringify(issue),issue])).values()];
        metrics.reusedReviewCalls=previous.audit.filter(row=>row.stage==='review' && !row.cached).length;
        metrics.baselineResultHash=hash(JSON.stringify(previous));
        metrics.sameFullReviewInstructions=client.build('review',payload).messages[0].content===saved.messages[0].content;
        metrics.sameReviewContent=true;
        const checked=await verifyReview(client,restored.body,restored.wikis,findings,payload.comparisonPairs);
        reports=baseline.map((report,index)=>({...report,reviewedAt:new Date().toISOString(),
          preliminaryIssues:report.issues,verification:checked.verification,
          issues:checked.issues.filter(issue=>!issue.wiki||issue.wiki===index+1),
          summaries:['고정된 전체 검수 결과에 후보 확인을 추가한 비교입니다. 문서 전체의 무누락·정확성을 보증하지 않습니다.']}));
      } else {
        reports=await reviewWikis(client,restored.body,restored.wikis,{reviewMode,writingUnits:restored.writingUnits,signal:controller.signal,imageAnalysis:(payload.imageEvidence || []).map(row=>({occurrenceId:row.occurrenceId,result:row}))});
      }
      result={reports,audit:client.audit};
      metrics.complete=reports.every(report=>report.complete);
      metrics.sameWireRequest=metrics.lastRequestHash===metrics.savedRequestHash;
      if(metrics.stageCalls.review===1) {
        const sent=JSON.parse(fs.readFileSync(path.join(output,'request-1.json'),'utf8'));
        const sentPayload=JSON.parse(sent.messages.at(-1).content);
        const sentContent=sentPayload.comparisonPairs ? restoreReviewPairs(sentPayload) : {body:sentPayload.source,wikis:sentPayload.wikis};
        metrics.sameReviewContent=hash(sentContent.body)===metrics.sourceHash &&
          hash(JSON.stringify(sentContent.wikis))===metrics.wikiContentHash;
        assert(metrics.sameReviewContent,'Review comparison changed the source or Wiki content');
      }
    } else {
      const file=path.resolve(source);
      const parsed=await parseDocument({kind:'text',file,outputDir:path.join(output,'parser')});
      fs.writeFileSync(path.join(output,'source.txt'),parsed.body);
      metrics.sourceHash=hash(parsed.body);
      result=await composeWikis({dataRoot:path.join(output,'runtime'),budget:authoringBudget,body:parsed.body,ir:documentIr(parsed.body),title:arg('--title') || path.basename(file,path.extname(file)),
        instructions:arg('--instructions'),runtime,imageMode:'off',extraction:parsed.extraction,onActivity,reviewMode,signal:controller.signal,
        onWikiCompleted:progress=>{
          save('draft.json',progress);
          if(progress.stage==='writing') save('writing-unit-'+progress.completedUnits+'.json',progress.items.at(-1));
        }});
      metrics.complete=result.finished;
      metrics.sourceReview='not-run';
      metrics.wikis=result.items.length;
      metrics.wikiTokens=result.items.map(item=>item.sizeReceipt?.tokens ?? null);
      metrics.tokenMethods=result.items.map(item=>item.sizeReceipt?.method ?? null);
      result.items.forEach((item,i)=>fs.writeFileSync(path.join(output,'wiki-'+(i+1)+'.md'),item.body));
      fs.writeFileSync(path.join(output,'wikis.md'),result.items.map(item=>'# '+item.title+'\n\n'+item.body).join('\n\n---\n\n'));
    }
    save('result.json',result);
    metrics.audit=result.audit;
    metrics.status=metrics.complete ? 'completed' : reviewRequest ? 'unreviewed' : 'incomplete';
    if (!metrics.complete) process.exitCode=1;
  } catch(error) {
    metrics.status='failed';
    metrics.error=safeDiagnosticValue({error,errorDetails:error.errorDetails});
    process.exitCode=1;
  } finally {
    clearInterval(pulse);await client?.close();
    if(client)metrics.audit=client.audit;
    if(!reviewRequest){calls=authoringBudget.used;metrics.stageCalls.writing=calls;}
    Object.assign(metrics,{calls,logicalReviewCalls:reviewRequest ? calls+(metrics.reusedReviewCalls || 0) : undefined,elapsedMs:Date.now()-startedAt});save('metrics.json',metrics);
  }
  console.log(JSON.stringify({status:metrics.status,calls,elapsedMs:metrics.elapsedMs,timeouts:metrics.timeouts,output}));
}
main().catch(error => {console.error('EVALUATION FAIL:',JSON.stringify(safeDiagnosticValue(error)));process.exitCode=1;});
