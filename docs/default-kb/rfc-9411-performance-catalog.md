---
title: RFC 9411 성능 시험 9종
summary: RFC 9411 §7의 시험별 절차, 필수 KPI와 선행 측정값을 찾아봅니다.
tags: [RFC 9411, benchmark, throughput, latency, connections]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7
---

# RFC 9411 성능 시험 9종

인라인 NGFW·NGIPS의 성능을 격리 시험 환경에서 비교합니다. 시험에 앞서 정상 트래픽으로 환경 기준값을 확보하고 동일한 장비 정책과 활성 기능을 여러 시험에서 유지합니다. 적용한 보안 기능의 검증 결과를 장비 구성과 함께 남깁니다. [RFC 9411 §3–§5](https://www.rfc-editor.org/rfc/rfc9411.html#section-3)

## 시험별 상세 절차

1. [[wiki/default-security-kb/rfc-9411-7-1-application-traffic-mix.md|§7.1 애플리케이션 혼합 트래픽 처리량]] · 검사 처리량과 초당 거래 수
2. [[wiki/default-security-kb/rfc-9411-7-2-http-connection-rate.md|§7.2 HTTP의 초당 TCP 연결 수]] · 객체 크기별 평균 초당 TCP 연결 수
3. [[wiki/default-security-kb/rfc-9411-7-3-http-throughput.md|§7.3 HTTP 검사 처리량]] · 객체별 검사 처리량과 초당 거래 수
4. [[wiki/default-security-kb/rfc-9411-7-4-http-transaction-latency.md|§7.4 HTTP 거래 지연]] · 단일·다중 거래의 TTFB·TTLB 최솟값·평균·최댓값
5. [[wiki/default-security-kb/rfc-9411-7-5-http-concurrent-connections.md|§7.5 HTTP 동시 TCP 연결 용량]] · 유지 구간의 평균 동시 TCP 연결 수
6. [[wiki/default-security-kb/rfc-9411-7-6-https-connection-rate.md|§7.6 HTTPS의 초당 TCP 또는 QUIC 연결 수]] · 응답 크기와 TLS 조건별 평균 초당 연결 수
7. [[wiki/default-security-kb/rfc-9411-7-7-https-throughput.md|§7.7 HTTPS 검사 처리량]] · 객체 및 TLS 조건별 검사 처리량과 초당 거래 수
8. [[wiki/default-security-kb/rfc-9411-7-8-https-transaction-latency.md|§7.8 HTTPS 거래 지연]] · 객체 및 시나리오별 TTFB·TTLB 최솟값·평균·최댓값
9. [[wiki/default-security-kb/rfc-9411-7-9-https-concurrent-connections.md|§7.9 HTTPS 동시 TCP 또는 QUIC 연결 용량]] · 전송 방식별 유지 구간의 평균 동시 연결 수

[RFC 9411 §7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

## 실행 순서와 선행 값

| 후속 시험 | 먼저 확보할 유효한 결과 |
| --- | --- |
| §7.4 HTTP 지연 | 단일 거래는 §7.2 CPS의 50%, 다중 거래는 §7.3 처리량의 50%를 목표로 설정 |
| §7.5 HTTP 동시 연결 | §7.2 최대 CPS의 50%를 증가 단계의 연결 설정률로 설정 |
| §7.8 HTTPS 지연 | 단일 거래는 §7.6의 해당 전송 방식 CPS의 50%, 다중 거래는 §7.7 처리량의 50%를 목표로 설정 |
| §7.9 HTTPS 동시 연결 | §7.6의 해당 전송 방식 최대 CPS의 50%를 증가 단계의 연결 설정률로 설정 |

시험표의 기본 구성은 TCP를 사용하는 HTTP/1.1과 HTTP/2입니다. HTTP/3을 사용할 때는 §7.1의 혼합 프로파일 또는 §7.6–§7.9의 HTTPS 방법을 적용하고, TLS 조건과 QUIC 계측값을 구분합니다. 선행 값의 실행 ID와 객체·프로토콜·장비 구성 조건을 후속 시험에도 남깁니다. [RFC 9411 §7 서두](https://www.rfc-editor.org/rfc/rfc9411.html#section-7), [RFC 9411 §7.4.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4.3.2), [RFC 9411 §7.9.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.3.2)

## 공통 참고 문서

- [[wiki/default-security-kb/rfc-9411-testbed.md|시험 환경과 프로토콜]] · 장비 구성, 검증용 트래픽, 시험 전 기준선과 부하 단계
- [[wiki/default-security-kb/rfc-9411-kpi-validity.md|KPI 측정과 유효성 판정]] · 집계 정의, 분모와 병목 판정
- [[wiki/default-security-kb/rfc-9411-reporting.md|결과 보고와 보안 효과 지표]] · 재현 가능한 보고서와 정상 트래픽 영향 집계
- [[wiki/default-security-kb/rfc-9411-source-guide.md|공식 원문과 적용 범위]] · 확인할 절과 관련 TCP·QUIC 표준
