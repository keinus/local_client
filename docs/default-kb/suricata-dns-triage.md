---
title: Suricata DNS 경보 조사와 오탐 검토
summary: EVE DNS 버전 3에서 요청과 응답을 연결하고 리졸버와 단말 근거로 경보의 업무 맥락을 검토합니다.
tags: [Suricata, DNS, EVE, 오탐, 리졸버]
source: https://docs.suricata.io/en/suricata-8.0.8/upgrade/8.0-dns-logging-changes.html
---

# Suricata DNS 경보 조사와 오탐 검토

DNS 경보의 조사 단위는 센서가 본 질의 또는 응답과 해당 요청을 발생시킨 자산입니다. 같은 리졸버 앞에서 여러 단말의 질의가 합쳐질 수 있으므로, 첫 기록에 센서가 단말과 리졸버 사이를 보는지 리졸버의 상류 구간을 보는지 표시합니다.

## 버전 3 필드와 거래 연결

| 필드 | 조사에서 쓰는 방법 |
| --- | --- |
| `event_type`, `dns.version`, `dns.type` | EVE `dns` 이벤트나 `alert`의 DNS 메타데이터에서 스키마를 확인합니다. 버전 3의 `request`와 `response`를 구분하고, 이전 로그의 `query`와 `answer`는 별도 스키마로 읽습니다. |
| `dns.queries[].rrname`, `dns.queries[].rrtype` | 질의 이름과 유형을 모두 보존합니다. 한 레코드에 여러 질문이 있을 수 있습니다. 이름을 비교할 때 대소문자와 마지막 점 표기는 정규화하고 원본은 증거에 남깁니다. |
| `dns.rcode`, `dns.answers[]`, `dns.grouped` | 응답 코드와 기록된 결과를 확인합니다. 상세 형식에서 `rrname`, `rrtype`, `rdata`, `ttl`을 읽고, 그룹 형식에서는 레코드 유형별 결과를 확인합니다. `NOERROR` 응답에도 질문에 해당하는 답이 비어 있을 수 있습니다. |
| `flow_id`, `dns.id`, `dns.tx_id` | `flow_id`로 흐름을 찾습니다. `dns.id`는 DNS 메시지 헤더의 식별자이며, `dns.tx_id`는 Suricata 파서의 번호입니다. 버전 3에서 한 요청과 그 응답의 파서 번호는 서로 다를 수 있습니다. |

요청·응답을 짝지을 때는 같은 센서와 흐름 안에서 `dns.id`, 정규화한 질문 이름과 유형, 양 끝점의 반대 방향, 가까운 관측 시각을 함께 확인합니다. 버전 3 응답은 응답자를 `src_ip`로 기록합니다. ID 재사용이나 재시도로 후보가 여러 개면 리졸버 기록을 대조하고 매칭 확실성을 표시합니다. 경보의 `tx_id`로 같은 방향의 DNS 메시지 후보를 좁힐 때도 `tx_guessed`와 메타데이터를 확인합니다. [EVE DNS 버전 변경](https://docs.suricata.io/en/suricata-8.0.8/upgrade/8.0-dns-logging-changes.html) · [EVE DNS 필드](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#event-type-dns) · [EVE 트랜잭션 추정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#alerts)

## 오탐 검토 순서

1. **관측 범위 확인.** 요청·응답 로깅의 활성 여부, 질의 유형 필터, 상세 또는 그룹 형식, 수집 누락을 확인합니다. 암호화 DNS 구간, 캐시 응답, UDP에서 TCP로 이어진 재시도는 같은 센서에 필요한 기록이 남는지 따로 확인합니다. [DNS 로거 설정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#dns)
2. **정상 기준선 대조.** 같은 자산 역할과 리졸버, 비슷한 업무 시간 및 소프트웨어 변경 시점의 질의량과 응답 코드를 비교합니다. `NXDOMAIN` 비율의 분모는 응답 코드를 읽을 수 있는 관측 응답 수로 정합니다. 메시지, 질문, 고유 단말 중 집계 단위를 먼저 고정하고 중복·재시도 처리 규칙을 남깁니다.
3. **독립 증거로 귀속.** 공유 리졸버를 본 경우 리졸버의 클라이언트 기록으로 단말 후보를 찾고, 가능한 경우 단말 텔레메트리에서 질의를 일으킨 프로세스, 서명 상태와 배포 이력을 확인합니다. 프록시나 서비스 로그를 대조하면 DNS 이후 어떤 연결과 결과가 관측됐는지도 확인할 수 있습니다.
4. **판정과 재검토.** 승인된 소프트웨어 갱신 기록이 질의 패턴과 맞으면 정상 설명을 사건에 적습니다. 기준선에서 벗어나고 단말 증거도 같은 시점에 잡히면 조사 범위를 넓힙니다. 근거가 부족하면 판정을 보류하고 누락된 로그를 지정합니다. 반복 오탐을 조정할 때는 근거가 확인된 업무 범위와 만료일을 변경 기록에 남기고 다른 업무 표본의 탐지 영향도 재확인합니다.

예를 들어 배포 창에 여러 관리 단말의 실패 응답이 증가했다면 배포 시각, 리졸버 정책 변경, 관련 프로세스의 승인 여부를 먼저 맞춰 봅니다. 경보의 근거로 삼은 레코드에는 DNS 스키마, 규칙 `gid`·`signature_id`·`rev`, 거래 매칭 근거, 비교 표본 크기와 확인한 로그 위치를 포함합니다.
