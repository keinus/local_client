---
title: RFC 9411 §7.9 HTTPS 동시 TCP 또는 QUIC 연결 용량
summary: 정상 HTTPS 거래를 유지하면서 동시 TCP 또는 QUIC 연결 용량을 측정합니다.
tags: [RFC 9411, HTTPS, TCP, QUIC, TLS, concurrency, capacity]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9
---

# RFC 9411 §7.9 HTTPS 동시 TCP 또는 QUIC 연결 용량

HTTPS를 사용하는 장비의 동시 연결 용량을 측정합니다. TCP를 쓰는 HTTP/1.1·HTTP/2와 QUIC을 쓰는 HTTP/3의 실행 및 결과를 구분합니다. 양쪽 IP 범위와 IPv4·IPv6 부하 비율, TLS 검사 상태와 권장 암호군·키 강도 적용 여부를 남깁니다. 목표 연결 수는 배포 요구나 장비 자료를 참고해 정합니다. [RFC 9411 §7.9.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.1), [RFC 9411 §7.9.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.3.2)

| 항목 | 계산 또는 동작 |
| --- | --- |
| 초기값 | 목표 동시 연결 수 × 10% |
| 증가 단계 연결 설정률 | 같은 전송·TLS 조건의 §7.6 최대 초당 연결 수 × 50% |
| 증가 시간 | 실행의 초기 또는 목표 동시 연결 수 ÷ 증가 단계 초당 연결 수 |
| 요청 간격 | (해당 실행의 증가 시간 + 유지 시간) ÷ 10 |
| 부하 동작 | 각 연결에서 1 KB 응답을 받는 GET 거래 열 건을 설정한 간격으로 진행합니다. 감소 단계까지 연결을 유지한 후 정상 종료를 확인합니다. |

TCP는 감소 단계에 FIN으로 닫습니다. §7.9.3.2의 종료 문구에는 FIN이 명시돼 있고, RFC 9411의 QUIC 공통 설정 권고와 KPI 정의는 QUIC의 즉시 종료 절차를 사용합니다. 보고서에 적용한 전송별 정상 종료 방식과 오류 분류를 적습니다. [RFC 9411 §7.9.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.3.2), [RFC 9411 §4.3.1.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.2), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [RFC 9000 §10.2](https://www.rfc-editor.org/rfc/rfc9000.html#section-10.2)

## 실행과 유효성 판정

| 유지 구간 항목 | 초기 검증 | 본 시험·반복 |
| --- | --- | --- |
| 200 OK 이외 응답 수 ÷ 시도한 거래 수 < 0.001% | 필수 | 필수 |
| DUT/SUT의 예기치 않은 RST로 종료된 연결 수 ÷ 시작한 TCP 연결 수 < 0.001%. HTTP/3는 예기치 않은 오류 종료 수 ÷ 시작한 QUIC 연결 수 < 0.001% | 필수 | 필수 |
| 트래픽 전달률 편차 < 5% | 관측 | 필수 |

1. 링크를 확인한 후 초기 연결 수를 계산한 증가 시간으로 설정합니다. 유지 구간의 초기 연결 수와 두 필수 오류 기준을 검증한 다음 본 시험을 진행합니다.
2. 목표에 맞춘 증가 시간으로 시험을 실행합니다. 증가와 유지 동안 검사 처리량, 초당 TCP·QUIC 연결 수 또는 초당 거래 수가 장비의 최대값에 이른 경우 병목에 걸린 반복을 별도로 표시합니다.
3. 목표나 유효 기준을 충족하지 못했다면 같은 프로토콜 조건에서 유효한 동시 연결 용량을 다시 찾습니다. TCP와 QUIC의 각 종료 카운터와 유지 구간 판정을 보관합니다.

[RFC 9411 §7.9.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.3.3), [RFC 9411 §7.9.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.4)

## 결과 기록

시험 장비가 관측한 **유지 구간 평균 동시 TCP 또는 QUIC 연결 수**를 보고합니다. 증가 속도의 §7.6 기준 실행 ID, 초기·본 시험의 증가 시간, 유지 시간, 요청 간격, 정상 종료 수와 비정상 종료 수를 함께 적습니다. 결과의 연결 수는 전송 프로토콜별이며 HTTP/2 또는 HTTP/3의 스트림 수는 측정 자료에서 별도 필드로 관리합니다. [RFC 9411 §7.9.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.3.4), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

[[wiki/default-security-kb/rfc-9411-7-6-https-connection-rate.md|HTTPS 연결 설정률]] · [[wiki/default-security-kb/rfc-9411-kpi-validity.md|KPI 측정과 유효성 판정]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
