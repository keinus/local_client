# Third-Party Model Notices

## KoEn E5 Tiny Q8

- [원본 모델 카드](https://huggingface.co/exp-models/dragonkue-KoEn-E5-Tiny)
- [배포용 ONNX와 토크나이저](https://huggingface.co/exp-models/dragonkue-KoEn-E5-Tiny-ONNX/tree/5cf599a8cd6577f2f12a026130ad50132e472cfd)
- [Apache License 2.0](licenses/Apache-2.0.txt) 및 [기반 E5 모델 MIT 고지](licenses/MIT.txt)
- 앱의 모델 ID는 `exp-models/dragonkue-KoEn-E5-Tiny-ONNX`입니다.
- 한국어와 영어 Wiki 검색에 CPU Q8, 384차원, 최대 512토큰을 사용합니다. 입력 접두사는 `query: `와 `passage: `입니다.

원본 `onnx/model_qint8_arm64.onnx`를 Transformers.js의 Q8 파일명인 `onnx/model_quantized.onnx`로 배포합니다. 파일 내용은 동일합니다. SHA-256은 `d463c9b1c29f3202d510e2836265d60f9e6e6dd518c5930ba865700646489bd4`입니다.

기본 문서용 대표 벡터는 앱이 제공하는 원본 자료에서 생성합니다. 원문과 출처 고지는 기본 KB의 `original-corpus-notices.md`에 포함됩니다.
