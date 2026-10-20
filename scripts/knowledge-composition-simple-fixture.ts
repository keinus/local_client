// Transport fixture for the public automatic generation path. It intentionally
// authors Markdown so integration tests can distinguish it from a source slice.
function simpleReply(payload) {
  const wiki={title:payload.unit?.title || payload.title || 'Fixture Wiki',tags:['fixture'],body:'## 원문 재작성\n\n'+payload.source};
  if (payload.stage==='generate') return {mode:'single',wiki,pages:[]};
  if (payload.stage==='write') return wiki;
  if (payload.stage==='review') return {issues:[],summary:'The rewrite preserves the source.'};
  if (payload.stage==='review_verify') return {checks:payload.checks.map(check=>({id:check.id,verdict:'rejected',reason:'테스트용 무결함 응답이며 실제 의미 판정은 별도 검증합니다.'}))};
  if (payload.stage==='plan') return {mode:'split',pages:[{title:'First topic',scope:'First half of the source'},{title:'Second topic',scope:'Second half of the source'}]};
  throw new Error('Unexpected simple stage '+payload.stage);
}
module.exports={simpleReply};
