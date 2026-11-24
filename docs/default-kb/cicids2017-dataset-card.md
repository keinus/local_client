---
title: CICIDS2017 데이터셋 카드
summary: UNB의 2017년 침입 탐지 평가 데이터에 대한 자료 단위, 라벨과 출처입니다.
tags: [CICIDS2017, IDS, dataset, CICFlowMeter]
source: https://www.unb.ca/cic/datasets/ids-2017.html
---

# CICIDS2017 데이터셋 카드

CICIDS2017은 캐나다 뉴브런즈윅대학교 Canadian Institute for Cybersecurity가 2017년 7월 3일부터 7일까지 수집한 침입 탐지 평가 자료입니다. 수집 첫날은 정상 트래픽이며, 이후 날짜에는 정상 흐름과 여러 분류 라벨의 흐름이 섞입니다. 이 시간 구조는 검증 데이터 분할에 영향을 줍니다. [UNB 데이터셋 안내](https://www.unb.ca/cic/datasets/ids-2017.html)

| 자료 | 내용 |
| --- | --- |
| 패킷 캡처 | 수집한 네트워크 트래픽 기록 |
| 흐름 CSV | CICFlowMeter가 추출한 시간, 크기, 방향 등의 흐름 특성과 분류 라벨 |
| 설명 자료 | 수집 기간, 실험의 배경 트래픽, 라벨의 범위와 인용 정보 |

분포를 기록할 때는 선택한 배포본의 CSV와 전처리 결과를 기준으로 날짜별·라벨별 개수를 계산합니다. 여러 변형본의 개수를 같은 실험의 모집단으로 합산하면 재현하기 어렵습니다. 실험 메모에 출처, 배포본 이름, 파일 해시, 내려받은 날짜, 사용한 CSV의 목록을 보관합니다.

원본과 후속 연구의 수정본은 데이터 버전으로 각각 표시합니다. 분류 성능을 비교할 때는 흐름 생성 도구 버전과 라벨 매핑까지 확인합니다. [UNB 원본 자료](https://www.unb.ca/cic/datasets/ids-2017.html) · [Engelen 등, 데이터 품질 조사](https://intrusion-detection.distrinet-research.be/WTMC2021/index.html)
