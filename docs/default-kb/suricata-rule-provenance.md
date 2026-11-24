---
title: Suricata 규칙 출처와 분류 추적
summary: EVE 경보의 규칙 식별자를 배포본, 공급자, 분류 설정과 대조하고 과거 아카이브의 집계 범위를 확인합니다.
tags: [Suricata, 규칙 출처, 규칙군, 분류, 개정 이력]
source: https://docs.suricata.io/en/suricata-8.0.8/rule-management/suricata-update.html
---

# Suricata 규칙 출처와 분류 추적

경보가 발생한 시점에 센서가 사용한 배포본부터 찾습니다. 원본 EVE의 `alert.gid`, `alert.signature_id`와 `alert.rev`를 배포 목록의 `gid`, `sid`, `rev`에 대응시킵니다. `sid`의 고유 범위는 `gid`이고 `rev`는 규칙의 개정입니다. Suricata-Update는 `sid`를 기준으로 규칙을 처리하는 경우가 있으므로 여러 공급자를 병합할 때도 최종 배포본에서 어떤 버전이 선택됐는지 확인합니다. [규칙의 sid·rev·gid](https://docs.suricata.io/en/suricata-8.0.8/rules/meta.html#sid-signature-id) · [EVE 경보 필드](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#event-type-alert)

## 출처 카드에 남길 항목

| 항목 | 확인할 내용 |
| --- | --- |
| 공급자와 규칙 집합 | Suricata-Update의 `vendor/set` 이름 또는 내부 관리 이름, 공식 문서 위치, 취득 시각, 버전, 원본 해시를 남깁니다. |
| 사용 조건 | 라이선스, 획득 범위, 지원하는 엔진 버전과 중단·폐기 공지를 확인합니다. 유료 또는 인증형 집합은 계약에 명시된 사용 범위를 기록합니다. |
| 유효 배포본 | 다운로드된 집합, 로컬 활성화·예외·수정 정책, 병합 산출물 해시, 로드된 개수와 실패 수, 적용 센서·테넌트와 시각을 연결합니다. |
| 분류와 근거 | 규칙의 `classtype`, 해당 시점의 `classification.config`, 공급자 참조, 적용 프로토콜과 자산 역할을 기록합니다. 사건 기록에는 필요한 메타데이터와 허가된 원본 참조를 남깁니다. |

`list-sources`는 카탈로그, `list-enabled-sources`는 Suricata-Update에 활성화한 소스의 목록입니다. 센서에서 당시 평가한 규칙은 실제 로드한 파일과 재로딩 결과를 대조해 확인합니다. 카탈로그나 활성 소스 목록을 수집할 때 조회 시점과 엔진·업데이트 도구 버전을 함께 남깁니다. [Suricata-Update 소스 목록](https://docs.suricata.io/en/suricata-8.0.8/rule-management/suricata-update.html#using-other-rulesets) · [센서의 로드 결과 확인](https://docs.suricata.io/en/suricata-8.0.8/unix-socket.html#commands-in-standard-running-mode)

## 규칙군에서 시작하는 조사

- 경보의 `category`와 우선순위는 당시 `classtype` 및 분류 설정으로 확인합니다. 정책 위반이나 정보성 분류에서는 승인 업무와 자산 역할을, 프로토콜 이상 분류에서는 파서·수집 품질과 독립된 프로토콜 로그를, 위협 행위 관련 분류에서는 서비스나 단말의 관측 근거를 추가로 확인합니다. [Suricata 분류와 참조](https://docs.suricata.io/en/suricata-8.0.8/rules/meta.html#classtype)
- 규칙군 검토 기록에 공통 관측 조건, 확인 가능한 EVE 필드, 정상 설명, 반증에 필요한 증거, 다음 담당자와 조치 기준을 적습니다. ATT&CK 연결이 있다면 공급자가 명시한 참조와 분석자가 근거를 대조 중인 후보를 표시합니다.
- 같은 `gid`·`sid`에 여러 개정이 검색되면 사건 시각의 `rev`와 센서 배포본 해시를 먼저 대조합니다. 당시 배포 이력이 없으면 가용한 후보와 날짜, 확인에 필요한 기록을 남깁니다.

## 과거 아카이브를 읽는 방법

| 기록 범위 | 당시 집계 | 해석 |
| --- | --- | --- |
| 기존 Wiki의 Suricata 자료 | 규칙 카드 7,891건, 규칙군 카드 41건, 출처 카드 15건으로 총 7,947건 | Wiki에 생성되어 있던 Markdown 카드의 수입니다. |
| 2026-07-19 원천 규칙 인벤토리 `ruleset-inventory.json` | Suricata 8.0.6 기준 소스 카탈로그 30개 중 15개 수집, 수집 범위에서 규칙 156,850건 집계 | 당시 버전과 취득 범위의 목록입니다. 인증 필요, 폐기, 노후 소스의 상태도 인벤토리에 기록되어 있습니다. |

현재 운영 범위를 확인할 때는 센서별 유효 배포본과 로드 결과를 조회합니다. 카드 수나 다운로드 집계를 비교하는 보고서에는 집계 시점, 소스 범위, 활성화 기준, 개정 및 중복 처리 기준을 함께 적습니다.
