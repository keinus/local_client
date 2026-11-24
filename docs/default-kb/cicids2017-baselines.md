---
title: CICIDS2017 탐지 기준선과 임계값
summary: 항상 정상 기준선과 최소 특징 모델을 같은 분할에서 평가하고 검증 세트의 오탐 예산으로 임계값을 고릅니다.
tags: [CICIDS2017, baseline, logistic regression, threshold]
source: https://intrusion-detection.distrinet-research.be/WTMC2021/Resources/wtmc2021_Engelen_Troubleshooting.pdf
---

# CICIDS2017 탐지 기준선과 임계값

처음에는 이진 경보를 하나로 정의합니다. 정상은 0, 분류 대상으로 정한 비정상 라벨은 1로 매핑합니다. `Attempted` 정책을 고정하고 원래 분류명도 보관해 경보 누락을 라벨별로 확인합니다. 월요일처럼 학습 분할에 정상만 있으면 지도 이진 기준선에 필요한 두 라벨을 확보할 수 있는 분할을 설계합니다. [UNB 수집 설명](https://www.unb.ca/cic/datasets/ids-2017.html) · [WTMC 2021 라벨별 평가](https://intrusion-detection.distrinet-research.be/WTMC2021/Resources/wtmc2021_Engelen_Troubleshooting.pdf)

| 기준선 | 지정할 내용 | 확인할 결과 |
| --- | --- | --- |
| 항상 정상 | 모든 행을 정상으로 분류하고 이진 점수를 모두 0으로 둡니다. | 정상 비율과 일치하는 정확도, 양성 예측 0건, 양성이 있는 경우 재현율 0을 기록합니다. |
| 최소 특징 로지스틱 회귀 | 흐름 지속 시간, 양방향 패킷 수 2종, 양방향 길이 합계 2종, `Flow IAT Mean`을 사용합니다. | 주변 메타데이터 없이 얻은 성능과 실제 기여를 확인할 출발점입니다. |
| 비교 모델 | 같은 입력, 같은 데이터 행, 같은 분할과 예산으로 후보를 평가합니다. | 같은 정상 오탐 예산에서 재현율과 표본당 점수 산출 시간을 비교합니다. |

상수 분류기와 로지스틱 회귀는 라이브러리의 구현과 버전을 기록하면 반복하기 쉽습니다. [scikit-learn 상수 기준선](https://scikit-learn.org/stable/modules/generated/sklearn.dummy.DummyClassifier.html) · [scikit-learn 로지스틱 회귀](https://scikit-learn.org/stable/modules/generated/sklearn.linear_model.LogisticRegression.html)

## 기준선 설정 예시

1. 위 여섯 특징의 정확한 CSV 이름과 단위를 확정합니다. 무한값을 결측으로 해석하는 경우 그 결정과 건수를 기록합니다. 어떤 특징의 학습 값이 전부 결측이면 그 특징을 사용할지 다시 판단하고 특징 목록에 반영합니다.
2. 학습 분할에 중앙값 대체와 표준화를 적합하고, 검증·시험에는 같은 변환을 적용합니다. 로지스틱 회귀는 예를 들어 `solver=lbfgs`, `C=1.0`, `max_iter=1000`, 가중치 없음으로 시작하고 수렴 여부를 기록합니다. 클래스 가중치 또는 리샘플링을 비교할 때는 학습에만 적용하고 별도의 설정으로 보고합니다. [scikit-learn 전처리와 누출](https://scikit-learn.org/stable/common_pitfalls.html#data-leakage)
3. 검증의 서로 다른 점수와 경보 0건 선택지를 후보로 둡니다. `점수 ≥ 임계값`일 때 경보를 내며, 동점 점수에는 같은 판정을 줍니다. 사전에 정한 오탐 예산을 충족하는 후보 중 재현율이 가장 높은 것을 고릅니다. 재현율이 같으면 오탐 건수가 더 적은 후보를 선택하고, 그 경우도 같으면 높은 임계값을 기록합니다.
4. 검증에 정상 또는 비정상 표본이 없으면 각각 오탐률 또는 재현율에 따라 임계값을 고를 수 없습니다. 검증 분할을 재설계하거나 사전 고정 임계값을 적용했다는 사실을 기록합니다. 시험은 점수, 임계값, 특징, 라벨 매핑을 고정한 상태에서 평가합니다.

결과에는 검증과 시험의 `TP·FP·TN·FN`, 라벨별 지원량, 임계값, 사용한 정상 오탐 예산을 남깁니다. 모델마다 점수 분포가 다르므로 각 모델의 검증 세트에서 같은 예산을 적용합니다. 특징을 추가한 모델은 그 특징이 실제 판단 시점에 존재하는지 함께 확인합니다.
