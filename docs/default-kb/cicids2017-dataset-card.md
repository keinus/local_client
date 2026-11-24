---
title: CICIDS2017 데이터셋 카드
summary: UNB의 2017년 침입 탐지 평가 자료에서 배포 유형, 흐름 단위와 적용 범위를 확인합니다.
tags: [CICIDS2017, IDS, dataset, CICFlowMeter]
source: https://www.unb.ca/cic/datasets/ids-2017.html
---

# CICIDS2017 데이터셋 카드

CICIDS2017은 캐나다 뉴브런즈윅대학교 Canadian Institute for Cybersecurity가 2017년 7월 3일부터 7일까지 수집한 침입 탐지 평가 자료입니다. 수집 첫날은 정상 트래픽이며, 이후 날짜에는 정상 흐름과 여러 분류 라벨의 흐름이 섞입니다. 이 시간 구조는 검증 데이터 분할에 영향을 줍니다. [UNB 데이터셋 안내](https://www.unb.ca/cic/datasets/ids-2017.html)

| 항목 | 확인한 내용 |
| --- | --- |
| 수집 환경 | 사용자 25명의 행동을 모델링해 HTTP, HTTPS, FTP, SSH, 이메일 등의 배경 트래픽을 구성한 실험 환경입니다. |
| 분석 단위 | 흐름 CSV 한 행에 CICFlowMeter가 산출한 시간·크기·방향 등 통계와 정답 라벨이 들어 있습니다. |
| 원본 배포 | `GeneratedLabelledFlows.zip`은 라벨이 있는 전체 흐름 CSV이고, `MachineLearningCSV.zip`은 학습용으로 일부 식별·시간 열을 뺀 CSV입니다. |
| 공개 분포 | Rosay 등의 연구가 집계한 원본 ISCX CSV는 15개 라벨, 2,830,743행입니다. 정상은 2,273,097행입니다. |
| 용도와 범위 | 같은 조건에서 흐름 탐지 모델을 비교하거나 분할과 측정 지표를 검증하는 데 사용할 수 있습니다. 운영 트래픽 규모, 정상 비율, 신규 유형의 성능에는 별도 검증이 필요합니다. |

연구에 사용했다면 UNB가 지정한 Sharafaldin, Lashkari, Ghorbani의 ICISSP 2018 원 논문을 인용합니다. 수정본을 사용한 경우에는 그 연구와 배포명을 함께 남깁니다. [UNB 배포·인용 안내](https://www.unb.ca/cic/datasets/ids-2017.html) · [원본 CSV 열 대조](https://fenix.tecnico.ulisboa.pt/downloadFile/1689244997263067/82014-joao-meira_dissertacao.pdf) · [ICISSP 2022 논문 표 1](https://www.scitepress.org/PublishedPapers/2022/107740/107740.pdf)

## 작업별 문서

- 아카이브 선택과 스키마 확인은 [[wiki/default-security-kb/cicids2017-revisions.md|원본과 수정본 선택]], [[wiki/default-security-kb/cicids2017-csv-schema.md|CSV 열과 단위]]에서 시작합니다.
- 라벨과 정제 점검에는 [[wiki/default-security-kb/cicids2017-class-distribution.md|클래스 분포와 흐름 수]], [[wiki/default-security-kb/cicids2017-data-quality.md|라벨과 흐름 품질]]을 참조합니다.
- 평가 방법과 모델 설정은 [[wiki/default-security-kb/cicids2017-evaluation.md|탐지 모델 평가 설계]], [[wiki/default-security-kb/cicids2017-split.md|시간·세션 단위 분할]], [[wiki/default-security-kb/cicids2017-baselines.md|탐지 기준선과 임계값]]에 있습니다.
- 운영 경보와 결과 보고는 [[wiki/default-security-kb/cicids2017-alert-metrics.md|오탐률과 운영 경보량]], [[wiki/default-security-kb/cicids2017-leakage-drift.md|특징 누출과 운영 분포 변화]], [[wiki/default-security-kb/cicids2017-reporting.md|평가 기록과 품질 점검]]으로 이어집니다.
