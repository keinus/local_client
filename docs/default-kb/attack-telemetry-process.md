---
title: ATT&CK 호스트 프로세스·서비스 데이터 구성요소
summary: 호스트 프로세스·서비스 데이터 구성요소의 수집 위치와 운영 검증을 정의하고 ATT&CK 식별자의 원문에 연결합니다.
tags: [ATT&CK, data components, telemetry, process]
source: https://attack.mitre.org/datacomponents/
---

# ATT&CK 호스트 프로세스·서비스 데이터 구성요소

호스트의 OS 감사, EDR, 서비스 관리자와 작업 스케줄러에서 수집합니다. 호스트·부팅 세션·실행 인스턴스를 함께 기록하고, 프로세스 생성과 시스템 설정 변경 사이의 호출 주체를 추적합니다.

## 운영 검증

승인된 서비스 설치나 정상 작업 예약을 표본으로 삼아 변경 주체, 설정 대상, 새로 시작한 프로세스를 각각 확인합니다. PID는 시간과 호스트에 결합하고, 종료 이벤트가 수집되지 않을 수 있는 환경에서는 관측 범위를 기록합니다.

## 구성요소 참조

아래는 이전 Enterprise 수집 목록에서 사용하던 식별자를 현재 MITRE 목록과 대조한 결과입니다. 수집 운영에 맞춘 주제별 묶음입니다. 항목별 플랫폼과 권장 가시 범위는 식별자 링크를 확인합니다.

| 구성요소 ID | 공식 명칭 |
| --- | --- |
| [DC0001](https://attack.mitre.org/datacomponents/DC0001/) | Scheduled Job Creation |
| [DC0005](https://attack.mitre.org/datacomponents/DC0005/) | Scheduled Job Metadata |
| [DC0008](https://attack.mitre.org/datacomponents/DC0008/) | WMI Creation |
| [DC0012](https://attack.mitre.org/datacomponents/DC0012/) | Scheduled Job Modification |
| [DC0016](https://attack.mitre.org/datacomponents/DC0016/) | Module Load |
| [DC0020](https://attack.mitre.org/datacomponents/DC0020/) | Process Modification |
| [DC0021](https://attack.mitre.org/datacomponents/DC0021/) | OS API Execution |
| [DC0029](https://attack.mitre.org/datacomponents/DC0029/) | Script Execution |
| [DC0031](https://attack.mitre.org/datacomponents/DC0031/) | Kernel Module Load |
| [DC0032](https://attack.mitre.org/datacomponents/DC0032/) | Process Creation |
| [DC0033](https://attack.mitre.org/datacomponents/DC0033/) | Process Termination |
| [DC0034](https://attack.mitre.org/datacomponents/DC0034/) | Process Metadata |
| [DC0035](https://attack.mitre.org/datacomponents/DC0035/) | Process Access |
| [DC0041](https://attack.mitre.org/datacomponents/DC0041/) | Service Metadata |
| [DC0048](https://attack.mitre.org/datacomponents/DC0048/) | Named Pipe Metadata |
| [DC0060](https://attack.mitre.org/datacomponents/DC0060/) | Service Creation |
| [DC0064](https://attack.mitre.org/datacomponents/DC0064/) | Command Execution |
| [DC0065](https://attack.mitre.org/datacomponents/DC0065/) | Service Modification |
| [DC0074](https://attack.mitre.org/datacomponents/DC0074/) | Driver Metadata |
| [DC0079](https://attack.mitre.org/datacomponents/DC0079/) | Driver Load |

적용 현황에는 수집 대상 수, 유효 이벤트를 받은 대상 수, 조사 기간과 수집 제외 구간을 함께 기록합니다. [MITRE ATT&CK Data Components](https://attack.mitre.org/datacomponents/) · [ATT&CK 현재 버전](https://attack.mitre.org/resources/versions/)
