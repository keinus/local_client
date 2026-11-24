---
title: ATT&CK 컨테이너·워크로드 데이터 구성요소
summary: 컨테이너·워크로드 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, container]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 컨테이너·워크로드 데이터 구성요소

클러스터 감사, 이미지 레지스트리, 런타임 상태에서 수집합니다. 클러스터와 네임스페이스, 컨테이너·Pod UID, 이미지 digest, 배포를 수행한 주체를 함께 보존합니다.

## 운영 검증

새 버전 배포를 표본으로 삼아 승인된 이미지, 자원 생성, 런타임 시작이 관측되는 순서를 확인합니다. 같은 이미지 태그라도 digest나 레지스트리가 달라질 수 있으므로 비교 키에 등록합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0015](https://attack.mitre.org/datacomponents/DC0015/) | Image Creation |
| [DC0019](https://attack.mitre.org/datacomponents/DC0019/) | Pod Creation |
| [DC0026](https://attack.mitre.org/datacomponents/DC0026/) | Image Deletion |
| [DC0028](https://attack.mitre.org/datacomponents/DC0028/) | Image Metadata |
| [DC0030](https://attack.mitre.org/datacomponents/DC0030/) | Pod Modification |
| [DC0036](https://attack.mitre.org/datacomponents/DC0036/) | Image Modification |
| [DC0037](https://attack.mitre.org/datacomponents/DC0037/) | Pod Enumeration |
| [DC0072](https://attack.mitre.org/datacomponents/DC0072/) | Container Creation |
| [DC0077](https://attack.mitre.org/datacomponents/DC0077/) | Container Start |
| [DC0091](https://attack.mitre.org/datacomponents/DC0091/) | Container Enumeration |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
