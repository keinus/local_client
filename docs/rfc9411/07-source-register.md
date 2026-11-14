# RFC 9411 테스터 구현을 위한 공식 원문 목록

확인 기준일은 **2026년 11월 14일 Asia/Seoul**이다. RFC 원문·NetSecOPEN 인증 요구·공인 시험기관의 공개 자료를 우선 사용했다. 아래 관련 프로토콜 문서는 RFC 9411의 매개변수와 실제 stack 구현을 대조하는 참고문서다. 각 문서의 최신 갱신·정오표는 적용 시점에 공식 정보 페이지로 확인한다.

## 기준 RFC와 요구사항 표현

| 자료 | 구현에서의 용도 |
| --- | --- |
| [RFC 9411 HTML](https://www.rfc-editor.org/rfc/rfc9411.html) | 절 단위 근거 확인, 9개 성능 시험과 Appendix A/B |
| [RFC 9411 TXT](https://www.rfc-editor.org/rfc/rfc9411.txt) | 오프라인 검색·본문 대조 |
| [RFC 9411 PDF](https://www.rfc-editor.org/rfc/rfc9411.pdf) | 공식 문서 형식과 표 확인 |
| [RFC 9411 XML](https://www.rfc-editor.org/rfc/rfc9411.xml) | 원문 구조·요구사항 추적 자동화 |
| [RFC Editor 정보](https://www.rfc-editor.org/info/rfc9411/) | Informational 상태, RFC3511 대체 관계 |
| [공식 정오표](https://errata.rfc-editor.org/search/?rfc_number=9411) | 2026-11-14 조회에서 일치 항목 없음; 향후 변경은 별도 반영 |
| [IETF Datatracker](https://datatracker.ietf.org/doc/rfc9411/) | 발행 이력과 관련 초안 추적 |
| [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119.html), [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174.html) | 대문자 MUST/SHOULD/MAY와 소문자 표현 구분 |

이 자료 묶음의 절차는 공식 RFC를 대체하는 번역 표준이 아니다. 표준의 수치·조건을 구현 관점으로 정리하고, 구현 선택과 원문 해석 문제를 따로 표시했다. 원문에는 저작권·라이선스 안내가 있으므로 재배포 시 원문 안내를 보존한다.

## 관련 시험 방법론

| 자료 | 관계와 사용 범위 |
| --- | --- |
| [RFC 3511](https://www.rfc-editor.org/rfc/rfc3511.html) | RFC 9411이 대체한 이전 firewall benchmark. 차이·이력 확인용 |
| [RFC 2647](https://www.rfc-editor.org/rfc/rfc2647.html) | Firewall 성능 용어, 동시 연결 등 KPI 정의의 배경 |
| [RFC 2544](https://www.rfc-editor.org/rfc/rfc2544.html) | 일반 네트워크 benchmark와 IPv4 시험 주소 배경; RFC9411의 L7 보안 시험을 대체하지 않음 |
| [RFC 6815](https://www.rfc-editor.org/rfc/rfc6815.html) | BMWG 벤치마크의 격리 시험망 적용 범위 |
| [RFC 5180](https://www.rfc-editor.org/rfc/rfc5180.html) | IPv6 benchmark와 시험 주소 배경 |
| [RFC 6890](https://www.rfc-editor.org/rfc/rfc6890.html) | 특수 목적 주소 등록 배경 |

과거 초안이나 제품 데이터시트의 “RFC 테스트” 표현만으로 최종 RFC 9411의 모든 조항을 충족했다고 판단하지 않는다. 자료의 발행일, 실제 시험일, 적용 초안·RFC 버전, 보안 기능을 확인한다.

## 트래픽 stack 구현 참고문서

| 자료 | 구현 시 대조할 부분 |
| --- | --- |
| [RFC 9293 TCP](https://www.rfc-editor.org/rfc/rfc9293.html#appendix-B) | Appendix B 요구사항, 연결 수립·정상 종료·오류 |
| [RFC 8200 IPv6](https://www.rfc-editor.org/rfc/rfc8200.html) | IPv6 확장 헤더와 packet 구성 |
| [RFC 8446 TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446.html) | handshake, cipher, 인증·서명·재개 조건 |
| [RFC 9000 QUIC](https://www.rfc-editor.org/rfc/rfc9000.html) | stream, §10.2 immediate close, §18.2 transport parameters |
| [RFC 9001 QUIC TLS](https://www.rfc-editor.org/rfc/rfc9001.html) | TLS와 QUIC 결합, handshake, 0-RTT |
| [RFC 9002 QUIC recovery](https://www.rfc-editor.org/rfc/rfc9002.html) | 혼잡 제어·손실 복구, B.1/B.2 상수·변수 |
| [RFC 9110 HTTP semantics](https://www.rfc-editor.org/rfc/rfc9110.html) | HTTP 성공·메서드·응답·길이 의미 대조 |
| [RFC 9112 HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112.html) | message framing·connection 관리 구현 보조 |
| [RFC 9113 HTTP/2](https://www.rfc-editor.org/rfc/rfc9113.html) | multiplexing·frame·window·ALPN 관련 구현 |
| [RFC 9114 HTTP/3](https://www.rfc-editor.org/rfc/rfc9114.html) | HTTP/3 요청·stream·error code |
| [RFC 9204 QPACK](https://www.rfc-editor.org/rfc/rfc9204.html) | HTTP/3 header compression 설정 |

RFC 9110과 RFC 9112는 HTTP 구현 대조용으로 추가한 자료다. 이 목록 자체가 RFC 9411의 Normative References 전체를 그대로 복제한 것은 아니다. 각 프로토콜의 일반 운영 기본값과 벤치마크가 지정한 시험값을 구분한다.

## 인증 문서와 입력 세트

| 자료 | 용도 |
| --- | --- |
| [CRD 목록](https://www.netsecopen.org/cert-req-doc/) | 접수 가능한 적용 버전 확인 시작점 |
| [CRD 1.1](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.1.pdf) | 자격·필수조건·제출·심사·발급 |
| [CRD 1.0](https://www.netsecopen.org/specifications/crd/netsecopen-crd-1.0.pdf) | 이전 적용 범위와 비교 |
| [Methodology 목록](https://www.netsecopen.org/methodology/) | 1.0/1.1 변경과 날짜 |
| [Methodology 1.1](https://www.netsecopen.org/specifications/methodology/netsecopen-methodology-1.1.pdf) | Nopen 추가 조항과 확장 보안 시험 |
| [Certification Body 결정](https://www.netsecopen.org/cert-body-decisions/) | 001~005의 부하·세트·제외 변경 |
| [세트 정의](https://www.netsecopen.org/set-definitions/) | 세트 버전과 갱신일 |
| [AppMix current 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-app-mix-current-1.1.pdf) | 현행 링크의 healthcare/education 비율 |
| [AppMix 보관 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-app-mix-1.1.pdf) | 같은 1.1 이름의 내용 차이 대조 |
| [Cipher 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-ciphers-1.1.pdf) | 암호 조건 집합 |
| [CVE Full 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-cve-full-1.1.pdf) | 전체 취약점 목록의 공개 자료 |
| [CVE Public 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-cve-public-1.1.pdf) | 공개 부분집합과 제외 주석 |
| [Malware 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-malware-1.1.pdf) | 표본 명칭과 hash 목록; 실제 파일 묶음 아님 |
| [Evasions 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-evasions-1.1.pdf) | 우회 프로파일 목록 |
| [Test Labs 1.1](https://www.netsecopen.org/specifications/sets/netsecopen-test-labs-1.1.pdf) | 공인 시험소와 지원 CRD |
| [인증 레지스트리](https://www.netsecopen.org/certifications/) | 실제 제품·버전별 인증·보고서 |

같은 파일 이름이나 버전 문자열만으로 실행 입력을 식별하지 않는다. [인증 준비 문서](04-netsecopen-certification.md)에 AppMix의 실제 차이, CVE 제외, public/private 구분, 세트 표의 불일치를 설명했다. PDF의 목록과 실제 재현 콘텐츠는 별개다.

## 시험소와 실제 결과 사례

| 자료 | 확인할 내용 |
| --- | --- |
| [EANTC NetSecOPEN](https://eantc.de/netsecopen/) | 시험 서비스와 운영 범위 |
| [UNH-IOL Firewall 서비스](https://www.iol.unh.edu/testing/ip/firewall) | 인증 시험 프로그램 |
| [UNH-IOL Test Plans](https://www.iol.unh.edu/testing/ip/firewall/test-plans) | 공개 계획과 현 RFC 연결, 자료 사용조건 |
| [FortiGate 601F EANTC 보고서](https://files.netsecopen.org/reports/lab/fortinet-fortigate-601f-ngfw-2024-02-01-lab.pdf) | 9개 성능 시험의 보고 형식, 부하 중 보안 확인, 차단·로그 구분 |
| [FortiGate 601F 인증보고서](https://files.netsecopen.org/reports/certification/fortinet-fortigate-601f-ngfw-2024-02-01-certification.pdf) | 제품·software·시험 결과 요약 |
| [Cisco 3105 UNH-IOL 보고서](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-3105-2024-10-08-lab.pdf) | 상세 결과와 threat 범주, 원자료 대조 필요 사례 |
| [Cisco 3105 인증보고서](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-3105-2024-10-08-certification.pdf) | 인증 요약과 lab 결과의 차이 비교 |
| [Cisco 6160 UNH-IOL 보고서](https://files.netsecopen.org/reports/lab/cisco-secure-firewall-6160-2026-07-15-lab.pdf) | 최신 공개 사례의 시험장비 자원 한계 보고 |
| [Cisco 6160 인증보고서](https://files.netsecopen.org/reports/certification/cisco-secure-firewall-6160-2026-07-15-certification.pdf) | 제품·버전·발급 사례 |

실제 보고서의 특정 트래픽 비율·도구·성능값은 그 시험의 조건이다. 이를 모든 장비의 보편적 기본값이나 합격선으로 바꾸지 않는다.

## 원문 보존과 갱신

원문 다운로드 파일은 자료 묶음의 `sources/`에 있고 URL·파일명·크기·확인일·SHA-256은 `source-manifest.json`에 기록한다. Hash는 다운로드한 자료의 식별값이며 발행기관의 서명을 대신하지 않는다. 연구 과정의 임시 화면 캡처와 HTML 응답은 전체 자료 배포 ZIP의 규범 원문 목록에서 제외한다.

업데이트 시에는 RFC의 새 정오표, NetSecOPEN의 새 CRD/Methodology/세트, Certification Body 결정, 공인 시험소·도구 범위를 확인한다. 같은 이름 파일의 byte가 달라지면 기존 시험 기록은 기존 hash를 유지하고 새 시험 계획만 갱신한다. 개발 중인 2027 test-cycle 콘텐츠는 공식 채택·발효를 확인하기 전까지 현재 프로파일에 합치지 않는다. [NetSecOPEN Specifications](https://www.netsecopen.org/specifications/)
