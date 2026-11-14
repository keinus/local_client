# RFC 9411 테스터를 위한 NetSecOPEN 인증 및 확장 프로파일

검토 기준일: **2026-11-14 (Asia/Seoul)**. 이 문서는 공개된 원문을 확인한 한국어 구현·시험 준비 자료이며, NetSecOPEN이 발급한 인증서나 공식 번역문은 아니다. RFC 자체의 공통 설정·성능 시험·Appendix A는 이 문서 묶음의 해당 장을 따르고, 여기서는 **NetSecOPEN 인증에 추가되는 절차와 버전별 입력 세트**를 다룬다.

## 1. RFC 구현과 인증의 구분

RFC 9411은 2023년 3월 발행된 IETF **Informational** 문서이며 Internet Standards Track 규격이 아니다. RFC Editor가 표시하는 관계는 RFC 3511을 대체한다는 것이다. RFC 9411 시험을 구현하거나 자체 시험을 통과했다고 해서 IETF 또는 NetSecOPEN 인증을 취득한 것은 아니다. 공식 정오표 검색은 검토일에 **일치하는 정오표 없음**을 반환했다. 이는 앞으로의 정오표 부재를 보장하지 않는다. [RFC 상태](https://www.rfc-editor.org/info/rfc9411/), [RFC 9411 정오표 검색](https://errata.rfc-editor.org/search/?rfc_number=9411)

정식 인증은 **적용 CRD + Methodology + Set Definitions + 공인 시험소 + Certification Body 심사**의 조합이다. 자체 시험이나 Test Lab Set에 없는 시험소의 결과는 공식 인증에 사용할 수 없지만, 인증 결과와 비교하는 용도로 사용할 수 있다. [CRD 1.1 §3.3, PDF 2쪽](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf#page=2)

### 공개 문서의 버전과 날짜

| 문서 | 확인된 버전·날짜 | 적용 범위 |
|---|---|---|
| RFC 9411 | 2023-03 | 원래의 성능 벤치마킹 방법론 |
| CRD 1.0 | 웹 게시일 2023-03-15, PDF Effective Date 2023-03 | Methodology 1.0와 App Mix/CVE/Test Lab 세트 |
| CRD 1.1 | 웹 게시일 2023-11-03, PDF Effective Date 2023-11 | Methodology 1.1와 App Mix/Cipher/CVE/Malware/Evasions/Test Lab 세트 |
| Methodology 1.0 | 2023-03-15 | 공식 소개상 RFC 9411과 동일 |
| Methodology 1.1 | 2023-11-03 발행, 웹 표시 2024-05-15 갱신 | RFC 기반 NetSecOPEN 확장 |
| Set Definitions 1.1 | 2023-11-03 발행, 2024-05-15 갱신 | 버전별 입력·시험기관 식별 |

날짜는 출처의 표시를 구분해서 기록했다. 개별 세트 PDF에 적힌 내부 날짜는 위 묶음 문서 날짜와 다를 수 있다. [CRD 목록](https://www.netsecopen.org/cert-req-doc/), [CRD 1.0 원문](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.0.pdf), [Methodology 목록](https://www.netsecopen.org/methodology/), [Set Definitions](https://www.netsecopen.org/set-definitions/)

현재 CRD PDF는 실제 공개되어 있다. 검색엔진에 남아 있는 과거의 “doesn't exist yet” 문구 또는 오래된 `/_files/ugd/` 링크의 404를 근거로 **현재 CRD가 비공개라고 판단하지 않는다**. 새 `/specifications/` 경로의 파일을 확인한다.

Methodology 1.1 표지에는 `Best Current Practice`, `Obsoletes: 9411`이라는 자체 표기가 있지만, 같은 문서의 `Nopen.Status of This Memo`는 NetSecOPEN 문서이며 Standards Track이 아니라고 설명한다. 이 표기를 **IETF BCP 번호 부여 또는 IETF의 RFC 9411 폐기**로 해석해서는 안 된다. RFC의 공식 지위는 RFC Editor의 기록으로 확인한다. [Methodology 1.1 표지·PDF 4쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=4)

## 2. 인증 자격과 제출 절차

### 시험소와 자체 제작 도구

공개 Test Lab Set 1.1에는 다음 두 기관이 있고, 두 기관 모두 CRD 1.0과 1.1 지원으로 표시되어 있다. PDF 내부 날짜는 **2023-10-08**이다. 이것은 NetSecOPEN 프로그램상 인정 범위를 나타내며, 별도의 ISO/IEC 17025 인정 범위를 뜻한다고 추정하지 않는다. [공인 시험소 소개](https://www.netsecopen.org/test-labs/), [Test Lab Set 1.1, PDF 1쪽](https://www.netsecopen.org/specifications/sets/netsecopen-test-labs-1.1.pdf)

| 기관 | 소재·공식 서비스 | 확인되는 역할 |
|---|---|---|
| EANTC | 독일 베를린, [NetSecOPEN 시험 서비스](https://eantc.de/netsecopen/) | 제3자 인증 시험, 벤치마크·보안 효과성 시험 |
| UNH-IOL | 미국 뉴햄프셔주 더럼, [Firewall Testing Services](https://www.iol.unh.edu/testing/ip/firewall) | NetSecOPEN 인증 시험 프로그램 |

공식 인증 보고서는 승인된 시험 도구와 공인 시험소의 사용을 설명한다. 실제 사례에는 Spirent/VIAVI CyberFlood, Keysight BreakingPoint 등의 **제품·버전 조합**이 기록되어 있다. 현재 [파트너 목록](https://www.netsecopen.org/partners/)은 Keysight와 VIAVI를 시험 솔루션 파트너로 표시하지만, 파트너 회사라는 사실만으로 그 회사의 모든 제품·버전이 승인되었다고 볼 수 없다. [2026 Cisco 6160 인증보고서 1쪽](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-6160-2026-07-15-certification.pdf#page=1)

자체 제작 테스터에 대해서는 공개 자료만으로 승인 여부를 판정할 수 없다. 이번 조사에서 **도구 승인 신청서, 전체 승인 도구·버전 목록, 교정 허용오차, 적합성 시험 벡터, 도구 승인 갱신 조건**을 확인하지 못했다. 구현 목표는 우선 RFC 프로파일의 재현성과 증거 수집으로 잡고, 정식 인증에 사용하려면 시험소·인증기관과 해당 도구·버전의 수용 여부를 합의한다. 도구의 자체 검증 통과를 “NetSecOPEN approved”로 출력하지 않는다.

### 인증 절차

CRD 1.1 §5의 순서를 작업 산출물 중심으로 정리하면 다음과 같다. [CRD 1.1 §5, PDF 2~3쪽](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf#page=2)

1. **시험소 계약**: 인정 목록에 있는 시험소를 선정한다.
2. **시험 수행**: 정해진 Methodology와 입력 세트에 따라 시험소가 실행한다.
3. **보고서 작성**: 필수 KPI와 구성 요약을 포함한 표준화 보고서를 시험소가 작성한다.
4. **자료 제출**: 벤더가 시험 보고서, 모든 설정 파일, 시험에 사용한 문서를 제출한다.
5. **심사**: NetSecOPEN Certification Body가 요구사항 준수를 검토한다.
6. **발급·공개**: 필수 필드와 합격조건 확인 후 인증서를 발급하고 제품을 공개 등록한다.

CRD §4는 해당 방법론의 `MUST`/`MUST NOT` 절·시험 매개변수를 **100% 완료**하고 그 실행·검증 임계치를 통과하도록 한다. `MAY`/`OPTIONAL`은 필수 인증 범위가 아니며, optional/recommended 시험의 포함·생략 자체는 필수조건을 만족한 핵심 인증의 합격 여부를 바꾸지 않는다고 설명한다. 다만 비교 가능성은 낮아질 수 있다. **모든 권고를 임의로 MUST로 격상하지 말고, 선택 범위를 시험 계획에 명시한다.** [CRD 1.1 §4, PDF 2쪽](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf#page=2)

인증은 제품·버전별이다. 실제 인증서에 하드웨어 모델, OS/펌웨어, 시그니처 DB 및 관리기 버전이 구분되므로, 테스터도 이 식별자를 결과와 함께 보관해야 한다. 현행 웹페이지는 시험 요구사항·구성·장치 설정을 요청하면 받을 수 있다고 안내한다. 공개 보고서는 설정 자료를 무상 제공한다고 설명한다. [인증 레지스트리](https://www.netsecopen.org/certifications/), [FortiGate 601F 인증보고서 1쪽](https://files.netsecopen.org/reports/certification/fortinet-fortigate-601f-ngfw-2024-02-01-certification.pdf#page=1)

## 3. Methodology 1.1의 RFC 대비 변경

변경 절은 `Nopen.`/`NOPEN.` 접두사로 표시된다. 다음 항목을 RFC 기본 프로파일에 섞지 않고 **NetSecOPEN 1.1 프로파일**로 식별한다. [Methodology 1.1, PDF 4·13·14·49~52쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf)

| 항목 | 확장 내용 |
|---|---|
| CVE | Full/Public/Private 세트 구분; 인증 시 지정 세트 사용 |
| App Mix | `Nopen.7.1.1`은 인증을 받으려는 벤더가 App Mix Set 1.1을 사용할 것을 MUST로 명시 |
| Cipher | `Nopen.4.3.1.4`는 인증을 받으려는 벤더가 Cipher Set 1.1을 사용할 것을 MUST로 명시 |
| Malware | `Nopen.4.2.2`는 **Optional**; 표본 기준은 최소 500개·최근 10개 역년·업무용 소프트웨어 중심 |
| Evasion | `Nopen.4.2.3`는 **Optional**; 우회 기법에 적합한 프로토콜의 CVE 사용 |
| 선택 시험의 세트 | malware/evasion 절도 인증용 공식 세트 사용을 `MUST`로 명시하므로, 시험 선택 여부와 선택한 시험의 입력 요구를 구분 |
| 부하 중 재검증 | 먼저 차단된 위협 중 **최소 25개**를 선택 |

### 확장 보안 시험 순서와 판정

| 단계 | 작업·중단조건 |
|---|---|
| 1. Threat Emulation | 정상 배경부하를 추가하기 전 위협별 차단·비차단·로그 기록; 알려진 차단 부분집합 구성 |
| 2. Background Traffic | 지정 배경부하만 검증; 목표와 A.4 미달이면 3단계 진행 금지 |
| 3. Threat Verification | sustain 중 선택 위협을 재전송하고 KPI·로그 검증 |

위협 송신은 **10 threats/s**, 각 위협의 순차 반복을 권고한다. 암호화 위협의 cipher·key 조건은 HTTPS 성능시험에 대응시켜 고정한다. 위협 유형별 차단/비차단 **개수와 비율**, 배경부하 영향, 탐지 보고 정확도를 남긴다. 차단되지 않은 위협의 목록은 선택 KPI다. [Methodology 1.1 Appendix A, PDF 49~52쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=49)

Nopen.A.3.1은 성능시험과 같은 DUT 설정, Inline 모드, 탐지된 **모든 threat의 drop 및 session reset**을 MUST로 요구한다. 정상 배경부하의 주소 범위도 성능시험과 같아야 한다. Nopen.A.5는 탐지한 위협을 모두 보고할 것을 MUST로 요구한다. 영향 분류는 No impact ≤5%, Minor >5% 및 ≤10%, Heavy >10% 또는 background throughput의 10% 초과 감소이며, A.4의 유효성 `<5%` 판정과 독립적이다. [Methodology 1.1 PDF 49~51쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=49)

Step 1의 배경부하 추가 전 기준시험이라는 해석은 A.1의 선후관계와 실제 시험보고서에 근거한다. A.6.1 자체에는 `without background`라는 문장이 없고 A.4 전체 적용 문구도 있으므로, background가 없는 단계의 0 분모 항목은 자동 PASS로 처리하지 않고 적용 범위를 시험소와 고정한다. A.6 도입부의 “two major steps”는 남아 있지만 하위 절은 실제로 세 단계다. [Methodology 1.1 PDF 49·51~52쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=51), [EANTC 601F 보안 시험](https://files.netsecopen.org/reports/lab/fortinet-fortigate-601f-ngfw-2024-02-01-lab.pdf#page=20)

Step 1은 전체 계획 위협을, Step 3은 선택한 차단 위협 부분집합을 모두 송신할 때까지 수행하고 지정 KPI를 계측·기록한다(MUST). 로그의 명칭이 위협 식별자와 다르면 올바른 탐지임을 검증할 대응 자료가 있어야 하고 보고서에 인용해야 한다(MUST). Step 2의 정상 부하 검증 후 같은 sustain에서 Step 3을 수행한 뒤 ramp down과 collection을 마친다. [Methodology 1.1 Nopen.A.6.1~A.6.3, PDF 51~52쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=51)

| A.4 유효성 검사 | 경계 |
|---|---|
| 배경 트랜잭션 실패 | `< 0.01%` |
| 배경 연결의 예상치 못한 종료 | `< 0.01%` |
| sustain 전달률 편차 | `< 5%` |
| 정상 배경 트래픽 false positive | 없어야 함 |

원문은 QUIC 오류도 언급하면서 분모에 TCP 연결을 적고 있다. 혼합 프로토콜 구현 시 분모를 조용히 보정하지 말고 시험소와 해석을 기록한다. [Methodology 1.1 A.4, PDF 50쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=50)

### Certification Body 결정으로 추가된 조건

| 결정 | 게시 날짜 | 적용 내용 |
|---|---|---|
| NETSECOPEN-CERT-001 | 2023-04-02 | RFC 배경부하 외에 앱믹스 최대 처리량의 95%, 또는 HTTP 64 KB/HTTPS 64 KB 최대 처리량의 95% 허용 |
| NETSECOPEN-CERT-002 | 2023-04-02 | Full/Public/Private CVE 세트 체계 |
| NETSECOPEN-CERT-003 | 2023-04-02 | CVE 외 malware·evasion 위협 유형 추가 |
| NETSECOPEN-CERT-004 | 2023-04-02 | Cipher 목록을 갱신 가능한 세트 정의로 분리 |
| NETSECOPEN-CERT-005 | 2024-05-02 | 암호화된 CVE-2016-3368 표본을 향후 보고에서 제외; Public 표본 1,380개로 감소 |

001의 배경부하 선택지는 **각각의 대안**이다. `45% × HTTP 최대값 + 45% × HTTPS 최대값`, `95% × 앱믹스 최대값`, `95% × HTTP 또는 HTTPS 최대값`을 하나의 동일한 수치로 취급하지 않는다. 각 최대값은 지정 시험·객체크기의 측정값을 참조한다. [공식 결정 목록](https://www.netsecopen.org/cert-body-decisions/)

결정 페이지는 001~004에 2023-04-02를, Methodology 변경 이력은 2023-04-03을 표시한다. CERT-005의 결정일은 2024-05-02, Set Definitions 갱신일은 2024-05-15다. 날짜 역할을 분리하여 보관하고, 모두 같은 날짜로 정규화하지 않는다. [Methodology 변경 이력](https://www.netsecopen.org/methodology/), [세트 갱신 이력](https://www.netsecopen.org/set-definitions/)

## 4. 공식 입력 세트와 재현 시 주의점

### 4.1 Application Mix 1.1

인증용 §7.1 시험에는 **공식 App Mix Set 1.1을 사용해야 한다(MUST)**. RFC 기본 프로파일의 업무별 자유 선택과 구분한다. 실행할 공식 믹스의 조합과 정확한 파일은 시험 계획에 고정한다. [Methodology 1.1 Nopen.7.1.1, PDF 25쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=25)

현재 [Application Mixes 페이지](https://www.netsecopen.org/appmix/)는 1.1을 현행으로 표시한다. **현행 링크와 같은 페이지의 보관용 1.1 링크 내용이 다르다.** 아래는 PDF 각 1쪽의 비율이며, 양쪽 PDF 내부 날짜는 모두 2022-09-25다. 이 날짜만으로 파일을 식별할 수 없다. 출처: [current 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-app-mix-current-1.1.pdf), [보관 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-app-mix-1.1.pdf).

| 애플리케이션 | Healthcare 양쪽 공통 | Education current 1.1 | Education 보관 1.1 |
|---|---:|---:|---:|
| Facebook Base / Facebook | 10% | 4% | 4% |
| Facebook Video | 6% | 8% | 8% |
| HTTP 1.1 | 5% | 16% | 16% |
| HTTPS 1.1 | 28% | 33% | 35% |
| Instagram | 0% | 6% | 5% |
| iTunes | 2% | 0% | 0% |
| MSSQL | 3% | 3% | 3% |
| MySQL | 0% | 12% | 12% |
| Netflix | 2% | 6% | 5% |
| RTSP | 0% | 5% | 3% |
| SMBv2 | 36% | 3% | 3% |
| SSH | 0% | 1% | 1% |
| YouTube QUIC | 8% | 3% | 5% |
| 전체 | 100% | 100% | 100% |
| 문서상 비암호화/암호화 합계 | 44% / 56% | 40% / 60% | 38% / 62% |

**구현 판단:** 지정 파일 URL·SHA-256과 비율 산정 기준을 결과에 저장한다. 표의 퍼센트만으로 세션 수·바이트 수·트랜잭션 수 기준 중 하나를 추정해서 구현하지 않는다. 애플리케이션별 대화 흐름, 페이로드, 전송 방향, 반복 횟수, 인증 방식, 도구의 비율 해석은 실행 가능한 시험 프로파일과 함께 시험소에서 확인해야 한다.

### 4.2 CVE Full/Public/Private

공식 선택 지침은 최소 500 CVE, 최근 10개 역년, 업무용 현행 소프트웨어, CVSS 7~10이다. Full과 Public 목록은 공개되어 있고, Private의 실제 선택은 시험 도구 벤더와 공인 시험소만 안다. **Private = Full − Public 전체**가 아니라 그 나머지에서 선택되는 부분집합일 수 있다. 공개·비공개 집합의 결과 차이를 통해 시험에 맞춘 편향을 검토하려는 구조다. CVE 세트 1.1 페이지는 발행일을 2024-02-02로 표시한다. [Vulnerability Sets](https://www.netsecopen.org/cve-test-sets/)

Nopen.4.2.1은 Public을 Full의 약 90%로 구성하는 지침을 소문자 should로 기술한다. 인증에는 지정된 CVE 세트를 사용해야 한다(MUST). 약 90%를 실행 시 항상 정확히 90%로 재선정하라는 규칙이나 고정 개수로 바꾸지 않는다. [Methodology 1.1 PDF 13쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=13)

공개 PDF는 [Full 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-cve-full-1.1.pdf), [Public 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-cve-public-1.1.pdf)이다. 목록에 CVE-2016-3368 제외 주석이 있고, 그 주석 날짜는 2024-05-14다. 첫 페이지 `Set Size`의 `1048575` 표시는 실제 시험 표본 수로 사용할 수 없다. 제외 지침과 실사용 실행 목록을 검증하여 분모를 정해야 한다. 목록에는 2010년 CVE도 남아 있으므로 **버전 고정 목록**과 **현시점 최근 10년 지침**이 항상 일치한다고 가정하지 않는다.

CVE 식별자 목록은 exploit 재현 패킷·서버 상태·탐지 판정 절차의 완전한 명세가 아니다. 하나의 CVE가 여러 시험 시나리오로 실행될 수도 있으므로 `unique CVEs`, `scenarios`, `iterations`, `attempts`를 분리한다. 공개 목록으로 Private 결과를 재구성하거나 인증 결과와 완전 동등한 재시험이라고 주장하지 않는다.

### 4.3 Malware 1.1

공식 페이지는 첫 세트 1.1을 2024-02-02 발행, 3,000개 초과 표본으로 설명한다. 공개 PDF는 이름과 SHA-256을 제공하지만 일부 해시가 `na`이고 합계 셀도 잘려 있다. 그러므로 이 PDF만으로 모든 실행 페이로드를 확보하거나 파일 동일성을 검증할 수는 없다. 원본 표본·시나리오와 유효 표본 수는 승인된 콘텐츠 패키지에서 확정한다. [Malware 소개](https://www.netsecopen.org/malware/), [Malware 1.1 PDF, 1쪽](https://www.netsecopen.org/specifications/sets/netsecopen-malware-1.1.pdf)

UNH-IOL의 공개 시험 사례는 감염 전 전달되는 악성코드 페이로드를 시험하고, 감염 후 C&C 공격을 포함하지 않았다고 설명한다. 같은 사례는 3,809개 malware 시나리오를 사용한다. 이 수를 모든 연도·향후 세트의 고정 크기로 사용하지 않는다. [PA-450 시험보고서 Appendix 2, PDF 27쪽](https://files.netsecopen.org/reports/lab/palo-alto-networks-pa-450-ngfw-2024-02-16-lab.pdf#page=27)

### 4.4 Evasion 1.1

공개 세트는 19개 프로파일을 아래와 같이 묶을 수 있다. 취약점 자체가 차단되는지 먼저 확인한 뒤, 우회 변형을 적용했을 때도 차단되는지를 비교하도록 구현한다. 표는 실행 패킷을 만드는 완전한 알고리즘이 아니며 도구 프로파일명 끝부분이 잘린 항목도 있으므로, 정확한 식별자와 파라미터는 원본 프로파일로 대조한다. [Evasion 세트 1.1, PDF 1쪽](https://www.netsecopen.org/specifications/sets/netsecopen-evasions-1.1.pdf)

| 계층·유형 | 개수 | 공개된 기법 묶음 | 연결된 CVE |
|---|---:|---|---|
| FTP | 2 | non-ASCII operation, whitespace | CVE-2019-13182, CVE-2014-5211 |
| URL | 2 | encode, transform | CVE-2019-13182 |
| HTTP | 1 | chunked transfer | CVE-2019-6339 |
| IP | 7 | fragment 길이 변경, 순서 변경, 중복 및 이들의 조합 | CVE-2017-0143 |
| TCP | 7 | segment 길이 변경, 순서 변경, 중복 및 이들의 조합 | CVE-2017-0143 |

IP/TCP 각각의 7개 조합은 `길이 변경`, `순서 변경`, `중복`, `순서+중복`, `길이+순서`, `길이+중복`, `길이+순서+중복`이다. 결과는 일반 CVE와 우회 적용 CVE를 구분하고, 같은 CVE가 반복되어도 프로파일별 실행 결과를 유지한다.

### 4.5 Cipher Set 1.1

Cipher 1.0 웹 발행일은 2023-04-06, 1.1은 2023-09-01이다. NetSecOPEN은 비교 일관성을 위해 별도 세트를 지정한다. [Ciphersuites 소개](https://www.netsecopen.org/ciphers/)

인증을 받으려는 벤더는 **Cipher Set 1.1을 사용해야 한다(MUST)**. 공식 세트를 사용한다는 요구와 그 세트에서 실제로 수행해야 할 조합 수의 결정은 분리해서 기록한다. [Methodology 1.1 Nopen.4.3.1.4, PDF 17쪽](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf#page=17)

아래는 Cipher Set 1.1의 두 페이지를 행 단위로 대조한 알고리즘 구성이다. 일부 이름이 PDF 열 폭 때문에 잘려 있으므로 이름 문자열을 추측 복사하지 않고 구성요소로 표현했다. [Cipher Set 1.1, PDF 1~2쪽](https://www.netsecopen.org/specifications/sets/netsecopen-ciphers-1.1.pdf)

| TLS | Key exchange | 인증 알고리즘 | 암호·해시 | Group |
|---|---|---|---|---|
| 1.2 | ECDHE | ECDSA | AES128-GCM / SHA256 | secp256r1 |
| 1.2 | ECDHE | ECDSA | CHACHA20-POLY1305 / SHA256 | secp256r1 |
| 1.2 | ECDHE | RSA | AES128-GCM / SHA256 | secp256r1 |
| 1.2 | ECDHE | RSA | CHACHA20-POLY1305 / SHA256 | secp256r1 |
| 1.2 | ECDHE | ECDSA | AES256-GCM / SHA384 | secp384r1 |
| 1.2 | ECDHE | RSA | AES256-GCM / SHA384 | secp384r1 |
| 1.3 | ECDHE | 표에 N/A | AES128-GCM / SHA256 | secp256r1 |
| 1.3 | ECDHE | 표에 N/A | AES256-GCM / SHA384 | secp384r1 |
| 1.3 | ECDHE | 표에 N/A | CHACHA20-POLY1305 / SHA256 | secp256r1 |

TLS 1.3의 N/A는 인증서 검증·서명 설정을 생략하라는 뜻으로 해석하지 않는다. cipher suite와 인증서·signature algorithm·group은 별도 필드로 관리한다. PDF는 TLS 1.3 합계행을 `Total 1.2`로 잘못 표기하며, TLS 1.2 일부 행의 추가일은 웹의 1.1 발행일보다 늦다. 실제 승인 조합·키·인증서·버전은 시험계획에 고정한다.

EANTC 서비스 페이지에는 HTTPS 시험을 단일 cipher로 실행한다는 설명이 있지만, 같은 문장이 IETF draft의 네 cipher를 참조하고 있어 갱신 범위를 확정하기 어렵다. **세트의 모든 cipher 조합을 항상 시험해야 한다거나, 아무 한 개만 고르면 된다고 일반화하지 않는다.** [EANTC 공개 서비스 범위](https://eantc.de/netsecopen/)

## 5. 합격 임계치와 실제 사례 해석

### “보안 차단율 >95%”의 확인 상태

이번에 직접 확인한 **CRD 1.0/1.1, Methodology 1.1, Certification Body 결정 및 아래 공개 시험보고서에서는 일반적인 “모든 위협 차단율이 95%를 넘어야 인증 합격”이라는 공통 수치 기준을 확인하지 못했다.** 따라서 이 값을 공식 인증 합격선으로 하드코딩하지 않는다. 문서에서 명확히 확인되는 95%는 위협을 섞을 때의 **정상 배경부하 비율**이다. 특정 제품의 100% 결과 역시 모든 표본·모든 상황을 100% 방어한다는 의미가 아니다. [CRD §4](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf#page=2), [CERT-001](https://www.netsecopen.org/cert-body-decisions/)

| 사례 | 확인된 조건·결과 | 구현에 주는 의미 |
|---|---|---|
| EANTC, FortiGate 601F | 2023-12 시험, FortiOS 7.2.6 build1575. Public 1,381개 중 1,380 차단, Private 180/180. 부하 시험은 기존 차단 CVE 50개를 HTTP 최대처리량의 95%에서 반복, 796/796 차단 | 무부하 전체 집합과 부하 중 이미 차단된 부분집합은 다른 분모다. 이 보고서는 선택된 부하 표본을 모두 차단해야 Pass라고 명시 |
| UNH-IOL, Cisco Secure Firewall 3105 | 인증 2024-10-08, 소프트웨어 7.4.1.1. 인증보고서는 Public 1,354/1,380, Private 173/180, malware 3,773/3,809, evasions 19/19를 기록 | 실제 인증 제품에도 전체 집합의 비차단 표본이 있으므로 전체 시험에서 100% 차단이 유일한 인증조건이라고 일반화할 수 없음 |
| UNH-IOL, Cisco Secure Firewall 6160 | 2026-06 시험, 인증 레지스트리 날짜 2026-07-15. TD 10.0.0, FX-OS 2.18.0. 앱믹스 시험에서 시험 도구 CPU가 약 95~98% 한계에 도달 | 도구 한계로 멈춘 결과를 DUT의 진짜 최대 성능으로 보고하지 않는 설계 필요 |

근거: [EANTC 601F 보고서 §3.6~3.7, PDF 20쪽](https://files.netsecopen.org/reports/lab/fortinet-fortigate-601f-ngfw-2024-02-01-lab.pdf#page=20), [3105 인증보고서 PDF 7쪽](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-3105-2024-10-08-certification.pdf#page=7), [6160 시험보고서 Testing Notes, PDF 3쪽](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-6160-2026-07-15-lab.pdf#page=3), [6160 인증보고서 1쪽](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-6160-2026-07-15-certification.pdf#page=1)

### 보고서도 원자료 대조가 필요한 이유

공식 보고서는 실행 예시이지 방법론을 대체하는 규범이 아니다. 다음 차이는 자동 결과검증기가 탐지해야 할 유형이다.

- 3105 시험보고서 Appendix 3은 배경부하 95%라고 설명하지만 인증 요약보고서는 96%라고 적는다. 명목 설정, 실제 측정, 반올림을 분리해야 한다. [시험보고서 PDF 29쪽](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-3105-2024-10-08-lab.pdf#page=29), [인증보고서 PDF 7쪽](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-3105-2024-10-08-certification.pdf#page=7)
- 3105 시험보고서 malware 표는 `3,809 total / 3,773 blocked / 35 not blocked`로 합계가 맞지 않는다. 보정값을 임의 확정하지 말고 원자료 확인 대상으로 남긴다. [시험보고서 Appendix 2, PDF 28쪽](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-3105-2024-10-08-lab.pdf#page=28)
- 6160 인증보고서 요약은 5,368 CVE 차단이라고 쓰지만 시험보고서는 CVE·malware·evasion을 별도 집계한다. 범주 합계를 CVE 개수로 바꾸지 않는다. [인증보고서 PDF 3쪽](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-6160-2026-07-15-certification.pdf#page=3), [시험보고서 Appendix 2, PDF 29쪽](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-6160-2026-07-15-lab.pdf#page=29)
- 601F 시험보고서는 일부 evasion이 차단되었으나 대응 로그가 없다고 각주에 남긴다. 전달 차단, reset 관측, 로그 탐지 및 식별 정확성은 별도 결과로 저장한다. [EANTC 보고서 PDF 20쪽 각주](https://files.netsecopen.org/reports/lab/fortinet-fortigate-601f-ngfw-2024-02-01-lab.pdf#page=20)

## 6. 공개 자료로 확정되지 않은 사항과 시험 전 합의

아래는 시험소·인증기관과 확정할 **입력 조건**이다. 공개 자료에 없는 세부 규정을 존재하는 것처럼 채워 넣지 않는다.

| 확인 대상 | 기록해야 할 합의 |
|---|---|
| 현재 접수되는 버전 | CRD/Methodology/세트의 정확한 조합, 발효일, 적용 결정 번호 |
| 도구 적합성 | 자체 제작 테스터의 승인 필요 여부, 검증 방법, 허용 버전, 결과 증거 형식 |
| 선택 범위 | malware/evasion 및 기타 권고·선택 시험 포함 여부; 선택 시 공식 세트 의무 적용 |
| 차단 판정 | 위협별 성공/차단/실패/무효 정의, 최소 차단율 요구가 별도로 있는지, 허용 제외와 재시험 규칙 |
| 공식 콘텐츠 | 실제 패킷·페이로드·시나리오, Private subset, 라이선스, 콘텐츠 버전·해시 |
| 부하 프로파일 | 001의 배경부하 대안 선택, 명목/측정 비율, 위협 부분집합 선정·반복 횟수 |
| 앱믹스 | current와 보관 1.1 중 적용 파일, 비율의 분모, 실제 대화 패턴 |
| 암호화 | cipher 세트 중 실행 조합 수, certificate/signature/group/key 설정 |
| 행정 사항 | 비용·기간·유효기간·갱신·펌웨어 변경 후 재시험·상표/로고 사용 조건 |

특히 마지막 행은 공개 CRD에 상세 요금·기한·만료 규정이 없어 이 문서에서 확정하지 않는다. 공식 연락 경로는 현재 사이트의 `info@netsecopen.org`와 인증보고서의 Certification Body 연락처다. 이 문서 작성 과정에서는 문의나 자료 요청 메시지를 발송하지 않았다. [공식 인증 페이지](https://www.netsecopen.org/certifications/)

## 7. 테스터의 인증 준비용 산출물

다음은 공개 요구사항과 자료 불일치를 고려한 **구현 권고**이며, 새 인증 규칙을 만드는 목록이 아니다.

1. 결과에 `rfc9411`, `netsecopen-1.0`, `netsecopen-1.1` 등 적용 프로파일을 명시하고 혼용하지 않는다.
2. 요구 조항·적용 여부·실행 증거·판정을 연결한다. `NOT_RUN`, `NOT_APPLICABLE`, `INCONCLUSIVE`, `FAIL`, `PASS`를 구분하며 미실행을 성공으로 처리하지 않는다.
3. 문서·세트 파일 URL, 조회일, SHA-256, 도구 및 콘텐츠 버전을 저장한다.
4. DUT 구성과 시그니처 DB, 테스트 구성과 기본값에서 변경한 항목, 구성 파일 해시를 함께 보관한다.
5. 프로파일 실행 계획, 반복 실행 결과, 시계열 KPI, 오류 카운터, 패킷/로그 증거의 연결을 유지한다.
6. 위협은 식별자·시나리오·반복·고유 CVE를 따로 집계한다. `blocked + notBlocked + invalid = attempted` 같은 내부 일관성을 확인한다.
7. 설정 부하, 달성 부하, 기준 최대값, 측정 계층, 편차 계산식을 보고한다. 도구 자원 한계도 종료 이유로 남긴다.
8. Private 정보는 공개 보고서용 집계와 통제된 원자료를 구분한다. 공개 집합을 Private라고 이름 붙이지 않는다.
9. 최종 문구는 자체 시험 결과인지 공인 시험소 결과인지 인증기관 발급 완료인지 구분한다. 발급 전에는 공식 인증 배지를 표시하지 않는다.

## 8. 역사적 자료와 향후 자료의 위치

2023년 이전 NetSecOPEN 결과는 당시 RFC 9411 **초안**을 기반으로 한다. 예를 들어 FortiGate 500E EANTC 보고서 v1.1(2020-02-11)은 `draft-ietf-bmwg-ngfw-performance-02`를 사용한다. 해당 결과의 예외 판정이나 부하시간을 최종 RFC의 요구사항으로 옮기지 않는다. [역사적 EANTC 보고서 PDF 1·3쪽](https://files.netsecopen.org/reports/lab/fortinet-fortigate-500e-2020-02-19-lab.pdf#page=3)

UNH-IOL의 공개 Firewall Test Plans 페이지는 NetSecOPEN Performance Testing을 Active로 표시하고 수정일을 2019-10-21로 적지만, 다운로드 링크는 현재 RFC 9411 Datatracker로 연결된다. 이를 별개의 최신 NetSecOPEN 상세 시험계획서가 공개된 것으로 해석하지 않는다. 같은 페이지는 자체 테스트 계획의 내부 사용 허용과 상용화에 대한 명시적 허가 조건을 안내하므로, 공개 다운로드 가능성과 자체 테스터에 재배포·상용 편입할 권리는 구분한다. [UNH-IOL Test Plans](https://www.iol.unh.edu/testing/ip/firewall/test-plans)

현재 Specifications 페이지의 **2027 test cycle용 CVE/malware 월별 목록은 Under development**다. 현재 인증 기준에 자동으로 합치지 않고, 채택·발효된 버전이 확인된 뒤 별도 콘텐츠 버전으로 올린다. [공식 Specifications](https://www.netsecopen.org/specifications/)

### 동일 버전 파일 식별을 위한 확인 해시

아래 SHA-256은 2026-11-14 다운로드 파일의 식별값이며 공식 발행자가 제공한 서명은 아니다. 파일 변경 감지와 재현에 사용한다.

| 원문 파일 | SHA-256 |
|---|---|
| Methodology 1.1 | `c0d1511c5a981060abe46de119d063a4a885dd9fa38ca3c2ae3b2449f6341091` |
| App Mix 보관 1.1 | `ae614fbc4780bb38c485764c29a62c476ceed30c9227f948de42114624e6c893` |
| App Mix current 1.1 | `f626d44b58aa5963c24716a1f128cfe0af3685a121acc5c135d1046243a3e300` |

NetSecOPEN 웹페이지는 CC BY 4.0를 표시한다. 본문은 자체 정리이고, 링크한 PDF·시험도구·위협 콘텐츠의 개별 사용조건은 별도로 확인한다. 특히 공개 목록과 실제 공격·malware 표본의 제공·사용권은 동일하지 않다. [사이트의 라이선스 표시](https://www.netsecopen.org/specifications/)
