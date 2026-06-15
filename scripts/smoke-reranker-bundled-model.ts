/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const modelDir = path.join(
    repoRoot,
    'resources',
    'models',
    'transformers',
    'woxpas-ai',
    'bge-reranker-v2-m3-onnx'
  );
  const required = [
    'README.md',
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'sentencepiece.bpe.model',
    'verification_int8.json',
    'onnx/model_quantized.onnx'
  ];
  const missing = required.filter((name) => !fs.existsSync(path.join(modelDir, name)));
  assert(!missing.length, `bundled reranker files missing: ${missing.join(', ')}`);

  const configText = fs.readFileSync(path.join(repoRoot, 'src', 'config.ts'), 'utf8');
  const rerankerText = fs.readFileSync(path.join(repoRoot, 'src', 'wikiReranker.ts'), 'utf8');
  const appText = fs.readFileSync(path.join(repoRoot, 'renderer', 'app.ts'), 'utf8');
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
    appText.includes("setChecked('adminWikiRerankAllowRemoteModels', false)"),
    'Admin UI should show remote reranker downloads disabled'
  );
  assert(
    appText.includes('cfg.wiki.rerankAllowRemoteModels = false;'),
    'Admin UI should save reranker remote downloads as disabled'
  );
  assert(
    afterPackText.includes('verifyBgeRerankerModel'),
    'afterPack should verify bundled reranker files'
  );

  console.log(JSON.stringify({ ok: true, modelDir, required: required.length }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
