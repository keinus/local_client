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
  const providerText = read('src/chatService.ts');
  const wikiSchema = read('src/wiki/schema.ts');
  const wikiWrites = read('src/wiki/documentWrites.ts');
  assert(countMatches(mainText, /\binitializeAppDb\(/g) === 1, 'main should initialize sqlite once');
  assert(countMatches(mainText, /\binitWiki\(/g) === 1, 'main should initialize wiki once');
  assert(
    countMatches(mainText, /\bcloseAllAppDbsFn\(\)/g) === 1 &&
      countMatches(mainText, /closeAllAppDbsFn:\s*closeAllAppDbs/g) === 1,
    'main should close/flush sqlite once through the lifecycle handler'
  );
  assert(
    countMatches(mainText, /\bcloseWikiSearchDbsFn\(\)/g) === 1 &&
      countMatches(mainText, /closeWikiSearchDbsFn:\s*closeWikiSearchDbs/g) === 1,
    'main should close LanceDB search handles once through the lifecycle handler'
  );
  assert(mainText.indexOf('initializeAppDb(') < mainText.indexOf('initWiki('), 'wiki init should run after sqlite init');
  assert(
    countMatches(mainText, /\binstallWikiSearchProjectionHost\(\)/g) === 1 &&
      mainText.indexOf('installWikiSearchProjectionHost()') < mainText.indexOf('initWiki('),
    'main should install the search projection host before Wiki scheduling can start'
  );
  assert(
    countMatches(mainText, /\bcloseWikiSearchProjectionHostFn\(\)/g) === 1 &&
      countMatches(mainText, /closeWikiSearchProjectionHostFn:\s*closeWikiSearchProjectionHost/g) === 1,
    'main should close the search projection process once through the lifecycle handler'
  );
  assert(
    mainText.indexOf('closeWikiSearchProjectionHostFn()') < mainText.indexOf('closeEmbeddingHostFn('),
    'search projection process should close before the shared embedding host'
  );
  assert(
    mainText.indexOf('closeWikiSearchDbsFn()') < mainText.indexOf('closeAllAppDbsFn()'),
    'LanceDB handles should close before sqlite handles'
  );
  assert(providerText.includes('installWikiSearchProjectionHost()'),
    'standalone provider startup should install the automatic search projection host');

  assert(!wikiSchema.includes('CREATE VIRTUAL TABLE'), 'SQLite should not create search FTS tables');
  assert(!wikiSchema.includes('vector_sync_queue'), 'SQLite should not create the removed vector queue');
  assert(wikiWrites.includes('createDocDeleteStatements'), 'bulk wiki deletes should reuse prepared statements');
  assert(wikiWrites.includes('deleteStatements'), 'deleteDocRow should accept reusable delete statements');

  for (const file of [
    'src/ipc.ts',
    'src/chatService.ts',
    'src/agentic/codexRunService.ts',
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
