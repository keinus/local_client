# RFC 9411 공통 시험 환경과 프로토콜 설정

적용 대상은 RFC 9411 §7의 전 성능 시험이다. 보안 유효성 평가에도 같은 시험망과 DUT 설정을 사용한다. 출처 확인일은 2026년 11월 14일이다. 시험 설정의 수치를 프로파일에 저장하고 실제 협상값과 대조해야 비교 가능한 결과를 얻을 수 있다. [RFC 9411 §4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4)

## 시험망 구성

기본 구조는 `클라이언트 에뮬레이터 — DUT/SUT — 서버 에뮬레이터`다. 양쪽 시험장비 내부에서 L3 라우터를 에뮬레이션하는 구성이 권고된다. 포트 수나 라우팅 기능 때문에 외부 스위치·라우터를 사용하면 용량·지연·손실을 측정하여 그 장비가 병목이 아님을 입증한다. 물리 포트 수, 속도, 양방향 여부, 링크 집계, VLAN, MTU, 라우팅, ARP/ND·MAC 테이블 규모를 기록한다.

시험 환경은 외부 운영망과 격리되어야 한다(MUST). DUT 성능으로 보이는 한계가 시험망 자체의 물리 한계에서 발생해서는 안 된다(MUST). 벤치마크용 주소는 IPv4 `198.18.0.0/15`, IPv6 `2001:2::/48`이다. 더 많은 주소가 필요하면 사설 IPv4 또는 ULA IPv6 활용이 권고된다. [RFC 9411 §4.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.1), [§8](https://www.rfc-editor.org/rfc/rfc9411.html#section-8), [RFC 6815 §3](https://www.rfc-editor.org/rfc/rfc6815.html#section-3)

## DUT 설정과 보안 기능

| 항목 | 요구 수준과 확인 방법 |
| --- | --- |
| Inline | MUST. 시험 흐름이 실제 장비를 통과하여 검사되는지 양쪽 패킷과 장비 로그로 확인 |
| Fail-open | MUST disable. 과부하 시 검사 우회가 발생하지 않도록 설정 |
| 배포와의 유사성 | MUST. 실제 또는 대표 배포에서 사용하는 기능과 설정을 적용 |
| 시험 간 일관성 | MUST. §7 전 시험에서 같은 DUT 설정과 선택한 보안 기능을 유지 |
| 구성 공개 | MUST. 활성 기능과 설정 요약을 결과에 포함 |
| Logging/reporting | MUST enable. 5-tuple 흐름 로그는 SHOULD. 다른 수준으로 기록하면 보고서에 기재; 외부 로그 서버 사용 가능 |
| 애플리케이션 식별·제어 | MUST. 선택한 트래픽 믹스의 애플리케이션을 인식하고 제어하도록 설정 |
| 지역 필터 | SHOULD. 미지원이면 시험할 수 있으나 보고서에 기록 |
| ACL | 배포에 맞는 현실적인 규모가 SHOULD. 미지원 NGIPS 등은 생략 가능하나 보고서에 기록 |
| ML·행동 분석 | §3의 방법론 범위 밖. 해당 기능 비활성화와 결과 적용 범위를 기록 |

설정 변경을 기록하라는 개별 시험 문구가 성능을 높이기 위해 시험마다 보안 기능을 끄라는 허용은 아니다. 보안 기능·정책을 바꾸면 별도 프로파일과 결과 집합으로 관리하고 이전 선행 측정값의 재사용 가능성을 재평가한다. 설정 hash 저장은 구현 제안이다. [RFC 9411 §4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.2)

| 보안 기능 | NGFW | NGIPS |
| --- | --- | --- |
| TLS inspection | 권고 | 권고; 일부 시나리오는 선택 가능 |
| IDS/IPS | 권고 | NGIPS의 본래 기능과 아래 DPI 등으로 구성 |
| Anti-malware | 표에는 Anti-virus·Anti-spyware로 표현 | 권고 |
| Anti-spyware | 권고 | 권고 |
| Anti-virus | 권고 | 별도 표 항목 없음 |
| Anti-botnet | 권고 | 권고 |
| Anti-evasion | 권고 | 권고 |
| Application identification | 권고 | 권고 |
| DPI | 별도 표 항목 없음 | 권고 |
| Web filtering | 선택 | 별도 표 항목 없음 |
| DLP | 선택 | 별도 표 항목 없음 |
| DDoS protection | 선택 | 별도 표 항목 없음 |
| Certificate validation | 선택 | 별도 표 항목 없음 |

“별도 표 항목 없음”은 해당 기능을 끄라는 의미가 아니다. 기능 이름은 벤더마다 다를 수 있으므로 실제 설정과 RFC의 기능 분류를 연결한다. 권고 기능을 생략하면 이유와 성능에 미치는 영향을 반드시 기록한다. 암호화 트래픽이 통과했다는 사실만으로 복호화 후 검사가 수행됐다고 판단하지 않는다. [RFC 9411 Tables 1–3](https://www.rfc-editor.org/rfc/rfc9411.html#table-1)

## DUT 등급과 ACL 구성

Appendix B의 등급 기준은 벤더 데이터시트의 최대 firewall throughput이다. 이번 시험에서 측정한 TLS 검사 처리량으로 등급을 다시 정하지 않는다.

| 등급 | 데이터시트 처리량 권고 분류 |
| --- | --- |
| XS | 1 Gbit/s 이하 |
| S | 1 Gbit/s 초과, 5 Gbit/s 이하 |
| M | 5 Gbit/s 초과, 10 Gbit/s 이하 |
| L | 10 Gbit/s 초과 |

다음 순서대로 ACL을 위에서 아래로 구성해야 한다(MUST). 적용 가능한 IP prefix는 DUT에서 라우팅 가능해야 하며, 정상 벤치마크 트래픽을 차단해서는 안 된다(MUST NOT).

| 순서와 계층 | 일치 조건·동작 | XS | S | M | L |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 응용 | 시험에 포함되지 않은 애플리케이션 차단 | 5 | 10 | 20 | 50 |
| 2 전송 | 사용 중인 SRC prefix와 시험에서 쓰지 않는 TCP/UDP DST port 조합 차단 | 25 | 50 | 100 | 250 |
| 3 IP | 시험에 쓰지 않는 SRC/DST subnet 차단 | 25 | 50 | 100 | 250 |
| 4 응용 | 시험 애플리케이션 절반 허용 | 10 | 10 | 10 | 10 |
| 5 전송 | SRC IP 절반과 시험 DST port 허용, subnet당 1개 | >1 | >1 | >1 | >1 |
| 6 IP | 남은 SRC prefix 허용, subnet당 1개 | >1 | >1 | >1 | >1 |

시험 애플리케이션 절반이 10개 미만이면 시험 외 애플리케이션용 placeholder 규칙으로 부족한 수를 채울 수 있다. 배포 요구에 따라 규칙을 늘릴 수 있다. 위 표의 `>1`을 임의로 `1`이나 전체 합계의 고정값으로 바꾸지 않는다. [RFC 9411 Table 4](https://www.rfc-editor.org/rfc/rfc9411.html#table-4), [Appendix B](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-B)

## 클라이언트와 서버 주소

- 여러 client IP block을 사용하면 서로 유일하고 연속되지 않는 정적 block이어야 한다(MUST).
- Server block은 유일하고 연속되지 않는 정적 block이어야 하며, 시험 포트별 server FQDN endpoint마다 IP 하나를 배정한다(MUST).
- Client IPv4/IPv6 분포는 배포 시나리오에 맞춰 정한다(MUST). 서버 분포는 client와 같아야 한다(MUST).
- 제시된 선택 비율은 100/0, 80/20, 50/50, 20/80, 0/100이다. 모든 비율을 무조건 수행하라는 뜻은 아니다.
- DSCP는 기본 전달 `000000`을 사용한다. IPv6 확장 헤더를 사용하면 순서와 내용을 보고한다(MUST).
- client 수 산정 예시는 `목표 Mbit/s ÷ IP당 평균 Mbit/s`다. 6~7 Mbit/s/IP와 0.1~0.2 Mbit/s/IP는 서로 다른 배포 예시이며 고정 요구값이 아니다.

주소 비율과 실제 byte·connection·transaction 트래픽 비율은 별도 필드로 저장한다. 주소 수가 같다고 traffic volume도 같다고 추정하지 않는다. [RFC 9411 §4.3.1.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.3), [§4.3.2.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.2.3)

## TCP 설정

RFC 9293 Appendix B의 TCP 요구사항 준수는 MUST다. 아래는 RFC 9411이 재현 가능한 시험장비 설정을 위해 제시하는 권고값이다. 서버 stack도 클라이언트 설정과 유사하게 구성해야 한다(MUST).

| 설정 | RFC 9411 값 |
| --- | --- |
| MSS | IPv4 1460 bytes, IPv6 1440 bytes |
| TX/RX 초기 receive window | 65535 bytes |
| Client 초기 congestion window | MSS의 10배 이하 |
| Delayed ACK | 허용; 강제 ACK 전 누적량 MSS의 10배 이하, timer 최대 200 ms |
| Timeout 선언 전 재시도 | 최대 3회 |
| PSH | 원문은 모든 traffic에 high 설정을 기술; 실제 stack의 데이터 segment flag 동작을 기록 |
| Source port | 1024~65535 |
| 연결 수립 | SYN → SYN/ACK → ACK |
| 정상 종료 | FIN → FIN/ACK → ACK 또는 FIN → ACK → FIN → ACK |

운영체제 socket을 쓴다는 이유만으로 모든 권고값을 제어할 수 있다고 가정하지 않는다. 실제 협상 MSS, window scaling, retransmission, delayed ACK, offload 상태를 캡처로 확인하고 조정 불가능한 값은 프로파일에 남긴다. 이는 테스터 구현 검증 방법이다. [RFC 9411 §4.3.1.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.1), [§4.3.2.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.2.1), [RFC 9293 Appendix B](https://www.rfc-editor.org/rfc/rfc9293.html#appendix-B)

## QUIC와 HTTP/3 설정

QUIC 구현은 RFC 9000과 RFC 9001을 준수해야 한다(MUST). 클라이언트와 서버의 설정을 대응시키고 구성한 QUIC·UDP 및 HTTP/3 매개변수를 보고해야 한다(MUST).

| 설정 | 기준 프로파일 |
| --- | --- |
| Stream | client-initiated bidirectional |
| 0-RTT와 early data | 비활성화 |
| Connection close | RFC 9000 §10.2 immediate close |
| Flow control | 활성화 |
| UDP payload | IPv4 1252 bytes, IPv6 1232 bytes |
| Transport parameters | RFC 9000 §18.2의 기본값과 실제 설정을 명시 |
| Congestion constants·variables | RFC 9002 B.1·B.2 참조 |
| TLS | TLS 1.3 |
| QPACK | MAX_TABLE_CAPACITY=0, QPACK_BLOCKED_STREAMS=0 |
| 서버 포트 | HTTP/3는 선택한 UDP port 기록 |

QUIC의 TLS는 일반 TCP TLS record layer와 다르다. TLS record size 16 KB라는 TCP HTTPS 설정을 QUIC UDP datagram size로 적용하지 않는다. QUIC의 connection ID와 HTTP/3 stream ID도 구분한다. [RFC 9411 §4.3.1.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.2), [§4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4), [RFC 9001 §4](https://www.rfc-editor.org/rfc/rfc9001.html#section-4)

## HTTP 브라우저와 서버 동작

HTTP/1.1 이상을 협상하고(MUST), 응답 Content-Length의 정합성을 검증한다(MUST). User-Agent는 권고된다. Header compression 설정을 바꿀 수 있으면 활성 여부를 보고한다(MUST). HTTP/2는 연결 내 여러 stream을 사용하며 HTTPS 협상에서 ALPN `h2`를 보낸다(MUST).

| HTTP/2 설정 | 권고값 |
| --- | ---: |
| Maximum frame size | 16384 bytes |
| Initial window size | 65535 bytes |
| HPACK table size | 4096 bytes |
| Server push | false |

HTTP/1.1·HTTP/2 서버의 HTTP는 TCP 80, HTTPS는 TCP 443을 사용한다. 서버는 client와 같은 HTTP 버전과 설정을 에뮬레이션해야 한다(MUST). HTTP GET에는 server IP 또는 FQDN을 Host header로 사용한다(MUST). HTTP/2·HTTP/3 구현에서는 해당 프로토콜의 authority 표현과 실제 전송 필드를 기록한다.

서버는 init에서 수신 준비를 완료한다. Client가 server pool을 순차 또는 의사난수로 순회하여 균형 있는 조합을 만들며, 순회 방법을 보고한다(MUST). Client 시작 시 수 ms 무작위 지연을 적용하는 설명이 있다. 재현을 위해 난수 seed, 응답 body 생성 방식, content type, 압축, cache 설정을 추가 기록하는 것은 구현 제안이다. [RFC 9411 §4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4), [§4.3.2.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.2.4), [§4.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.3)

## TLS와 암호 조합

TLS 1.2 이상을 사용한다(MUST). 새 client connection마다 full handshake를 수행하고 session reuse/resumption을 비활성화한다(MUST). TLS 1.2 ticket/session ID reuse와 TLS 1.3 ticket/session cache는 서버에서도 금지된다(MUST NOT). 서버 인증서를 제시하고 client와 cipher·key 조건을 맞춘다(MUST). SNI가 필요한 경우 client가 전송해야 한다. SNI를 쓰면 서버는 제안된 FQDN과 인증서에 포함된 도메인을 비교해야 하며(MUST), 일치할 때만 HTTPS 응답 객체를 처리한다(§4.3.3.1).

TCP TLS record의 최대 크기는 16 KB다. Client는 객체 크기에 맞춰 그 범위 안에서 최적화할 수 있다. 인증서 체인, 서명 알고리즘, key agreement group, RSA key 크기, 실제 협상 cipher를 서로 다른 값으로 저장한다.

| TLS 1.2의 RFC 권고 cipher 이름 | 인증서·키 조건 | Signature hash | Supported group |
| --- | --- | --- | --- |
| ECDHE-ECDSA-AES128-GCM-SHA256 | Prime256v1 | ecdsa_secp256r1_sha256 | secp256r1 |
| ECDHE-RSA-AES128-GCM-SHA256 | RSA 2048 | rsa_pkcs1_sha256 | secp256r1 |
| ECDHE-ECDSA-AES256-GCM-SHA384 | Secp384r1 | ecdsa_secp384r1_sha384 | secp384r1 |
| ECDHE-RSA-AES256-GCM-SHA384 | RSA 4096 | rsa_pkcs1_sha384 | secp384r1 |

TLS 1.3 목록은 `TLS_AES_128_GCM_SHA256`, `TLS_AES_256_GCM_SHA384`, `TLS_CHACHA20_POLY1305_SHA256`, `TLS_AES_128_CCM_SHA256`이다. 이 목록은 RFC가 발행된 2023년의 서술이며 최신 인증 프로파일의 선택과 동일하다고 단정하지 않는다. 인증기관이 시대에 맞는 조합을 선택하면 선택 이유와 상세 값을 보고한다. TLS 1.3 cipher 이름에 인증서 key와 signature scheme까지 포함된 것으로 취급하지 않는다. [RFC 9411 §4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4), [§4.3.2.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.2.4)

## 부하 프로파일의 다섯 단계

| 단계 | 수행 내용 | 측정·시간 조건 |
| --- | --- | --- |
| Init | MAC 학습과 ARP/ND, 링크·주소·server 준비 확인 | 성공 후에만 다음 단계(SHALL). Client session 시작 금지(MUST NOT). KPI 측정 없음. 최소 5초 권고 |
| Ramp up | 0에서 목표 부하까지 증가, 필요한 고유 client 활성화 | 목표 외 CPS·처리량·동시 연결·TPS 용량을 넘지 않도록 충분한 시간(MUST). KPI 성적 측정 없음 |
| Sustain | 일정 client 수와 목표 부하 유지 | 연속 측정·기록(MUST), sampling interval <2초(MUST), 최소 300초 권고 |
| Ramp down | 신규 부하 중지·기존 부하를 0까지 축소·정상 종료 | KPI 성적 측정 없음. 종료 성공 여부는 별도 확인 |
| Collection | 결과 병합·검증·보고서 작성 | 원시 자료·설정·실패 사유 함께 저장 |

공통 KPI의 성적 구간은 sustain이다. §7.6과 Appendix A의 “whole test duration” 오류 감시는 전 구간 판정과 단계별 counter로 별도 보존한다. Ramp 구간의 오류도 해당 validation 판정에서 제외하지 않으며, 전달률 안정성처럼 sustain을 명시한 조건은 sustain에 적용한다. Init·ramp 구간을 섞은 평균값을 최종 처리량으로 사용하지 않는다. [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

## 기준 시험과 시험장비 자체 검증

§7을 시작하기 전에 reference test를 수행해야 한다(MUST). 권고 순서는 다음과 같다.

1. DUT를 제거하거나 가장 단순한 fast-forwarding 상태로 구성한다.
2. HTTP 또는 HTTPS 처리량 시험의 가장 작은 객체로 부하를 발생시킨다.
3. 시험망의 switch/router, vSwitch/vRouter에서 성능을 제한하는 손실·지연이 없는지 확인한다.
4. 시험장비의 실측 용량이 DUT 예상 최대 성능과 일치하고 합리적인 여유를 넘는지 확인한다.
5. DUT 없는 환경의 packet loss와 latency를 저장한다.
6. 전체 시험 동안 열 throttling, VM 이동, 자원 공유, 부하 분산 변경 등으로 시험망 특성이 변하지 않는지 확인한다.

발생기와 server의 CPU·메모리·NIC drop·queue 상태, 시간 계측 정확도, link rate와 byte 계수 경계를 수집하면 원인을 구분할 수 있다. 이 추가 계측은 구현 제안이며 DUT 자체 counter를 RFC 필수 KPI의 대체값으로 사용하지 않는다. [RFC 9411 §5](https://www.rfc-editor.org/rfc/rfc9411.html#section-5), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)
