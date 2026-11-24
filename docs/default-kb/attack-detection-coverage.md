---
title: MITRE ATT&CK 탐지 범위 매핑
summary: ATT&CK v20.1을 기준으로 탐지전략, 분석 로직과 관측 데이터를 연결합니다.
tags: [ATT&CK, detection, telemetry]
source: https://attack.mitre.org/resources/versions/
---

# MITRE ATT&CK 탐지 범위 매핑

2026-11-24 확인 기준 ATT&CK 콘텐츠는 v20.1입니다. 탐지 목록에는 사용한 도메인(Enterprise, Mobile, ICS), 버전, 전략과 분석의 식별자를 함께 기록합니다. v19 계열 자료를 갱신할 때에는 식별자별 변경 사항과 폐기 여부를 공식 변경 내역에서 대조합니다. [MITRE 버전 목록](https://attack.mitre.org/resources/versions/) · [ATT&CK 변경 이력](https://attack.mitre.org/resources/changelog/)

| 기록 항목 | 기록할 내용 |
| --- | --- |
| 위협 범위 | 보호 대상 자산, 플랫폼, 관련 기법 식별자 |
| 탐지전략 | 관측하려는 행위, 연결된 분석, 담당 팀 |
| 데이터 | 로그 공급원, 데이터 구성요소, 필수 필드, 수집 범위와 보존 기간 |
| 검증 | 최근 검증 일시, 정상 업무의 유사 이벤트, 기대 결과, 알려진 가시성 공백 |
| 상태 | 설계, 수집 준비, 운영 검증 완료, 제한 또는 종료 |

측정 단위를 먼저 정합니다. 대상 기법의 수를 분모로 쓸 때는 플랫폼과 자산 범위를 고정합니다. 검증 성공률을 비교할 때는 실행한 검증 건수를 분모로 기록합니다. 여러 분석이 같은 기법을 관측할 수 있으므로 기법 수와 분석 수를 함께 남깁니다.

관측 데이터가 없는 항목에는 조치 담당자와 가시성 공백을 명시합니다. 센서에서 이벤트가 수집돼도 필요한 필드가 비어 있으면 해당 분석은 별도로 검증해야 합니다. [MITRE Detection Strategies](https://attack.mitre.org/detectionstrategies/)
