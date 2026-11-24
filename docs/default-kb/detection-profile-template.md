---
title: 탐지 프로필과 회귀 검증 기록
summary: 룰의 식별 정보, 근거, 관측 범위와 정상 트래픽 회귀 시험을 하나의 변경으로 기록합니다.
tags: [detection engineering, regression, Suricata, ATT&CK]
source: https://docs.suricata.io/en/suricata-8.0.8/rule-management/index.html
---

# 탐지 프로필과 회귀 검증 기록

탐지 프로필은 운영에서 룰이 관측할 수 있는 범위와 검증의 근거를 남기는 문서입니다. 룰 공급자와 SID가 같아도 revision, 활성 정책, 센서의 관측 방향이 다르면 비교 대상이 달라질 수 있습니다. [Suricata 규칙 관리](https://docs.suricata.io/en/suricata-8.0.8/rule-management/index.html)

| 기록 필드 | 기입할 내용 |
| --- | --- |
| 프로필 식별 | 공급자, GID·SID·revision, 룰 집합 버전, 변경 ID |
| 배치 | 센서 이름, OS·Suricata 버전, IDS·IPS 역할, 인터페이스와 관측 방향 |
| 관측 | 프로토콜 확인 수준, 필수 이벤트 유형과 필드, 지원하는 플랫폼 |
| 연결 근거 | 분야에 맞는 DET·AN·DC ID, 매핑한 버전, 관련 로그의 위치 |
| 정상 활동 | 업무 유형과 시간, 대표 테스트 데이터, 비정상 경보 판단의 근거 |
| 기대 결과 | 경보·로그 또는 접근 정책의 예상 조건, 허용 편차와 표본 수 |
| 변경 보호 | 적용 범위, 중단 조건, 롤백 대상, 책임자와 재검증 |

## 판정표

정상 트래픽 회귀는 시나리오별 관측 건수와 전체 거래 수를 같이 남깁니다. 조건이 같은 기간의 검증에서는 정상 거래 실패율, 이벤트 처리 지연과 드롭 차이를 기록합니다. 승인된 합성 경보나 보관한 정상 테스트 기록은 결과의 재현 근거로 사용합니다.

특정 센서에서 응용 로그를 수집하지 않으면 그 센서의 관측 사실만 판정에 씁니다. 규칙을 제한하거나 비활성화할 때는 그 기간에 줄어드는 가시성, 영향받는 분석, 대체 확인 절차를 같이 기록합니다. [MITRE ATT&CK 탐지전략](https://attack.mitre.org/detectionstrategies/)
