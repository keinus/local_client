/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { assert } = require('./wiki-smoke-utils');

const repoRoot = path.resolve(__dirname, '..', '..');
const e5Dir = path.join(repoRoot, 'resources', 'models', 'transformers', 'intfloat', 'multilingual-e5-small');
const gteDir = path.join(repoRoot, 'resources', 'models', 'transformers', 'onnx-community', 'gte-multilingual-reranker-base');
const mainText = fs.readFileSync(path.join(repoRoot, 'main.ts'), 'utf8');
const providerText = fs.readFileSync(path.join(repoRoot, 'src', 'providerServer.ts'), 'utf8');
const afterPackText = fs.readFileSync(path.join(repoRoot, 'scripts', 'electron-after-pack.ts'), 'utf8');

assert(fs.existsSync(path.join(e5Dir, 'onnx', 'model_quantized.onnx')), 'bundled E5 q8 model missing');
assert(!fs.existsSync(path.join(repoRoot, 'src', 'wikiReranker.ts')), 'reranker runtime remains');
assert(!fs.existsSync(gteDir), 'bundled GTE model remains');
assert(!mainText.includes('scheduleWikiRerankerPrewarm'), 'GTE prewarm remains');
assert(!providerText.includes("'./wikiReranker'"), 'provider preloads reranker');
assert(afterPackText.includes('verifyE5EmbeddingModel'), 'E5 after-pack verification missing');
assert(!afterPackText.includes('verifyGteRerankerModel'), 'GTE after-pack verification remains');
console.log(JSON.stringify({ ok: true }));
