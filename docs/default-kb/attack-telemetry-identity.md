---
title: ATT&CK 인증·권한 데이터 구성요소
summary: 인증·권한 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, identity]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 인증·권한 데이터 구성요소

사용자 디렉터리, SSO, 인증 서비스와 관리자 변경 감사에서 수집합니다. 사용자나 그룹 이름이 바뀔 수 있으므로 안정적인 계정·그룹·테넌트 식별자로 연결하고 정책 대상, 성공 여부, 원인 코드, 인증 시각을 보존합니다.

## 운영 검증

대표 계정으로 정상 로그인과 승인된 그룹 변경을 기록합니다. 로그인과 세션 생성이 다른 로그에 나타날 때에는 인증 공급자 시각과 세션 시작 시각을 따로 유지합니다. 요청 이벤트나 인증서 등록이 실제 권한 부여로 이어졌는지는 변경 이력으로 대조합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0002](https://attack.mitre.org/datacomponents/DC0002/) | User Account Authentication |
| [DC0006](https://attack.mitre.org/datacomponents/DC0006/) | Web Credential Creation |
| [DC0007](https://attack.mitre.org/datacomponents/DC0007/) | Web Credential Usage |
| [DC0009](https://attack.mitre.org/datacomponents/DC0009/) | User Account Deletion |
| [DC0010](https://attack.mitre.org/datacomponents/DC0010/) | User Account Modification |
| [DC0013](https://attack.mitre.org/datacomponents/DC0013/) | User Account Metadata |
| [DC0014](https://attack.mitre.org/datacomponents/DC0014/) | User Account Creation |
| [DC0066](https://attack.mitre.org/datacomponents/DC0066/) | Active Directory Object Modification |
| [DC0067](https://attack.mitre.org/datacomponents/DC0067/) | Logon Session Creation |
| [DC0068](https://attack.mitre.org/datacomponents/DC0068/) | Active Directory Object Deletion |
| [DC0071](https://attack.mitre.org/datacomponents/DC0071/) | Active Directory Object Access |
| [DC0084](https://attack.mitre.org/datacomponents/DC0084/) | Active Directory Credential Request |
| [DC0087](https://attack.mitre.org/datacomponents/DC0087/) | Active Directory Object Creation |
| [DC0088](https://attack.mitre.org/datacomponents/DC0088/) | Logon Session Metadata |
| [DC0093](https://attack.mitre.org/datacomponents/DC0093/) | Certificate Registration |
| [DC0094](https://attack.mitre.org/datacomponents/DC0094/) | Group Modification |
| [DC0099](https://attack.mitre.org/datacomponents/DC0099/) | Group Enumeration |
| [DC0105](https://attack.mitre.org/datacomponents/DC0105/) | Group Metadata |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
