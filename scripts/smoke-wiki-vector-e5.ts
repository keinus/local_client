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
  const modelDir = path.join(root, 'dragonkue', 'multilingual-e5-small-ko-v2');
  fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'special_tokens_map.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model.onnx'), 'fake', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'fake', 'utf8');
  return root;
}

function e5Config(device = 'auto') {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 999,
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
      pipeline: async (task, model, options) => {
        pipelineLoadAttempts.push({ task, model, options });
        assert(task === 'feature-extraction', `unexpected pipeline task ${task}`);
        assert(model === 'dragonkue/multilingual-e5-small-ko-v2', `unexpected pipeline model ${model}`);
        if (options?.device === 'webgpu') {
          assert(options?.dtype === 'fp32', `webgpu E5 should use fp32, got ${options?.dtype}`);
          throw new Error('simulated webgpu unavailable');
        }
        assert(options?.device === 'cpu', `fallback pipeline should load on cpu, got ${options?.device}`);
        assert(options?.dtype === 'q8', `CPU E5 fallback should use q8, got ${options?.dtype}`);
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
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeE5Root();
  try {
    const config = e5Config('auto');
    const support = getWikiVectorSupportStatus(config);
    assert(support.embeddingModel === 'dragonkue/multilingual-e5-small-ko-v2', `support should report Korean E5, got ${support.embeddingModel}`);
    assert(support.embeddingDimensions === 384, `support should report 384 dims, got ${support.embeddingDimensions}`);
    assert(support.embeddingDevice === 'auto', `support should report configured auto device, got ${support.embeddingDevice}`);

    const [queryVector] = await embedTexts(['한국어 English query'], config, { inputType: 'query' });
    assert(queryVector.length === 384, `E5 should return 384 dims, got ${queryVector.length}`);
    const norm = Math.sqrt(queryVector.reduce((sum, value) => sum + value * value, 0));
    assert(Math.abs(norm - 1) < 0.0001, `E5 vector should be normalized, got ${norm}`);
    assert(pipelineLoadAttempts.length === 2, `auto device should try webgpu then cpu, got ${pipelineLoadAttempts.length}`);
    assert(pipelineLoadAttempts[0].options.device === 'webgpu', `first attempt should be webgpu, got ${pipelineLoadAttempts[0].options.device}`);
    assert(pipelineLoadAttempts[1].options.device === 'cpu', `second attempt should be cpu, got ${pipelineLoadAttempts[1].options.device}`);
    assert(extractorInputs[0][0].startsWith('query: '), `query prefix missing: ${extractorInputs[0][0]}`);

    const [docVector] = await embedTexts(['문서 본문'], config, { inputType: 'document' });
    assert(docVector.length === 384, `document embedding should return 384 dims, got ${docVector.length}`);
    assert(extractorInputs[1][0].startsWith('passage: '), `document prefix missing: ${extractorInputs[1][0]}`);
    assert(extractorCalls === 2, `cached CPU extractor should serve both calls, got ${extractorCalls}`);

    const postLoadSupport = getWikiVectorSupportStatus(config);
    assert(postLoadSupport.embeddingRuntimeDevice === 'cpu', `runtime device should report cpu fallback, got ${postLoadSupport.embeddingRuntimeDevice}`);
    assert(
      String(postLoadSupport.embeddingDeviceFallbackReason || '').includes('simulated webgpu unavailable'),
      `fallback reason should be surfaced, got ${postLoadSupport.embeddingDeviceFallbackReason}`
    );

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
