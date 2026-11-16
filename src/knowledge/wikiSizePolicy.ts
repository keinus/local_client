const { checkAbort, fail, hash } = require('./contracts');
const { createCompositionTokenizer } = require('./compositionTokenizer');
const { fetchLmStudioModels, loadedModelContext } = require('../lmStudioContext');

const TARGET_WIKI_TOKENS = 16000;
const MAX_WIKI_TOKENS = 20000;
const digest = /^[a-f0-9]{64}$/;

function tokenizerKey(value) {
  return value ? [value.provider, value.model, value.modelPath, value.endpointHash] : null;
}
function policyKey(policy) {
  return hash(JSON.stringify([policy.version, policy.targetTokens, policy.maxTokens, policy.model, policy.endpointHash, tokenizerKey(policy.tokenizer)]));
}
function validPolicy(policy) {
  return policy?.version === 1 && policy.targetTokens === TARGET_WIKI_TOKENS && policy.maxTokens === MAX_WIKI_TOKENS &&
    typeof policy.model === 'string' && Boolean(policy.model) && digest.test(policy.endpointHash) &&
    (policy.tokenizer === null || policy.tokenizer?.provider === 'lmstudio' && policy.tokenizer.model === policy.model &&
      policy.tokenizer.endpointHash === policy.endpointHash && typeof policy.tokenizer.modelPath === 'string' && Boolean(policy.tokenizer.modelPath));
}
function metadataHash(item) {
  return hash(JSON.stringify([item.title, item.summary ?? '', item.tags ?? []]));
}
function sizeInput(item) {
  return JSON.stringify([item.title, item.summary ?? '', item.tags ?? [], item.body]);
}
function validateWikiSizeReceipt(item, sizePolicy = item?.sizePolicy, sizeReceipt = item?.sizeReceipt): any {
  if (!validPolicy(sizePolicy) || !item || typeof item.body !== 'string' || !sizeReceipt || sizeReceipt.version !== 1 ||
      sizeReceipt.policyHash !== policyKey(sizePolicy) || sizeReceipt.bodyHash !== hash(item.body) || sizeReceipt.metadataHash !== metadataHash(item) ||
      !Number.isSafeInteger(sizeReceipt.tokens) || sizeReceipt.tokens < 0) return { status: 'unverified' };
  const { method, tokens } = sizeReceipt;
  if (method === 'model-tokenizer' && !sizePolicy.tokenizer || method === 'utf8-upper-bound' && tokens !== Buffer.byteLength(sizeInput(item)) ||
      !['model-tokenizer', 'utf8-upper-bound'].includes(method)) return { status: 'unverified' };
  if (tokens > sizePolicy.maxTokens && method === 'utf8-upper-bound') return { status: 'unverified' };
  return { status: tokens > sizePolicy.maxTokens ? 'over_limit' : 'verified', method, tokens, remaining: sizePolicy.maxTokens - tokens };
}
function measureWikiSizeConservatively(item, sizePolicy = item?.sizePolicy): any {
  if (!validPolicy(sizePolicy) || typeof item?.body !== 'string') return { status: 'unverified', sizePolicy };
  const method = 'utf8-upper-bound', tokens = Buffer.byteLength(sizeInput(item));
  if (tokens > sizePolicy.maxTokens) return { status: 'unverified', sizePolicy, method, tokens: null, upperBound: tokens, remaining: null };
  const sizeReceipt = { version: 1, method, policyHash: policyKey(sizePolicy), bodyHash: hash(item.body), metadataHash: metadataHash(item), tokens };
  return { ...validateWikiSizeReceipt(item, sizePolicy, sizeReceipt), sizePolicy, sizeReceipt };
}

async function createWikiSizeMeter(options: any = {}) {
  const { runtime, signal } = options;
  const previous = options.sizePolicy;
  checkAbort(signal);
  if (previous && !validPolicy(previous)) fail('knowledge_wiki_agent_invalid_size_policy');
  if (!previous && (!runtime?.baseUrl || !runtime?.model)) fail('knowledge_llm_not_configured');
  const endpointHash = runtime?.baseUrl ? hash(runtime.baseUrl) : '';
  const sameConnection = !previous || previous.model === runtime?.model && previous.endpointHash === endpointHash;
  let tokenizer = null;
  let loaded = options.loaded;
  if (sameConnection) {
    if (options.tokenizer !== undefined) tokenizer = options.tokenizer;
    else {
      loaded ??= await fetchLmStudioModels(runtime, { fetchImpl: runtime.fetchImpl, signal });
      tokenizer = await createCompositionTokenizer(runtime, loaded, signal);
    }
  }
  const observedTokenizer = tokenizer?.identity || null;
  if (tokenizer && (observedTokenizer?.model !== runtime.model || observedTokenizer?.endpointHash !== endpointHash ||
      (previous?.tokenizer && JSON.stringify(tokenizerKey(observedTokenizer)) !== JSON.stringify(tokenizerKey(previous.tokenizer))))) {
    await tokenizer.close();
    tokenizer = null;
  }
  const sizePolicy = previous ? { ...previous, tokenizer: previous.tokenizer || tokenizer?.identity || null }
    : { version: 1, targetTokens: TARGET_WIKI_TOKENS, maxTokens: MAX_WIKI_TOKENS, model: runtime.model,
      endpointHash, tokenizer: tokenizer?.identity || null };
  const cache = new Map<string, any>();
  async function close() {
    const active = tokenizer;
    tokenizer = null;
    await active?.close();
  }
  async function countInput(messages) {
    checkAbort(signal);
    if (!tokenizer) return null;
    try { return await tokenizer.countMessages(messages); }
    catch (error) { await close(); checkAbort(signal); return null; }
  }
  async function measure(item): Promise<any> {
    checkAbort(signal);
    const bodyHash = hash(item.body), metaHash = metadataHash(item);
    const key = bodyHash + ':' + metaHash;
    if (cache.has(key)) return cache.get(key);
    const content = sizeInput(item);
    let tokens;
    if (tokenizer) {
      try { tokens = await tokenizer.countText(content); }
      catch (error) { await close(); checkAbort(signal); }
    }
    checkAbort(signal);
    const sizeReceipt = { version: 1, method: 'model-tokenizer', policyHash: policyKey(sizePolicy), bodyHash, metadataHash: metaHash, tokens };
    const result = Number.isSafeInteger(tokens) && tokens >= 0
      ? { ...validateWikiSizeReceipt(item, sizePolicy, sizeReceipt), sizePolicy, sizeReceipt }
      : measureWikiSizeConservatively(item, sizePolicy);
    if (cache.size >= 256) cache.clear();
    cache.set(key, result);
    return result;
  }
  return { sizePolicy, observedTokenizer, contextWindowTokens: loadedModelContext(loaded, runtime?.model)?.contextWindowTokens,
    measure, countInput, close };
}

async function measureWikiSize(item, options: any = {}) {
  const meter = await createWikiSizeMeter({ ...options, sizePolicy: options.sizePolicy ?? item.sizePolicy });
  try { return await meter.measure(item); }
  finally { await meter.close(); }
}

module.exports = { TARGET_WIKI_TOKENS, MAX_WIKI_TOKENS, createWikiSizeMeter, measureWikiSize, measureWikiSizeConservatively, validateWikiSizeReceipt };
