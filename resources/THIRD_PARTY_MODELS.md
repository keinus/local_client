# Third-Party Model Notices

이 앱은 오프라인 기능을 위해 일부 모델 파일을 패키지에 포함할 수 있습니다.
배포 시 이 파일과 관련 라이선스 원문을 함께 유지하세요.

## woxpas-ai/bge-reranker-v2-m3-onnx

- 용도: 로컬 CPU cross-encoder reranking
- 기본 dtype: `q8`
- ONNX export 저장소: https://huggingface.co/woxpas-ai/bge-reranker-v2-m3-onnx
- 원본 모델 저장소: https://huggingface.co/BAAI/bge-reranker-v2-m3
- ONNX export 모델 카드 라이선스: MIT
- 원본 BAAI 모델 카드 라이선스: Apache-2.0
- Bundled files:
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/README.md`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/config.json`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/tokenizer.json`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/tokenizer_config.json`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/special_tokens_map.json`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/sentencepiece.bpe.model`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/verification_int8.json`
  - `resources/models/transformers/woxpas-ai/bge-reranker-v2-m3-onnx/onnx/model_quantized.onnx`
- 함께 배포하는 라이선스 원문:
  - `resources/licenses/MIT.txt`
  - `resources/licenses/Apache-2.0.txt`

ONNX export 모델 카드는 이 모델이 `BAAI/bge-reranker-v2-m3`의 ONNX export이며
라이선스를 MIT로 표시합니다. 원본 BAAI 모델 카드는 Apache-2.0으로 표시합니다.
두 라이선스 모두 permissive 계열이므로 모델 파일을 포함한 배포가 가능한 것으로
판단합니다. 다만 라이선스 메타데이터가 서로 다르므로 모델 파일을 실제 배포물에
포함할 때 고지, 출처 URL, 원본 attribution/citation 정보, MIT 및 Apache-2.0
라이선스 원문을 함께 보존하는 방식을 권장합니다.

모델 카드 권장 인용:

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

- 용도: Wiki 벡터 검색의 기본 로컬 semantic embedding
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
