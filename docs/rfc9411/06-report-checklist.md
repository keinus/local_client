# RFC 9411 시험 보고서와 실행 체크리스트

확인일은 2026년 11월 14일이다. 이 양식은 실행 전 계획 검토, 테스터 구현 수용검사, 실행 후 보고서 검토에 사용한다. RFC가 요구하는 보고 항목과 재현성을 위한 추가 필드를 구분하며, 빈 측정값은 실측 전까지 채우지 않는다. 근거는 [RFC 9411 §6](https://www.rfc-editor.org/rfc/rfc9411.html#section-6)이다.

## 시험 보고서 기본 정보

| 항목 | 작성 내용 |
| --- | --- |
| 시험 이름·목적 | 성능 비교, 사내 검증, 인증 제출 중 적용 목적 |
| 적용 방법론 | RFC 9411 또는 NetSecOPEN의 정확한 CRD·Methodology·세트 버전 |
| 시험 일시 | 시작·종료 시각, timezone, 실제 sustain 기간 |
| 시험소·담당자 | 기관, 역할, 인증용이면 인정 범위 |
| DUT/SUT | 제조사·모델·serial 또는 자산 ID·물리/가상 구분 |
| DUT software | OS·firmware·signature DB·관리기 버전과 설정 |
| 포트·망 | 속도, 링크, 연결 수, topology, 방향·계층·주소 범위 |
| 보안 기능 | 활성 기능과 옵션, TLS inspection, fail-open, logging, ACL |
| 시험장비 | 제조사·모델·firmware·test app·traffic engine·콘텐츠 버전 |
| 가상 환경 | host HW/SW, CPU cores, RAM, DPDK/SR-IOV, NUMA·pinning·자원 공유, hypervisor·vSwitch 버전 |
| 핵심 프로토콜 | TCP/UDP·QUIC·HTTP/2·HTTP/3 값, cipher/key, IPv4/IPv6 비율 |
| 자료 식별 | 설정·corpus·원문·실행파일 hash, source URL, 시험 계획 revision |

Serial, hash, revision은 구현상 추가 추적 필드다. RFC의 보고 소개는 실행일, 장비·가상환경, 기능, 시험도구, 주요 설정, application mix와 결과 요약을 포함하도록 설명한다. 출처의 should와 모든 항목 MUST를 혼동하지 않는다. [RFC 9411 §6.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.1)

## 실행 전 점검

- [ ] 목적과 적용 버전, 대상 시험·프로토콜·IP·객체·cipher 조합을 확정했다.
- [ ] 운영망과 격리된 시험망이며 주소·라우팅·물리 링크를 확인했다.
- [ ] DUT는 inline이고 fail-open이 비활성화되어 있다.
- [ ] 대표 배포의 보안 기능, logging, application control, ACL이 설정되어 있다.
- [ ] 모든 시험에서 사용할 DUT 설정을 고정했으며 권고 기능 생략 이유를 기록했다.
- [ ] Client/server IP와 비율, TCP·QUIC·HTTP·TLS 상세 값, full handshake를 확인했다.
- [ ] Reference test로 발생기·서버·보조망의 용량과 손실·지연·안정성을 확인했다.
- [ ] 보안 유효성 검증 여부와 필요한 예비 성능값을 정했다. 생략 시 영향 설명이 있다.
- [ ] Time source, 실제 sample 간격, 계수 계층·방향, 객체의 정확한 byte 길이를 고정했다.
- [ ] 목표값의 출처와 단위, 초기 10%, 선행 성적의 설정 일치를 확인했다.
- [ ] Qualification 실패 시 본시험 진행을 막는다.
- [ ] Corpus와 set version·hash, 평문/암호화 범위, 반복 수·unique/attempt 분모를 확정했다.
- [ ] 결과의 해석 쟁점은 시험 계획에 결정으로 남겼다.

근거: [RFC 9411 §4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4), [§5](https://www.rfc-editor.org/rfc/rfc9411.html#section-5), [Appendix A](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A).

## 실행 중 점검

- [ ] Init에서 ARP/ND 성공 전 ramp up으로 진행하지 않으며 client session을 열지 않는다.
- [ ] Ramp up이 다른 KPI 한계를 먼저 넘지 않는다.
- [ ] Sustain의 active client·목표 부하가 유지된다.
- [ ] Raw sample이 실제로 2초 미만 간격으로 계속 기록된다.
- [ ] 시험별 오류율·편차·목표 predicate를 해당 시간 범위에 적용한다.
- [ ] §7.6과 보안 평가의 whole-duration 오류를 버리지 않는다.
- [ ] HTTP 200 OK뿐 아니라 body 완전성·길이를 검증한다.
- [ ] TLS 재개 또는 0-RTT가 기본 trial에 섞이지 않는다.
- [ ] Concurrent 시험의 연결은 ramp down까지 유지된다.
- [ ] HTTP/2·HTTP/3 stream 수와 connection 수를 혼동하지 않는다.
- [ ] 발생기 포화·열 throttling·링크 오류·VM 자원 변동을 기록한다.
- [ ] 공격의 의도된 차단 reset과 정상 traffic 오류를 분리한다.
- [ ] 중단·재시험·설정 변경 이력을 삭제하지 않는다.

## 성능 결과 표 양식

실제 측정값이 없는 행은 `NOT_RUN`을 유지한다. 다음은 빈 양식이다.

| Case | Protocol·객체·암호 조건 | 목표와 단위 | 실측 필수 KPI | 판정 | 근거 run |
| --- | --- | --- | --- | --- | --- |
| PERF-01 | 실행 계획 참조 | 미입력 | throughput·TPS·객체별 TTLB | NOT_RUN | 없음 |
| PERF-02 | 실행 계획 참조 | 미입력 | TCP CPS | NOT_RUN | 없음 |
| PERF-03 | 실행 계획 참조 | 미입력 | throughput·HTTP TPS | NOT_RUN | 없음 |
| PERF-04 | 실행 계획 참조 | 선행 실측의 50% | TTFB/TTLB min·avg·max | NOT_RUN | 없음 |
| PERF-05 | 실행 계획 참조 | 미입력 | 평균 concurrent TCP | NOT_RUN | 없음 |
| PERF-06 | 실행 계획 참조 | 미입력 | TCP/QUIC CPS | NOT_RUN | 없음 |
| PERF-07 | 실행 계획 참조 | 미입력 | throughput·HTTPS TPS | NOT_RUN | 없음 |
| PERF-08 | 실행 계획 참조 | 선행 실측의 50% | TTFB/TTLB min·avg·max | NOT_RUN | 없음 |
| PERF-09 | 실행 계획 참조 | 미입력 | 평균 concurrent TCP/QUIC | NOT_RUN | 없음 |

KPI는 각 benchmark별로 따로 기록해야 한다(MUST). Sustain 동안의 시계열 그래프로 안정성과 변화를 보여 주는 구성이 권고된다. 그래프에는 단위, phase 경계, 목표선, sample 간격, 실패한 구간을 표시한다. [RFC 9411 §6.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.2)

## 개별 trial 판정 표 양식

| 항목 | 기록 내용 |
| --- | --- |
| 적용 규칙 | F/R/Q/T/C/O/B 중 이 case·단계에 해당하는 항목 |
| 분자·분모 | 원시 정수 counter, 시간창·cohort, protocol 구분 |
| 임계치·연산 | `<0.001%`, `<5%`, `<10%` 등의 비교 연산과 규범 근거 |
| 실측 | 반올림 전 판정값, 표시용 값은 별도 |
| 결과 | 통과/실패/해당 없음/평가 불가 |
| 증거 | sample·event·pcap·DUT log·설정 파일 위치와 hash |
| 부하 탐색 | 탐색 상·하한, precision, 반복, 최종 확인 trial |
| 제한 | 다른 KPI 병목·시험장비 한계·미지원·사전조건 실패 |

단순 `PASS` 문자열만 남기지 않는다. 유효한 성능값이 목표보다 낮은 경우에는 “낮은 부하의 유효 측정”과 “목표 요구 미달”을 함께 표현한다. 인증 결과는 별도 기관 판정과 연결한다.

## 보안 결과 표 양식

| 항목 | 기록 내용 |
| --- | --- |
| 적용 profile | RFC Appendix A 또는 NetSecOPEN 적용 버전 |
| 시험 집합 | Public/Private/CVE/malware/evasion, source version/hash |
| 수량 | unique CVE·scenario·attempt·무효 실행·재시도 |
| 부하 기준 | 선행 benchmark ID·객체 64 KB·HTTP/HTTPS/앱믹스 선택·부하 비율 |
| 위협 결과 | 차단/미차단 수와 %, 탐지 여부, 로그 여부, CVE 대응표 |
| 정상 영향 | 실패율, unexpected 종료, forwarding 편차, false positive |
| 영향 분류 | No/Minor/Heavy impact와 별도의 A.4 validation |
| 부하 재검증 | 선택한 차단 위협의 목록·수·선정 이유·반복 |
| 제외 | 제외한 항목·근거 결정 번호·변경된 분모 |

독립적인 `blocked + unblocked + invalid` 합계가 attempt와 맞는지 확인한다. Unique CVE 통계는 별도 정책으로 검증한다. 불명확한 경우는 unblocked 또는 blocked 중 하나로 임의 배정하지 않고 inconclusive로 남긴다.

## 테스터 구현 수용검사

아래는 문서대로 테스터를 구현했는지 확인하는 **개발 검증 제안**이다. 이 검사 자체가 공인 인증은 아니다.

| 검사 ID | 입력·자극 | 확인할 결과 |
| --- | --- | --- |
| ACCEPT-01 | 성능 100,000 attempts에 1 fail | strict 경계로 실패; 100,001에 1 fail은 통과 |
| ACCEPT-02 | 보안 background 10,000 attempts에 1 fail | 실패; 10,001에 1 fail은 통과 |
| ACCEPT-03 | forwarding 편차 정확히 5%, connection 편차 정확히 10% | respective `<` 조건 실패 |
| ACCEPT-04 | A.5 영향 편차 정확히 5% | No impact label이지만 A.4 유효성 실패 |
| ACCEPT-05 | status 200이나 body 잘림·길이 불일치 | HTTP success/TPS에 포함하지 않음 |
| ACCEPT-06 | HTTP/2 stream 100개가 한 connection 사용 | concurrent connection=1, stream=100 |
| ACCEPT-07 | SYN 후 3ms handshake, 이어 7ms 응답 시작 | TTFB에 handshake 포함; GET 시각 기준으로 축소하지 않음 |
| ACCEPT-08 | TLS resumption 또는 QUIC 0-RTT 관측 | 기본 profile 불일치 또는 별도 추가시험 분류 |
| ACCEPT-09 | qualification 오류율 초과 | target trial이 실행되지 않음 |
| ACCEPT-10 | §7.3/7.7 qualification에서 F 통과·T/C 실패 | T/C 선택 정책으로 처리; 본시험에는 F/T/C 적용 |
| ACCEPT-11 | §7.9 qualification의 T 불안정 | F/R(Q) 필수 판정과 추가 정책을 구분 |
| ACCEPT-12 | CPS trial에서 throughput 한계 선도 | 유효 최대 CPS로 보고하지 않음 |
| ACCEPT-13 | target N 변경 | rampUp=N/(0.5×선행 CPS), X=(rampUp+sustain)/10 재계산 |
| ACCEPT-14 | Concurrent의 열 번째 요청 완료 | ramp down 전 connection 조기 종료 없음 |
| ACCEPT-15 | §7.6 ramp-up 오류만 발생 | whole-duration 오류 판정에 반영, sustain KPI와 분리 |
| ACCEPT-16 | 실제 sample gap=2.0초 | `<2초` 수집 요구 불충족을 발견 |
| ACCEPT-17 | DUT 로그는 detect, 서버에 공격 도달 | detected와 blocked가 동일 값으로 자동 지정되지 않음 |
| ACCEPT-18 | 정상 background에서 false positive 1건 | 보안 A.4 실패 |
| ACCEPT-19 | 500 CVE를 3회씩 두 형식으로 실행 | unique=500와 attempts=3000 분리 |
| ACCEPT-20 | 같은 이름 AppMix 파일의 hash 변경 | 다른 콘텐츠 revision으로 감지 |
| ACCEPT-21 | 선행 latency 기준 결과가 다른 TLS/IP 설정 | 재사용 거부 또는 근거 있는 별도 승인 정책 |
| ACCEPT-22 | target 성공, 그 이상 미실행 | 목표 달성과 최대값 미확정을 구분 |
| ACCEPT-23 | 원시 자료에서 결과 재계산 | 저장 KPI·분자/분모·판정과 일치 |
| ACCEPT-24 | 중단·무효 trial·미지원 cipher | 0 성능 또는 PASS로 변환하지 않음 |

경계·원인 구분·데이터 정합성을 검증한 뒤 실제 NIC·DUT 환경에서 reference test와 protocol capture를 수행한다. 테스트 프레임워크나 트래픽 엔진 자체의 성공 메시지만으로 계측 정확성을 확정하지 않는다.

## 인증 제출 전 최종 점검

- [ ] 적용 CRD/Methodology/세트와 Certification Body 결정을 시험소가 확인했다.
- [ ] 자체 테스터의 도구·버전 수용 여부를 공인 시험소와 확정했다.
- [ ] 모든 적용 MUST/MUST NOT과 실행 증거가 대응된다.
- [ ] 권고·선택·해당 없음·미실행 및 이유가 구분된다.
- [ ] 보고서, 모든 설정 파일, 사용 문서, test content 버전이 준비되어 있다.
- [ ] 결과 합계·단위·분모·명목 부하·실측 부하가 일치한다.
- [ ] 발생기 한계와 원문 해석·예외·재시험 이력을 공개했다.
- [ ] 제품·OS·firmware·signature DB·관리기 버전이 인증 대상과 일치한다.
- [ ] 공식 인증 발급·공개 등록 전에는 자체 결과를 인증 완료로 표기하지 않는다.

인증 절차 근거: [NetSecOPEN CRD 1.1 §3~§5](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf). 도구 승인·비용·유효기간 등 공개 문서로 확정되지 않은 항목은 [인증 준비 문서](04-netsecopen-certification.md)의 합의 목록을 사용한다.
