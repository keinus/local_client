---
title: Suricata EVE 로그 판독
summary: 센서와 관측 시각을 고정하고 flow_id와 tx_id의 범위에 맞춰 경보와 프로토콜 증거를 연결합니다.
tags: [Suricata, EVE, 로그 상관분석, 흐름, 수집 시각]
source: https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html
---

# Suricata EVE 로그 판독

경보를 조사할 때는 원본 EVE 레코드에서 센서, 프로세스 실행 구간, 인터페이스, 네트워크 구간과 센서 버전을 먼저 식별합니다. 같은 장비에 여러 인스턴스나 테넌트가 있으면 수집기가 붙인 인스턴스 식별자와 가능한 경우 `tenant_id`도 보존합니다. 관측 위치가 NAT, 프록시, 로드밸런서의 어느 쪽인지 알아야 각 레코드의 송신자와 수신자를 업무 자산에 대응시킬 수 있습니다. [Suricata EVE 공통 필드](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#common-section)

## 상관 키의 범위

| 연결 대상 | 먼저 사용할 조건 | 확인할 근거 |
| --- | --- | --- |
| 같은 센서의 `alert`, `flow`, `anomaly`, 프로토콜 이벤트 | 동일 인스턴스와 실행 구간에서 `flow_id` 일치 | 관측 시간, 인터페이스·테넌트, 전송 프로토콜, 양 끝점이 같은 흐름과 일치하는지 확인합니다. |
| 같은 흐름의 애플리케이션 레코드 | `flow_id`, `app_proto`, 해당 로거의 `tx_id` | 한 흐름에 여러 트랜잭션이 들어갈 수 있습니다. `tx_guessed: true`이면 거래 방향과 속성을 대조할 때까지 후보로 둡니다. |
| Suricata와 Zeek 등 다른 센서의 로그 | 같은 규격과 시드를 쓰는 `community_id` | 시각 오차와 관측 시간 중첩, 양쪽이 본 주소·포트 및 프로토콜을 확인합니다. 반복 연결과 NAT 전후 구간은 별도로 추적합니다. |
| 동일 패킷 후보 | 사용 가능한 입력 파일 식별자와 `pcap_cnt` | 이미 보존된 캡처에서 같은 파일의 패킷 번호인지 확인합니다. 라이브 이벤트는 이 필드가 없을 수 있습니다. |

센서 안에서는 `flow_id`부터 찾고, 프로토콜 레코드 연결에 필요한 경우 `tx_id`를 추가합니다. 센서 간에는 5튜플이 같아도 시간 범위가 겹치는지 확인합니다. 후보가 여럿이면 서비스 로그의 세션 식별자나 프록시 요청 ID로 좁힙니다. [EVE 흐름 식별자](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#field-flow-id) · [EVE PCAP 필드](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#pcap-fields) · [EVE 트랜잭션 추정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#alerts) · [Community Flow ID](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#community-flow-id)

## 시간과 방향 판독

- `timestamp`는 이벤트에 들어 있는 원본 시각입니다. 오프셋과 정밀도를 보존하고 비교용 시각을 UTC로 정규화합니다. 센서 시계에 오차가 있으면 오차 범위를 사건의 시간 창에 반영합니다. 수집기는 유입 시각을 별도로 남겨 지연과 버퍼링을 가늠합니다. 스레드별 EVE 파일과 서로 다른 로거의 도착 순서는 바뀔 수 있습니다. [EVE 버퍼링과 출력 설정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html)
- 흐름의 경계는 `flow.start`와 마지막 관측 패킷 시각인 `flow.end`로 확인합니다. 종료 원인인 `flow.reason`과 상태인 `flow.state`를 살피고, 장시간 연결이나 센서 종료 전후로 검색 창을 넓힙니다. 경보에 포함된 `flow` 객체는 경보 시점의 상태일 수 있으므로 최종 집계가 필요하면 독립 `event_type: flow` 레코드를 확인합니다. [EVE Flow 필드](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-format.html#event-type-flow) · [경보의 flow 메타데이터](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#alerts)
- `src_ip`와 `dest_ip`는 해당 레코드의 방향으로 읽고 `pkts_toserver`와 `pkts_toclient`는 흐름에서 정의한 양방향 수치로 읽습니다. 예를 들어 DNS 응답의 발신자는 질의를 받은 쪽입니다. HTTP 로그를 볼 때는 X-Forwarded-For 주소를 별도 필드에 넣는지, 원래 주소를 덮어쓰는지 확인한 뒤 자산을 식별합니다. [DNS EVE 버전 3 변경](https://docs.suricata.io/en/suricata-8.0.8/upgrade/8.0-dns-logging-changes.html) · [EVE X-Forwarded-For 설정](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html)

## 조사 기록

1. 최초 경보의 `alert.gid`, `alert.signature_id`, `alert.rev`, 원본 시각과 원본 레코드 참조를 고정합니다.
2. 같은 인스턴스의 흐름과 프로토콜 로그를 시간순으로 놓고, 연결을 지지하는 키와 방향을 기록합니다. `tx_id`가 없거나 후보가 여러 개면 추정 상태를 남깁니다.
3. 기대한 이벤트가 보이지 않으면 당시 활성 로거, 비대칭 관측, 암호화 구간, stats 시계열과 수집 지연을 확인합니다. 서비스 처리 결과나 단말 행위가 필요하면 해당 시스템의 기록을 추가합니다.
4. 사건 메모에 관측 사실과 미확인 항목을 씁니다. 예를 들어 “같은 센서에서 경보와 응답 메타데이터를 연결했다. 실제 업무 처리 결과는 서비스 기록 확인 대기 중이다”처럼 근거가 닿는 범위를 표시합니다.
