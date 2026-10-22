const crypto = require('node:crypto');
const path = require('node:path');
const { embedTexts, localEmbeddingRuntimeStatusKey } = require('./wikiVectorStore');

// Cache vectors only, never document hits or revision decisions. Query text is
// hashed rather than retained, and only successful local embeddings are cached.
function createQueryEmbeddingCache({ maxEntries = 256, ttlMs = 300000, now = Date.now,
  embed = embedTexts, runtimeKey = localEmbeddingRuntimeStatusKey } = {}) {
  const entries = new Map();
  const clear = (dataRoot = null) => {
    if (dataRoot == null) return entries.clear();
    const scope = path.resolve(String(dataRoot));
    for (const [key, row] of entries) if (row.scope === scope) entries.delete(key);
  };
  const get = async (dataRoot, query, config, options: any = {}) => {
    if (options.signal?.aborted) throw new Error('embedding_request_aborted');
    const text = String(query);
    const scope = path.resolve(String(dataRoot));
    const enabled = config.queryEmbeddingCacheEnabled !== false && config.embeddingProvider === 'local_transformers'
      && text.length <= 4096;
    const key = enabled ? crypto.createHash('sha256').update(JSON.stringify([scope, text,
      config.embeddingModel, config.embeddingDimensions, config.embeddingDtype, config.embeddingDevice,
      runtimeKey(config), options.generation, 'query'])).digest('hex') : '';
    const found = key && entries.get(key);
    if (found && now() - found.createdAt < ttlMs) {
      entries.delete(key);
      entries.set(key, found);
      return { vector: found.vector.slice(), cacheHit: true };
    }
    if (key) entries.delete(key);
    const [vector] = await embed([text], config, { inputType: 'query', signal: options.signal });
    if (options.signal?.aborted) throw new Error('embedding_request_aborted');
    if (key && (Array.isArray(vector) || ArrayBuffer.isView(vector))) {
      const values = Array.from(vector as any, Number);
      if (values.length > 0 && values.length <= 4096 && values.every(Number.isFinite)) {
        for (const [entryKey, row] of entries) if (now() - row.createdAt >= ttlMs) entries.delete(entryKey);
        entries.set(key, { scope, vector: values, createdAt: now() });
        while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      }
    }
    return { vector, cacheHit: false };
  };
  return { get, clear };
}

module.exports = { createQueryEmbeddingCache };
