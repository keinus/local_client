---
title: RFC 9411 §7.4 HTTP 거래 지연
summary: 단일 거래와 연결을 재사용하는 열 건의 거래에서 TTFB와 TTLB를 비교합니다.
tags: [RFC 9411, HTTP, latency, TTFB, TTLB]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4
---

# RFC 9411 §7.4 HTTP 거래 지연

유효한 선행 벤치마크 용량의 절반에서 HTTP 거래 지연을 측정합니다. 두 시나리오에서 같은 HTTP 버전을 사용합니다. 권장 응답 크기 1, 16, 64 KB를 별도로 실행하고 각 반복에서 고정 크기 한 종류를 요청합니다. 주소 범위, IPv4·IPv6 비율, 장비 및 시험기 구성을 선행 결과와 함께 기록합니다. [RFC 9411 §7.4.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.1), [RFC 9411 §7.4.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.3.2)

| 시나리오 | 연결 동작 | 목표 부하 | 초기 검증 |
| --- | --- | --- | --- |
| 단일 거래 | TCP 연결당 GET·응답 1건 후 즉시 FIN 종료 | §7.2의 유효한 초당 TCP 연결 수 × 50% | 해당 목표의 10% |
| 다중 거래 | 같은 TCP 연결에서 GET·응답 10건 후 즉시 FIN 종료 | §7.3의 유효한 검사 처리량 × 50% | 해당 목표의 10% |

예를 들어 단일 거래의 기준이 초당 12,000개 연결이고 다중 거래의 기준이 6 Gbit/s이면, 본 시험 목표는 각각 초당 6,000개와 3 Gbit/s입니다. 초기 검증은 각각 초당 600개와 0.3 Gbit/s입니다. 입력한 기준값의 실행 ID, 객체 크기와 부하 단위를 남깁니다.

## 실행과 유효성 판정

링크를 확인한 후 증가 단계가 끝나기 전에 초기 목표에 도달합니다. 해당 단계의 설정과 유지 구간 판정이 유효해야 본 시험을 진행합니다. 본 시험에서는 증가 후 목표에 도달하고 측정이 끝날 때까지 같은 목표 부하를 유지합니다. 조건을 충족하지 않은 반복에 유효 지연 결과를 부여하지 않습니다. [RFC 9411 §7.4.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.4)

| 유지 구간 항목 | 기준 |
| --- | --- |
| HTTP 응답 오류 | 200 OK 이외 응답 수 ÷ 거래 시도 수 < 0.001% |
| TCP 비정상 종료 | DUT/SUT의 예기치 않은 RST로 종료된 연결 수 ÷ 시작한 TCP 연결 수 < 0.001% |
| 전달·연결 안정성 | 트래픽 전달률 편차 < 5%, 동시 TCP 연결 수 편차 < 10% |
| 도달 여부 | 증가 후 본 시험 목표에 도달하고 유지 구간 전체에서 지속 |

[RFC 9411 §7.4.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.3.3)

## 결과 기록

시험 장비에서 클라이언트가 TCP SYN 전송을 시작한 시각을 기준으로 첫 응답 데이터와 마지막 응답 데이터의 수신까지 걸린 시간을 각각 TTFB와 TTLB로 기록합니다. 객체 크기와 시나리오별로 **각 지표의 최솟값·평균·최댓값을 ms로** 보고합니다. 거래 단위 도구 타임스탬프의 시점이 연결 기준 시점과 다르면 시작·끝 이벤트를 기록하고 그 지표에 별도 이름을 붙입니다. 같은 두 시점으로 측정했을 때 TTLB가 TTFB보다 짧게 보고된 행은 계측 시각을 재확인합니다. [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [RFC 9411 §7.4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.3.4)

[[wiki/default-security-kb/rfc-9411-7-2-http-connection-rate.md|HTTP 연결 설정률]] · [[wiki/default-security-kb/rfc-9411-7-3-http-throughput.md|HTTP 검사 처리량]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
