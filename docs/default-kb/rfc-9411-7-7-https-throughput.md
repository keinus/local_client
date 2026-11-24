---
title: RFC 9411 §7.7 HTTPS 검사 처리량
summary: TLS 검사 조건과 응답 객체를 고정해 HTTPS 검사 처리량과 초당 거래 수를 측정합니다.
tags: [RFC 9411, HTTPS, TLS inspection, inspected throughput, TPS]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7
---

# RFC 9411 §7.7 HTTPS 검사 처리량

정상 HTTPS 트래픽으로 장비가 지속할 수 있는 처리량을 구합니다. 응답 객체 크기와 암호군·키 강도 조합이 바뀔 때마다 독립된 반복을 기록합니다. 일반적인 강도와 향후 사용을 고려한 높은 강도를 시험하고 §4.3.1.4 권장 항목을 참조합니다. [RFC 9411 §7.7.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.1), [RFC 9411 §7.7.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.3.2)

## 시험 입력

| 항목 | 설정과 기록 |
| --- | --- |
| 고정 크기 | 권장 1, 16, 64, 256 KB를 각각 실행합니다. 한 연결에서 HTTPS 응답 객체를 10번 요청합니다. |
| 혼합 크기 | §7.3의 표 5에 따라 0.2, 6, 8, 9, 10, 25, 26, 35, 59, 347 KB를 요청 수 기준으로 같은 비중으로 구성합니다. |
| 처리량 목표 | 사용 인터페이스의 합산 회선 속도 또는 배포 요구를 기준으로 설정합니다. 초기 검증은 목표의 10%입니다. |
| 프로토콜과 검사 | HTTP 및 TLS 버전, TCP·QUIC 구분, 키 강도와 암호군, TLS 검사·세션 재개 상태를 남깁니다. 양쪽 IP 범위와 IPv4·IPv6 부하 비율을 기록합니다. |

[RFC 9411 §4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4), [RFC 9411 §7.7.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.3.2)

## 실행과 유효성 판정

| 유지 구간 판정 항목 | 초기 검증 | 본 시험·최종 반복 |
| --- | --- | --- |
| 200 OK 이외 응답 수 ÷ 거래 시도 수 < 0.001% | 필수 | 필수 |
| 생성 부하 지속 및 트래픽 전달률 편차 < 5% | 선택 | 필수 |
| 동시 TCP 연결 수 편차 < 10%. HTTP/3는 동시 QUIC 연결 수에 적용 | 선택 | 필수 |

1. 연결 링크를 확인하고 초기 처리량을 유지합니다. 거래 실패율을 기준으로 초기 검증을 판정합니다.
2. 목표 처리량에 대해 모든 부하 단계를 실행합니다. 유지 구간의 목표 도달 및 전체 판정 조건을 확인합니다.
3. 목표에 못 미치거나 본 시험 조건을 위반하면 같은 설정에서 유효한 평균 검사 처리량을 다시 찾습니다. 최종 반복을 §4.3.4의 시험 시간으로 검증합니다.

[RFC 9411 §7.7.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.3.3), [RFC 9411 §7.7.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.4)

## 결과 기록

객체 크기 또는 혼합 프로파일별로 유지 구간의 **평균 검사 처리량과 성공한 초당 HTTPS 거래 수**를 기록합니다. 같은 암호군에서도 TLS 검사 상태나 협상 버전이 달라지면 결과표의 행을 분리합니다. 제시 부하, 계측 OSI 계층, 검사 통과 트래픽, 거래율과 전달률 시계열을 함께 남깁니다. 유효한 처리량은 §7.8의 다중 거래 시나리오 입력값입니다. [RFC 9411 §7.7.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7.3.4), [RFC 9411 §7.8.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8.3.2), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

[[wiki/default-security-kb/rfc-9411-7-3-http-throughput.md|HTTP 혼합 객체 구성]] · [[wiki/default-security-kb/rfc-9411-7-8-https-transaction-latency.md|HTTPS 거래 지연]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
