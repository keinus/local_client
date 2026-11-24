---
title: RFC 9411 §7.6 HTTPS 트래픽의 초당 TCP 또는 QUIC 연결 수
summary: 객체 크기와 TLS 조건을 고정하고 HTTP 버전에 맞는 지속 연결 설정률을 기록합니다.
tags: [RFC 9411, HTTPS, TLS, TCP, QUIC, CPS]
source: https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6
---

# RFC 9411 §7.6 HTTPS 트래픽의 초당 TCP 또는 QUIC 연결 수

HTTPS에서 보안 세션을 지속적으로 설정할 수 있는 속도를 측정합니다. 각 암호군·키 강도 조합과 객체 크기를 독립된 반복으로 관리합니다. 연결 하나에서 정상 HTTPS 거래 한 건을 완료한 뒤 전송 프로토콜에 맞게 오류 없이 닫습니다. [RFC 9411 §7.6.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.1), [RFC 9411 §7.6.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.3.2)

## 시험 입력

| 항목 | 설정과 기록 |
| --- | --- |
| 객체 크기 | 권장 1, 2, 4, 16, 64 KB 중 하나를 한 반복에 고정합니다. 연결당 GET·응답 한 건입니다. |
| 목표와 초기값 | 배포 요구 또는 장비 자료에서 초당 연결 수를 정합니다. 초기 검증은 해당 목표의 10%입니다. |
| 프로토콜 | HTTP/1.1·HTTP/2는 TCP, HTTP/3는 QUIC으로 실행합니다. HTTP 버전별로 실행을 분리하고 QUIC·UDP 파라미터를 기록합니다. |
| TLS 조건 | §4.3.1.4의 권장 조합을 참조해 일반적인 강도와 더 높은 강도를 포함합니다. TLS 검사 상태와 협상된 암호군·키 강도를 기록합니다. |
| 네트워크 | 클라이언트와 서버의 주소 범위, IPv4·IPv6 부하 비율, 시험 환경 변경 사항을 남깁니다. |

[RFC 9411 §7.6.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.3.2), [RFC 9411 §4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4)

## 실행과 유효성 판정

| 판정 항목 | 구간과 기준 |
| --- | --- |
| HTTPS 응답 오류 | 시험 기간에 200 OK 이외 응답 수 ÷ 시도한 거래 수 < 0.001% |
| TCP 또는 QUIC 비정상 종료 | 시험 기간에 DUT/SUT의 예기치 않은 RST로 종료된 TCP 연결 수 ÷ 시작한 TCP 연결 수 < 0.001%. HTTP/3는 예기치 않은 오류로 종료된 QUIC 연결 수 ÷ 시작한 QUIC 연결 수 < 0.001% |
| 전달률 안정성 | 유지 구간 전체에서 전달률 편차 < 5% |
| 동시 연결 안정성 | 유지 구간 전체에서 해당 TCP 또는 QUIC 동시 연결 수 편차 < 10% |

1. 링크가 모두 올라왔는지 확인합니다. 유지 구간 전에 초기 연결 설정률에 도달하고 판정 조건을 충족해야 본 시험을 진행합니다.
2. 목표 설정률로 증가·유지·감소 단계를 완료합니다. 증가와 유지 중 검사 처리량, 동시 연결 수, 초당 거래 수가 각각 장비의 최대값에 먼저 도달한 반복은 유효한 연결 설정률 시험에서 제외합니다.
3. 판정이나 목표 도달에 실패하면 같은 프로토콜·객체·TLS 조건에서 유효한 최대 연결 설정률을 다시 찾습니다.

[RFC 9411 §7.6.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.3.3), [RFC 9411 §7.6.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.4)

## 결과 기록

객체 크기와 TLS 조합별로 유지 구간 **평균 초당 성공 연결 수**를 보고합니다. HTTP/1.1·HTTP/2의 값은 TCP, HTTP/3의 값은 QUIC으로 표시합니다. 1 KB 반복에서는 초당 TLS 핸드셰이크 수를 별도로 기록할 수 있습니다. TLS 수치에는 TCP·QUIC 구분과 0-RTT 또는 1-RTT 여부를 남기고, 세션 재개 조건이 다른 값은 별도 실행으로 표시합니다. §7.8과 §7.9의 선행 값은 조건이 일치하는 유효 실행에서 고릅니다. [RFC 9411 §7.6.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.3.4), [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

[[wiki/default-security-kb/rfc-9411-testbed.md|시험 환경과 프로토콜]] · [[wiki/default-security-kb/rfc-9411-7-8-https-transaction-latency.md|HTTPS 거래 지연]] · [[wiki/default-security-kb/rfc-9411-7-9-https-concurrent-connections.md|HTTPS 동시 연결 용량]] · [[wiki/default-security-kb/rfc-9411-performance-catalog.md|성능 시험 목록]]
