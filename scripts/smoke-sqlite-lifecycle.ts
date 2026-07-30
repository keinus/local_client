/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function countMatches(text, pattern) {
  return (text.match(pattern) || []).length;
}

function assertNoRuntimeCall(relativePath, callName, allowed = []) {
  const text = read(relativePath);
  const lines = text.split(/\r?\n/);
  const bad = [];
  lines.forEach((line, index) => {
    if (!line.includes(`${callName}(`)) return;
    if (allowed.some((snippet) => line.includes(snippet))) return;
    bad.push(`${relativePath}:${index + 1}:${line.trim()}`);
  });
  assert(bad.length === 0, `${callName} should not run outside app lifecycle:\n${bad.join('\n')}`);
}

function main() {
  const mainText = read('main.ts');
  const providerText = read('src/providerServer.ts');
  const wikiStoreText = read('src/wikiStore.ts');
  const sqliteText = read('src/sqliteDb.ts');
  assert(countMatches(mainText, /\binitializeAppDb\(/g) === 1, 'main should initialize sqlite once');
  assert(countMatches(mainText, /\binitWiki\(/g) === 1, 'main should initialize wiki once');
  assert(
    countMatches(mainText, /\bcloseAllAppDbsFn\(\)/g) === 1 &&
      countMatches(mainText, /closeAllAppDbsFn:\s*closeAllAppDbs/g) === 1,
    'main should close/flush sqlite once through the lifecycle handler'
  );
  assert(
    countMatches(mainText, /\bcloseWikiVectorDbsFn\(\)/g) === 1 &&
      countMatches(mainText, /closeWikiVectorDbsFn:\s*closeWikiVectorDbs/g) === 1,
    'main should close LanceDB handles once through the lifecycle handler'
  );
  assert(mainText.indexOf('initializeAppDb(') < mainText.indexOf('initWiki('), 'wiki init should run after sqlite init');
  assert(
    countMatches(mainText, /\binstallWikiVectorDrainHost\(\)/g) === 1 &&
      mainText.indexOf('installWikiVectorDrainHost()') < mainText.indexOf('initWiki('),
    'main should install the vector drain host before Wiki scheduling can start'
  );
  assert(
    countMatches(mainText, /\bcloseWikiVectorDrainHostFn\(\)/g) === 1 &&
      countMatches(mainText, /closeWikiVectorDrainHostFn:\s*closeWikiVectorDrainHost/g) === 1,
    'main should close the vector drain process once through the lifecycle handler'
  );
  assert(
    mainText.indexOf('closeWikiVectorDrainHostFn()') < mainText.indexOf('closeEmbeddingHostFn('),
    'vector drain process should close before the shared embedding host'
  );
  assert(
    mainText.indexOf('closeWikiVectorDbsFn()') < mainText.indexOf('closeAllAppDbsFn()'),
    'LanceDB handles should close before sqlite handles'
  );
  assert(providerText.includes('installWikiVectorDrainHost()'),
    'standalone provider startup should install the automatic vector drain host');

  assert(wikiStoreText.includes('FTS_REBUILD_BATCH_SIZE'), 'wiki FTS rebuild should use a named batch size');
  assert(!wikiStoreText.includes("const docs = db.prepare('SELECT * FROM wiki_docs').all();"), 'wiki FTS rebuild should not load every doc at once');
  assert(wikiStoreText.includes('createDocDeleteStatements'), 'bulk wiki deletes should reuse prepared statements');
  assert(wikiStoreText.includes('deleteStatements'), 'deleteDocRow should accept reusable delete statements');
  assert(sqliteText.includes('optimizeFts is only called from explicit maintenance'), 'FTS optimize policy should be documented near maintenance');

  for (const file of [
    'src/ipc.ts',
    'src/providerServer.ts',
    'src/agentic/toolRegistry.ts',
    'src/workers/ragWorker.ts'
  ]) {
    assertNoRuntimeCall(file, 'flushAppDb');
    assertNoRuntimeCall(file, 'closeAppDb');
    assertNoRuntimeCall(file, 'initWiki');
  }

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
