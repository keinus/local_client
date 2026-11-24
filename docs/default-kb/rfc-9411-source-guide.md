---
title: RFC 9411 공식 원문과 적용 범위
summary: 시험 계획, 프로토콜 해석과 결과 검토에 필요한 공식 절과 관련 RFC를 찾습니다.
tags: [RFC 9411, RFC Editor, references, TCP, QUIC]
source: https://www.rfc-editor.org/info/rfc9411
---

# RFC 9411 공식 원문과 적용 범위

RFC Editor 문서 정보에서 발행 상태, 대체한 RFC 3511 및 정오표를 확인합니다. RFC 9411은 인라인 네트워크 보안 장비의 벤치마크 방법을 기술하는 Informational RFC입니다. 시험 조건과 결과 근거를 보존하고, 별도 인증 제도를 적용할 때에는 해당 제도의 요구 사항과 적용 판본을 확인합니다. [RFC 9411 문서 정보와 정오표](https://www.rfc-editor.org/info/rfc9411)

## 질문별로 확인할 절

| 확인하려는 내용 | 공식 절 |
| --- | --- |
| 시험 대상, ML·행위 분석 기능, 인라인 운용 | [RFC 9411 §3](https://www.rfc-editor.org/rfc/rfc9411.html#section-3) |
| 시험망 구성, 동일하게 유지하는 장비 기능, ACL 및 로그 | [RFC 9411 §4.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.1), [§4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.2) |
| TCP·QUIC과 HTTP 클라이언트 설정, 권장 TLS 요소 | [RFC 9411 §4.3.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1) |
| 시험기와 대상 장비를 구별하는 기준 시험 | [RFC 9411 §5](https://www.rfc-editor.org/rfc/rfc9411.html#section-5) |
| 단계와 표본 주기, 처리량 단위, CPS·TPS·지연 경계 | [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3) |
| 객체 크기, 목표 배율과 절별 유효성 | [RFC 9411 §7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7) |
| 보안 효과의 유효성 조건과 의무 집계 | [RFC 9411 부록 A.4](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.4), [부록 A.5](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.5) |

## 관련 표준을 읽어야 할 때

- 방화벽 동시 TCP 연결 수 같은 기존 용어를 대조할 때는 RFC 2647과 RFC 9411의 KPI 설명을 함께 확인합니다. [RFC 2647](https://www.rfc-editor.org/rfc/rfc2647.html), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)
- 자체 시험 도구의 연결 성립과 종료를 확인할 때는 전송 프로토콜을 먼저 정합니다. TCP는 RFC 9293, QUIC의 전송과 TLS는 RFC 9000·9001을 확인합니다. [RFC 9293](https://www.rfc-editor.org/rfc/rfc9293.html), [RFC 9000](https://www.rfc-editor.org/rfc/rfc9000.html), [RFC 9001](https://www.rfc-editor.org/rfc/rfc9001.html)
- HTTP 스트림과 연결을 별개로 계측하는지를 확인할 때는 RFC 9113·9114를 참고합니다. [RFC 9113](https://www.rfc-editor.org/rfc/rfc9113.html), [RFC 9114](https://www.rfc-editor.org/rfc/rfc9114.html)
- 시험 트래픽의 격리와 주소 할당 근거는 RFC 9411 §4·§8 및 RFC 6815에서 확인합니다. [RFC 9411 §4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4), [RFC 9411 §8](https://www.rfc-editor.org/rfc/rfc9411.html#section-8), [RFC 6815 §3](https://www.rfc-editor.org/rfc/rfc6815.html#section-3)

## 요구 수준과 시험 해석

| 원문의 표기 | 기록할 판단 |
| --- | --- |
| MUST | 조건을 직접 확인한 근거를 남깁니다. 예를 들어 원시 값 수집 간격 2초 미만과 KPI 계측 구간을 실행별로 검증합니다. |
| SHOULD 또는 RECOMMENDED | 권장 조건의 적용 여부를 명시합니다. 예를 들어 유지 시간의 권장 최솟값은 300초입니다. 시간을 다르게 정했다면 근거와 비교 범위를 정리합니다. |
| MAY 또는 OPTIONAL | 선택한 프로토콜과 지표를 기록합니다. 예를 들어 §7.6의 1 KB 실행에서 초당 TLS 핸드셰이크 수를 추가로 계측할 수 있습니다. |

[RFC 9411 §2](https://www.rfc-editor.org/rfc/rfc9411.html#section-2), [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4), [RFC 9411 §7.6.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.3.4)

측정 이견이 생기면 해당 시험의 세부 절과 공통 설정·KPI 절을 함께 확인합니다. 기록에는 적용 절과 시험기 설정 이름, 관측 이벤트, 판정에 사용한 집계 범위, 적용한 정오표의 번호와 상태를 남깁니다.

[[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]] · [[wiki/default-security-kb/rfc-9411-testbed.md|시험 환경과 프로토콜]] · [[wiki/default-security-kb/rfc-9411-reporting.md|결과 보고]]
