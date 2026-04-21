const fs = require('node:fs');
const path = require('node:path');

const BUNDLED_NOMIC_EMBEDDING_MODEL_ID = 'nomic-ai/nomic-embed-text-v1.5';
const BUNDLED_NOMIC_EMBEDDING_DTYPE = 'uint8';
const BUNDLED_NOMIC_EMBEDDING_VERSION = 'builtin-nomic-v1.5-uint8';

const REQUIRED_MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'vocab.txt',
  path.join('onnx', 'model_uint8.onnx')
];

function withTrailingSep(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.endsWith(path.sep) ? text : `${text}${path.sep}`;
}

function candidateModelRoots() {
  const out = [];
  const explicit = String(process.env.LOCAL_RAG_MODEL_ROOT || '').trim();
  if (explicit) out.push(explicit);
  if (String(process.resourcesPath || '').trim()) {
    out.push(path.join(process.resourcesPath, 'models'));
  }
  out.push(path.join(__dirname, '..', 'models'));
  return [...new Set(out.map((value) => path.resolve(value)))];
}

function resolveBundledModelsRoot() {
  const candidates = candidateModelRoots();
  for (const root of candidates) {
    if (fs.existsSync(path.join(root, 'nomic-ai', 'nomic-embed-text-v1.5'))) {
      return root;
    }
  }
  return candidates[0];
}

function resolveBundledModelDir(modelId = BUNDLED_NOMIC_EMBEDDING_MODEL_ID) {
  return path.join(resolveBundledModelsRoot(), ...String(modelId || '').split('/'));
}

function getMissingBundledModelFiles(modelId = BUNDLED_NOMIC_EMBEDDING_MODEL_ID) {
  const dir = resolveBundledModelDir(modelId);
  return REQUIRED_MODEL_FILES.filter((file) => !fs.existsSync(path.join(dir, file)));
}

function hasBundledNomicModel() {
  return getMissingBundledModelFiles().length === 0;
}

function describeBundledNomicModelError() {
  const dir = resolveBundledModelDir();
  const missing = getMissingBundledModelFiles();
  if (missing.length === 0) return '';
  return `bundled_model_missing:${dir}:${missing.join(',')}`;
}

module.exports = {
  BUNDLED_NOMIC_EMBEDDING_MODEL_ID,
  BUNDLED_NOMIC_EMBEDDING_DTYPE,
  BUNDLED_NOMIC_EMBEDDING_VERSION,
  REQUIRED_MODEL_FILES,
  withTrailingSep,
  resolveBundledModelsRoot,
  resolveBundledModelDir,
  getMissingBundledModelFiles,
  hasBundledNomicModel,
  describeBundledNomicModelError
};
