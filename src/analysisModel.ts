const {
  canUseModelRuntime,
  chatJson
} = require('./llmClient');

async function modelJsonChat({ runtime, systemPrompt, userPrompt, timeoutCode = 'agentic_analysis_timeout', signal = null, onActivity = null }) {
  try {
    return await chatJson({
      runtime,
      systemPrompt,
      userPrompt,
      timeoutCode,
      signal,
      onActivity,
      unavailableCode: 'agentic_analysis_model_unavailable',
      maxContinuations: 1,
      temperature: 0.1
    });
  } catch (err) {
    const message = String(err?.message || err || '');
    if (message.startsWith('llm_json_request_failed:')) {
      throw new Error(message.replace(/^llm_json_request_failed:/, 'agentic_analysis_request_failed:'));
    }
    if (message.startsWith('llm_json_invalid')) {
      throw new Error('agentic_analysis_invalid_json');
    }
    throw err;
  }
}

module.exports = {
  canUseModelRuntime,
  modelJsonChat
};
