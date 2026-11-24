---
title: Suricata 규칙 변경 검증
summary: 규칙 변경의 기준선, 제한 배포, 성능과 업무 영향 검증, 롤백 절차를 기록합니다.
tags: [Suricata, 규칙 검증, 제한 배포, 롤백, 성능]
source: https://docs.suricata.io/en/suricata-8.0.8/rule-management/index.html
---

# Suricata 규칙 변경 검증

규칙 변경에는 공급자 업데이트, 로컬 활성·비활성 설정, 임계값과 센서 변수 변경이 포함됩니다. 변경 요청에 기대하는 탐지나 차단 효과, 적용 센서와 업무 범위, 승인자, 중단 기준과 이전 배포본을 적습니다. 이 절차의 필드와 명령은 Suricata 8.0.8 기준입니다. [Suricata 규칙 관리](https://docs.suricata.io/en/suricata-8.0.8/rule-management/index.html)

## 배포 전 기준선

- 현재 및 후보 배포본의 해시와 배포 시각을 남깁니다. 원본 규칙 소스·버전, 최종 유효 규칙 묶음, 변경된 `gid`·`sid`·`rev`와 활성 상태, 로컬 정책을 대조합니다. `vars`, 임계값 파일, 분류·참조 설정, 관련 데이터 세트와 테넌트 설정도 복구에 필요한 배포본에 포함합니다. [Suricata-Update 규칙 관리](https://docs.suricata.io/en/suricata-8.0.8/rule-management/suricata-update.html) · [재로딩 대상 리소스](https://docs.suricata.io/en/suricata-8.0.8/rule-management/rule-reload.html#resources-reloaded)
- 같은 센서 역할과 업무 시간의 관측량, 규칙별 경보와 고유 흐름 수, 정상 거래 성공률, 지연의 95·99백분위수, CPU·메모리, 캡처 손실과 IPS 드롭을 기록합니다. 건수마다 관측 기간과 분모를 남기고, 암호화 구간이나 수집 누락으로 확인 범위가 좁아진 표본을 표시합니다. [Suricata 통계](https://docs.suricata.io/en/suricata-8.0.8/performance/statistics.html)
- 배포 센서와 동일한 바이너리·설정 및 규칙 경로를 쓰는 검증 환경에서 `suricata -T -c <후보 설정 파일>`의 결과와 로딩 경고를 확인합니다. 승인된 기존 평가 자료에서 기대한 탐지와 정상 업무 분류를 대조하고 표본의 라벨 근거를 기록합니다. 합성 EVE 레코드는 수집기 파싱과 분류 경로를 확인하는 데 사용합니다. [Suricata 명령행 옵션](https://docs.suricata.io/en/suricata-8.0.8/manpages/suricata.html#options)

## 제한 배포와 확대 결정

| 단계 | 확인할 증거 | 확대 또는 중단 기준 |
| --- | --- | --- |
| 초기 적용 | 소수 센서의 설정·규칙 해시, 재로딩 시각, 로드·실패 수, 오류 로그 | 기대한 묶음이 활성화되고 실패 사유를 해소한 뒤 관찰을 시작합니다. |
| 관찰 | 규칙별 경보율, 라벨이 확인된 정상 거래 영향, 업무 트래픽 분포, 처리량·CPU·메모리·지연·캡처 손실 | 기준선과 비교 가능하고 사전 합의한 기준을 만족하면 확대합니다. 실제 트래픽의 양이나 종류가 기준선과 달라졌으면 같은 조건의 표본을 다시 확보합니다. |
| 인라인 확인 | 정상 거래 성공률과 재시도, 최종 판정·드롭, 독립된 서비스 결과 | 정상 업무 영향이 중단 기준을 넘거나 배포 후 수집 품질이 악화되면 확대를 멈추고 복구를 시작합니다. |
| 확대 | 센서 그룹과 테넌트별 단계, 적용 시각, 같은 지표의 추이 | 확대할 때마다 검증 범위를 확인하고 결과를 변경 기록에 추가합니다. |

규칙 재로딩은 규칙 관련 구성과 새 탐지 엔진을 교체하므로 잠시 메모리 사용이 늘 수 있습니다. 비동기 재로딩을 요청했다면 완료 시각과 로드·실패 수를 확인한 후 평가 기간을 시작합니다. Unix 소켓을 쓰는 환경에서는 `ruleset-reload-time`과 `ruleset-stats`를 사용할 수 있습니다. [규칙 재로딩 절차](https://docs.suricata.io/en/suricata-8.0.8/rule-management/rule-reload.html#advanced-rule-reload-steps) · [Unix 소켓 명령](https://docs.suricata.io/en/suricata-8.0.8/unix-socket.html#commands-in-standard-running-mode)

## 롤백에서 확인할 것

1. 확대를 멈추고 영향받은 센서 및 테넌트, 적용 시각, 규칙 실패나 정상 업무 영향의 근거를 확보합니다.
2. 직전 유효 규칙과 관련 설정을 함께 복원합니다. 재로딩이 지원하는 리소스 범위를 확인하고, 캡처 방식 또는 EVE 출력 구성까지 바뀌었다면 해당 설정을 반영하는 서비스 절차를 적용합니다. [재로딩 대상 리소스](https://docs.suricata.io/en/suricata-8.0.8/rule-management/rule-reload.html#resources-reloaded)
3. 복구 해시, 재로딩·재시작 완료 시각, 로드 결과와 정상 거래 회복을 확인합니다. 캡처 손실과 로그 도착도 같은 지표로 다시 확인하고, 남은 영향이나 수집 공백을 기록합니다.
