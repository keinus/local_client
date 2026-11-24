---
title: RFC 9411 §7.8 HTTPS 거래 지연
summary: HTTPS 연결당 거래 수와 전송 방식에 따라 첫 데이터와 마지막 데이터 수신까지 걸린 시간을 비교합니다.
tags: [RFC 9411, HTTPS, TLS, TCP, QUIC, latency, TTFB, TTLB]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8
---

# RFC 9411 §7.8 HTTPS 거래 지연

선행 시험에서 확인한 연결 설정률 또는 검사 처리량의 절반을 유지하면서 HTTPS 거래 지연을 측정합니다. 한 실행에서 응답 크기를 하나로 고정합니다. 권장 크기는 1, 16, 64 KB입니다. 시험의 HTTP·TLS 버전, 암호군과 키 강도, TCP 또는 QUIC 사용 여부, 양쪽 IP 범위와 IPv4·IPv6 비율을 남깁니다. [RFC 9411 §7.8.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.1), [RFC 9411 §7.8.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.3.2)

| 시나리오 | 연결 동작 | 목표 부하 | 초기 검증 |
| --- | --- | --- | --- |
| 단일 거래 | GET·응답 한 건 직후 연결 종료 | 같은 전송 방식의 §7.6 초당 TCP 또는 QUIC 연결 수 × 50% | 해당 목표의 10% |
| 다중 거래 | 한 TCP 또는 QUIC 연결에서 GET·응답 열 건 직후 연결 종료 | 같은 TLS·검사 조건의 §7.7 검사 처리량 × 50% | 해당 목표의 10% |

## 실행과 유효성 판정

링크를 확인하고 초기 목표에 증가 단계 동안 도달합니다. 초기 실행의 유지 상태와 판정 근거를 확인한 후 본 시험을 진행합니다. 본 시험에서도 증가 후 목표를 충족하고 유지 구간 전체에서 지속해야 합니다. 유지 중 부하를 조정했다면 조정된 실행의 시작 시각과 판정을 별도로 남깁니다. [RFC 9411 §7.8.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.4)

| 유지 구간의 항목 | 기준 |
| --- | --- |
| HTTPS 응답 오류 | 200 OK 이외 응답 수 ÷ 거래 시도 수 < 0.001% |
| 뜻밖의 연결 종료 | DUT/SUT의 예기치 않은 RST로 종료된 TCP 연결 수 ÷ 시작한 TCP 연결 수 < 0.001%. HTTP/3는 예기치 않은 오류로 종료된 QUIC 연결 수 ÷ 시작한 QUIC 연결 수 < 0.001% |
| 전달률 안정성 | 트래픽 전달률 편차 < 5% |
| 동시 연결 안정성 | 사용한 전송의 동시 TCP 또는 QUIC 연결 수 편차 < 10% |
| 목표 지속 | 증가 후 본 시험 목표에 도달하고 유지 구간 전체에서 지속 |

[RFC 9411 §7.8.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.3.3)

## 결과 기록

TCP는 클라이언트의 SYN 전송 시작 시각, QUIC은 초기 Client Hello 전송 시작 시각을 기준으로 삼습니다. 첫 응답 데이터 수신까지 TTFB, 마지막 응답 데이터 수신까지 TTLB를 측정해 두 지표 각각의 **최솟값·평균·최댓값을 ms로** 보고합니다. 같은 연결을 재사용한 거래에 도구가 요청 시각 기준 지연도 제공하면 기준 이벤트와 집계법을 적고 별도 지표로 표시합니다. 객체 크기·시나리오·전송 방식별로 표를 나누고 목표 계산에 사용한 유효 실행 ID를 기록합니다. [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [RFC 9411 §7.8.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.3.4)

[[wiki/default-security-kb/rfc-9411-7-6-https-connection-rate.md|HTTPS 연결 설정률]] · [[wiki/default-security-kb/rfc-9411-7-7-https-throughput.md|HTTPS 검사 처리량]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
