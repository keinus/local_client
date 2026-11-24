---
title: ATT&CK 파일·레지스트리·장치 데이터 구성요소
summary: 파일·레지스트리·장치 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, host-objects]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 파일·레지스트리·장치 데이터 구성요소

호스트 변경 감사, 파일 서버 접근 로그, 장치 관리 인벤토리에서 수집합니다. 객체 경로, 객체 ID, 작업 유형과 수행 주체를 함께 유지합니다. 공유 파일 접근은 서버 관측과 클라이언트 관측을 구분해 기록합니다.

## 운영 검증

대표 파일·레지스트리 객체에 대해 승인된 변경과 정상 읽기 요청이 기대대로 관측되는지 확인합니다. 해시 재확인과 변경 탐지는 구분하고, 경로 표기나 이름 변경 뒤에도 같은 객체를 추적할 수 있는지 검토합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0004](https://attack.mitre.org/datacomponents/DC0004/) | Firmware Modification |
| [DC0039](https://attack.mitre.org/datacomponents/DC0039/) | File Creation |
| [DC0040](https://attack.mitre.org/datacomponents/DC0040/) | File Deletion |
| [DC0042](https://attack.mitre.org/datacomponents/DC0042/) | Drive Creation |
| [DC0045](https://attack.mitre.org/datacomponents/DC0045/) | Windows Registry Key Deletion |
| [DC0046](https://attack.mitre.org/datacomponents/DC0046/) | Drive Modification |
| [DC0050](https://attack.mitre.org/datacomponents/DC0050/) | Windows Registry Key Access |
| [DC0054](https://attack.mitre.org/datacomponents/DC0054/) | Drive Access |
| [DC0055](https://attack.mitre.org/datacomponents/DC0055/) | File Access |
| [DC0056](https://attack.mitre.org/datacomponents/DC0056/) | Windows Registry Key Creation |
| [DC0059](https://attack.mitre.org/datacomponents/DC0059/) | File Metadata |
| [DC0061](https://attack.mitre.org/datacomponents/DC0061/) | File Modification |
| [DC0063](https://attack.mitre.org/datacomponents/DC0063/) | Windows Registry Key Modification |
| [DC0102](https://attack.mitre.org/datacomponents/DC0102/) | Network Share Access |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
