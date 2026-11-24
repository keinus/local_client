---
title: 기본 보안 KB의 출처와 원본 범위
summary: 이전 Wiki 스냅샷의 범위와 현재 배포본에서 대조한 공식 자료를 기록합니다.
tags: [provenance, ATT&CK, Suricata, RFC 9411, CICIDS2017]
source: https://attack.mitre.org/resources/versions/
---

# 기본 보안 KB의 출처와 원본 범위

이전 SQLite의 활성 Wiki는 11,345개였습니다. 아래 수는 해당 시점의 로컬 스냅샷에서 조사한 문서 유형입니다. 실제 설치된 센서의 룰 수나 현재 공식 목록 크기는 각 소스에서 확인합니다.

| 원본 유형 | 개수 | 이번 조회에 사용하는 정보 |
| --- | ---: | --- |
| ATT&CK 생성 항목 | 3,302 | 유형, 버전 대조, 완화 44개와 데이터 구성요소 106개의 식별자 |
| Suricata 생성 항목 | 7,947 | 룰 카드 7,891개, 분류 41개, 출처 카드 15개의 범위와 해석 모델 |
| 코퍼스 안내·가이드 및 생성 색인 | 20 | 탐지 근거, 신뢰도, 대응 양식과 검증 항목 |
| 보안 평가 참조 컬렉션 | 65 | 예방 통제와 방어 평가 주제 |
| RFC 성능 벤치마크 컬렉션 | 9 | 공통 시험 구성, 세부 시험, 측정과 결과 보고 주제 |
| 기타 Wiki | 2 | 이전 목록 집계 |

## 출처 버전

- ATT&CK는 2026-11-24 확인 기준 v20.1입니다. 완화와 데이터 구성요소의 식별자는 현재 공식 페이지에 연결합니다. [버전 이력](https://attack.mitre.org/resources/versions/) · [ATT&CK 이용 조건](https://attack.mitre.org/resources/terms-of-use/)
- Suricata 필드와 동작은 OISF의 8.0.8 문서를 기준으로 정리합니다. 이전 스냅샷은 비교할 당시의 룰 출처와 분류의 범위를 제공합니다. [Suricata 8.0.8 EVE 형식](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html)
- 장비 측정은 RFC 9411의 절과 보고 대상에 연결합니다. 분류 평가에는 UNB 원본과 후속 품질 연구의 버전을 기록합니다. [RFC 9411](https://www.rfc-editor.org/info/rfc9411) · [UNB CICIDS2017](https://www.unb.ca/cic/datasets/ids-2017.html) · [Engelen 등 후속 연구](https://intrusion-detection.distrinet-research.be/WTMC2021/index.html)

MITRE ATT&CK와 ATT&CK는 The MITRE Corporation의 등록상표입니다. 운영용 표와 검증 기록 양식은 이 KB에서 사용하는 참고 방식입니다.
