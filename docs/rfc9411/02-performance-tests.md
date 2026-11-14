# RFC 9411 성능 시험 9개 항목의 상세 절차

이 문서는 RFC 9411 §7.1~§7.9를 모두 다룬다. 각 시험에 [공통 시험 환경](01-common-testbed.md)의 §4 설정과 §5 reference test를 적용한다. 모든 성적 KPI는 시험장비에서 얻은 sustain 구간의 결과다. `KB`는 원문 단위이며 실행 프로파일에는 정확한 byte 값을 추가한다. 확인일은 2026년 11월 14일이다.

## 공통 실행 절차와 판정 규칙

각 시험의 한 번의 실행을 trial이라 하고, 객체 크기·IP 비율·HTTP 버전·TLS 조건을 고정한 비교 단위를 case라고 한다. 이 용어와 아래 내부 규칙 ID는 구현 편의를 위한 것이다.

1. 시험 계획, DUT 설정, 발생기 설정, 선행 시험 결과의 식별자를 고정한다.
2. 모든 연결 인터페이스가 UP인지 확인한다. reference test와 보안 설정 확인 상태를 확인한다.
3. 초기 목표로 qualification을 실행한다. 기본 초기 목표는 해당 목표의 10%다. **Qualification 실패 시 목표 부하 단계로 진행하지 않는다.**
4. 각 trial은 init → ramp up → sustain → ramp down → collection 순서를 따른다.
5. 목표 부하 trial의 모든 필수 KPI와 판정 조건을 수집한다. 조건을 만족하지 못하면 원인을 분류한다.
6. 최대 용량 시험은 유효한 달성 부하를 찾도록 반복한다. 지연 시험은 선행 시험의 50% 부하에서 측정하며 별도의 최대 지연 탐색 시험이 아니다.
7. 객체 크기·암호 조합·IP 비율별 결과를 따로 저장한다. 다른 case의 성적값을 섞어 평균 최대값을 만들지 않는다.

§7.1·§7.3·§7.7은 마지막 반복도 §4.3.4의 시간 정의에 맞춰 수행할 것을 명시한다. 다른 시험 역시 공통 부하 프로파일을 따른다. RFC는 이분 탐색의 오차, 반복 횟수, 재시험 횟수, 전체 소요시간을 고정하지 않는다. 해당 정책은 [구현 명세](05-tester-implementation.md)와 시험 계획에 남긴다. [RFC 9411 §7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7)

| 규칙 | 정확한 판정 | 계수할 대상 |
| --- | --- | --- |
| F | 실패 transaction / 시도 transaction <0.00001 | 0.001% 미만. HTTP는 200 OK와 body 완전 수신·길이 검증을 성공으로 처리 |
| R | DUT의 예상하지 않은 RST 종료 / 시작한 TCP connection <0.00001 | 정상 FIN과 보안 시험의 의도된 공격 차단 reset을 분리 |
| Q | 예상하지 않은 QUIC 오류 종료 / 시작한 QUIC connection <0.00001 | §7.1은 HTTP/3 unexpected error code를 명시 |
| T | sustain 전달률의 모든 편차 <5% | 평균과 sampling 방식·편차 기준점을 명시 |
| C | steady state 동시 connection 수의 모든 편차 <10% | TCP 또는 QUIC; 생성률과 생존 connection gauge 모두 보존 |
| O | 해당 단계의 목표 도달 및 sustain 유지 | 지연 시험에서는 50% 선행 성능값이 본시험 목표 |
| B | ramp up 및 sustain에서 다른 KPI의 최대 용량에 닿지 않음 | CPS·동시 연결 시험에서 원인 혼동 방지 |

예를 들어 실패 1건/시도 100,000건은 F를 통과하지 않는다. 반올림한 백분율로 비교하지 않고 정수 교차곱으로 판정할 수 있다. 시도 수 0은 성공률 100%가 아니라 평가 불가다. T·C의 세부 계산식은 원문에 고정되어 있지 않으므로 구현 정책과 시험소의 수용 기준을 구분한다. [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [§7.2.3.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.3.3)

## 시험별 판정 범위

| 시험 | 목표 부하의 RFC 명시 조건 | Qualification의 차이 |
| --- | --- | --- |
| 7.1 응용 혼합 | F, R, HTTP/3 사용 시 Q | 같은 조건; T·C를 별도 명시한 시험은 아님 |
| 7.2 HTTP CPS | F, R, T, C; B | 같은 조건 |
| 7.3 HTTP throughput | F, T, C | F 필수; T·C는 OPTIONAL |
| 7.4 HTTP latency | F, R, T, C, O | 초기 목표에 도달해야 함; O의 단계별 적용 해석을 기록 |
| 7.5 HTTP concurrency | F, R, T; B | F, R, T |
| 7.6 HTTPS CPS | F, R 또는 Q, T, C; B | 같은 조건; 오류 감시 문구는 whole test duration |
| 7.7 HTTPS throughput | F, T, C | F 필수; T·C는 OPTIONAL |
| 7.8 HTTPS latency | F, R 또는 Q, T, C, O | 초기 목표에 도달해야 함; O의 단계별 적용 해석을 기록 |
| 7.9 HTTPS concurrency | F, R 또는 Q, T; B | 원문 §7.9.4.1은 F와 R/Q만 요구 |

§7.3과 §7.7에 R/Q를 별도의 필수 validation 항목으로 추가하지 않는다. 진단용으로 수집하고 정상 연결 종료 요건은 지키되, 보고서의 RFC 항목별 판정과 추가 운영 정책을 분리한다. 동시 연결 용량 시험 §7.5·§7.9에도 C<10%라는 별도 조건은 명시되어 있지 않다.

## PERF-01 응용 혼합 검사 처리량

근거: [RFC 9411 §7.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.1).

**목적:** 실제 배포를 대표하는 애플리케이션 혼합 트래픽을 검사하면서 지속 가능한 처리량을 구한다.

**입력과 반복 조건**

- Client/server IP 범위, IPv4/IPv6 주소와 부하 비율.
- 애플리케이션 이름과 L7 protocol, 각 비율, 암호화 비율, cipher·key, 애플리케이션별 객체 크기. 이 내용은 결과와 함께 보고해야 한다(MUST).
- 목표 검사 처리량: 사용한 DUT 인터페이스의 aggregate line rate 또는 배포 요구값.
- 초기 처리량: 목표의 10%.
- RFC §4.3.1.4의 cipher 중 하나 사용 권고. 업무 시나리오별 profile을 별도 case로 관리한다.

**방법**

1. 믹스의 정상 흐름이 DUT에서 기대한 application으로 식별되는지 확인한다. TLS inspection을 생략했다면 암호화 흐름의 검사 범위와 성능 해석에 미치는 영향을 기록한다.
2. 10% 처리량으로 qualification을 실행한다. Sustain에서 초기 처리량과 F/R/Q를 만족하지 못하면 중단한다.
3. 동일 믹스를 유지하면서 목표 처리량을 발생시키고 모든 단계를 완료한다.
4. 목표 미달 또는 validation 실패이면 부하를 조정하여 유효한 평균 검사 처리량을 찾는다. 믹스의 비율을 바꾸어 성공시키지 않는다.
5. 최종 후보를 완전한 부하 프로파일로 확인한다. 선택한 IP 혼합 비율마다 반복할 수 있다.

**필수 출력:** inspected throughput, application transactions/s. §7.1.3.5의 note는 **TTLB와 객체 크기를 함께 보고할 것을 MUST로 명시**한다. 같은 절의 optional 목록에도 TTLB가 등장하므로, 구현에서는 객체별 TTLB를 반드시 남기고 min/avg/max까지 제공하는 방식을 권한다. 이는 원문의 중복 표현을 보수적으로 처리하는 선택이다.

**선택 출력:** TCP CPS, TLS handshake rate, TTFB min/avg/max, TTLB min/avg/max, QUIC CPS·동시 연결. HTTP가 아닌 믹스에서도 transaction 완료 정의와 TTLB 적용 가능성을 애플리케이션별로 설명한다. 정의할 수 없는 항목을 0으로 기록하지 않는다.

**유효성:** F·R·Q는 sustain 전체를 감시한다. 다른 시험의 T<5%, C<10%를 이 절에 있는 필수 조건으로 오인하지 않는다. Mix의 byte 비율과 transaction 비율은 서로 다르므로 비율 기준을 명시한다.

## PERF-02 HTTP TCP 연결 생성률

근거: [RFC 9411 §7.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2).

**목적:** HTTP 부하 조건별 지속 가능한 TCP connections/s를 구한다.

**입력:** 목표 CPS는 데이터시트 또는 배포 요구값, 초기 CPS는 그 10%. 객체 크기 권고값은 **1, 2, 4, 16, 64 KB**이며 trial마다 고정한다. 서로 다른 고정 크기를 사용하는 반복은 MUST다.

**흐름:** 새 TCP 연결 → HTTP 협상 → GET 1회 → 고정 크기 200 OK 응답 완전 수신 → 즉시 FIN 정상 종료. Keep-alive 연결에서 여러 GET을 보낸 횟수를 CPS로 세지 않는다.

**방법**

1. 크기별로 reference 결과와 다른 KPI의 알려진 한계를 확인한다.
2. 초기 CPS로 qualification을 실행한다. Ramp up 종료 전 초기 CPS에 도달하고 sustain에서 F/R/T/C를 충족해야 한다.
3. 목표 CPS로 trial을 실행하면서 연결 수립·응답·FIN 완료를 계수한다.
4. Ramp up과 sustain에서 검사 처리량·동시 연결·TPS가 DUT의 최대값에 닿는지 감시한다.
5. 다른 KPI가 먼저 포화되면 그 trial을 유효한 최대 CPS 결과로 보고하지 않는다. 예를 들어 64 KB에서 bandwidth가 먼저 제한되면 해당 결과를 무효/제약 결과로 남긴다.
6. CPS 자체 한계를 찾도록 부하를 반복 조정하고 크기별 유효 CPS를 보고한다.

**필수 출력:** 각 크기의 TCP CPS. **유효성:** F, R, T, C와 B. 손실률만 낮아도 동시 연결이 계속 누적되면 지속 가능한 CPS로 인정할 수 없다.

## PERF-03 HTTP 검사 처리량

근거: [RFC 9411 §7.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3).

**목적:** HTTP 객체 크기별 지속 가능한 검사 처리량을 구한다.

**입력:** 목표 처리량은 aggregate line rate 또는 배포 요구값, 초기값은 10%. **연결당 요청은 10회**다. 권고 객체 크기는 **1, 16, 64, 256 KB 및 혼합 객체**다.

| 혼합 객체 크기 KB | 요청 수 또는 가중치 |
| --- | ---: |
| 0.2 | 1 |
| 6 | 1 |
| 8 | 1 |
| 9 | 1 |
| 10 | 1 |
| 25 | 1 |
| 26 | 1 |
| 35 | 1 |
| 59 | 1 |
| 347 | 1 |

이 비율은 **요청 수 기준의 동일 가중치**이며 byte 비율 10%씩이 아니다. 10개 객체 합계는 525.2 KB, 요청당 평균은 52.52 KB다. 정수 byte 환산과 송신 순서는 시험 계획에 남긴다. [RFC 9411 Table 5](https://www.rfc-editor.org/rfc/rfc9411.html#table-5)

**방법**

1. 연결을 재사용하여 10개 GET/response transaction을 수행하도록 client와 server를 설정한다. HTTP 버전과 multiplexing 수준을 고정한다.
2. 초기 처리량으로 qualification을 수행한다. 초기 처리량 도달과 F는 필수, T와 C는 이 단계에서 선택이다.
3. 목표 처리량으로 trial을 수행하고 sustain 동안 F/T/C를 감시한다.
4. 달성하지 못하면 같은 객체 조건에서 부하를 조정한다.
5. 최종 후보는 전체 부하 프로파일로 재확인하고 처리량과 TPS를 함께 저장한다.
6. 고정 4종과 혼합 객체 case를 분리하고 선택한 IP 비율별로 반복한다.

**필수 출력:** 각 객체 크기의 inspected throughput와 HTTP transactions/s. **유효성:** 목표 trial의 F/T/C. §7.3의 validation 목록에는 독립적인 RST 비율 항목이 없다.

## PERF-04 HTTP transaction 지연

근거: [RFC 9411 §7.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4).

**목적:** 지속 가능한 성능의 50% 부하에서 객체 크기별 TTFB와 TTLB를 구한다. **1·16·64 KB가 권고 객체 크기**이며 아래 두 시나리오로 시험한다. 두 시나리오는 같은 HTTP 버전을 사용해야 한다(MUST).

| 시나리오 | 연결당 GET | 목표 부하 | 초기 부하 |
| --- | ---: | --- | --- |
| 1 | 1 | 같은 조건의 §7.2 실측 CPS ×0.5 | 목표 CPS ×0.1 |
| 2 | 10 | 같은 조건의 §7.3 실측 처리량 ×0.5 | 목표 처리량 ×0.1 |

시나리오 1은 응답 1개 완료 직후 FIN, 시나리오 2는 10개 완료 직후 FIN으로 닫는다. 초기값은 최대 실측값의 5%에 해당한다. 시나리오 1의 CPS와 시나리오 2의 bit/s를 단위 없는 동일 load 숫자로 취급하지 않는다.

**방법**

1. 해당 크기·HTTP·IP·DUT 설정에 일치하는 유효한 §7.2 및 §7.3 성적을 불러온다. 해당 결과가 무효이면 지연 시험도 선행 결과 미충족으로 처리한다.
2. 각 시나리오의 초기 목표로 qualification을 수행한다. 초기 목표 도달, F/R/T/C와 단계별 목표 유지 여부를 확인한다.
3. 선행 성적의 50% 목표로 다시 실행한다. Ramp up 후 해당 부하를 sustain 전체에 걸쳐 유지한다.
4. Client에서 SYN 시작 시각과 응답의 첫 application data·마지막 application data 수신 시각을 계측한다.
5. 객체 크기·시나리오별 TTFB/TTLB 각각 min/avg/max를 ms 단위로 보고한다.

**유효성:** F/R/T/C/O. 부하를 임의로 낮춘 상태의 낮은 latency를 50% 결과로 제출하지 않는다. 반복 연결에서 둘째 이후 transaction의 기준 시각과 동시 stream 집계는 [구현 해석 쟁점](05-tester-implementation.md)에 따라 명시한다.

## PERF-05 HTTP 동시 TCP 연결 용량

근거: [RFC 9411 §7.5](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.5).

**목적:** HTTP 데이터를 주고받으면서 유지 가능한 동시 TCP 연결 수를 구한다. 데이터가 없는 SYN만 다수 보유하는 시험과 구별한다.

**입력과 계산**

- 목표 연결 수 N: 데이터시트 또는 배포 요구값.
- 초기 연결 수: 0.1×N.
- Ramp up 중 최대 CPS: 같은 조건 §7.2의 최대 CPS ×0.5.
- 본시험 ramp up 시간: N / ramp-up CPS. 초기 trial은 초기 연결 수 / ramp-up CPS.
- 연결당 **1 KB 응답 GET 10회**.
- Transaction 사이 think time: **X_seconds=(해당 trial rampUpSeconds + sustainSeconds)/10**.

**방법**

1. §7.2의 1 KB 성적을 같은 설정의 입력으로 선택한다. 다른 크기 성적을 사용한다면 이유와 부하 상한을 명시한다.
2. 모든 연결을 ramp down까지 열어 두고, 10번째 응답 직후 자동 종료하는 일반 throughput 모드를 사용하지 않는다.
3. 초기 연결 수와 그에 맞는 ramp up/X로 qualification을 실행한다. Sustain에서 초기 연결 수와 F/R/T를 만족해야 한다.
4. 목표 N과 재계산한 ramp up/X로 본시험을 실행한다. 연결 gauge를 sustain 전체에서 수집한다.
5. Ramp up·sustain에서 처리량·CPS·TPS가 먼저 최대값에 닿지 않도록 감시한다.
6. 목표 또는 validation이 실패하면 N을 바꿔 trial을 반복하고 ramp up/X도 다시 계산한다.
7. Ramp down에서 모든 연결이 FIN으로 정상 종료했는지 확인한다.

**필수 출력:** sustain의 **평균** 동시 TCP 연결 수. 순간 peak를 이 값으로 대체하지 않는다. **유효성:** F/R/T와 B. 설정한 N과 실제 평균·최소·최대는 각각 보관한다.

연결별로 10개 요청을 언제 시작할지, 늦게 생성된 연결의 마지막 요청을 언제 마칠지는 원문만으로 완전히 정해지지 않는다. X를 그대로 적용하면서 전체 phase 경계가 일관되는 일정을 시험 계획으로 고정한다.

## PERF-06 HTTPS TCP 또는 QUIC 연결 생성률

근거: [RFC 9411 §7.6](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6).

**목적:** 암호화 검사 부하에서 지속 가능한 연결 생성률을 구한다. HTTP/1.1·HTTP/2는 TCP CPS, HTTP/3는 QUIC CPS를 보고한다.

**입력:** 권고 객체 크기 **1·2·4·16·64 KB**, 목표 CPS는 데이터시트 또는 배포 요구값, 초기값은 10%. 일반적인 cipher·key와 앞으로의 더 강한 key 조건을 포함하고 지정된 암호 조건을 trial에 포함한다(MUST). 각 cipher/key 조합에서 한 trial의 객체 크기는 하나로 고정한다.

**흐름:** 새 TCP 또는 QUIC 연결 → full TLS handshake → GET 1회 → 200 OK와 고정 길이 body 완전 수신 → 오류 없는 정상 종료. 기본 profile에서는 TLS 재개와 0-RTT를 사용하지 않는다.

**방법**

1. TLS 버전·cipher·인증서 key·signature scheme·group·HTTP 버전·IP 조건을 고정하고 실제 협상값을 확인한다.
2. 10% CPS qualification을 수행한다. Ramp up 전에 도달해야 하는 것이 아니라 **sustain 시작 전에 초기 CPS에 도달**해야 한다.
3. 목표 CPS trial에서 F/R 또는 Q/T/C를 수집한다. §7.6.3.3의 F/R/Q는 whole test duration의 오류를 감시·판정하고 단계별 counter도 남긴다. Ramp 오류를 판정에서 버리지 않는다. T/C는 명시된 sustain/steady-state에 적용하고, 보고 KPI는 sustain에서 계산한다.
4. 처리량·동시 연결·TPS가 먼저 포화되는지 ramp up부터 확인한다. 해당 한계에 닿으면 최대 CPS 성적으로 보고하지 않는다.
5. 부하를 조정하고 각 객체·암호 조건의 유효 CPS를 찾는다.
6. 1 KB trial에서는 TLS handshake rate도 측정할 수 있다. TCP 연결 수립 성공과 TLS 완료 성공을 별도 계수한다.

**필수 출력:** 크기·암호 조건별 TCP CPS 또는 QUIC CPS. **선택 출력:** 1 KB의 TLS handshake rate. QUIC 1-RTT와 별도 0-RTT 실험 결과를 합치지 않는다.

## PERF-07 HTTPS 검사 처리량

근거: [RFC 9411 §7.7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7).

**목적:** 객체 크기와 암호 조건별 지속 가능한 HTTPS 검사 처리량을 구한다.

**입력:** 목표 aggregate line rate 또는 배포값, 초기 10%, **연결당 transaction 10회**, 권고 객체 크기 **1·16·64·256 KB 및 Table 5 혼합 객체**. 일반 cipher·key와 더 강한 key 조건을 포함한다. HTTP/3를 적용하면 같은 방법을 QUIC 연결에 사용한다.

**방법**

1. 새 연결의 full TLS handshake와 그 뒤 연결 내 10개 요청을 구현한다. 연결 내 재사용과 새 연결 간 TLS session resumption을 혼동하지 않는다.
2. 초기 처리량 qualification에서 F와 초기 목표 도달을 확인한다. T·C는 이 단계에서 OPTIONAL이다.
3. 목표 처리량 trial에서 F/T/C를 전체 sustain 동안 확인한다.
4. 같은 크기·암호 조합을 유지하면서 유효 처리량을 탐색한다.
5. 최종 trial을 전체 프로파일로 실행하여 inspected throughput와 HTTPS TPS를 보고한다.
6. 혼합 객체는 PERF-03의 요청 가중치를 그대로 사용하며 실제 암호화 비율과 TLS inspection 여부를 보고한다.

**필수 출력:** 객체·암호 조건별 inspected throughput와 HTTPS transactions/s. **유효성:** F/T/C. §7.7의 T 문구는 traffic generation과 forwarding을 함께 언급하므로 offered rate와 delivered rate를 둘 다 저장하는 구현을 권한다.

## PERF-08 HTTPS transaction 지연

근거: [RFC 9411 §7.8](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8).

**목적:** 암호화 처리의 지속 가능한 성능 50% 부하에서 TTFB·TTLB를 측정한다. 권고 객체 크기는 **1·16·64 KB**이며 연결당 **1회·10회**를 시험한다.

| 시나리오 | 목표 | 초기값 | 종료 |
| --- | --- | --- | --- |
| 1회 | 같은 조건 §7.6의 CPS ×0.5 | 목표 ×0.1 | 1 transaction 완료 직후 정상 종료 |
| 10회 | 같은 조건 §7.7의 검사 처리량 ×0.5 | 목표 ×0.1 | 10 transaction 완료 직후 정상 종료 |

**방법**

1. 해당 TLS·HTTP·IP·객체 크기의 §7.6/§7.7 유효 성적을 선택한다.
2. 초기 목표 qualification을 거쳐 오류와 부하 유지 조건을 확인한다.
3. 50% 목표 trial에서 F/R 또는 Q/T/C/O를 sustain 전체에 적용한다.
4. TCP는 SYN, QUIC은 초기 ClientHello 시작부터 응답 application data의 첫/끝 수신까지 계측한다. TLS 암호화 packet의 첫 byte나 handshake packet을 application data 첫 byte로 잘못 계수하지 않는다.
5. 객체·암호 조건·시나리오별 TTFB와 TTLB min/avg/max를 ms로 보고한다.

**필수 출력:** TTFB·TTLB 각각 min/avg/max. QUIC migration이나 재전송 등 상태 변화가 있으면 connection ID와 transaction의 연결 관계를 유지한다. p95/p99를 추가해도 필수 min/avg/max를 대체하지 않는다.

## PERF-09 HTTPS 동시 TCP 또는 QUIC 연결 용량

근거: [RFC 9411 §7.9](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9).

**목적:** HTTPS를 사용하는 동시 TCP 또는 QUIC 연결의 지속 가능한 용량을 구한다.

**입력과 계산**

- 목표 N은 데이터시트 또는 배포 요구값, 초기 N은 10%.
- Ramp-up CPS는 같은 조건 §7.6 최대 CPS의 50%.
- Ramp-up 시간은 해당 trial N / ramp-up CPS.
- 같은 연결에서 **1 KB HTTPS 응답 GET 10회**, transaction 간 **X_seconds=(rampUpSeconds + sustainSeconds)/10**.
- Cipher·key와 protocol 조건을 고정한다. 모든 연결은 ramp down까지 유지한다.

**방법**

1. 새 연결에 full handshake를 수행하고 persistence로 요청을 전송한다.
2. 초기 N qualification을 실행한다. §7.9.4.1은 F와 R/Q 통과를 명시한다. 이를 §7.5의 qualification과 구분한다.
3. 목표 N으로 실행하여 sustain 전체 F/R 또는 Q/T를 감시한다.
4. Ramp up과 sustain에서 처리량·CPS·TPS가 먼저 한계에 닿지 않도록 한다.
5. 실패하면 N을 조정하고 시간과 X를 재계산하여 유효 용량을 찾는다.
6. Ramp down에서 TCP는 FIN 정상 종료를 검증한다. QUIC에는 TCP FIN이 없으므로 §4.3.1.2·§6.3의 immediate close를 적용하고 §7.9.3.2의 FIN 문구와의 해석을 기록한다.

**필수 출력:** sustain 평균 동시 TCP 또는 QUIC connection 수. HTTP/2·HTTP/3의 concurrent stream 수를 connection 용량으로 계산하지 않는다. **유효성:** F/R 또는 Q/T와 B.

## case마다 남길 결과

| 필드 | 내용 |
| --- | --- |
| 시험 식별 | PERF ID, RFC 절, profile ID, trial ID, 시작·종료 시각 |
| 반복 축 | 객체 byte, mix ID, HTTP/TLS/IP 조건, cipher·key, 연결당 transaction |
| 부하 | 초기값·목표값·실제 제공 부하·수신 부하, 단위, 5단계 시간 |
| KPI | 필수값, 부가 진단값, min/avg/max·단위·집계 구간 |
| 판정 | 각 F/R/Q/T/C/O/B의 적용 여부·실측·임계값·성공 또는 실패 이유 |
| 근거 | 원시 samples, transaction/connection counter, 패킷·로그 위치, 설정 hash |
| 결과 상태 | 유효 성적, 목표 미달, 다른 자원 병목, 발생기 한계, 선행 시험 실패, 미지원, 미실행 |

“미실행”, “실행 실패”, “유효하지만 목표보다 낮음”을 모두 0으로 저장하면 자동 보고서가 잘못된 인증 판정을 내리기 쉽다. 결과 상태의 상세 구분은 [테스터 구현 명세](05-tester-implementation.md)를 따른다.
