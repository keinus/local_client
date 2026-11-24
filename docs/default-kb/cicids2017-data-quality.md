---
title: CICIDS2017 라벨과 흐름 품질
summary: 원본과 수정본을 구분하고 흐름 생성, 라벨, 중복 문제를 점검합니다.
tags: [CICIDS2017, data quality, labels]
source: https://intrusion-detection.distrinet-research.be/WTMC2021/index.html
---

# CICIDS2017 라벨과 흐름 품질

Engelen, Rimmer, Joosen의 2021년 연구는 CICIDS2017의 흐름 구성, 특징 추출과 라벨 처리 문제를 보고했고 개선된 처리 방법을 제시했습니다. 연구팀 자료는 2022년 후속 작업에서 개선된 라벨과 추가 특징을 안내합니다. 원본과 수정본을 함께 평가할 경우 각각의 배포본과 전처리를 분명히 밝힙니다. [연구팀 공개 자료](https://intrusion-detection.distrinet-research.be/WTMC2021/index.html)

| 확인 항목 | 기록할 정보 |
| --- | --- |
| 자료 고정 | 기관, 배포본, 파일 해시, 사용한 파일 목록 |
| 스키마 | 열 이름과 타입의 정규화, 특징 추출 도구와 버전 |
| 유효값 | 누락값, 무한값, 타입 변환 실패의 건수와 처리 |
| 라벨 | 원천 라벨과 실험 라벨의 대응, 불명확한 행의 처리 |
| 중복 | 완전 중복 또는 동일 흐름에 속하는 행의 조사 및 분할 방법 |
| 결과 확인 | 처리 전후의 행 수와 클래스 분포, 제거 사유 |

데이터 정제 과정이 특정 유형의 표본을 과도하게 제거했는지 집계합니다. 최신 장비나 실제 환경에 대한 적용 범위를 평가할 때에는 수집 시기·환경 차이를 별도로 확인합니다. [UNB 수집 개요](https://www.unb.ca/cic/datasets/ids-2017.html)
