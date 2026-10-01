const {chatCompletion} = require('../llmClient');
const {id} = require('./contracts');

// Keep the UI transcript bounded. Never include runtime credentials, HTTP
// headers, provider error bodies, or inline image bytes in it.
const TEXT_LIMIT = 16000;
function excerpt(value, limit = TEXT_LIMIT) {
  const text = String(value || '');
  return text.length > limit ? text.slice(0, limit) + '\n… (표시 한도로 이후 내용 생략)' : text;
}
function promptText(messages) {
  return excerpt((messages || []).map((message) => message.role + ':\n' + (
    typeof message.content === 'string' ? message.content : (message.content || []).map((part) =>
      part.type === 'text' ? part.text : '[이미지 첨부]').join('\n')
  )).join('\n\n'));
}
function createGenerationActivity(previous, persist) {
  const state = {startedAt:Date.now(),updatedAt:Date.now(),phase:'Wiki 생성 준비',calls:0,
    omitted:previous?.omitted || 0,entries:[...(previous?.entries || [])].slice(-12)};
  function record(event) {
    state.updatedAt = Date.now();
    if (event.phase) state.phase = event.phase;
    if (event.type === 'start' || event.type === 'note') {
      if (event.type === 'start') state.calls++;
      state.entries.push({id:event.id || id('activity'),phase:event.phase || state.phase,startedAt:Date.now(),
        status:event.type === 'start' ? 'running' : 'note',model:event.model || '',attempt:event.attempt || 0,
        prompt:excerpt(event.prompt),content:excerpt(event.content),reasoning:''});
      if (state.entries.length > 12) {state.entries.shift(); state.omitted++;}
    } else {
      const entry = state.entries.find((item) => item.id === event.id);
      if (!entry) return;
      if (event.type === 'delta') {
        if (event.content) entry.content = excerpt(entry.content + event.content);
        if (event.reasoning) entry.reasoning = excerpt(entry.reasoning + event.reasoning, 8000);
      } else {
        entry.status = event.type === 'error' ? 'error' : 'received';
        entry.content = excerpt(event.content || entry.content);
        entry.reasoning = excerpt(event.reasoning || entry.reasoning, 8000);
        entry.finishedAt = Date.now();
      }
    }
    if (event.type !== 'delta') persist(state);
  }
  return {record,snapshot:() => state};
}
async function generationCompletion(options, activity) {
  const requestId = id('request');
  const emit = (event) => activity.onActivity?.({...event,id:requestId,phase:activity.phase});
  emit({type:'start',model:options.body.model,attempt:activity.attempt,prompt:promptText(options.body.messages)});
  try {
    const result = await chatCompletion({...options,
      onTransportRetry: () => activity.onActivity?.({type:'note',phase:activity.phase,content:'연결이 끊겨 모델 요청을 다시 시도합니다.'}),
      onEvent: (event) => emit({type:'delta',content:event.contentDelta,reasoning:event.reasoningDelta})});
    const completion = result.completion;
    emit({type:completion.ok ? 'response' : 'error',content:completion.ok ? completion.content : '모델 요청 실패 (HTTP ' + completion.status + ')',reasoning:completion.reasoningContent});
    return result;
  } catch (error) {
    emit({type:'error',content:options.signal?.aborted ? '요청을 중지했습니다.' : '모델 요청을 완료하지 못했습니다.'});
    throw error;
  }
}
module.exports = {createGenerationActivity,generationCompletion};
