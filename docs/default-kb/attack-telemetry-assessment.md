---
title: ATT&CK 응용·조사 지원 데이터 구성요소
summary: 응용·조사 지원 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, assessment]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 응용·조사 지원 데이터 구성요소

응용 로그와 호스트 가용 상태, 조사용 위협 정보, 방어적 관측 결과의 출처를 기록합니다. 각각 관측한 이벤트, 인텔리전스에서 가져온 정보, 조사 중 생성한 결과로 출처 유형을 표시합니다.

## 운영 검증

서비스 헬스 체크와 정상 요청으로 관측 범위를 확인합니다. 공개 자료는 수집 날짜와 갱신 시각을 함께 적고, 조사 결과가 의존한 원본과 측정 방법을 기록합니다. 분석 결과의 설명 범위는 실제 접속·기록 확인 범위에 맞춥니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0003](https://attack.mitre.org/datacomponents/DC0003/) | Malware Metadata |
| [DC0011](https://attack.mitre.org/datacomponents/DC0011/) | Malware Content |
| [DC0018](https://attack.mitre.org/datacomponents/DC0018/) | Host Status |
| [DC0038](https://attack.mitre.org/datacomponents/DC0038/) | Application Log Content |
| [DC0052](https://attack.mitre.org/datacomponents/DC0052/) | Social Media |
| [DC0101](https://attack.mitre.org/datacomponents/DC0101/) | Domain Registration |
| [DC0104](https://attack.mitre.org/datacomponents/DC0104/) | Response Content |
| [DC0106](https://attack.mitre.org/datacomponents/DC0106/) | Response Metadata |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
