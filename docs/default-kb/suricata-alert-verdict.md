---
title: Suricata 경보와 IPS 차단 판정
summary: alert.action, verdict.action, drop 이벤트와 외부 전달 증거를 대조해 차단 결과를 판정합니다.
tags: [Suricata, 경보, 차단, IPS, 드롭]
source: https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#event-type-alert
---

# Suricata 경보와 IPS 차단 판정

같은 패킷이 여러 규칙에 매칭되거나 이미 차단된 흐름에 속할 수 있습니다. 사건 기록에는 어떤 규칙이 매칭됐는지, 엔진이 해당 패킷을 어떻게 처리했는지, 업무 요청이 목적지에 도달했는지를 각 근거와 함께 남깁니다. 관측 시점에 센서가 수동 IDS였는지 인라인 IPS였는지, 대상 트래픽이 해당 인라인 경로를 실제로 지났는지 배치 정보에서 확인합니다. [IPS 운용 모드](https://docs.suricata.io/en/suricata-8.0.8/ips/ips-concept.html) · [EVE Action과 Verdict](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#event-type-alert)

| 증거 | 판독 기준 |
| --- | --- |
| `alert.action` | 해당 경보의 `allowed` 또는 `blocked`입니다. IPS에서 `drop` 규칙이 적용되거나 `reject` 규칙이 동작한 경보는 `blocked`로 표시될 수 있습니다. 규칙은 `gid`, `signature_id`, `rev`로 식별합니다. |
| `verdict.action` | 출력 옵션을 켜면 패킷에 대한 엔진의 최종 `alert`, `pass`, `drop`을 기록합니다. `drop`은 IPS에서 나타납니다. `reject-target` 및 `reject`가 있으면 해당 패킷의 거부 방향과 유형을 함께 확인합니다. |
| EVE `event_type: drop` | 엔진이 패킷을 버릴 때 드롭 로거가 기록합니다. `flows: start`는 흐름의 방향별 첫 드롭을 기록하고 `flows: all`은 드롭된 패킷마다 기록합니다. 드롭을 유발한 경보나 최종 판정의 첨부 여부도 로거 설정에 따릅니다. |
| `stats.ips.blocked`, `stats.ips.rejected` | 해당 카운터가 제공되면 같은 실행 구간의 증분으로 엔진의 패킷 처리 추세를 봅니다. 개별 거래와의 연결에는 사건의 드롭 기록이나 다른 경로 증거가 필요합니다. |
| 인라인 출구 또는 대상 서비스의 기록 | 같은 거래의 종료 상태와 재시도, 일치하는 응답 기록으로 실제 전달과 업무 영향을 확인합니다. 출구 증거의 수집 범위와 누락 여부를 함께 점검합니다. |

엔진에서의 드롭과 수집 중 잃어버린 패킷을 조사할 때는 계측 지점을 기록합니다. EVE 드롭 이벤트는 엔진 처리 결과를, `capture.kernel_drops`는 캡처 단계에서 사용자 공간으로 전달되지 않은 패킷을 나타냅니다. [EVE 드롭 설정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#drops) · [IPS 통계 구현](https://github.com/OISF/suricata/blob/suricata-8.0.8/src/decode.c#L1092-L1119) · [캡처 드롭 통계](https://docs.suricata.io/en/suricata-8.0.8/performance/statistics.html#kernel-drops)

## 판정 순서

1. 원본 경보에서 `flow_id`, 가능한 패킷 식별자, 패킷 방향, 시각을 고정합니다. 같은 흐름의 경보라도 다른 방향이나 시각의 패킷일 수 있으므로 대응 관계를 먼저 확인합니다.
2. 같은 패킷의 `alert.action`이 `allowed`이고 `verdict.action`이 `drop`이면 패킷 처리 결과로 엔진 드롭을 기록합니다. 다른 경보와 드롭 사유를 대조해 원인을 찾고, 경보 출력을 조절하는 임계값이나 메모리·파싱 오류에 적용되는 예외 정책도 확인합니다. [임계값과 규칙 동작](https://docs.suricata.io/en/suricata-8.0.8/rules/thresholding.html) · [예외 정책](https://docs.suricata.io/en/suricata-8.0.8/configuration/exception-policies.html)
3. 드롭 이벤트가 없으면 당시 EVE의 `drop`과 `verdict` 옵션, 방향별 기록 모드, 통계 간격과 수집 지연을 확인합니다. 기록 범위가 부족하면 차단 결과를 미확인으로 남깁니다.
4. 전체 요청의 실패를 판정하려면 인라인 양쪽 또는 서비스 텔레메트리에서 같은 거래를 찾습니다. 최초 패킷이 드롭된 뒤 업무 요청이 재시도되어 성공했을 수 있으므로 각 시도의 처리 결과를 사건 메모에 남깁니다.

예를 들어 “경보 2건을 같은 패킷으로 확인했고 엔진 판정은 드롭이었다. 출구 로그는 미수집 상태이며 서비스 요청 결과는 미확인이다”라고 적으면 규칙 매칭과 확인된 처리 범위를 검토자가 재현할 수 있습니다.
