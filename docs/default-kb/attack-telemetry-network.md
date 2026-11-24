---
title: ATT&CK 네트워크·DNS 데이터 구성요소
summary: 네트워크·DNS 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, network]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 네트워크·DNS 데이터 구성요소

네트워크 센서, 방화벽, 리졸버와 호스트 연결 감사에서 수집합니다. 사건 기록에는 관측 지점, 방향, 프로토콜, 시간 구간, NAT 여부와 가시 범위를 함께 남깁니다.

## 운영 검증

방화벽 정책 변경, 정상 DNS 질의와 정상 연결로 기대 로그를 확보합니다. 흐름 통계와 트래픽 내용의 가시성을 별도로 표시하고, 능동 조회와 과거 관측 이력은 서로 다른 출처로 기록합니다. 암호화 구간에서는 관측 가능한 단위와 생략 범위를 표시합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0043](https://attack.mitre.org/datacomponents/DC0043/) | Firewall Disable |
| [DC0044](https://attack.mitre.org/datacomponents/DC0044/) | Firewall Enumeration |
| [DC0051](https://attack.mitre.org/datacomponents/DC0051/) | Firewall Rule Modification |
| [DC0053](https://attack.mitre.org/datacomponents/DC0053/) | Firewall Metadata |
| [DC0078](https://attack.mitre.org/datacomponents/DC0078/) | Network Traffic Flow |
| [DC0082](https://attack.mitre.org/datacomponents/DC0082/) | Network Connection Creation |
| [DC0085](https://attack.mitre.org/datacomponents/DC0085/) | Network Traffic Content |
| [DC0096](https://attack.mitre.org/datacomponents/DC0096/) | Passive DNS |
| [DC0103](https://attack.mitre.org/datacomponents/DC0103/) | Active DNS |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
