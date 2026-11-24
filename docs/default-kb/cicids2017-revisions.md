---
title: CICIDS2017 원본과 수정본 선택
summary: UNB 원본, WTMC 2021, CNS 2022와 LYCOS-IDS2017의 특징 추출 및 라벨 차이를 비교합니다.
tags: [CICIDS2017, dataset version, CICFlowMeter, labelling]
source: https://intrusion-detection.distrinet-research.be/CNS2022/index.html
---

# CICIDS2017 원본과 수정본 선택

배포본이 바뀌면 흐름 종료 기준, 통계 특징, 정답 처리 가운데 둘 이상이 동시에 바뀔 수 있습니다. 실험 계획에서 먼저 비교 목적을 정한 뒤 배포본과 전처리 규칙을 함께 고정합니다.

| 배포 계열 | 주요 차이 | 평가에서 확인할 사항 |
| --- | --- | --- |
| UNB 원본 | UNB가 공개한 흐름 CSV입니다. `GeneratedLabelledFlows.zip`과 `MachineLearningCSV.zip`으로 나뉩니다. | 이전 연구와 수치 비교 시 같은 압축본·파일·정제 정책인지 확인합니다. |
| Engelen 등 WTMC 2021 | TCP 종료 기준과 관련 특징 산출을 수정하고, 데이터 전송이 필요한 유형에서 유효 전송이 없던 흐름에 `X - Attempted`를 붙였습니다. Final 재업로드 때 일부 특징 계산을 추가 수정했습니다. | 다운로드 날짜보다 파일 해시와 배포 표를 우선 사용합니다. 논문 표 I을 인용할 때는 연구팀 정오표를 반영합니다. |
| Liu 등 CNS 2022 | 특징 추출 및 정답 라벨을 추가 수정했습니다. 추출기가 UTC 마이크로초 타임스탬프, ICMP 특징, `Total TCP Duration`, 방향별 RST 특징을 지원합니다. 배포 라벨의 `Attempted Category`에는 시도의 구분 정보가 들어 있습니다. | 시간 변환, 공통 특징과 `Attempted Category` 정책을 고정하고, 해당 범주 열을 모델 입력에서 제외합니다. |
| Rosay 등 LYCOS-IDS2017 | 별도 연구팀이 LycoSTand로 특징을 구성한 자료입니다. ICISSP 2022 논문에서 설명한 판에는 Infiltration이 없습니다. | CNS 2022와 출처·스키마·평가 대상 라벨을 각각 명시합니다. |

배포본과 추출기 변경 내역은 각 연구팀의 자료에 기록되어 있습니다. [UNB 원본](https://www.unb.ca/cic/datasets/ids-2017.html) · [WTMC 2021 재업로드와 정오표](https://intrusion-detection.distrinet-research.be/WTMC2021/tools_datasets.html) · [CNS 2022 도구 문서](https://intrusion-detection.distrinet-research.be/CNS2022/Tools_Documentation.html) · [LYCOS 연구팀 논문](https://www.scitepress.org/PublishedPapers/2022/107740/107740.pdf)

## Attempted와 정상의 관계

WTMC 2021과 CNS 2022에서 `Attempted`는 해당 수집 상황에서 분류 근거가 부족하거나 준비·잔여 활동으로 분류된 흐름을 해석하는 보조 정보입니다. 범주의 구체적 기준은 판마다 다릅니다. CNS 2022 배포 안내는 `Attempted Category`가 `-1`과 다른 흐름을 찾아, 처리 기준이 불확실하면 정상으로 재매핑하도록 권고합니다. 보조 범주는 사후 오류 분석에 사용할 수 있습니다. [WTMC 2021 라벨 설명](https://intrusion-detection.distrinet-research.be/WTMC2021/tools_datasets.html) · [CNS 2022 배포 권고](https://intrusion-detection.distrinet-research.be/CNS2022/Dataset_Download.html)

기본 실험에서 정상으로 재분류했다면 원천 `BENIGN`과 재매핑한 행의 수를 함께 기록합니다. 정상 오탐률도 가능하면 두 집단으로 나눠 확인합니다. 보조 분석에서 이 행을 제외할 경우 같은 보류 시험 경계에서 바뀐 분모와 결과를 공개합니다. 버전 간 행을 직접 대응시킬 때는 연결 분할·병합·시간 정밀도 차이를 확인하고, 대응을 증명할 키가 없으면 집계 수준에서 비교합니다.
