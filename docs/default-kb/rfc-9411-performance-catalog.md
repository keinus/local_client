---
title: RFC 9411 성능 시험 9종
summary: RFC 9411 §7의 장비 성능 시험과 핵심 측정값을 정리합니다.
tags: [RFC 9411, throughput, latency, connections]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7
---

# RFC 9411 성능 시험 9종

다음 표는 RFC 9411 §7의 시험 목표를 요약합니다. 합격 기준과 측정 위치는 해당 절의 조건을 확인하고, 같은 조건으로 측정한 결과끼리 비교합니다. [RFC 9411 §7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7)

| 절 | 시험 | 대표 측정값 |
| --- | --- | --- |
| 7.1 | 애플리케이션 혼합 트래픽 | 검사 처리량과 초당 애플리케이션 거래 수 |
| 7.2 | HTTP 연결 설정 속도 | 성공한 연결 수/초 |
| 7.3 | HTTP 처리량 | 검사 처리량 |
| 7.4 | HTTP 거래 지연 | 첫 바이트(TTFB)와 마지막 바이트(TTLB)까지 걸린 시간 |
| 7.5 | HTTP 동시 연결 용량 | 유지 단계의 동시 연결 수 |
| 7.6 | HTTPS 연결 설정 속도 | TCP 또는 QUIC 연결 수/초와 TLS 핸드셰이크 조건 |
| 7.7 | HTTPS 처리량 | 검사 처리량과 TLS 조건 |
| 7.8 | HTTPS 거래 지연 | TTFB·TTLB와 TLS 조건 |
| 7.9 | HTTPS 동시 연결 용량 | 유지 단계의 TCP 또는 QUIC 동시 연결 수 |

처리량에는 측정한 OSI 계층, TTFB·TTLB에는 최솟값·평균·최댓값과 밀리초 단위, 연결에는 사용한 전송·응용 프로토콜을 붙입니다. 가장 큰 제시 부하와 허용 오류 범위 안에서 지속한 검사 처리량은 분리해 기록합니다. 해당 시험에서 요구하는 거래 실패율과 연결 오류율도 결과에 포함합니다. [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)
