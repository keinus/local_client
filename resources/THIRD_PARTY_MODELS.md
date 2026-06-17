# Third-Party Model Notices

오프라인 semantic vector와 rerank 기능을 위해 일부 Hugging Face 모델 파일을
패키지에 포함합니다. 배포 시 이 파일과 관련 라이선스 원문을 함께 유지하세요.

## intfloat/multilingual-e5-small

- 용도: Wiki 벡터 검색의 기본 로컬 semantic embedding
- Product model id: `intfloat/multilingual-e5-small`
- Runtime: `@huggingface/transformers` feature extraction
- Vector dimensions: `384`
- Input policy: query는 `query:`, 문서 chunk는 `passage:` prefix 사용
- Max input length: `512` tokens
- Languages: Hugging Face model card 기준 94 languages
- License: MIT
- Upstream repository: https://huggingface.co/intfloat/multilingual-e5-small
- Transformers.js ONNX q8 export source: https://huggingface.co/Xenova/multilingual-e5-small
- Bundled files:
  - `resources/models/transformers/intfloat/multilingual-e5-small/config.json`
  - `resources/models/transformers/intfloat/multilingual-e5-small/tokenizer.json`
  - `resources/models/transformers/intfloat/multilingual-e5-small/tokenizer_config.json`
  - `resources/models/transformers/intfloat/multilingual-e5-small/special_tokens_map.json`
  - `resources/models/transformers/intfloat/multilingual-e5-small/onnx/model.onnx`
  - `resources/models/transformers/intfloat/multilingual-e5-small/onnx/model_quantized.onnx`
- 함께 배포하는 라이선스 원문:
  - `resources/licenses/MIT.txt`

`onnx/model.onnx`는 `intfloat/multilingual-e5-small`의 ONNX 파일을 사용합니다.
`onnx/model_quantized.onnx`는 portable CPU q8 fallback을 위해
`Xenova/multilingual-e5-small`의 Transformers.js-compatible ONNX export를
같은 runtime model layout에 배치합니다.

## onnx-community/gte-multilingual-reranker-base

- 용도: 로컬 CPU cross-encoder reranking
- Product/runtime model id: `onnx-community/gte-multilingual-reranker-base`
- Upstream original model: `Alibaba-NLP/gte-multilingual-reranker-base`
- Runtime: Transformers.js `AutoTokenizer` + `onnxruntime-node` CPU session
- Default ONNX file: `onnx/model_quantized.onnx`
- Default max length in this app: `512` tokens
- Upstream max input tokens: `8192`
- Languages: upstream model card 기준 70+ languages
- License: Apache-2.0
- ONNX repository: https://huggingface.co/onnx-community/gte-multilingual-reranker-base
- Original repository: https://huggingface.co/Alibaba-NLP/gte-multilingual-reranker-base
- Bundled files:
  - `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/config.json`
  - `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/tokenizer.json`
  - `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/tokenizer_config.json`
  - `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/special_tokens_map.json`
  - `resources/models/transformers/onnx-community/gte-multilingual-reranker-base/onnx/model_quantized.onnx`
- 함께 배포하는 라이선스 원문:
  - `resources/licenses/Apache-2.0.txt`

원본 Alibaba 모델 카드는 Apache-2.0으로 표시하며, ONNX Community 저장소는
Transformers.js/ONNX용 변환 파일을 제공합니다.
