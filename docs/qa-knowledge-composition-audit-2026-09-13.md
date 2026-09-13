# Wiki 생성 품질 원인 감사

후속 구현과 재시험은 [수정 검증 보고서](qa-knowledge-composition-fix-2026-09-13.md)에 기록했다. 아래 내용은 수정 전 감사 결과다.

2026-09-13 · 실제 설정 모델 `qwen3.8-27b@q4_k_s` · 프로젝트 코드와 저장 체크포인트, 통제된 실제 LLM 호출로 조사했다.

**모델 탓만으로 설명할 수 없다. 모델이 원문을 오판한 것은 확인됐고, 올바른 최초 작성본을 재검토가 훼손했을 때 그대로 채택하는 구현 문제가 더 직접적으로 확인됐다. 프롬프트에는 코딩 표준 사례의 영향도 남아 있다. 다만 이 예시가 품질 저하의 주원인이라는 인과관계나 다른 문서에서의 광범위한 실패까지 입증되지는 않았다.**

이번 작업에서는 제품 코드·프롬프트·모델 설정·사용자 KB를 변경하지 않았다. 진단 스크립트와 보고서만 추가했다. 비교용 프롬프트와 정리된 입력은 진단 요청에만 사용했다.

## 1. 저장 결과를 단계별로 역추적한 결과

기존 실제 PDF 시험의 프로젝트 추출 Source, 각 Wiki에 배정된 원문 범위, 최초 작성 응답, 원문 대조 응답을 비교했다.

| 문제 | LLM에 전달한 원문 | 최초 작성 | 재검토 결과 | 판단 |
| --- | --- | --- | --- | --- |
| Epic `EFlags` 예제 | 다음 페이지의 `};`와 `ENUM_CLASS_FLAGS(EFlags)`까지 포함 | 둘 다 포함 | 원문이 페이지 끝에서 잘렸다고 주장하고 삭제 | **재검토가 만든 회귀** |
| 포프 Rule 57 | 250번 블록의 앞 문장과 251번 `이름을 사용한다.` 모두 포함 | 완전한 문장 | 원문이 `다른`에서 끝났다고 주장하고 뒷부분 삭제 | **재검토가 만든 회귀** |
| Epic UHT 접두사 요구 | 106번 원문 포함 | 누락 | 발견 사항 없이 누락 유지 | **작성 누락 + 검토 실패** |
| Epic enum 요약 | 원문은 구식 namespaced enum 표기를 대체한다고 설명 | 계획 단계 요약이 `UENUMs` 자체를 대체한다고 표현 | 본문 검토 요청에 요약이 전달되지 않음 | **계획 오류 + 검증 경로 누락** |
| Epic 람다 반환형 경계 | 539–540번은 큰 람다의 반환형에 관한 문장 | 계획이 enum Wiki에 배정 | 경계 검토가 독립적인 함수 시그니처 절이라고 해석해 유지 | **모델의 주제 판단 오류** |

따라서 처음 두 사례를 PDF 파서가 원문을 추출하지 못한 문제로 보거나, 최초 작성 능력만의 문제로 보면 잘못된 진단이 된다. 원문의 줄과 페이지를 각각의 블록으로 표현한 입력은 완전했지만, 모델이 이어지는 문장·코드를 제대로 읽지 않았다.

근거: [단계별 조사 결과](D:/study/local_client/output/knowledge-composition-audit-20260913/trace-summary.json), [Epic 최초 작성](D:/study/local_client/output/knowledge-composition-audit-20260913/epic-flags-original-writer.md), [Epic 재검토 후](D:/study/local_client/output/knowledge-composition-audit-20260913/epic-flags-original-reviewer.md), [포프 입력](D:/study/local_client/output/knowledge-composition-audit-20260913/pope-rule57-input.json), [경계 검토 이력](D:/study/local_client/output/knowledge-composition-audit-20260913/epic-plan-history.json)

## 2. 구현에서 확인한 문제

### 재검토를 품질 보증 단계처럼 취급한다

[wikiComposer.ts](D:/study/local_client/src/knowledge/wikiComposer.ts:310)는 최초 본문을 만든 다음, 재검토가 반환한 전체 본문을 최종 결과로 사용한다. 최초 작성본보다 더 충실해졌는지, 삭제한 내용의 근거가 실제로 없는지 확인하는 단계가 없다. 두 응답을 나중에 감사할 수 있도록 저장하지만, 채택 시점에는 구조적 유효성 위주로 검사한다.

[검토 근거 검사](D:/study/local_client/src/knowledge/wikiComposer.ts:292)는 `sourceBlock`이 허용된 번호인지와 설명 문자열이 비어 있지 않은지를 확인한다. 인용 문구와 원문의 일치나 그 인용이 수정 주장을 실제로 뒷받침하는지는 검사하지 않는다. 원문 범위 100% 배정은 본문 정보 100% 보존을 의미하지 않는다.

### 제목·요약은 본문과 함께 재검증하지 않는다

[작성·검토 입력](D:/study/local_client/src/knowledge/wikiComposer.ts:280)에는 Wiki 제목과 해당 절 원문이 있지만 계획의 요약은 없다. 마지막에는 처음 계획의 `page` 메타데이터에 완성된 본문을 붙인다. 요약이 잘못됐거나 경계 이동 후 제목의 규칙 번호가 낡아도 본문 대조에서 수정될 경로가 없다.

### 의미 판단 외의 고정 제약도 남아 있다

최종 Wiki 수는 코드가 지정하지 않는다. 그러나 현재 요청 한도 33,000바이트에서 입력 예산은 21,000바이트, 내부 절별 원문 예산은 7,500바이트가 된다. 경계 증거도 앞 16개·뒤 24개 블록처럼 고정 범위로 제공한다. 이 값들은 모델 입력을 제한하는 수단이지만, 모든 형태의 긴 표·코드·문단에 충분하다고 검증된 것은 아니다.

또한 전체 경계 목록은 검토 시작 시 한 번 만든다. LLM이 중간에 새 경계를 만들면 새 경계 모두를 별도로 재검토하는 구조는 아니다. 이번 람다 문제는 539번 경계를 실제로 검토하고도 잘못 유지한 사례이므로, 이 목록 문제와 혼동해서는 안 된다.

## 3. 예시 PDF에 치우친 튜닝 여부

제품 코드에서 포프/Epic 파일명, 원문 해시, 특정 규칙 번호나 페이지 수로 분기해 결과를 만드는 코드는 발견하지 못했다. `pdf-native` 입력의 표시용 이스케이프 역변환과 이미지 중복 제거는 PDF 파서 표현에 대응하는 일반 처리다.

반면 [계획 프롬프트](D:/study/local_client/resources/prompts/wiki/compose-plan.system.md:4)에는 긴 코딩 표준을 naming, documentation, language features, API design으로 구성할 수 있다는 구체적인 예시가 있다. [작성 프롬프트](D:/study/local_client/resources/prompts/wiki/compose-write.system.md:3)도 식별자·코드 예제·접두사·금지 예제·불완전 코드와 저자 댓글을 반복해서 강조한다. 두 PDF에서 발견된 문제에 대응하며 프롬프트가 코딩 표준과 웹 페이지 출력물 쪽으로 발전한 흔적은 분명하다.

이는 **사례에 영향을 받은 지시**라는 증거다. 다만 올바른 출처 보존 지침도 섞여 있으므로 모든 지시가 불필요하거나 해롭다는 뜻은 아니다. 특정 문장을 제거하면 품질이 개선된다는 재현 결과 없이 그 문장을 주원인으로 단정할 수 없다. 이전 검증도 두 PDF와 모델 응답을 대체한 제어 흐름 스모크가 중심이었으므로, 범용성에 대한 근거가 부족했다.

## 4. 같은 모델에서 조건을 바꾼 비교

### 작성 8회 / 재검토 8회

Epic enum 절과 포프 Rule 56–62 절에 대해 다음 2×2 조건을 비교했다. 모델, 온도 0.1, JSON Schema, 출력 한도 12,000토큰, 추론 끄기는 유지했다.

- 프롬프트: 제품 프롬프트 / 짧은 범용 원문 충실성 지시
- 입력: 기존 번호별 PDF 텍스트 / 페이지·복사 캡션과 코드 줄 번호·NUL을 제거한 진단용 텍스트

입력 정리는 모델이 보는 표시 잡음만 바꾸었으며 빠진 사실이나 코드를 추가하지 않았다. 원문 번호와 줄별 배열 표현은 유지했다. 재검토 비교는 기존의 올바른 최초 작성본을 고정해 사용했다.

누락 대상으로 삼은 두 정보는 작성 8회와 재검토 8회 모두 의미상 보존됐다. 문자열 검사에서는 한 응답의 `사용해야 한다`를 `사용한다` 패턴이 놓쳤으므로 수작업 대조로 바로잡았다. 이 검사 결과를 전체 문서 품질 점수로 쓰면 안 된다.

그 대신 기존/범용 프롬프트의 원래 PDF 입력으로 작성한 포프 응답 각각에서, 원문에 없는 잘못된 `NRVO(Non-Returning Value Optimization)` 풀이가 추가됐다. 해당 절의 원문에는 NRVO라는 약어만 있다. 표시 잡음을 제거한 두 작성 응답에는 이 풀이가 없었다. **입력 표현의 영향 가능성은 보이지만, 조건별 1회라서 개선 효과를 일반화할 수 없다.**

이 비교는 누락 현상을 조건마다 반복 재현하지 못했다. 그러므로 짧은 프롬프트나 캡션 제거가 해결책이라고 판정하지 않았다.

근거: [작성 비교](D:/study/local_client/output/knowledge-composition-audit-20260913/replay-summary.json), [검토 비교](D:/study/local_client/output/knowledge-composition-audit-20260913/review-replay-summary.json), [기존 지시의 추가 오류](D:/study/local_client/output/knowledge-composition-audit-20260913/pope-rule57-production-original.md), [범용 지시의 추가 오류](D:/study/local_client/output/knowledge-composition-audit-20260913/pope-rule57-neutral-original.md)

### 기존 입력 해시가 일치하는 재검토 2회

비교용 요청의 필드 순서까지 프로젝트 요청과 맞추고, 원문·이전 본문·프롬프트·모델 프로필·엔드포인트·한도로 계산한 입력 해시가 기존 체크포인트의 해시와 일치하는지 검사했다. 두 건 모두 일치했다. 캐시를 반환하지 않고 실제 모델을 다시 호출했다.

이번에는 기존의 두 누락이 발생하지 않았다. 하지만 Epic 재검토는 `EFlags` 예제에 원문에 없는 `UENUM()`을 추가하며 “원문에 있었는데 이전 본문이 빠뜨렸다”고 주장했다. 실제 해당 원문은 `enum class EFlags` 다음에 `{`가 나오는 구조다. 이 사례는 **동일한 검토 과제에서도 오류 형태가 바뀌며, 원문 인용 번호만 있으면 수정 주장을 신뢰해서는 안 된다**는 것을 보여준다.

[입력 해시 확인](D:/study/local_client/output/knowledge-composition-audit-20260913/exact-review-summary.json) · [새 오류가 생긴 검토 본문](D:/study/local_client/output/knowledge-composition-audit-20260913/exact-review-epic-flags.md)

### 추론 설정 비교

제품은 Qwen 요청에 `reasoning_effort:'none'`을 적용한다. 동일한 두 재검토 입력에서 이 값만 `low`로 바꿔 실제 호출했다. 입력 해시 일치 재시험에서 사용한 필드 순서와 원문·이전 본문·제품 프롬프트·온도·출력 한도를 유지했다.

| 재검토 | 추론 끄기 재시험 | low 추론 재시험 |
| --- | --- | --- |
| Epic enum 절 | 26.7초. 예제 끝은 보존했지만 잘못된 `UENUM()` 추가 | 232.0초. 예제 끝 보존, 잘못된 `UENUM()` 추가 없음 |
| 포프 Rule 56–62 | 11.1초. Rule 57 문장 보존 | 334.9초. Rule 57 문장 보존, 원래 코드의 누락된 세미콜론을 불확실성으로 구분 |

두 low 응답은 정상 종료했고 각각 약 3.2만 자의 추론 내용을 반환했다. 원문의 페이지/줄 연결을 잘못 잘라내는 오류는 이번 두 응답에서 발생하지 않았다. 하지만 포프의 자연스러운 바꿔쓰기를 오류로 지적하는 과도한 문자 일치 집착은 남았다. 결과가 모두 정확해졌다거나 low를 켜기만 하면 해결된다고 판정하지 않는다.

이 비교는 표본이 두 건이고 서버 부하나 추론 속도를 통제한 성능 시험이 아니다. 다만 **추론을 끈 현재 설정의 결과를 모델의 최대 능력으로 일반화할 수 없으며, 추론 설정은 품질과 시간 비용을 함께 평가해야 한다**는 근거가 된다. 이전의 기본 추론 출력 한도 소진을 해결하려고 추론을 일괄 비활성화했지만, 그 변경에 대한 품질 대조가 부족했다.

[Qwen 공식 문서](https://huggingface.co/Qwen/Qwen3.8-27B#api-usage)는 기본 추론과 `low`·`medium`·`xhigh` 제어를 설명한다. 이번 서버에서의 실제 동작과 시간은 별도의 [실측 결과](D:/study/local_client/output/knowledge-composition-audit-20260913/reasoning-summary.json)에 기록했다.

## 5. 처음 보는 다른 유형의 문서 시험

두 PDF와 독립적으로 만든 가상 문서 세 개를 제품의 `documentIr`와 `composeWikis`에 넣었다. 모델 응답이나 제품 프롬프트를 대체하지 않았다. 각 문서의 수치·조건·예외·확정/미확정 구분 검사 항목을 실행 전에 정의했다.

| 새 문서 | 내용 | 결과 |
| --- | --- | --- |
| 자료실 이용 안내 | 대출 한도, 예약·연체 예외, 반납함 날짜, 분실, 담당자 Q&A | 해당 주제의 Wiki 1개, 검사 11/11 보존 |
| 장애 회고 | 시간순 관측, 확정 원인과 추측, 승인·미승인 조치, 조건부 복구 | 해당 주제의 Wiki 1개, 검사 13/13 보존 |
| 온실 실험 기록 | 관측 설계, 수치 표, 우천 예외, 해석 한계, 후속 제안 | 해당 주제의 Wiki 1개, 검사 15/15 보존 |

원문과 생성물을 모두 읽었다. 세 문서 모두 코딩 표준의 분류를 억지로 적용하지 않았고 내용에 맞게 구성됐다. 따라서 **다른 종류의 문서는 처리하지 못하는 수준의 편향은 이 작은 표본에서 관측되지 않았다.**

그렇지만 온실 문서는 `가상 평가 문서`라는 성격이 본문과 요약에서 빠졌다. 구성 이유에는 가상임을 인식한 기록이 있지만 검색되는 제목·요약·본문에서는 실제 실험처럼 읽힌다. 자료실은 요약에 가상임을 유지했고, 장애 회고는 검토 단계에서 본문에 fictional 표시를 복원했다. **39개 사실 패턴이 모두 존재해도 중요한 맥락 누락을 놓칠 수 있다.**

이 문서들은 짧고 구조가 명확한 합성 Markdown이다. 긴 실제 PDF, 복잡한 표나 다단 문서에 대한 독립 검증을 대신하지 않는다. 새 시험에서는 생성 경로를 확인했고, 이전처럼 UI 저장·RAG 검색을 다시 실행한 것은 아니다.

[새 문서와 검사 항목](D:/study/local_client/output/knowledge-composition-audit-20260913/holdout-source-manifest.json) · [실행 결과](D:/study/local_client/output/knowledge-composition-audit-20260913/holdout-summary.json) · [자료실](D:/study/local_client/output/knowledge-composition-audit-20260913/library-wiki.md) · [회고](D:/study/local_client/output/knowledge-composition-audit-20260913/incident-wiki.md) · [실험](D:/study/local_client/output/knowledge-composition-audit-20260913/greenhouse-wiki.md)

## 판정과 수정 우선순위

1. **가장 확실한 문제는 검토 결과 채택 구조다.** “검토했으니 더 정확하다”는 전제가 성립하지 않는다. 최초 작성본과 수정 제안을 분리하고, 삭제·추가의 근거를 원문과 함께 확인해야 한다. 인용 문자열 검사는 보조 수단이며 주장 자체의 의미 검증을 대신하지 못한다.
2. **제목·요약·경계도 완성된 본문과 함께 검증해야 한다.** 현재의 본문 검토만으로는 잘못된 요약이나 낡은 제목 번호를 고칠 수 없다.
3. **프롬프트를 문서 유형에서 독립시키고 평가 데이터를 분리해야 한다.** 코딩 표준 예시를 계속 추가하는 방식보다, 서로 다른 실제 문서에서 사실·조건·예외·출처·추측 여부를 검사하는 고정 평가 세트가 필요하다. 같은 두 PDF를 수정과 합격 판정에 계속 함께 쓰면 편향을 발견하기 어렵다.
4. **모델·양자화·추론 설정은 고정한 뒤 비교해야 한다.** 이번에 다른 모델이나 비양자화 모델과 비교하지 않았으므로 27B 크기나 Q4 양자화가 원인이라고 단정할 수 없다. 더 큰 모델로 교체하기 전에 확인된 검토 구조 문제를 해결하는 것이 우선이다.

조사 스크립트: [smoke-knowledge-composition-quality.ts](D:/study/local_client/scripts/smoke-knowledge-composition-quality.ts)

이번 진단에서 실제 모델 응답 35개를 수집했다. 작성 비교 8개, 재검토 비교 8개, 해시 일치 재검토 2개, 새 문서 생성 15개(문서당 5단계), 추론 비교 2개다. Node 빌드와 최종 공백 검사는 통과했다. 이 숫자는 모델 답변 수이며 품질 합격 수가 아니다.

```powershell
npm.cmd run build:node
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js trace
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js replay
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js review-replay
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js exact-review
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js holdout
node build/scripts/run-electron-node.js build/scripts/smoke-knowledge-composition-quality.js reasoning
```

모델 호출 모드는 설정된 실제 provider를 사용하며 결과를 `output/knowledge-composition-audit-20260913`에 기록한다. 품질 지표는 진단용이므로 스크립트의 정상 종료를 의미적 품질 합격으로 해석하지 않는다.
