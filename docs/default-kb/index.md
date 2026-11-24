---
title: 기본 보안 KB 안내
summary: 탐지·완화 실무, RFC 9411 장비 성능 시험, CICIDS2017 평가를 위한 문서별 출발점입니다.
tags: [security, knowledge-base, ATT&CK, Suricata, RFC 9411, CICIDS2017]
source: https://attack.mitre.org/resources/versions/
---

# 기본 보안 KB 안내

개정 기준일은 2026-11-24입니다. 이전 KB에서 사용하던 식별자와 검증 양식을 기반으로, 담당자가 출처를 열어 보고 운영 근거를 기록할 수 있게 구성했습니다.

## 이전 보안 Wiki

- [[wiki/wiki/securitydocs/00-corpus-guide.md|보안 원본 KB 안내]]
- [[wiki/default-security-kb/original-corpus-notices.md|보안 원본 KB의 출처와 라이선스 고지]]

## 탐지와 사건 대응

- [[wiki/default-security-kb/detection-evidence-confidence.md|탐지 근거의 신뢰도와 사건 우선순위]]
- [[wiki/default-security-kb/event-to-incident-workflow.md|Suricata 관측을 사건 기록으로 연결하기]]
- [[wiki/default-security-kb/detection-profile-template.md|탐지 프로필과 회귀 검증 기록]]
- [[wiki/default-security-kb/incident-evidence-dossier.md|보안 사건 근거 기록 양식]]
- [[wiki/default-security-kb/incident-response-actions.md|예방 통제와 사건 대응 조치]]

## ATT&CK와 Suricata 참조

ATT&CK 완화는 44개 ID별 적용 범위와 검증 증거를 제공합니다. ID를 직접 검색하거나 계정·권한, 네트워크, 엔드포인트, 무결성, 데이터, 개발, 운영 통제에서 시작합니다. 데이터 구성요소는 106개 ID를 센서와 수집 위치에 맞춰 조회할 수 있습니다.

- [[wiki/default-security-kb/attack-detection-coverage.md|MITRE ATT&CK 탐지 범위 매핑]]
- [[wiki/default-security-kb/attack-mitigation-network.md|네트워크·웹 경계 통제]]
- [[wiki/default-security-kb/attack-telemetry-network.md|네트워크·DNS 데이터 구성요소]]
- [[wiki/default-security-kb/suricata-eve-triage.md|Suricata EVE 로그 판독]]
- [[wiki/default-security-kb/suricata-rule-provenance.md|Suricata 규칙 출처와 분류 추적]]

## 평가와 보고

- [[wiki/default-security-kb/rfc-9411-performance-catalog.md|RFC 9411 성능 시험 9종]]. 트래픽 구성, 성능 지표, 유효 구간과 보고 필드로 이어집니다.
- [[wiki/default-security-kb/cicids2017-dataset-card.md|CICIDS2017 데이터셋 카드]]. CSV 집계, 라벨 품질, 데이터 분할, 오탐 지표와 평가 보고에 적용합니다.
- [[wiki/default-security-kb/security-kb-provenance.md|기본 보안 KB의 출처와 원본 범위]]. 이전 활성 Wiki 집계와 확인한 공식 출처를 볼 수 있습니다.

장비 시험의 처리량·연결·지연 수치와 탐지 모델의 재현율·오탐률은 각 시험 조건, 분모와 함께 기록합니다. [RFC 9411](https://www.rfc-editor.org/info/rfc9411) · [UNB CICIDS2017](https://www.unb.ca/cic/datasets/ids-2017.html)
