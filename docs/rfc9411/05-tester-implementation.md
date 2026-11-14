# RFC 9411 테스터 구현 명세와 해석 결정

이 문서는 RFC 요구사항을 실행·계측·판정·보고 기능으로 연결한다. **자료 확인일 2026년 11월 14일.** RFC가 직접 정한 숫자와 조건은 근거 절을 붙이고, 상태 이름·자료 구조·탐색 알고리즘은 **구현 제안**으로 구분한다. 구현 언어와 트래픽 엔진은 고정하지 않는다. 선택한 엔진이 실제 요구 부하와 프로토콜 조건을 만족하는지는 reference test로 검증한다.

## 필요한 최소 기능

| 기능 | 구현할 내용 | RFC 근거 |
| --- | --- | --- |
| 시험 계획 로더 | 방법론 버전, DUT 설정, 시험·프로토콜·IP·객체·cipher 조합, 의존 결과 고정 | §4, §6, §7 |
| 정상 트래픽 엔진 | 양쪽 endpoint, stateful TCP/QUIC, HTTP 응답 검증, full TLS, 1회/10회/장기 연결 | §4.3, §7 |
| 부하 제어 | CPS·bit/s·동시 연결별 목표, 5단계, 생성률 상한, think time | §4.3.4, §7 |
| 계측 | 연결·transaction event, byte counter, latency timestamp, 2초 미만 samples | §4.3.4, §6.3 |
| 판정 | 시험별 적용 규칙, qualification 예외, 다른 KPI 병목, 목표 도달 여부 | §7 각 .3과 .4 |
| 보안 평가 | corpus 식별, 정상/위협 분리, 차단·미차단·오탐·로그 연계 | §4.2.1, Appendix A |
| 결과 출력 | 설정·근거·원시 자료·KPI·편차·오류·재시험을 함께 저장 | §6 |

전체 RFC 구현을 단순 packet replay나 SYN flood로 대체할 수 없다. 한 connection이 실제 수립되고, 정해진 body를 받아 검증하며, 적절하게 유지·종료되는 상태 추적이 필요하다. 이는 §4.3과 §6.3의 동작에서 도출되는 구현 조건이다. [RFC 9411 §4.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

## 실행 상태와 중단 조건

**구현 제안:** 다음 상태와 전이를 명시적으로 관리한다.

```text
PLAN_VALIDATED
  -> REFERENCE_VALIDATED
  -> QUALIFYING { INIT -> RAMP_UP -> SUSTAIN -> RAMP_DOWN -> COLLECT }
  -> TARGET_RUN { INIT -> RAMP_UP -> SUSTAIN -> RAMP_DOWN -> COLLECT }
  -> SEARCHING  { 후보 trial 반복; 최대 용량 시험만 }
  -> FINAL_RUN { 선택한 최종 후보 확인 }
  -> REPORTED
```

Qualification 실패는 `TARGET_RUN`으로 이어질 수 없다. Latency 시험은 `SEARCHING` 없이 선행 결과의 50% 부하를 측정한다. 연결 용량 trial의 N이 바뀌면 ramp-up 시간과 X를 다시 계산한다. 중단 요청이나 연결 장애가 있으면 이미 수집한 근거를 저장하고 정상 정리 절차를 수행한다.

| 결과 상태 제안 | 의미 |
| --- | --- |
| VALID_TARGET_MET | 시험 유효성이 성립하고 선언한 목표에 도달 |
| VALID_BELOW_TARGET | 더 낮은 부하에서 유효한 지속 가능값을 측정; 목표 만족과 구분 |
| INVALID_VALIDATION | 오류율·부하 안정성·필수 설정 등 기준 미충족 |
| INVALID_OTHER_BOTTLENECK | CPS/동시 연결 시험 중 다른 DUT KPI가 먼저 한계 도달 |
| GENERATOR_LIMITED | 발생기·서버·시험망 용량 때문에 DUT 한계를 밝히지 못함 |
| PRECONDITION_FAILED | reference/qualification/선행 성적·설정 일치가 충족되지 않음 |
| INCONCLUSIVE | 계측 누락·시각 오류·불명확한 차단 등으로 판정 불가 |
| UNSUPPORTED | 엔진 또는 DUT가 해당 기능·cipher를 지원하지 않음 |
| NOT_RUN | 계획에는 있으나 실행하지 않음 |
| ABORTED | 작업자 중단 또는 실행 중단 |

이 상태는 제품 인증 합격/불합격과 독립적이다. 유효한 측정 결과만 인증 프로파일의 해당 판정 규칙에 넘긴다. 인증기관의 결정 없이 프로그램이 “공식 인증됨”을 출력하지 않는다.

## 연결과 transaction 모델

Connection은 `connection_id`, protocol, client/server endpoint, 최초 송신·수립·TLS 완료·종료 시각, 정상/오류 종료 원인을 가진다. QUIC은 connection ID 변경을 추적하며 UDP 5-tuple 변화만으로 새 연결로 세지 않는다. HTTP/2·HTTP/3의 stream은 transaction 식별자와 연결하되 connection 수에 더하지 않는다.

Transaction은 `transaction_id`, connection ID, stream ID, 순번, 객체 ID·정확한 byte 길이, 요청 시각, 첫/마지막 application data 수신 시각, status, 검증 결과를 가진다. HTTP(S)는 응답 status 200만으로 성공시키지 않고 전체 body와 content length가 맞아야 성공이다. §7.1의 다른 application은 프로토콜별 성공과 전체 데이터 전송 완료 조건을 정의한다. 미완료·timeout·길이 불일치·비정상 종료는 원인별로 남긴다. [RFC 9411 §4.3.1.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.1.4), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

필수 연결 모드는 다음 세 가지다.

- **CPS:** 연결당 GET 1회, 정상 응답 완료 뒤 즉시 정상 종료.
- **Throughput 및 10회 latency:** 연결당 GET 10회, 완료 뒤 정상 종료.
- **Concurrent capacity:** 연결당 1 KB GET 10회와 X think time, ramp down까지 유지 후 정상 종료.

TLS 연결 안에서 HTTP 요청을 여러 번 하는 것은 허용된 connection persistence다. 새 TLS 연결의 handshake를 이전 session으로 단축하는 resumption과 별개다.

## 측정식과 단위

`T`는 실제 sustain 기간(초), `Δ`는 sample 구간 길이(초)다. Counter와 timestamp는 충분한 범위를 사용하고, 큰 정수의 정밀도를 보장한다. 저장 방식은 구현 선택이다.

| KPI | 계산과 의미 |
| --- | --- |
| TCP/QUIC CPS | sustain에서 성공적으로 수립된 연결 수 / T; data transfer·정상 종료 상태도 따로 검증 |
| TLS handshake rate | sustain에서 성공한 TLS handshake 수 / T; protocol·1-RTT/0-RTT를 구분 |
| Application TPS | sustain에서 성공적으로 완료한 transaction 수 / T |
| Inspected throughput | 정한 계층·관측 위치에서 검사 후 허용되어 올바른 목적지로 전달된 byte 수 ×8 / T |
| 평균 concurrent connections | 시간에 따른 active connection 수의 적분 / T; event 방식 또는 시간 가중 samples |
| TTFB | 첫 application data 수신 시각 − TCP SYN 또는 QUIC 초기 ClientHello 송신 시작 시각 |
| TTLB | 마지막 application data 수신 시각 − 같은 연결 시작 시각 |
| Failure ratio | 실패 수 / 같은 평가 범위의 시도 수; 0 분모는 평가 불가 |

TCP CPS 정의에는 연결 수립 후 data와 정상 종료가 포함되므로 수립 성공만 높고 transaction이 실패하는 trial을 유효하게 처리하지 않는다. 보고서에는 initiated, established, TLS-complete, transaction-complete, normal-close counter를 따로 제공한다. [RFC 9411 §6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3)

Inspected throughput은 평균 **L2** 값이 SHOULD다. 다른 계층 측정도 허용되지만 계층을 반드시 밝힌다. Gbit/s 두 자리와 더 상세한 kbit/s 병기를 권고한다. 구현에서는 decimal bit/s 단위와 byte 계수에 포함된 Ethernet header·FCS·VLAN, 제외한 preamble·IFG 등을 명시한다. RFC는 이 byte 경계의 모든 세부를 고정하지 않으므로 포트 line rate와 payload goodput을 섞지 않는다. Client와 server 양쪽에서 같은 패킷을 세어 2배가 되지 않도록 관측 방향도 고정한다.

§7.4와 §7.8은 TTFB/TTLB의 최소·평균·최대 보고를 요구하며 §6.3은 ms 단위를 권고한다. §7.1의 TTLB는 별도 해석 표를 따른다. 평균은 transaction 표본을 기준으로 가중하며 초별 평균의 단순 평균으로 바꾸지 않는다. 추가 백분위는 부가 지표로 둔다. Body 해독이 필요한 application data 시각은 client endpoint에서 계측하거나 그와 동등한 근거를 사용한다.

## 시간 창과 오류 판정

**RFC 요구:** KPI 성적은 sustain에서 계측한다. Samples는 연속이며 간격은 2초 미만이다. **구현 기본값 제안:** 1초 간격, monotonic clock, epoch 시각은 보고용으로 별도 저장. 실제 samples에 gap이 생기면 설정값이 1초라는 이유만으로 통과시키지 않는다. [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4)

**시간 창 정책 제안:** rate의 event 시점과 오류율 cohort를 별도로 정의한다. 예를 들어 TPS는 sustain 내 completion event로 계산하고 transaction 실패율은 sustain 내 시도 cohort가 정상 완료 또는 timeout으로 확정된 뒤 계산한다. Collection은 늦게 확정된 상태를 해소하되 sustain 밖에서 전송한 bytes를 처리량에 더하지 않는다. 시작 전에 이미 열린 연결을 경계에서 어떻게 집계했는지 남긴다.

§7.6의 F/R/Q와 Appendix A의 오류/오탐은 원문이 **whole test duration**을 명시하므로 전체 실행 구간을 감시·판정한다. Sustain counter도 별도로 저장한다. Init처럼 시도가 없는 단계는 개별 비율을 `N/A`로 둘 수 있지만, ramp-up/down에서 실제 발생한 오류를 최종 whole-duration 판정에서 제외해서는 안 된다. T·C처럼 sustain/steady-state를 명시한 조건은 그 구간에 적용한다. 다른 §7 시험의 validation 범위는 명시된 sustain이다.

Strict threshold를 구현할 때는 다음과 같이 비교할 수 있다.

```text
성능 오류율 통과: denominator > 0 AND failures × 100000 < denominator
보안 배경 오류율 통과: denominator > 0 AND failures × 10000 < denominator

1 / 100000: 성능 기준 실패
1 / 100001: 성능 기준 통과
1 / 10000: 보안 배경 기준 실패
1 / 10001: 보안 배경 기준 통과
```

일반 부동소수점 반올림이나 표시용 `0.00%` 문자열로 판정하지 않는다. 성능 규칙 F/R/Q, 보안 background, 오탐 0건을 독립 predicate로 둔다.

**편차 계산의 구현 제안:** sustain의 시간 가중 평균 m에 대해 `max(abs(sample-m)/m)`를 산출한다. T는 `<0.05`, C는 `<0.10`으로 비교한다. 원문은 편차의 기준점을 완전히 정의하지 않으므로 이 선택을 `deviation_reference=weighted_mean`으로 저장하고 시험소와 합의한다. 평균 기준 안정성만으로 목표 도달 여부를 대신하지 않는다. 별도로 offered와 achieved target을 비교하고 측정 허용오차는 profile에 명시한다.

## 최대 부하 탐색

RFC는 maximum-achievable 결과를 찾도록 하며 탐색 알고리즘을 지정하지 않는다. 다음은 구현 제안이다.

1. 초기 10% trial이 유효하지 않으면 중단한다.
2. 선언한 target을 시험한다.
3. 실패하면 마지막 유효 부하와 실패 부하 사이에서 후보를 선택한다. 이분 탐색 또는 단계 감소를 사용할 수 있다.
4. 단위별 절대·상대 오차, 최대 반복 수, 최소 단계폭을 사전에 고정한다.
5. 불안정하게 성공/실패가 바뀌면 환경 진단 후 재시험하고 각 결과를 보존한다. 성공한 trial만 선택적으로 남기지 않는다.
6. 최종 유효 후보를 완전한 부하 프로파일로 확인한다. 반복 횟수와 통계 선택은 별도 정책이다.

Target을 통과했지만 그 위를 시험하지 않았다면 `target met, upper limit not established`라고 보고한다. 시험 계획의 상한이나 line-rate에 도달한 경우도 그 제한을 표시한다. 설정 가능한 범위 안에서 포화 지점을 찾지 않았는데 “장비 절대 최대”로 이름 붙이지 않는다.

다른 KPI가 먼저 제한되는 CPS·동시 연결 trial은 탐색 실패값 하나로만 취급하지 말고 `INVALID_OTHER_BOTTLENECK`으로 분리한다. 그렇지 않으면 throughput 제한을 CPS 한계로 학습하게 된다. [RFC 9411 §7.2.4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.4.2), [§7.5.4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.5.4.2), [§7.6.4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6.4.2), [§7.9.4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9.4.2)

## 설정과 결과 자료 구조

다음은 실제 측정값이 없는 **설정 예시**다. Target 1 Gbit/s, client/server 주소, ramp 시간 등은 예시 선택이며 RFC가 모든 장비에 요구한 고정값이 아니다. `KB=1000 bytes`도 예시 정책이다.

```json
{
  "schemaVersion": 1,
  "methodology": {"name": "RFC 9411", "publication": "2023-03", "profile": "rfc9411-base"},
  "caseId": "PERF-03",
  "rfcSection": "7.3",
  "dutConfigSha256": "<실제 설정 파일의 SHA-256>",
  "protocol": {"http": "1.1", "transport": "tcp", "tls": null},
  "ip": {"ipv4Percent": 100, "ipv6Percent": 0},
  "object": {"sourceUnit": "KB", "sourceValue": 1, "unitBytes": 1000, "bytes": 1000},
  "transactionsPerConnection": 10,
  "objective": {"kind": "inspected_throughput_bps", "target": 1000000000, "qualificationRatio": 0.1},
  "phases": {"initSeconds": 5, "rampUpSeconds": 60, "sustainSeconds": 300, "rampDownSeconds": 30},
  "measurement": {"sampleIntervalMs": 1000, "throughputLayer": "L2", "deviationReference": "weighted_mean"},
  "validation": {"qualificationObjectiveRequired": true, "qualification": ["F"], "target": ["F", "T", "C"]},
  "search": {"algorithm": "bisection", "relativeTolerance": 0.01, "maxIterations": 20},
  "results": null
}
```

필수 저장 파일의 한 가지 예시는 다음과 같다.

| 파일 | 내용 |
| --- | --- |
| plan.json | method/version, matrix, 선정 이유, protocol·DUT·topology, 해석 결정 |
| run.json | case/trial 상태, 입력 hash, phase 실제 시각, 선행 run ID, 목표 |
| samples.jsonl | timestamp·duration·phase·bytes·active connections·rates·errors |
| events.jsonl 또는 집계 자료 | connection/transaction/TLS 상태 전이 및 상세 계수 |
| security-results.jsonl | corpus·CVE·attempt·평문/암호화·차단·로그 연계 |
| result.json | KPI·predicate별 observed/threshold/pass/evidence·상태 |
| report.md 또는 PDF | 사람이 검토할 설정과 결과, 그래프, 미실행·예외 |
| evidence-manifest.json | 파일 경로·크기·SHA-256·생성시각·출처 |

샘플 이벤트를 전부 저장할 수 없는 고부하 환경에서는 정확한 집계와 오류 표본·packet capture 정책을 명시한다. 저장 부하 때문에 발생기가 제한되지 않는지 reference test에서 확인한다. 이는 구현 선택이며 특정 저장 포맷이 RFC 필수는 아니다.

## 원문의 해석 또는 합의가 필요한 항목

| 쟁점 | 원문과 위험 | 구현 제안 또는 합의 사항 |
| --- | --- | --- |
| KB 환산 | Table 5의 0.2 KB 포함, 1000/1024를 명시하지 않음 | exact object bytes와 환산·반올림 규칙 고정 |
| §7.1 TTLB | mandatory note와 optional 목록이 함께 존재 | 객체별 TTLB 필수 보존, min/avg/max까지 제공 |
| 지속 연결 latency | §6.3은 SYN/ClientHello 시작점; 뒤의 요청과 multiplexing 집계 세부 미정 | connection-origin KPI와 request-relative 보조값을 분리; transaction 순번·stream 기록; 시험소 집계 규칙 고정 |
| Latency qualification | §7.4/7.8 초기 10%와 validation(e)의 본시험 목표 참조 | qualification에는 초기 목표, target trial에는 50% 본시험 목표 적용했다고 명시; 인증시험은 해석 확인 |
| QUIC 종료 | §7.9.3.2가 TCP/QUIC 공통 설명 뒤 FIN을 요구 | TCP FIN, QUIC §4.3.1.2 immediate close로 구분; 무표시 교정 금지 |
| Concurrent scheduling | 10개 요청의 X 공식과 늦은 connection·공통 ramp-down 경계 세부 미정 | 시작 offset·transaction 배치·idle timeout·drain 정책과 계산을 기록; X를 임의 변경하지 않음 |
| §7.6 C 표현 | concurrent connection generation rate와 concurrent connection 편차를 함께 기술 | 생성률과 active gauge 둘 다 저장, C의 계수 정의 명시 |
| 편차·target 허용오차 | <5%, <10% 값은 있으나 상세 집계식·허용오차 미정 | 기준점·시간창·sample gap·target tolerance 별도 고정 |
| A.4 QUIC 분모 | numerator TCP/QUIC, denominator TCP라고 기술 | protocol별 분자/분모 보존, 채택 해석 명시 |
| A.4/A.5 5% 경계 | validation <5%, No impact 분류 ≤5% | 유효성 predicate와 영향 label 분리 |
| 보안 사전 시험 의존성 | 보안 확인은 선행 권고지만 배경 부하가 성능 결과 의존 | 예비 특성 측정·보안·정식 성능·재확인 순서를 계획서에 명시 |
| 반복 CVE 집계 | unique와 vector/attempt 집계 세부 미정 | 각 분모 및 부분 차단 분류 정책 고정 |
| RFC와 인증 버전 | NetSecOPEN이 추가·변경 요구사항을 제시 | `methodology`·문서 hash·인증 profile을 분리하고 같은 이름 파일도 hash 보존 |

이 표는 공식 정오표의 대체물이 아니다. 정오표가 등록되면 상태가 Reported인지 Verified인지 확인하여 별도로 버전화한다. 원문을 임의로 수정한 뒤 RFC 요구사항이라고 주장하지 않는다.

## 구현 우선순위와 완료 기준

1. **계측·판정부터:** 합성 event로 오류율 경계, 시간 가중 gauge, byte 계수, TTFB 시작점을 검증한다.
2. **HTTP 기본:** 1/10회 요청과 장기 연결, 5단계·qualification·탐색을 구현하고 §7.2~§7.5를 완주한다.
3. **HTTPS:** full handshake와 실제 cipher 확인을 추가하고 §7.6~§7.9를 완주한다.
4. **믹스와 보안 평가:** §7.1·Appendix A, 로그·corpus 추적을 구현한다.
5. **추가 protocol·인증 profile:** HTTP/2, QUIC/HTTP/3 및 선택한 NetSecOPEN 버전의 추가 요구사항을 구현한다.

이 순서는 개발 제안이며 인증시험 수행 순서는 인증기관의 적용 규정과 승인된 계획을 따른다. “완주”는 예시 숫자를 출력하는 것이 아니라 원시 자료에서 KPI를 다시 계산하고 각 predicate의 근거를 확인할 수 있는 상태를 뜻한다. [검증 체크리스트](06-report-checklist.md)와 [기계 판독 시험 목록](test-catalog.json)을 함께 사용한다.
