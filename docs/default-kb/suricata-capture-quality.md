---
title: Suricata 수집 품질과 경보율
summary: 캡처 손실과 파서·로그 누락을 진단하고 관측 범위에 맞는 경보율 분모를 정합니다.
tags: [Suricata, 수집 품질, 패킷 손실, 통계, 경보율]
source: https://docs.suricata.io/en/suricata-8.0.8/performance/statistics.html
---

# Suricata 수집 품질과 경보율

경보 건수가 바뀌면 같은 구간의 관측 트래픽과 로그 전달 상태부터 확인합니다. 센서 인스턴스, 인터페이스, 캡처 방식, 네트워크 구간, 비교 기간, 활성 규칙 묶음과 수집기 버전을 기록합니다. 표본을 사건 시각으로 맞추고, 지연 도착한 이벤트가 있으면 집계 마감 시각도 기록합니다.

| 계측 지점 | 취합할 증거 | 다음 점검 |
| --- | --- | --- |
| 미러·TAP과 NIC | 양방향 관측 여부, 링크 오류, NIC 수신·누락 카운터 | 포트별 관측 범위와 미러 목적지 과부하를 확인합니다. |
| 캡처 큐와 사용자 공간 | `capture.kernel_packets`, `capture.kernel_drops` | 캡처 백엔드의 카운터 정의와 큐별 편차를 확인합니다. |
| 디코딩과 재조립 | `decoder.pkts`, `tcp.reassembly_gap`, 체크섬 오류, 메모리 제한 관련 수치 | 재조립 공백이 늘어난 구간에서 캡처 손실, 양방향 순서 차이, 잘린 패킷과 메모리 압박을 대조합니다. |
| 탐지와 이벤트 전달 | `detect.alert`, 센서 원본 EVE의 유형별 건수, 수집기 파싱 실패와 유입 지연 | 엔진 카운터와 원본 및 중앙 저장소의 추세를 대조합니다. 회전 후 파일과 스레드별 출력 파일이 모두 읽혔는지 점검합니다. |

TCP 재조립 공백은 누락된 데이터가 의심되는 위치를 좁히는 신호입니다. 체크섬과 스트림 메모리 문제도 같은 카운터에 영향을 줄 수 있으므로 명시한 수신 지점의 카운터와 함께 해석합니다. 같은 흐름의 양방향 패킷이 다른 큐에서 처리되면 순서가 달라질 수 있습니다. [Suricata 통계와 패킷 손실](https://docs.suricata.io/en/suricata-8.0.8/performance/statistics.html#detecting-packet-loss) · [캡처 큐와 RSS](https://docs.suricata.io/en/suricata-8.0.8/performance/packet-capture.html#rss) · [EVE 스레드별 출력](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#threaded-file-output)

## 카운터 증분과 분모

1. 동일 프로세스 실행 구간에서 누적 카운터의 마지막 값에서 시작 값을 뺍니다. 재시작, 센서 교체, 카운터 감소 지점에서 구간을 끊고, 시간으로 나눈 비율에는 실제 경과 시간을 씁니다. 전체 통계와 스레드별 통계를 동시에 더하면 중복 집계가 생깁니다.
2. 캡처 손실률의 분자는 해당 캡처 지점의 드롭 증분, 분모는 그 지점에서 관측한 전체 패킷 증분입니다. 패킷 값에 드롭이 포함되면 그대로 쓰고, 전달 성공 수만 제공되면 드롭을 더합니다. 공식 가이드는 PF_RING에서 관측 전체 수를 사용한다고 설명합니다. AF_PACKET의 경우 사용자 가이드의 설명과 함께 실제 빌드·커널의 카운터를 확인합니다. 예를 들어 8.0.8의 주기 집계 코드는 커널 `tp_packets`를 읽으며 Linux 6.12의 `PACKET_STATISTICS`는 그 값에 드롭을 포함합니다. 계산에 사용한 정의를 보고서에 남깁니다. [캡처 모드별 통계 정의](https://docs.suricata.io/en/suricata-8.0.8/performance/statistics.html#kernel-drops) · [Suricata AF_PACKET 집계](https://github.com/OISF/suricata/blob/suricata-8.0.8/src/source-af-packet.c#L612-L625) · [Linux 6.12 패킷 통계 구현](https://github.com/torvalds/linux/blob/v6.12/net/packet/af_packet.c#L4142-L4158)
3. 경보율에는 질문과 같은 단위의 분모를 씁니다. 부하 대비 경보량은 처리 패킷 100만 개당 경보 수, 흐름 영향은 관측 흐름 중 경보가 있는 고유 흐름의 비율, 서비스 오탐률은 라벨이 확인된 정상 거래 중 경보로 분류된 거래의 비율로 계산할 수 있습니다. 단일 거래의 경보가 여러 건이면 거래 단위에서 한 번만 셉니다.
4. 0인 카운터가 EVE 설정에서 생략될 수 있으므로, 값 누락을 발견하면 `null-values`, 카운터 등록 여부와 수집 상태를 확인합니다. 유효 분모가 0이거나 중간 구간을 확인할 수 없으면 계산 불가로 표시합니다. [EVE 0 카운터 출력](https://docs.suricata.io/en/suricata-8.0.8/output/eve/eve-json-output.html#zero-valued-counters)

예를 들어 같은 길이의 두 구간에서 경보가 120건에서 60건으로 줄고 처리 패킷이 100만 개에서 40만 개로 줄었다면 100만 패킷당 경보는 120건에서 150건으로 늘었습니다. 이때 캡처 드롭이나 누락된 프로토콜 이벤트가 같이 증가했다면, 규칙 효과를 비교하기 전에 두 구간의 수집 품질을 다시 확인합니다. 보고서에는 수치, 분모, 관측 위치, 카운터 초기화 여부와 품질 제한을 같이 남깁니다.
