---
title: ATT&CK 스토리지·스냅샷 데이터 구성요소
summary: 스토리지·스냅샷 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, storage]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 스토리지·스냅샷 데이터 구성요소

스토리지 접근 감사, 관리 API, 백업·복구 상태를 수집합니다. 자원 ID와 테넌트, 정책, 작업 결과, 요청을 발생시킨 역할을 기록합니다. 스냅샷·볼륨과 파일 수준 접근은 해당 로그의 관측 수준을 표시합니다.

## 운영 검증

정상 읽기와 승인된 백업을 기준으로 데이터 접근과 설정 변경에 필요한 로그가 생성되는지 확인합니다. 복구 검증 때는 원본 자원과 사본 식별자, 복구 시각 및 데이터 읽기 결과를 연결합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0017](https://attack.mitre.org/datacomponents/DC0017/) | Cloud Storage Enumeration |
| [DC0022](https://attack.mitre.org/datacomponents/DC0022/) | Cloud Storage Deletion |
| [DC0023](https://attack.mitre.org/datacomponents/DC0023/) | Cloud Storage Modification |
| [DC0024](https://attack.mitre.org/datacomponents/DC0024/) | Cloud Storage Creation |
| [DC0025](https://attack.mitre.org/datacomponents/DC0025/) | Cloud Storage Access |
| [DC0027](https://attack.mitre.org/datacomponents/DC0027/) | Cloud Storage Metadata |
| [DC0047](https://attack.mitre.org/datacomponents/DC0047/) | Snapshot Enumeration |
| [DC0049](https://attack.mitre.org/datacomponents/DC0049/) | Snapshot Deletion |
| [DC0057](https://attack.mitre.org/datacomponents/DC0057/) | Snapshot Creation |
| [DC0058](https://attack.mitre.org/datacomponents/DC0058/) | Snapshot Modification |
| [DC0062](https://attack.mitre.org/datacomponents/DC0062/) | Snapshot Metadata |
| [DC0092](https://attack.mitre.org/datacomponents/DC0092/) | Volume Modification |
| [DC0095](https://attack.mitre.org/datacomponents/DC0095/) | Volume Enumeration |
| [DC0097](https://attack.mitre.org/datacomponents/DC0097/) | Volume Creation |
| [DC0098](https://attack.mitre.org/datacomponents/DC0098/) | Volume Deletion |
| [DC0100](https://attack.mitre.org/datacomponents/DC0100/) | Volume Metadata |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
