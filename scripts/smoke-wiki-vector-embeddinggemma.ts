/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let tokenizerInputs: string[][] = [];
let modelLoadAttempts: any[] = [];
let modelCalls = 0;

function createFakeEmbeddingGemmaRoot() {
  const root = tempDataRoot('local-rag-embeddinggemma-models');
  const modelDir = path.join(root, 'onnx-community', 'embeddinggemma-300m-ONNX');
  fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'fake', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx_data'), 'fake', 'utf8');
  return root;
}

function embeddingGemmaConfig(device = 'auto') {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'onnx-community/embeddinggemma-300m-ONNX',
      embeddingDimensions: 512,
      embeddingDevice: device,
      embeddingDtype: 'q8',
      embeddingBaseUrl: '',
      embeddingTokenEnv: '',
      embeddingTimeoutMs: 10000
    }
  };
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@huggingface/transformers') {
    return {
      env: {},
      AutoTokenizer: {
        __factoryName: 'tokenizer',
        from_pretrained: async function fromPretrained(model) {
          assert(this && this.__factoryName === 'tokenizer', 'AutoTokenizer.from_pretrained should be called with its factory context');
          assert(model === 'onnx-community/embeddinggemma-300m-ONNX', `unexpected tokenizer model ${model}`);
          return async (inputs, options) => {
            const rows = Array.isArray(inputs) ? inputs : [inputs];
            tokenizerInputs.push(rows.map((row) => String(row || '')));
            assert(options?.padding === true, 'EmbeddingGemma tokenizer should enable padding');
            return { input_ids: rows.map((_row, index) => [index + 1]) };
          };
        }
      },
      AutoModel: {
        __factoryName: 'model',
        from_pretrained: async function fromPretrained(model, options) {
          assert(this && this.__factoryName === 'model', 'AutoModel.from_pretrained should be called with its factory context');
          modelLoadAttempts.push({ model, options });
          if (options?.device === 'webgpu') {
            throw new Error('simulated webgpu unavailable');
          }
          assert(options?.device === 'cpu', `fallback model should load on cpu, got ${options?.device}`);
          assert(options?.dtype === 'q8', `EmbeddingGemma should use q8, got ${options?.dtype}`);
          return async (tokens) => {
            modelCalls += 1;
            const count = Array.isArray(tokens?.input_ids) ? tokens.input_ids.length : 1;
            const dims = 768;
            const data: number[] = [];
            for (let row = 0; row < count; row += 1) {
              for (let col = 0; col < dims; col += 1) {
                data.push(col === row ? 2 : (col < 512 ? 1 : 0));
              }
            }
            return { sentence_embedding: { data: Float32Array.from(data), dims: [count, dims] } };
          };
        }
      }
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  embedTexts,
  getWikiVectorSupportStatus
} = require('../src/wikiVectorStore');

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeEmbeddingGemmaRoot();
  try {
    const config = embeddingGemmaConfig('auto');
    const support = getWikiVectorSupportStatus(config);
    assert(support.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', `support should report EmbeddingGemma, got ${support.embeddingModel}`);
    assert(support.embeddingDimensions === 512, `support should report 512 dims, got ${support.embeddingDimensions}`);
    assert(support.embeddingDevice === 'auto', `support should report configured auto device, got ${support.embeddingDevice}`);
    assert(support.embeddingDtype === 'q8', `support should report q8 dtype, got ${support.embeddingDtype}`);

    const [queryVector] = await embedTexts(['화성은 어떤 행성인가?'], config, { inputType: 'query' });
    assert(queryVector.length === 512, `EmbeddingGemma should truncate to 512 dims, got ${queryVector.length}`);
    const norm = Math.sqrt(queryVector.reduce((sum, value) => sum + value * value, 0));
    assert(Math.abs(norm - 1) < 0.0001, `truncated vector should be normalized, got ${norm}`);
    assert(modelLoadAttempts.length === 2, `auto device should try webgpu then cpu, got ${modelLoadAttempts.length}`);
    assert(modelLoadAttempts[0].options.device === 'webgpu', `first attempt should be webgpu, got ${modelLoadAttempts[0].options.device}`);
    assert(modelLoadAttempts[1].options.device === 'cpu', `second attempt should be cpu, got ${modelLoadAttempts[1].options.device}`);
    assert(tokenizerInputs[0][0].startsWith('task: search result | query: '), `query prompt missing: ${tokenizerInputs[0][0]}`);

    const [docVector] = await embedTexts(['문서 본문'], config, { inputType: 'document' });
    assert(docVector.length === 512, `document embedding should also truncate to 512 dims, got ${docVector.length}`);
    assert(tokenizerInputs[1][0].startsWith('title: none | text: '), `document prompt missing: ${tokenizerInputs[1][0]}`);
    assert(modelCalls === 2, `cached CPU model should serve both calls, got ${modelCalls}`);

    const postLoadSupport = getWikiVectorSupportStatus(config);
    assert(postLoadSupport.embeddingRuntimeDevice === 'cpu', `runtime device should report cpu fallback, got ${postLoadSupport.embeddingRuntimeDevice}`);
    assert(
      String(postLoadSupport.embeddingDeviceFallbackReason || '').includes('simulated webgpu unavailable'),
      `fallback reason should be surfaced, got ${postLoadSupport.embeddingDeviceFallbackReason}`
    );

    console.log(JSON.stringify({ ok: true, attempts: modelLoadAttempts.length, runtime: postLoadSupport.embeddingRuntimeDevice }));
  } finally {
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
    Module._load = originalLoad;
  }
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
