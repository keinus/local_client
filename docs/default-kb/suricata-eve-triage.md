---
title: Suricata EVE 로그 판독
summary: EVE의 alert, flow, 프로토콜 및 stats 이벤트를 연결해 탐지와 수집 상태를 확인합니다.
tags: [Suricata, EVE, SOC]
source: https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html
---

# Suricata EVE 로그 판독

EVE JSON은 탐지 이벤트와 흐름, 프로토콜 메타데이터, 통계를 이벤트 유형으로 구분합니다. 필드는 Suricata 버전과 로깅 설정에 따라 달라지므로 실제 활성 출력 유형과 센서 버전을 사건 기록에 포함합니다. [Suricata EVE JSON 형식](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html)

| 이벤트 유형 | 확인할 항목 |
| --- | --- |
| alert | 발생 시각, 센서, 규칙 ID와 revision, 이벤트 작업 결과 |
| flow | 관측 방향, 흐름의 시간 범위, 바이트와 패킷 수 |
| dns·tls·http | 기록된 메타데이터와 해당 흐름의 맥락 |
| stats | 입력·처리량, 드롭·오류의 변화, 수집 지연 |

같은 센서와 시간 범위에서 flow_id를 이용해 관련 이벤트를 연결합니다. 센서가 여러 개면 센서 ID와 수집 시각을 함께 사용합니다. alert의 action 값은 센서의 동작 모드에 맞춰 해석하고, 실제 차단 여부는 장비 정책이나 전달 로그와 대조합니다.

경보가 줄어들면 트래픽량, 드롭과 수집 지연, 활성 규칙 및 설정 변경부터 대조합니다. 정상 세션과 의심 세션의 증거를 동일한 시간 기준으로 묶으면 재검토 때 조건을 복원하기 쉽습니다. [Suricata EVE 출력 설정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html)
