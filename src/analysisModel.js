const { buildChatCompletionUrls } = require('./modelCatalog');
const { fetchWithTimeout } = require('./fetchUtils');

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function canUseModelRuntime(runtime = {}) {
  return Boolean(String(runtime.baseUrl || '').trim() && String(runtime.model || '').trim());
}

async function modelJsonChat({ runtime, systemPrompt, userPrompt, timeoutCode = 'agentic_analysis_timeout' }) {
  if (!canUseModelRuntime(runtime)) {
    throw new Error('agentic_analysis_model_unavailable');
  }

  let fallback = null;
  for (const url of buildChatCompletionUrls(runtime.baseUrl)) {
    const resp = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(runtime.token ? { Authorization: `Bearer ${runtime.token}` } : {})
        },
        body: JSON.stringify({
          model: runtime.model,
          stream: false,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      },
      Number(runtime.timeoutMs || 60000),
      timeoutCode
    );

    if (resp.ok) {
      const body = await resp.json();
      const content = body?.choices?.[0]?.message?.content;
      const parsed = extractJson(content);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('agentic_analysis_invalid_json');
      }
      return parsed;
    }

    if (resp.status === 404 || resp.status === 405) {
      fallback = resp;
      continue;
    }
    const detail = await resp.text();
    throw new Error(`agentic_analysis_request_failed:${resp.status}:${detail.slice(0, 256)}`);
  }

  if (fallback) {
    throw new Error(`agentic_analysis_request_failed:${fallback.status}`);
  }
  throw new Error('agentic_analysis_request_failed');
}

module.exports = {
  extractJson,
  canUseModelRuntime,
  modelJsonChat
};
