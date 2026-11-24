---
title: ATT&CK 클라우드 서비스·인스턴스 데이터 구성요소
summary: 클라우드 서비스·인스턴스 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, cloud]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 클라우드 서비스·인스턴스 데이터 구성요소

클라우드 제어 평면 감사와 인스턴스 상태를 수집합니다. 테넌트, 프로젝트, 리전, 호출 권한과 대상 리소스 ID, 이벤트 상태를 보존합니다. 조회 이벤트와 구성 변경 이벤트가 다른 로깅 정책에 포함될 수 있습니다.

## 운영 검증

승인된 인스턴스 시작과 상태 조회를 표본으로 사용해 요청 ID와 자원 상태 변화 기록을 대조합니다. 기록 보존과 수집 대상 리전이 정책 범위를 충족하는지 정기적으로 확인합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0069](https://attack.mitre.org/datacomponents/DC0069/) | Cloud Service Modification |
| [DC0070](https://attack.mitre.org/datacomponents/DC0070/) | Cloud Service Metadata |
| [DC0073](https://attack.mitre.org/datacomponents/DC0073/) | Instance Modification |
| [DC0075](https://attack.mitre.org/datacomponents/DC0075/) | Instance Enumeration |
| [DC0076](https://attack.mitre.org/datacomponents/DC0076/) | Instance Creation |
| [DC0080](https://attack.mitre.org/datacomponents/DC0080/) | Instance Start |
| [DC0081](https://attack.mitre.org/datacomponents/DC0081/) | Instance Deletion |
| [DC0083](https://attack.mitre.org/datacomponents/DC0083/) | Cloud Service Enumeration |
| [DC0086](https://attack.mitre.org/datacomponents/DC0086/) | Instance Metadata |
| [DC0089](https://attack.mitre.org/datacomponents/DC0089/) | Instance Stop |
| [DC0090](https://attack.mitre.org/datacomponents/DC0090/) | Cloud Service Disable |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
