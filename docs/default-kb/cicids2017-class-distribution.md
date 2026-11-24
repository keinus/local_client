---
title: CICIDS2017 클래스 분포와 흐름 수
summary: CICIDS2017 클래스 분포를 원본 ISCX CSV와 WTMC 2021 수정본의 공개 집계로 비교합니다.
tags: [CICIDS2017, class distribution, support, benchmark]
source: https://www.scitepress.org/PublishedPapers/2022/107740/107740.pdf
---

# CICIDS2017 클래스 분포와 흐름 수

아래 수치는 공개 표에서 인용한 흐름 건수입니다. 원본 열은 Rosay 등 ICISSP 2022 논문 표 1의 원본 CIC-IDS2017 ISCX CSV 집계입니다. 수정본 열은 Engelen 등의 WTMC 2021 연구팀이 손상된 행과 숫자 특징에 NaN이 있는 행을 제거한 뒤 공개한 Final 집계입니다. 라벨 표기는 비교할 수 있게 통일했습니다. [ICISSP 2022 논문 표 1](https://www.scitepress.org/PublishedPapers/2022/107740/107740.pdf) · [WTMC 2021 집계와 정오표](https://intrusion-detection.distrinet-research.be/WTMC2021/tools_datasets.html)

| 라벨 | 원본 ISCX CSV | WTMC 2021 Final 기본 라벨 | WTMC 2021 Final Attempted |
| --- | ---: | ---: | ---: |
| 정상 | 2,273,097 | 1,657,069 | — |
| Bot | 1,966 | 738 | 1,470 |
| DDoS | 128,027 | 95,123 | 0 |
| DoS GoldenEye | 10,293 | 7,567 | 80 |
| DoS Hulk | 231,073 | 158,469 | 579 |
| DoS SlowHTTPtest | 5,499 | 1,742 | 3,367 |
| DoS Slowloris | 5,796 | 4,001 | 1,706 |
| FTP-Patator | 7,938 | 3,973 | 11 |
| Heartbleed | 11 | 11 | 0 |
| Infiltration | 36 | 32 | 16 |
| PortScan | 158,930 | 159,023 | — |
| SSH-Patator | 5,897 | 2,980 | 8 |
| 웹 무차별 대입 | 1,507 | 151 | 1,214 |
| 웹 SQL 삽입 | 21 | 12 | 0 |
| 웹 XSS | 652 | 27 | 652 |
| 합계 | 2,830,743 | 2,090,918 | 9,103 |

`—`는 연구팀 표에서 해당 구분을 적용하지 않았다는 뜻입니다. WTMC Final 전체는 기본 라벨 2,090,918건과 Attempted 9,103건을 더한 2,100,021건입니다. 연구팀은 2021년 논문 표 I의 Intermediate 및 Final 정상 건수와 Final Attempted 합계를 공개 페이지에서 정정했습니다. 논문 표 I의 `Original` 열은 저자가 재구성한 자료이므로 위 표의 원본 ISCX CSV와 구별합니다. [WTMC 2021 논문 표 I와 재구성 절차](https://intrusion-detection.distrinet-research.be/WTMC2021/Resources/wtmc2021_Engelen_Troubleshooting.pdf) · [WTMC 2021 정오표](https://intrusion-detection.distrinet-research.be/WTMC2021/tools_datasets.html)

## 평가에 반영하기

- 원본 집계에서 모든 흐름을 정상으로 분류해도 정확도는 약 80.3%입니다. 공격 라벨의 재현율은 0이므로 정확도는 클래스별 표본 수와 함께 봅니다.
- 원본의 Heartbleed는 총 11건이고, WTMC Final의 웹 XSS 기본 라벨은 27건입니다. 시험 세트의 해당 라벨 표본 수와 탐지 건수를 함께 보고합니다. 날짜나 세션 단위 분할에서는 해당 라벨의 표본이 전혀 없을 수 있습니다.
- CNS 2022나 LYCOS-IDS2017을 사용하면 그 배포본에서 개수를 산출합니다. Rosay 등의 논문 표 1은 LYCOS-IDS2017을 1,837,500건으로 따로 집계하며, 논문의 해당 LYCOS 판에는 Infiltration이 빠져 있습니다. [ICISSP 2022 원본·LYCOS 비교](https://www.scitepress.org/PublishedPapers/2022/107740/107740.pdf) · [CNS 2022 배포 설명](https://intrusion-detection.distrinet-research.be/CNS2022/Dataset_Download.html)
- 재현 보고서에는 내려받은 CSV에서 집계한 `파일별 원본 행 수 → 유효 행 수 → 분할별 라벨 수`를 기록합니다. 공개 표와 차이가 나면 배포본, 대상 파일, 정제·라벨 정책과 각 단계의 차이부터 확인합니다.
