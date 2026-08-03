/* eslint-disable no-console */
const path = require('node:path');
const { readRendererSources } = require('./renderer-source-index');
const { rendererFunctionSource } = require('./renderer-ast');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const fs = require('node:fs');
  const configText = fs.readFileSync(path.join(repoRoot, 'src', 'config.ts'), 'utf8');
  const rerankerText = fs.readFileSync(path.join(repoRoot, 'src', 'wikiReranker.ts'), 'utf8');
  const mainText = fs.readFileSync(path.join(repoRoot, 'main.ts'), 'utf8');
  const rendererSources = readRendererSources(repoRoot);
  const readConfigFormSource = rendererFunctionSource(rendererSources, 'readConfigForm');
  const afterPackText = fs.readFileSync(path.join(repoRoot, 'scripts', 'electron-after-pack.ts'), 'utf8');

  assert(
    configText.includes('rerankAllowRemoteModels: false'),
    'default config should disable remote reranker model downloads'
  );
  assert(
    rerankerText.includes('rerankAllowRemoteModels: false'),
    'reranker runtime defaults should disable remote model downloads'
  );
  assert(
    rerankerText.includes('env.allowRemoteModels = false'),
    'reranker runtime should force transformers remote downloads off'
  );
  assert(
    rerankerText.includes("require('onnxruntime-node')"),
    'reranker runtime should use direct onnxruntime-node execution'
  );
  assert(
    rerankerText.includes('function prewarmWikiReranker') && mainText.includes('scheduleWikiRerankerPrewarm'),
    'app startup should prewarm the bundled reranker in the background'
  );
  assert(
    readConfigFormSource.includes('cfg.wiki.rerankAllowRemoteModels = false;'),
    'Admin UI should save reranker remote downloads as disabled'
  );
  assert(
    afterPackText.includes('verifyGteRerankerModel'),
    'afterPack should verify bundled reranker files'
  );

  console.log(JSON.stringify({ ok: true, model: 'onnx-community/gte-multilingual-reranker-base' }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
