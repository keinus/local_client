---
title: RFC 9411 §7.2 HTTP 트래픽의 초당 TCP 연결 수
summary: 응답 객체 크기를 고정한 정상 HTTP 부하에서 지속 가능한 TCP 연결 설정률을 확인합니다.
tags: [RFC 9411, HTTP, TCP, CPS, connection rate]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2
---

# RFC 9411 §7.2 HTTP 트래픽의 초당 TCP 연결 수

연결 하나로 GET 요청과 응답 한 건을 처리한 뒤 TCP 연결을 FIN으로 정상 종료합니다. 응답 객체 크기를 바꿔 반복하면 데이터 검사량이 늘어날 때 장비가 감당하는 연결 설정률을 비교할 수 있습니다. 한 번의 실행에서는 하나의 응답 크기를 고정합니다. [RFC 9411 §7.2.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.1), [RFC 9411 §7.2.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.3.2)

## 시험 입력

| 항목 | 설정과 기록 |
| --- | --- |
| 응답 객체 | 권장 크기 1, 2, 4, 16, 64 KB를 각각 시험합니다. 정상 HTTP 협상과 거래 완료를 확인한 뒤 바로 FIN으로 닫습니다. |
| 목표 연결 설정률 | 배포 요구값 또는 장비 자료의 초당 연결 수를 사용합니다. 각 객체의 초기 검증은 목표값의 10%에서 합니다. |
| 네트워크 | 양측 IP 범위, IPv4·IPv6 부하 비율, HTTP 버전과 공통 환경 변경 사항을 남깁니다. |
| 보조 관측값 | 시험 중 검사 처리량, 동시 TCP 연결 수, 초당 거래 수를 함께 관찰합니다. |

[RFC 9411 §7.2.2–§7.2.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.2)

## 유효성 기준

| 유지 구간 전체의 항목 | 기준 |
| --- | --- |
| HTTP 응답 오류 | 200 OK 이외의 응답 수 ÷ 시도한 거래 수 < 0.001% |
| TCP 비정상 종료 | DUT/SUT가 보낸 예기치 않은 RST로 종료된 연결 수 ÷ 시작한 TCP 연결 수 < 0.001% |
| 트래픽 전달률 | 편차 < 5% |
| 동시 TCP 연결 수 | 편차 < 10%. 연결 열기와 닫기의 균형을 함께 확인합니다. |

[RFC 9411 §7.2.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.3.3)

## 실행과 결과 기록

1. 연결 링크가 모두 올라왔는지 확인합니다. 유지 구간에 들어가기 전에 초기 연결 설정률에 도달하고, 유지 구간에 위 네 조건을 충족해야 본 시험을 시작합니다.
2. 목표 부하에서 전체 시험을 진행합니다. 증가 및 유지 단계에서 처리량이나 동시 연결 수 또는 거래 수가 장비 한계에 먼저 도달한 반복은 무효로 표시합니다. 예를 들어 64 KB 응답에서 검사 처리량이 먼저 포화됐으면 해당 실행의 연결 수를 유효 결과 표에서 제외하고 병목 근거를 남깁니다.
3. 목표에 도달하지 못했거나 판정에 실패했으면, 병목을 확인하고 조건을 충족하는 최대 지속 연결 설정률을 다시 측정합니다. 결과표에서 각 응답 크기와 실행별로 유지 구간 평균 초당 성공 TCP 연결 수를 보고합니다. 시도 수, 성공 수, 유효 출처 실행 ID를 같이 남깁니다.

[RFC 9411 §7.2.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.3.4), [RFC 9411 §7.2.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.4), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

§7.4의 단일 거래 지연 시험과 §7.5의 동시 연결 시험은 이 실행의 유효한 초당 연결 수를 입력으로 사용합니다. 전제 조건과 실행 ID를 함께 넘기면 후속 담당자가 결과를 대조할 수 있습니다.

[[wiki/default-security-kb/rfc-9411-7-4-http-transaction-latency.md|HTTP 거래 지연]] · [[wiki/default-security-kb/rfc-9411-7-5-http-concurrent-connections.md|HTTP 동시 연결 용량]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
