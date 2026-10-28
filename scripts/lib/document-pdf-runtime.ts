const fs = require('node:fs');
const path = require('node:path');
const { atomic } = require('../../src/agentic/documentOrganizationStore');

function pdfPython(root) {
  if (process.env.DOCUMENT_PDF_PYTHON) return process.env.DOCUMENT_PDF_PYTHON;
  const file = path.join(root, 'evaluation-runtime.json');
  if (fs.existsSync(file)) {
    const python = JSON.parse(fs.readFileSync(file, 'utf8')).pythonExecutable;
    if (typeof python === 'string' && python.trim()) return python;
  }
  return 'python';
}

function advertisedGenerationMetadata(model) {
  const values = model?.capabilities?.reasoning?.allowed_options;
  if (!Array.isArray(values)) return {};
  // A boolean on/off switch is not evidence of graded reasoning support.
  const efforts = values.filter(value => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value));
  if (values.includes('off') && !efforts.includes('none')) efforts.unshift('none');
  return { reasoningEfforts: efforts, thinkingMandatory: !values.includes('off') && !values.includes('none') };
}

function isPdfRuntimeUnavailable(error) {
  return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket hang up|provider_stream_error|model is unloaded|model.{0,40}not (?:currently )?loaded|engine.{0,40}(?:exited|unavailable)|request_failed:503/i.test(String(error?.message || error));
}

async function evaluationRuntime(root, contextWindowTokens) {
  if (!process.env.REAL_LLM_BASE_URL || !process.env.REAL_LLM_MODEL) throw new Error('document_eval_requires_explicit_provider_and_model');
  const runtime: any = { baseUrl: process.env.REAL_LLM_BASE_URL,
    model: process.env.REAL_LLM_MODEL, token: process.env.REAL_LLM_API_KEY || '', timeoutMs: 600000,
    contextWindowProvider: process.env.REAL_LLM_PROVIDER || 'lmstudio', contextWindowTokens };
  if (runtime.contextWindowProvider !== 'lmstudio') return runtime;
  // Read-only discovery. Do not load, unload or reconfigure the user's server.
  const url = new URL('/api/v1/models', runtime.baseUrl);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000),
    ...(runtime.token ? { headers: { Authorization: `Bearer ${runtime.token}` } } : {}) });
  if ([404, 405].includes(response.status)) return runtime; // Other OpenAI-compatible providers need not expose LM Studio's catalog.
  if (!response.ok) throw new Error(`pdf_model_metadata_failed:${response.status}`);
  const catalog = await response.json();
  const model = catalog.models?.find(row => row.key === runtime.model || row.loaded_instances?.some(instance => instance.id === runtime.model));
  if (!model) throw new Error(`pdf_model_metadata_missing:${runtime.model}`);
  runtime.modelMeta = advertisedGenerationMetadata(model);
  const instances = model.loaded_instances || [];
  const exact = instances.find(instance => instance.id === runtime.model);
  const limits = (exact ? [exact] : instances).map(instance => Number(instance.config?.context_length)).filter(value => value > 0);
  if (limits.length) runtime.contextWindowTokens = Math.min(contextWindowTokens, ...limits);
  const snapshot = { observedAt: new Date().toISOString(), baseUrl: runtime.baseUrl, model: runtime.model, metadata: model,
    generationMetadata: runtime.modelMeta, contextWindowTokens: runtime.contextWindowTokens, requestedContextBudget: contextWindowTokens };
  fs.mkdirSync(root, { recursive: true });
  fs.appendFileSync(path.join(root, 'model-runtime-observations.jsonl'), JSON.stringify(snapshot) + '\n');
  atomic(path.join(root, `model-runtime-${contextWindowTokens}.json`), JSON.stringify(snapshot, null, 2));
  return runtime;
}

module.exports = { advertisedGenerationMetadata, evaluationRuntime, pdfRuntime: evaluationRuntime, isPdfRuntimeUnavailable, pdfPython };
