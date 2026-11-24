---
title: RFC 9411 시험 범위와 환경
summary: NGFW·NGIPS 벤치마크의 격리 시험 환경, 구성과 부하 단계입니다.
tags: [RFC 9411, NGFW, NGIPS, testbed]
source: https://www.rfc-editor.org/rfc/rfc9411.html
---

# RFC 9411 시험 범위와 환경

RFC 9411은 차세대 방화벽(NGFW)과 침입 방지 시스템(NGIPS)의 벤치마크를 위한 IETF Informational RFC입니다. 2023년 3월 발행됐으며 RFC 3511을 대체합니다. 장비나 시스템의 성능을 독립적인 시험실 조건에서 비교하기 위한 문서입니다. [RFC 9411 문서 정보](https://www.rfc-editor.org/info/rfc9411) · [범위와 시험 구성](https://www.rfc-editor.org/rfc/rfc9411.html#section-3)

| 설정 영역 | 기록할 정보 |
| --- | --- |
| 물리 환경 | 장비 모델·소프트웨어, 인터페이스, 링크 속도, 토폴로지, 시험 도구 버전 |
| 보안 검사 | 적용된 정책과 소프트웨어 기능, 로깅·TLS 검사 상태, IPv4/IPv6 구성 |
| 트래픽 | 애플리케이션별 비중, 암호화 비중, 객체 크기, 연결 재사용 방식 |
| 연결 조건 | HTTP 버전, 필요한 경우 TLS 버전·암호군과 TCP 또는 QUIC의 사용 여부 |
| 부하 | 초기 검증, 부하 증가, 유지, 감소에 사용한 값과 관측 구간 |

장비를 투입하기 전에 시험 도구와 링크 용량을 확인합니다. 시험 목표 도달과 허용 오류 조건을 유지 단계에서 함께 관측합니다. 측정 결과는 사용한 보안 정책과 도구·트래픽 구성에 묶어 해석합니다. ML이나 행위 분석에 의존하는 제품을 평가할 때에는 RFC의 범위 제한을 보고서에 명시합니다. [RFC 9411 §4와 §5](https://www.rfc-editor.org/rfc/rfc9411.html#section-4)
