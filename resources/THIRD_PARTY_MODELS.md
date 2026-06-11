# 서드파티 모델 고지

이 앱은 오프라인 사용을 위해 로컬 reranker 모델 파일을 선택적으로 함께 배포할 수 있습니다.

## woxpas-ai/bge-reranker-v2-m3-onnx

- 용도: 로컬 CPU cross-encoder reranking
- 앱 기본 dtype: `q8`
- ONNX export 저장소: https://huggingface.co/woxpas-ai/bge-reranker-v2-m3-onnx
- 원본 모델 저장소: https://huggingface.co/BAAI/bge-reranker-v2-m3
- ONNX export 모델 카드의 라이선스 메타데이터: MIT
- 원본 BAAI 모델 카드의 라이선스 메타데이터: Apache-2.0
- 함께 배포하는 라이선스 원문:
  - `resources/licenses/MIT.txt`
  - `resources/licenses/Apache-2.0.txt`

ONNX export 모델 카드는 이 모델이 `BAAI/bge-reranker-v2-m3`의 ONNX export이며,
라이선스를 MIT로 표시합니다. 원본 BAAI 모델 카드는 Apache-2.0으로 표시합니다.
두 라이선스 모두 permissive 계열이라 모델 파일을 포함한 배포는 가능한 것으로
판단됩니다. 다만 라이선스 메타데이터가 서로 다르므로, 모델 파일을 실제 배포물에
포함할 때는 이 고지, 출처 URL, 원본 attribution/citation 정보, MIT 및 Apache-2.0
라이선스 원문을 함께 보존하는 방식을 권장합니다.

확인 시점 기준으로 ONNX export 저장소와 원본 BAAI reranker 저장소의 파일 목록에는
별도 `LICENSE` 파일이 없습니다. 따라서 배포물은 모델 카드의 라이선스 메타데이터와
이 고지 파일, 표준 라이선스 원문을 함께 포함해 추적 가능성을 유지합니다.

모델 카드의 권장 인용:

```bibtex
@misc{li2023makinglargelanguagemodels,
  title  = {Making Large Language Models A Better Foundation For Dense Retrieval},
  author = {Chaofan Li and Zheng Liu and Shitao Xiao and Yingxia Shao},
  year   = {2023},
  eprint = {2312.15503},
  archivePrefix = {arXiv},
  primaryClass  = {cs.CL},
  url    = {https://arxiv.org/abs/2312.15503}
}
```

## onnx-community/embeddinggemma-300m-ONNX

- Purpose: Default local semantic embedding for Wiki vector search
- Runtime repository: https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX
- Upstream model documentation: https://ai.google.dev/gemma/docs/embeddinggemma
- Product/runtime model id: `onnx-community/embeddinggemma-300m-ONNX`
- Vector dimensions: `512`
- Runtime: `@huggingface/transformers` tokenizer/model, device `auto`, q8 ONNX
- License: Gemma license as declared by the ONNX Community Hugging Face model card
- Bundled files:
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/config.json`
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/tokenizer.json`
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/tokenizer_config.json`
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/special_tokens_map.json`
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/onnx/model_quantized.onnx`
  - `resources/models/transformers/onnx-community/embeddinggemma-300m-ONNX/onnx/model_quantized.onnx_data`

The Gemma license is not a permissive open source license. Keep this source notice
and the upstream model/license references with packaged builds.

## BAAI/bge-m3 via Xenova/bge-m3

- 용도: Local CPU semantic embedding for Wiki vector search
- Runtime repository: https://huggingface.co/Xenova/bge-m3
- Upstream model repository: https://huggingface.co/BAAI/bge-m3
- Packaged runtime model id: `Xenova/bge-m3`
- Product model name: `BAAI/bge-m3`
- Vector dimensions: `1024`
- Runtime: `@huggingface/transformers` feature extraction, CPU, q8 ONNX
- License: MIT as declared by both the Xenova ONNX export repository and the upstream BAAI model card
- Bundled files:
  - `resources/models/transformers/Xenova/bge-m3/config.json`
  - `resources/models/transformers/Xenova/bge-m3/tokenizer.json`
  - `resources/models/transformers/Xenova/bge-m3/tokenizer_config.json`
  - `resources/models/transformers/Xenova/bge-m3/special_tokens_map.json`
  - `resources/models/transformers/Xenova/bge-m3/onnx/model_quantized.onnx`

Recommended citation:

```bibtex
@misc{chen2024bgem3embeddingmultilingualmultifunctionality,
  title         = {BGE M3-Embedding: Multi-Lingual, Multi-Functionality, Multi-Granularity Text Embeddings Through Self-Knowledge Distillation},
  author        = {Jianlv Chen and Shitao Xiao and Peitian Zhang and Kun Luo and Defu Lian and Zheng Liu},
  year          = {2024},
  eprint        = {2402.03216},
  archivePrefix = {arXiv},
  primaryClass  = {cs.CL},
  url           = {https://arxiv.org/abs/2402.03216}
}
```
