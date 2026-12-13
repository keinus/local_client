/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let extractorInputs: string[][] = [];
let pipelineLoadAttempts: any[] = [];
let extractorCalls = 0;

function createFakeE5Root() {
  const root = tempDataRoot('local-rag-e5-models');
  const modelDir = path.join(root, 'exp-models', 'dragonkue-KoEn-E5-Tiny-ONNX');
  fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'special_tokens_map.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model.onnx'), 'fake', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'fake', 'utf8');
  return root;
}

function e5Config(device, dtype) {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 999,
      embeddingDevice: device,
      embeddingDtype: dtype,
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
      pipeline: async (task, model, options) => {
        pipelineLoadAttempts.push({ task, model, options });
        assert(task === 'feature-extraction', `unexpected pipeline task ${task}`);
        assert(model === 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX', `unexpected pipeline model ${model}`);
        assert(options?.device === 'cpu', `E5 pipeline should load on cpu, got ${options?.device}`);
        assert(options?.dtype === 'q8', `E5 pipeline should use q8, got ${options?.dtype}`);
        return async (inputs, callOptions) => {
          extractorCalls += 1;
          const rows = Array.isArray(inputs) ? inputs : [inputs];
          extractorInputs.push(rows.map((row) => String(row || '')));
          assert(callOptions?.pooling === 'mean', 'E5 extraction should use mean pooling');
          assert(callOptions?.normalize === true, 'E5 extraction should normalize outputs');
          assert(callOptions?.truncation === true, 'E5 extraction should truncate at max length');
          assert(callOptions?.max_length === 512, `E5 max length should be 512, got ${callOptions?.max_length}`);
          const dims = 384;
          const data: number[] = [];
          for (let row = 0; row < rows.length; row += 1) {
            for (let col = 0; col < dims; col += 1) {
              data.push(col === row ? 2 : 1);
            }
          }
          return { data: Float32Array.from(data), dims: [rows.length, dims] };
        };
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
  const root = createFakeE5Root();
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = root;
  try {
    const config = e5Config('webgpu', 'fp32');
    const support = getWikiVectorSupportStatus(config);
    assert(support.embeddingModel === 'exp-models/dragonkue-KoEn-E5-Tiny-ONNX', `support should report Korean E5, got ${support.embeddingModel}`);
    assert(support.embeddingDimensions === 384, `support should report 384 dims, got ${support.embeddingDimensions}`);
    assert(support.embeddingDevice === 'cpu' && support.embeddingDtype === 'q8',
      `legacy settings should resolve to CPU Q8: ${JSON.stringify(support)}`);

    const [queryVector] = await embedTexts(['한국어 English query'], config, { inputType: 'query' });
    assert(queryVector.length === 384, `E5 should return 384 dims, got ${queryVector.length}`);
    const norm = Math.sqrt(queryVector.reduce((sum, value) => sum + value * value, 0));
    assert(Math.abs(norm - 1) < 0.0001, `E5 vector should be normalized, got ${norm}`);
    assert(pipelineLoadAttempts.length === 1, `only the CPU Q8 pipeline should load, got ${pipelineLoadAttempts.length} attempts`);
    assert(extractorInputs[0][0].startsWith('query: '), `query prefix missing: ${extractorInputs[0][0]}`);

    const [docVector] = await embedTexts(['문서 본문'], e5Config('auto', 'q4'), { inputType: 'document' });
    assert(docVector.length === 384, `document embedding should return 384 dims, got ${docVector.length}`);
    assert(extractorInputs[1][0].startsWith('passage: '), `document prefix missing: ${extractorInputs[1][0]}`);
    assert(extractorCalls === 2, `cached CPU extractor should serve both calls, got ${extractorCalls}`);
    assert(pipelineLoadAttempts.length === 1, 'legacy settings should share the CPU Q8 pipeline');

    const postLoadSupport = getWikiVectorSupportStatus(config);
    assert(postLoadSupport.embeddingRuntimeDevice === 'cpu', `runtime device should report cpu, got ${postLoadSupport.embeddingRuntimeDevice}`);

    fs.unlinkSync(path.join(root, 'exp-models', 'dragonkue-KoEn-E5-Tiny-ONNX', 'onnx', 'model_quantized.onnx'));
    const missing = getWikiVectorSupportStatus(config);
    assert(!missing.embeddingEnabled && missing.reason === 'local_transformers_model_missing',
      `legacy FP32 files must not satisfy model availability: ${JSON.stringify(missing)}`);

    console.log(JSON.stringify({ ok: true, attempts: pipelineLoadAttempts.length, runtime: postLoadSupport.embeddingRuntimeDevice }));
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
