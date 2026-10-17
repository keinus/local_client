// HTTP fixture tests orchestration and evidence contracts, not LLM accuracy.
function createV3Fixture(options: any = {}) {
  const phases={},writes=[];
  function reply(p) {
    phases[p.stage]=(phases[p.stage] || 0)+1;
    if (p.stage==='structure') return {elements:p.elements.map((e) => ({id:e.id,kind:e.kind,parentId:null,relatedIds:[],uncertain:false})),questions:options.questions ? [{question:'Who is this for?',expectedAnswer:'Adults only',sourceIds:[p.elements[0].id]}] : []};
    if (p.stage==='source_analysis') return {elements:p.primary.map(e=>({id:e.id,facts:[{statement:e.text.trim().slice(0,100),sourceQuote:e.text.trim().slice(0,80)}]}))};
    if (p.stage==='checklist_review') return {elements:p.primary.map(e=>({id:e.id,status:'complete',reason:'',missing:[]})),facts:p.checklist.flatMap(e=>e.facts.map(f=>({id:f.id,status:'supported',reason:''})))};
    if (p.stage==='plan') return {pages:[{title:p.title || 'Fixture Wiki',purpose:'독립적으로 읽을 수 있는 설명',headings:['설명'],primaryIds:p.primary.map((e) => e.id),contextIds:p.context.map((e) => e.id)}]};
    if (p.stage==='boundary') return {merge:options.merge!==false,reason:'Continuation of the same topic.'};
    if (p.stage==='write' || p.stage==='repair') {
      let body='## LLM 작성 검증\n\n'+p.primary.map((e) => e.protected ? '{{source:'+e.id+'}}' : e.text).join('\n\n');
      if (options.omit && p.stage==='write') body='## LLM 작성 검증\n\nIncomplete.';
      writes.push({primaryIds:p.primary.map((e) => e.id),body:body.trim().replace(/\{\{source:([^}]+)\}\}/g,(_,id) => p.primary.find((e) => e.id===id).text)});
      return {body};
    }
    if (p.stage==='audit') {
      const text=p.wikiUnits.map((u) => u.text).join('');
      return {coverage:p.primary.map((e) => ({id:e.id,status:options.uncertain ? 'uncertain' : text.includes('Incomplete.') ? 'partial' : 'covered',reason:text.includes('Incomplete.') ? 'Missing details' : '',facts:(p.checklist?.find(c=>c.id===e.id)?.facts || [{sourceQuote:e.text.trim().slice(0,80)}]).map(f=>({...f,wikiUnitIds:[p.wikiUnits[0].id],status:options.uncertain ? 'uncertain' : text.includes('Incomplete.') ? 'partial' : 'covered',reason:''}))})),
        support:p.wikiUnits.map((u) => ({id:u.id,status:'supported',sourceIds:[p.primary[0].id],reason:''}))};
    }
    if (p.stage==='independent') return {answers:p.questions.map((q) => ({id:q.id,answer:'Adults only',wikiQuote:p.wiki.slice(0,40)})),issues:[]};
    if (p.stage==='answers') return {results:p.questions.map((q) => ({id:q.id,status:'answered',reason:''}))};
    if (p.stage==='metadata') return {title:'작성된 Wiki',summary:'완성한 본문의 설명',tags:['fixture']};
    if (p.stage==='metadata_audit') return {status:'supported'};
    if (p.stage==='editorial') return {status:'clear',issues:[]};
    throw new Error('Unknown V3 stage: '+p.stage);
  }
  return {reply,phases,writes};
}
module.exports={createV3Fixture};
