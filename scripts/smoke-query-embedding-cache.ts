const assert = require('node:assert/strict');
const { createQueryEmbeddingCache } = require('../src/queryEmbeddingCache');

async function main() {
  let calls = 0;
  let clock = 0;
  let failed = false;
  const cache = createQueryEmbeddingCache({ maxEntries: 2, ttlMs: 100, now: () => clock,
    runtimeKey: cfg => cfg.embeddingDevice,
    embed: async () => { calls += 1; if (failed) throw new Error('failed'); return [[1, 2, 3]]; } });
  const config = { embeddingProvider: 'local_transformers', embeddingModel: 'model', embeddingDimensions: 3, embeddingDevice: 'cpu' };
  const get = (query = 'first', cfg = config, root = '/cache-a', options = {}) => cache.get(root, query, cfg, options);
  const first = await get();
  assert.equal(first.cacheHit, false);
  first.vector[0] = 99;
  const hit = await get();
  assert.deepEqual(hit.vector, [1, 2, 3]);
  hit.vector[1] = 88;
  assert.deepEqual((await get()).vector, [1, 2, 3]);
  assert.equal(calls, 1);
  assert.equal((await get('First')).cacheHit, false, 'case must not alias a different model input');
  await get('first');
  await get('third');
  assert.equal((await get('first')).cacheHit, true, 'LRU retains the recently used query');
  assert.equal((await get('First')).cacheHit, false, 'bounded cache evicts the least recently used query');
  clock = 101;
  assert.equal((await get('First')).cacheHit, false, 'TTL must expire without being extended by reads');
  for (const update of [{ embeddingModel: 'other' }, { embeddingDimensions: 4 }, { embeddingDtype: 'fp32' }, { embeddingDevice: 'webgpu' }]) {
    assert.equal((await get('First', { ...config, ...update })).cacheHit, false);
  }
  assert.equal((await get('First', config, '/cache-b')).cacheHit, false, 'workspaces must be isolated');
  assert.equal((await get('First', config, '/cache-b', { generation: 2 })).cacheHit, false);
  for (const cfg of [{ ...config, queryEmbeddingCacheEnabled: false }, { ...config, embeddingProvider: 'openai_compatible' }]) {
    assert.equal((await get('disabled', cfg)).cacheHit, false);
    assert.equal((await get('disabled', cfg)).cacheHit, false);
  }
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(get('First', config, '/cache-b', { signal: aborted.signal }), /aborted/);
  failed = true;
  await assert.rejects(get('failed'), /failed/);
  failed = false;
  assert.equal((await get('failed')).cacheHit, false, 'failed requests cannot populate the cache');
  const lateAbort = new AbortController();
  const lateCache = createQueryEmbeddingCache({ runtimeKey: () => 'fake',
    embed: async () => { lateAbort.abort(); return [[1, 2, 3]]; } });
  await assert.rejects(lateCache.get('/cache-a', 'late', config, { signal: lateAbort.signal }), /aborted/);
  cache.clear('/cache-a');
  assert.equal((await get('failed')).cacheHit, false);
  console.log('SMOKE PASS: bounded query embedding cache, identity, expiry, mutation, failure and cancellation');
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error}`); process.exitCode = 1; });
