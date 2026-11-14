# RFC 9411 테스터 구현과 인증 준비 안내

자료 확인일은 **2026년 11월 14일**이다. 대상은 NGFW와 NGIPS의 성능을 시험하는 테스터를 만드는 개발자와 시험 담당자다. RFC 9411의 9개 성능 시험, 공통 시험 환경, 보안 유효성 평가, 결과 판정, NetSecOPEN 인증 준비를 다룬다. 각 절의 수치와 절차는 연결된 원문을 기준으로 확인할 수 있다.

RFC 9411은 2023년 3월 발행된 **Informational RFC**이며 RFC 3511을 대체한다. IETF Standards Track 표준이나 제품 인증서 발급 규정은 아니다. 따라서 “RFC 9411 방법론으로 측정했다”는 주장과 “NetSecOPEN 인증을 취득했다”는 주장은 구분해야 한다. 처리량의 보편적 합격값, 모든 장비에 공통인 최소 CPS, 보안 공격 차단율 100% 같은 기준을 RFC에 없는 의무사항으로 추가해서는 안 된다. [RFC 9411 상태와 범위](https://www.rfc-editor.org/rfc/rfc9411.html#section-3)

## 문서 구성

| 문서 | 구현에 필요한 내용 |
| --- | --- |
| [공통 시험 환경과 프로토콜 설정](01-common-testbed.md) | 토폴로지, DUT 보안 기능, ACL, TCP·QUIC·HTTP·TLS 설정, 부하 단계, 사전 검증 |
| [9개 성능 시험의 상세 절차](02-performance-tests.md) | 각 시험의 목적·입력값·반복 조건·순서·판정 기준·필수 결과 |
| [보안 유효성 시험](03-security-effectiveness.md) | CVE 집합, 평문·암호화 공격 시험, 정상 배경 부하, 오탐·차단·로그 검증 |
| [NetSecOPEN 인증 준비](04-netsecopen-certification.md) | 공개 인증 문서, RFC 추가 요구사항, 시험소·시험도구 관련 절차, 제출 자료 |
| [테스터 구현 명세](05-tester-implementation.md) | 실행 상태, 측정식, 결과 상태, 부하 탐색, 데이터 구조, 원문 해석 쟁점 |
| [시험 보고서와 실행 체크리스트](06-report-checklist.md) | 시험 전·중·후 확인 사항, 보고서 양식, 구현 수용검사 |
| [기계 판독 시험 목록 설명](08-test-catalog.md)과 [JSON 파일](test-catalog.json) | 9개 시험의 객체 크기·연결 모드·판정 규칙·선행 시험·근거 절 |
| [구현 참고 원문 목록](07-source-register.md) | 공식 원문과 관련 프로토콜 문서, 버전·확인일·용도 |

RFC 요구사항과 별도로 선택해야 하는 구현 정책은 **구현 제안** 또는 **시험 계획 합의 항목**이라고 표시한다. `MUST`와 `MUST NOT`은 필수, `SHOULD`와 `RECOMMENDED`는 권고, `MAY`와 `OPTIONAL`은 선택이다. 원문 소문자 should와 예시는 대문자 MUST로 격상하지 않는다. [RFC 9411 §2](https://www.rfc-editor.org/rfc/rfc9411.html#section-2)

## 시험 범위와 성공 조건

테스터의 성공 조건은 단순히 트래픽을 송신하는 것이 아니다. 아래 조건을 충족해야 결과를 재현하고 검토할 수 있다.

1. §4 공통 설정을 검증하고 §5 기준 시험으로 발생기·서버·보조망의 성능 여유를 확인한다.
2. §7.1부터 §7.9까지 모든 시험 유형을 지원하고 선택한 IP·HTTP·TLS·객체 크기 조합의 실행 여부를 기록한다.
3. §6의 KPI를 시험장비에서 계측하고, sustain 전체 구간의 원시 자료와 시험별 판정 근거를 보존한다.
4. Appendix A로 보안 기능이 실제로 동작하는지 검증하거나, 생략한 경우 그 영향을 보고한다.
5. 최대값을 찾지 못했거나 발생기가 먼저 포화되면 그 사실을 결과 상태로 표현한다.
6. 외부 인증을 목표로 하면 해당 인증기관의 적용 문서 버전·시험도구·시험소·추가 기준까지 충족한다.

초기 구현 범위를 HTTP/1.1과 TCP로 줄이는 것은 가능하다. 이 경우 HTTP/2, HTTP/3, QUIC, 미지원 cipher, 미실행 객체 크기는 `NOT_RUN` 또는 `UNSUPPORTED`로 표시한다. 이를 전 범위 구현 또는 인증 완료로 표현하지 않는다. §7은 HTTP/1.1·HTTP/2 중심이며 §7.6~§7.9의 방법을 QUIC·HTTP/3에도 적용할 수 있도록 기술한다. [RFC 9411 §7](https://www.rfc-editor.org/rfc/rfc9411.html#section-7)

## 시험 순서와 의존 관계

```mermaid
flowchart TD
  A[시험 계획과 설정 고정] --> B[시험장비 기준 시험]
  B --> C[보안 기능 사전 확인과 부하 특성 예비 측정]
  C --> D[보안 유효성 평가]
  D --> E[HTTP CPS 7.2와 처리량 7.3]
  D --> F[HTTPS CPS 7.6과 처리량 7.7]
  D --> G[응용 혼합 처리량 7.1]
  E --> H[HTTP 지연 7.4와 동시 연결 7.5]
  F --> I[HTTPS 지연 7.8과 동시 연결 7.9]
  H --> J[최종 성능값으로 보안 부하 재확인]
  I --> J
  G --> J
  J --> K[보고서와 인증 제출 자료]
```

이 순서는 **구현 제안**이다. 보안 유효성 확인은 성능 시험의 권고 선행 조건인데 Appendix A 배경 부하는 §7.3과 §7.7의 실측 최대 처리량에 의존한다. 따라서 동일 설정으로 예비 측정해 초기 배경 부하를 정하고, 최종 성능 측정 후 배경 부하를 재확인하는 방법을 제안한다. 예비 결과를 최종 인증 결과와 혼동하지 않는다. [RFC 9411 §4.2.1](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.2.1), [Appendix A.3.2](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.3.2)

## 시험 항목 전체 목록

| 내부 ID | RFC 절 | 측정 대상 | 대표 반복 축 |
| --- | --- | --- | --- |
| PERF-01 | 7.1 | 응용 혼합 검사 처리량 | 업무 트래픽 믹스·IP 비율·암호화 비율 |
| PERF-02 | 7.2 | HTTP TCP 연결 생성률 | 1·2·4·16·64 KB |
| PERF-03 | 7.3 | HTTP 검사 처리량 | 1·16·64·256 KB·혼합 객체 |
| PERF-04 | 7.4 | HTTP TTFB와 TTLB | 1·16·64 KB × 연결당 1회·10회 |
| PERF-05 | 7.5 | HTTP 동시 TCP 연결 용량 | 1 KB × 연결당 10회·think time |
| PERF-06 | 7.6 | HTTPS TCP 또는 QUIC 연결 생성률 | 1·2·4·16·64 KB × TLS 조건 |
| PERF-07 | 7.7 | HTTPS 검사 처리량 | 1·16·64·256 KB·혼합 객체 × TLS 조건 |
| PERF-08 | 7.8 | HTTPS TTFB와 TTLB | 1·16·64 KB × 연결당 1회·10회 × TLS 조건 |
| PERF-09 | 7.9 | HTTPS 동시 TCP 또는 QUIC 연결 용량 | 1 KB × 연결당 10회 × TLS 조건 |
| SEC-A | Appendix A | 보안 유효성과 정상 트래픽 영향 | CVE 집합·평문/암호화·IP 비율 |
| PRE-REF | 5 | 시험 환경 자체의 성능과 안정성 | 최소 객체 크기 HTTP 또는 HTTPS |

여기서 내부 ID는 테스터 추적용 식별자다. RFC가 정의한 시험 번호는 “RFC 절” 열에 있다. 객체 크기의 `KB`는 원문 표기를 보존했으며 정확한 바이트 환산은 시험 계획에서 고정한다.

## 주의해서 구현할 경계 조건

- 성능 시험의 실패 비율은 **0.001% 미만**이다. 100,000건 중 1건 실패는 경계값과 같으므로 유효하지 않다. Appendix A의 정상 배경 트래픽은 **0.01% 미만**으로 기준이 다르다.
- 300초 sustain은 **최소 권고 시간**, 원시 통계 수집 간격 **2초 미만은 MUST**다. 구현 기본값을 각각 300초와 1초로 선택해도 두 규범 수준은 구분한다.
- RFC의 TTFB·TTLB 시작점은 HTTP GET 송신 시각이 아니라 **TCP SYN 또는 QUIC 초기 ClientHello 송신 시작**이다.
- 새 암호화 연결은 full TLS handshake가 기본이다. TLS 세션 재개와 0-RTT를 켠 결과는 기본 결과와 분리한다.
- CPS 시험에서 처리량 한계가 먼저 나타난 결과를 최대 CPS로 보고하지 않는다.
- 모든 시험에 동일한 판정 조건을 일괄 적용하지 않는다. §7.1, §7.3, §7.7 및 초기 qualification 단계에는 차이가 있다.
- QUIC 종료, 반복 연결의 지연 기준, 동시 연결의 think time 등 원문 해석이 필요한 부분은 [구현 명세](05-tester-implementation.md)의 쟁점 목록과 함께 시험소에 제시한다.

근거: [RFC 9411 §4.3.4](https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4), [§6.3](https://www.rfc-editor.org/rfc/rfc9411.html#section-6.3), [§7.2.4.2](https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2.4.2), [Appendix A.4](https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A.4).

## 적용 범위 밖의 사항

RFC 9411은 ML·행동 분석에 의존하는 보안 기능의 성능 방법론을 대상으로 하지 않으며 해당 기능이 있으면 비활성화하도록 설명한다. 이 상태에서 얻은 결과를 해당 AI 기능을 포함한 성능으로 표현할 수 없다. RFC 3511의 IP fragmentation 성능 항목을 RFC 9411의 필수 시험으로 자동 승계하지 않는다. [RFC 9411 §1](https://www.rfc-editor.org/rfc/rfc9411.html#section-1), [§3](https://www.rfc-editor.org/rfc/rfc9411.html#section-3)

실제 성능값과 인증 판정은 시험 실행 후 채운다. 이 문서 묶음은 구현·시험 계획의 근거 자료이며 어떤 DUT의 시험 성적서나 인증서를 대신하지 않는다.
