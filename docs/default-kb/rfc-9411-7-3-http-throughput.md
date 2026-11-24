---
title: RFC 9411 §7.3 HTTP 검사 처리량
summary: 고정 크기와 혼합 크기의 정상 HTTP 응답으로 지속 가능한 검사 처리량과 초당 거래 수를 측정합니다.
tags: [RFC 9411, HTTP, inspected throughput, TPS, object size]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3
---

# RFC 9411 §7.3 HTTP 검사 처리량

장비를 통과한 정상 HTTP 트래픽으로 응답 객체 크기별 지속 검사 처리량을 측정합니다. 각 TCP 연결에서 응답 객체 요청을 10건 처리합니다. 단일 크기 실행과 표 5의 혼합 실행을 별도로 기록합니다. [RFC 9411 §7.3.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.1), [RFC 9411 §7.3.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.3.2)

## 시험 입력

| 항목 | 설정과 기록 |
| --- | --- |
| 고정 크기 | 1, 16, 64, 256 KB 각각이 권장됩니다. 한 실행의 모든 요청에서 해당 크기를 사용합니다. |
| 혼합 크기 | 0.2, 6, 8, 9, 10, 25, 26, 35, 59, 347 KB를 같은 가중치로 요청합니다. 이 가중치는 요청 수 기준입니다. |
| 처리량 목표 | 사용 인터페이스의 합산 회선 속도 또는 배포 요구값으로 목표를 정합니다. 초기 검증은 목표의 10%입니다. |
| 환경 | 클라이언트·서버 주소 범위, IPv4·IPv6 비율, HTTP 버전, 검사 기능과 로깅 상태를 기록합니다. |

[RFC 9411 §7.3.3.2 및 표 5](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.3.2)

## 실행과 유효성 판정

| 유지 구간 판정 | 초기 검증 | 본 시험·최종 반복 |
| --- | --- | --- |
| 200 OK 이외 응답 수 ÷ 거래 시도 수 < 0.001% | 필수 | 필수 |
| 전달률 편차 < 5% | 선택 | 필수 |
| 동시 TCP 연결 수 편차 < 10% | 선택 | 필수 |

1. 모든 링크가 올라왔는지 확인합니다. 초기 검증의 유지 구간에서 초기 처리량과 필수 조건을 충족했는지 판정합니다. 목표 시험 전에 실제 전달 및 거래 완료를 시험 장비에서 확인합니다.
2. 목표 처리량에서 모든 부하 단계를 완료합니다. 목표에 미달하거나 본 시험의 조건을 위반했으면 부하를 바꿔 유효한 최대 검사 처리량을 찾습니다.
3. 마지막 반복을 §4.3.4의 시험 시간으로 확인합니다. 목표값, 계측값, 오류 수와 편차를 유지 구간의 시계열로 보관합니다.

[RFC 9411 §7.3.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.3.3), [RFC 9411 §7.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.4), [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4)

## 결과 기록

응답 크기 또는 혼합 조합별로 유지 구간의 평균 검사 처리량과 성공한 초당 HTTP 거래 수를 보고합니다. 처리량은 시험 장비가 측정한 계층을 적고, 객체 크기와 연결당 요청 수로 재현 조건을 남깁니다. 작은 객체에서는 같은 처리량을 내기 위해 더 많은 거래를 처리하므로 처리량 차이와 거래 수 변화를 함께 해석합니다. 이 유효 결과는 §7.4 다중 거래 지연 시험의 기준값입니다. [RFC 9411 §7.3.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.3.4), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [RFC 9411 §7.4.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.3.2)

[[wiki/default-security-kb/rfc-9411-7-4-http-transaction-latency.md|HTTP 거래 지연]] · [[wiki/default-security-kb/rfc-9411-kpi-validity.md|KPI 측정과 유효성 판정]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
