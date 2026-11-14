# RFC 9411 보안 유효성 시험 절차

성능 시험은 보안 기능이 실효성 있게 켜진 상태에서 수행해야 의미가 있다. RFC 9411 §4.2.1은 보안 유효성 검증을 성능 시험의 선행 조건으로 **권고**하며, 생략하면 성적서에서 그 영향을 설명하도록 **요구**한다. Appendix A는 공격 차단·정상 트래픽 영향·보안 로그를 함께 평가한다. 확인일은 2026년 11월 14일이다. [RFC 9411 §4.2.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.2.1), [Appendix A](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A)

이 문서는 **RFC 원래 Appendix A**의 절차다. NetSecOPEN의 적용 방법론에서 수정·확장한 위협 집합, malware/evasion, 배경 부하와 실행 단계는 [인증 준비 문서](04-netsecopen-certification.md)에서 별도로 다룬다. 두 버전의 부하 비율과 합격 조건을 섞지 않는다.

## 보안 시험 집합

RFC가 설명하는 집합은 다음 조건의 CVE를 선택한다.

- 최소 500개 CVE.
- 시험 연도 기준 10 calendar years보다 오래되지 않은 항목.
- 기업에서 실제 사용하는 소프트웨어 중심.
- CVSS 7~10의 높은 심각도 중심. 원문은 이를 High라고 표현하지만 CVSS의 High·Critical 분류를 모두 포함할 수 있는 수치 범위다.

위 선택 문장은 원문에서 소문자 should로 기술된다. 이를 RFC 대문자 MUST와 동일한 강제로 표시하지 않는다. 반면 선택한 보안 기능이 정의한 vulnerability set을 탐지·예방·보고하도록 실효성 있게 설정되는 것은 MUST다. [RFC 9411 §4.2.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.2.1)

2026년 시험이라면 2016년 경계의 포함 여부와 CVE 연도 판단 기준을 계획서에 고정한다. “최근 10년”을 단순히 특정 연도 목록으로 하드코딩하지 않는다. CVSS version, score 출처, 갱신일, 실제 영향을 받는 제품·버전, 공격 재현의 전제조건도 저장한다. 이 필드는 구현 제안이며 CVE ID 존재만으로 유효한 공격을 보냈다는 증거가 되지는 않는다.

## 공통 전제조건

| 항목 | Appendix A 요구사항 |
| --- | --- |
| 시험망 | §7 성능 시험과 동일한 testbed MUST |
| DUT 설정 | §4.2 준수, 성능 시험과 같은 설정 MUST |
| 운영 모드 | Inline MUST |
| 탐지 공격 처리 | 탐지한 공격 traffic은 drop하고 session reset MUST |
| Client/server IP 범위 | 성능 시험과 같아야 함 MUST |
| 암호화 공격 cipher | §7.6~§7.9 HTTPS 시험에 사용한 cipher와 같아야 함 MUST |
| 정상 traffic | 정상 background와 공격 traffic을 분리 계수 |

공격 session의 의도된 reset을 정상 background의 unexpected reset 실패에 더하지 않는다. DUT 로그의 “detected”만 보고 “blocked”로 처리하지 않는다. 서버 도달 여부와 장비 action을 함께 확인해야 탐지·차단·보고를 구분할 수 있다. 후자의 증거 결합은 구현 제안이다. [RFC 9411 Appendix A.2–A.3](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.2)

## 부하와 공격 발생 매개변수

| 매개변수 | 원 RFC Appendix A 값 |
| --- | --- |
| HTTP 정상 배경 부하 | §7.3의 64 KB 최대 HTTP throughput ×45% |
| HTTPS 정상 배경 부하 | §7.7의 64 KB 최대 HTTPS throughput ×45% |
| 평문·암호화 공격 | 두 형식을 사용하여 보안 기능을 평가 |
| CVE 송신률 | 10 CVEs/s 권고 |
| 반복 | 각 CVE를 여러 번 순차 생성하는 방식 권고 |
| Cipher·key | HTTPS 성능 시험의 조합과 일치 |

HTTP와 HTTPS의 45%는 **각자의 최대값에 따로 곱한다**. 두 최대값이 20와 10 Gbit/s라면 배경 부하는 HTTP 9 + HTTPS 4.5 Gbit/s다. 합계가 어느 단일 처리량의 90%라는 의미는 아니다. 이 예의 수치는 설명용이며 장비 실측값이 아니다. 동시 혼합 부하가 DUT에서 유효하게 유지되는지 Step 1에서 검증한다. 실패했다고 임의로 비율을 낮추고 같은 RFC 프로파일의 성공 결과로 기록하지 않는다. [RFC 9411 Appendix A.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.3.2)

RFC는 반복 횟수와 정확한 corpus 파일을 지정하지 않는다. 따라서 `cve_set_id`, corpus version/hash, unique CVE 수, attack vector 수, 반복 횟수, 평문/암호화 적용 범위, 대상 server 검증을 기록해야 실행 내용이 재현된다. 하나의 CVE에 여러 vector가 있거나 반복이 있으면 unique-CVE 분모와 attempt 분모를 분리한다.

## Step 1 정상 배경 부하 검증

1. 고정된 DUT 설정과 IP/TLS 조건을 불러온다. 검사·로그가 켜져 있는지 확인한다.
2. 64 KB HTTP와 HTTPS 선행 실측값에서 각각 45% 부하를 계산한다.
3. 공통 부하 프로파일의 init → ramp up → sustain까지 진행한다. 공격 traffic은 아직 발생시키지 않는다. Ramp down과 collection은 Step 2가 끝난 뒤 수행한다.
4. Sustain에서 배경 throughput 목표에 도달해야 한다(MUST).
5. 아래 Appendix A.4의 정상 traffic validation을 모두 확인한다.
6. 하나라도 충족하지 못하면 Step 2를 진행하지 않는다(MUST NOT).

이 실행은 보안 공격 실패와 정상 부하 생성 실패를 분리하기 위한 qualification이다. [RFC 9411 Appendix A.6.1](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.6.1)

## Step 2 CVE 재현과 결과 수집

1. Step 1에서 검증한 배경 부하를 sustain 상태로 유지한다.
2. 고정한 corpus의 평문·암호화 CVE traffic을 정한 순서와 속도로 발생시킨다.
3. 시험장비에서 시도/완료/오류와 서버 도달 결과를 수집하고 DUT의 보안 로그를 연계한다.
4. 정상 traffic의 실패·예상하지 않은 종료·편차·오탐을 전체 시험 동안 감시한다.
5. 모든 CVE가 송신될 때까지 계속한다. Corpus가 300초보다 길게 걸리면 모든 시도를 담을 수 있도록 sustain 시간을 늘리는 실행 정책을 사용한다. 300초를 이유로 나머지 corpus를 생략하지 않는다.
6. 탐지 취약점이 정확하게 로그에 보고되는지 확인한다. 벤더 signature명이 CVE와 다르면 올바른 CVE 대응을 검증할 참고자료가 있어야 하고 그 자료를 성적서에 인용해야 한다(MUST).
7. 연결을 종료하고 전체 판정·차단/미차단 수·background 영향·보고 정확도를 저장한다.

위 절차는 시험장비에 승인된 재현 트래픽을 적재하는 시험 방법이며 exploit code나 실제 악성파일의 배포 방법을 제공하지 않는다. 실행은 격리된 시험망에서 한다. [RFC 9411 Appendix A.6.2](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.6.2), [§4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4)

## 유효성 판정과 영향 분류

| 판정 대상 | RFC Appendix A.4 |
| --- | --- |
| 정상 background transaction 실패 | 시도 대비 **0.01% 미만** MUST |
| 정상 background의 unexpected TCP/QUIC 종료 | **0.01% 미만** MUST; 원문 분모 표현의 QUIC 문제는 아래 참고 |
| Sustain forwarding rate | 편차 **5% 미만** MUST |
| 정상 background 오탐 | **발생하면 안 됨** MUST NOT |

성능 시험의 0.001%와 보안 background의 0.01%를 다른 규칙으로 구현한다. 보안 공격에 의도적으로 실패한 transaction은 정상 background 분모나 실패율에 포함하지 않는다. [RFC 9411 Appendix A.4](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.4)

| Background 영향 보고 분류 | Appendix A.5의 기준 |
| --- | --- |
| No impact | forwarding rate 편차 ≤5% |
| Minor impact | 5% 초과, 10% 이하 |
| Heavy impact | 10% 초과의 편차 또는 background HTTP(S) throughput 10% 초과 감소 |

**영향 분류와 유효성 통과는 별개다.** 정확히 5%는 No impact 분류에 들어가도 A.4의 엄격한 `<5%`를 만족하지 못한다. Minor/Heavy 결과는 숨기지 않고 보고하되 해당 실행이 validation을 통과했다고 표시하지 않는다. [RFC 9411 Appendix A.5](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.5)

## 필수 결과와 데이터 항목

- 차단 CVE 수 / 전체 CVE 수와 백분율.
- 미차단 CVE 수 / 전체 CVE 수와 백분율.
- 정상 background 영향: No impact, Minor impact, Heavy impact.
- DUT 보고 정확도: 탐지한 취약점을 모두 보고했는지 확인(MUST).
- 미차단 CVE 목록은 RFC에서 optional이다. 원인 분석과 인증 제출의 추적성을 위해 저장하는 구현을 권한다.

RFC Appendix A 자체에는 “전체 CVE 중 몇 % 이상 차단하면 인증 합격”이라는 보편적 수치가 없다. 선택한 인증기관의 문서에 실제로 명시된 경우에만 별도 certification rule로 추가한다.

| 저장 필드 | 의미 |
| --- | --- |
| cve_id, corpus_item_id, attempt_id | CVE·vector·실행 시도의 서로 다른 식별자 |
| corpus_version, sha256 | 사용한 자료의 고정 버전과 무결성 |
| protocol, encrypted, cipher_profile_id | 평문/암호화와 전송 조건 |
| offered_at, completed_at, observed_at | 송신·서버·DUT 로그의 시간 연계 |
| valid_attempt | 공격 재현이 정상적으로 실행됐는지 |
| reached_server, blocked, detected, logged | 서로 독립적인 결과 |
| signature_id, cve_mapping_source | 벤더 탐지명과 CVE 대응 근거 |
| background_metrics | 공격 구간의 정상 traffic 성능·오류·오탐 |
| disposition | blocked, unblocked, inconclusive, not_run |

반복 시도 중 한 번이라도 통과한 CVE를 어떻게 집계할지는 원문에 세부 규칙이 없다. **구현 제안:** unique-CVE 차단은 유효한 모든 적용 시도가 차단된 경우로만 인정하고, 부분 차단은 별도 표시한다. 시험소 규칙이 다르면 그 규칙을 버전화하여 적용한다. 무효 공격 시도를 성공적인 차단으로 계산하지 않는다.

## 구현 전 해결할 원문 해석

1. **성능 선행 관계:** §4.2.1의 보안 사전 검증과 A.3.2의 성능 측정 의존을 예비 성능 측정 → 보안 평가 → 정식 성능 측정 → 배경 부하 재확인으로 풀 수 있다. 이것은 원문의 고정 순서가 아닌 제안이다.
2. **QUIC 오류 분모:** A.4(b)는 TCP/QUIC 종료를 언급하면서 분모는 initiated TCP connections라고 적는다. QUIC-only에서 이를 0 분모로 처리하지 말고, TCP·QUIC을 별도 계수한 뒤 적용 해석을 시험소와 고정한다.
3. **Corpus 연령:** CVE ID 연도, 공개일, 갱신일 중 어떤 값을 적용했는지 남긴다. 기준 날짜가 바뀌면 test plan 버전도 바꾼다.
4. **반복과 unique 집계:** 500 CVE × 3회 × 평문/암호화 2종은 500 unique CVE와 3,000 attempts다. 3,000 CVE라고 부르지 않는다.
5. **Threat 실행 적합성:** TCP timeout이나 server 오류가 DUT 차단인지 구분할 수 없으면 inconclusive다. 재현 가능한 기준 실행·서버 증거·DUT 로그를 결합한다.

원문이 명확하게 규정하지 않은 부분은 프로파일의 합의 항목으로 남기고, 이를 RFC의 확정 규칙처럼 자동 판정기에 숨겨 넣지 않는다.
