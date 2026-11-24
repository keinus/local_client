---
title: CICIDS2017 CSV 열과 단위
summary: 흐름 CSV에서 통계 특징, 분할 메타데이터와 정답 라벨을 식별하고 열의 단위를 확인합니다.
tags: [CICIDS2017, CSV, schema, CICFlowMeter]
source: https://www.unb.ca/cic/datasets/ids-2017.html
---

# CICIDS2017 CSV 열과 단위

CSV 한 행은 특징 추출기가 정의한 양방향 흐름 하나입니다. 방향은 첫 패킷에 따라 정해집니다. 같은 연결이 여러 행으로 나뉠 수 있으므로 행 수를 고유 연결 수와 구별합니다. UNB는 라벨이 있는 흐름용 `GeneratedLabelledFlows.zip`과 모델링용 `MachineLearningCSV.zip`을 따로 안내합니다. 자료를 받으면 아카이브 이름과 각 CSV의 실제 헤더를 먼저 기록합니다. [UNB 배포 안내](https://www.unb.ca/cic/datasets/ids-2017.html) · [WTMC 2021 흐름 구성 분석](https://intrusion-detection.distrinet-research.be/WTMC2021/Resources/wtmc2021_Engelen_Troubleshooting.pdf)

2020년 12월에 확보한 UNB 배포본을 대조한 분석에서는 `GeneratedLabelledFlows.zip`의 85개 열 가운데 `Flow ID`, `Source IP`, `Source Port`, `Destination IP`, `Protocol`, `Timestamp`가 모델링용 CSV에서 빠져 79개 열이 남았습니다. 두 수치는 `Label`을 포함한 CSV 열 수이며 중복 열이 있는 판의 수치입니다. 날짜·세션 분할에 쓸 메타데이터를 고르기 전에 파일의 헤더를 확인합니다. [Meira의 원본 아카이브 대조, 5장](https://fenix.tecnico.ulisboa.pt/downloadFile/1689244997263067/82014-joao-meira_dissertacao.pdf) · [WTMC 2021 중복 열 기록](https://intrusion-detection.distrinet-research.be/WTMC2021/extended_doc.html)

| 역할 | 열 예 | 해석과 확인 사항 |
| --- | --- | --- |
| 흐름 시간 | `Flow Duration`, `Flow IAT Mean` | 흐름 지속 시간과 패킷 도착 간격 통계입니다. CICFlowMeter의 해당 시간 특징은 마이크로초 단위를 확인합니다. |
| 방향별 수량 | `Total Fwd Packets`, `Total Backward Packets` | 각 방향의 패킷 개수입니다. 어느 쪽이 정방향인지는 추출기가 관측한 흐름의 시작에 따릅니다. |
| 방향별 크기 | `Total Length of Fwd Packets`, `Total Length of Bwd Packets` | 방향별 길이 합계입니다. 바이트 단위와 집계 범위는 사용한 추출기 버전에 맞춰 확인합니다. |
| 흐름 전송률 | `Flow Bytes/s`, `Flow Packets/s` | 초당 바이트·패킷 수입니다. 지속 시간이 0인 행에 무한값이나 NaN이 생기는지 집계합니다. |
| 제어 플래그 | `FIN Flag Count`, `RST Flag Count` | 플래그 통계입니다. 같은 열 이름이라도 추출 버전의 결함과 집계 방식에 따라 값의 의미가 달라집니다. |
| 분할과 감사 | `Flow ID`, 양 끝점 주소·포트, `Protocol`, `Timestamp` | 전체 흐름 자료에 있는 열입니다. 필요한 열이 실제로 들어 있을 때만 세션·시간 그룹에 사용합니다. |
| 정답 | `Label`, CNS 2022의 `Attempted Category` | 평가 대상과 보조 라벨을 정의합니다. 학습 입력에서는 제거하고 변환 전 값은 감사용으로 보관합니다. |

위 열 이름은 배포본을 식별하기 위한 예시입니다. 이름과 단위는 사용할 CSV의 헤더와 추출기 정의를 대조해 확정합니다. 가령 같은 계열의 바이트 전송률은 도구에서 흐름의 마이크로초를 초 단위로 바꿔 계산합니다. [CICFlowMeter BasicFlow 구현](https://github.com/ahlashkari/CICFlowMeter/blob/master/src/main/java/cic/cs/unb/ca/jnetpcap/BasicFlow.java) · [CNS 2022 특징 변경](https://intrusion-detection.distrinet-research.be/CNS2022/Tools_Documentation.html)

## 읽어들이기 전에 검사할 항목

1. CSV 파서로 헤더를 읽고 원래 열 순서, 이름, 인코딩, 파일 해시를 보관합니다. 공백 제거 후 이름이 겹치거나 파서가 `.1`을 붙인 열은 원래 위치와 값까지 대조합니다. 원본의 `Fwd Header Length` 중복은 알려진 사례입니다. [WTMC 2021 특징 오류 기록](https://intrusion-detection.distrinet-research.be/WTMC2021/extended_doc.html)
2. 파일별로 예상 열의 존재, 데이터 행의 열 개수, 알 수 없는 라벨, 빈 값, 숫자 파싱 실패, `NaN`과 ±`Infinity`를 집계합니다. 숫자로 변환한 뒤 지속 시간 음수나 패킷 수 음수처럼 정의와 맞지 않는 값도 조사합니다.
3. 필드가 없으면 사용 가능한 분할 수준을 명시합니다. 날짜와 파일 정보만 가진 CSV에서는 파일 또는 날짜 단위 검증을 설계합니다. 부분 흐름을 연결하려면 시간과 양 끝점이 기록된 배포본이 필요합니다.
4. 모델링용 열 목록은 `열 이름·타입·단위·결측 처리`로 고정합니다. 파일 번호, 행 번호, CSV 경로는 원본 식별과 분할 추적에만 사용합니다. 원본과 수정본을 비교할 때는 단위와 의미가 확인된 공통 특징을 사용하거나 입력 차이를 결과에 표시합니다.
