# Third-Party Model Notices

오프라인 semantic vector와 rerank 기능을 위해 일부 Hugging Face 모델 파일을
패키지에 포함합니다. 배포 시 이 파일과 관련 라이선스 원문을 함께 유지하세요.

## dragonkue/multilingual-e5-small-ko-v2

- 용도: Wiki 벡터 검색의 기본 로컬 semantic embedding
- Product/runtime model id: `dragonkue/multilingual-e5-small-ko-v2`
- Runtime: `@huggingface/transformers` feature extraction
- Vector dimensions: `384`
- Input policy: query는 `query:`, 문서 chunk는 `passage:` prefix 사용
- Max input length: `512` tokens
- Languages: 한국어와 영어
- License: Apache-2.0 (`resources/licenses/Apache-2.0.txt`). 기반 모델 `intfloat/multilingual-e5-small`의 MIT 고지는 `resources/licenses/MIT.txt`에 포함합니다.
- Upstream model revision: [`fcfc26bf355882620c48df58be112275bd756f50`](https://huggingface.co/dragonkue/multilingual-e5-small-ko-v2/tree/fcfc26bf355882620c48df58be112275bd756f50)
- FP32 ONNX export revision: [`f57824feb605e636706fa0e215efa4a20997a163`](https://huggingface.co/pos090011/multilingual-e5-small-ko-v2-onnx/tree/f57824feb605e636706fa0e215efa4a20997a163)
- Bundle directory: `resources/models/transformers/dragonkue/multilingual-e5-small-ko-v2/`

번들에는 모델 설정, 토크나이저, WebGPU 및 CPU용 `onnx/model.onnx`와 CPU용 `onnx/model_quantized.onnx`가 들어 있습니다. Q8 파일은 FP32 ONNX를 ONNX Runtime 1.24.3에서 채널별 동적 QInt8로 양자화했습니다.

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
