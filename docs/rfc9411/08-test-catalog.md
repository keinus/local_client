# RFC 9411 기계 판독 시험 목록

확인일 2026년 11월 14일. 다음 JSON은 테스터 구현을 위한 자체 정리이며 실행 가능한 시험기나 공식 RFC 스키마가 아니다. 수치·규범 강도·해석은 [성능 시험 절차](02-performance-tests.md)와 [구현 명세](05-tester-implementation.md)를 함께 적용한다. NetSecOPEN 확장은 별도 [인증 문서](04-netsecopen-certification.md)를 따른다. 독립 파일은 [test-catalog.json](test-catalog.json)이다.

`qualificationRules`와 `targetRules`는 case별 오류·안정성 규칙이며, 공통 설정·reference 시험·단계별 목표 도달도 별도로 검증한다. `null`은 미정 또는 해당 없음이며 0을 뜻하지 않는다. 객체 KB는 원문 단위이고 실제 byte 환산을 계획서에서 확정한다.

```json
{
  "schemaVersion": 1,
  "documentType": "implementation_reference_not_executable_tester",
  "reviewedOn": "2026-11-14",
  "methodology": "RFC 9411, March 2023",
  "certificationProfileIncluded": false,
  "units": {
    "objectSizeSourceUnit": "KB",
    "objectUnitBytes": null,
    "note": "Exact byte conversion must be agreed in the plan; the RFC does not explicitly choose 1000 or 1024."
  },
  "common": {
    "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-4.3.4",
    "initMinimumRecommendedSeconds": 5,
    "sustainMinimumRecommendedSeconds": 300,
    "sampleIntervalSeconds": {
      "operator": "<",
      "value": 2,
      "level": "MUST"
    },
    "phases": [
      "init",
      "ramp_up",
      "sustain",
      "ramp_down",
      "collection"
    ],
    "tcpIpv4MssBytes": 1460,
    "tcpIpv6MssBytes": 1440,
    "initialReceiveWindowBytes": 65535,
    "fullTlsHandshake": true,
    "sessionResumption": false,
    "quic0Rtt": false,
    "quicEarlyData": false,
    "quicIpv4UdpPayloadBytes": 1252,
    "quicIpv6UdpPayloadBytes": 1232
  },
  "ruleDefinitions": {
    "F": {
      "description": "Failed application transactions / attempted transactions",
      "operator": "<",
      "fraction": 0.00001
    },
    "R": {
      "description": "Connections terminated by unexpected DUT TCP RST / initiated TCP connections",
      "operator": "<",
      "fraction": 0.00001
    },
    "Q": {
      "description": "Unexpected QUIC connection errors / initiated QUIC connections; 7.1 specifies HTTP/3 errors",
      "operator": "<",
      "fraction": 0.00001
    },
    "T": {
      "description": "Sustain traffic forwarding-rate deviation",
      "operator": "<",
      "fraction": 0.05,
      "deviationFormula": "must_be_fixed_in_test_plan"
    },
    "C": {
      "description": "Steady-state concurrent-connection deviation",
      "operator": "<",
      "fraction": 0.1,
      "deviationFormula": "must_be_fixed_in_test_plan"
    },
    "O": {
      "description": "Target objective reached and sustained"
    },
    "O_initial": {
      "description": "Qualification initial objective reached; explicit phase interpretation"
    },
    "B": {
      "description": "Other DUT KPI capacity is not reached during ramp up or sustain"
    },
    "Q_if_http3": {
      "description": "Apply Q only when HTTP/3 is present"
    },
    "R_or_Q": {
      "description": "Apply R to TCP and Q to QUIC separately"
    }
  },
  "mixedObjects": {
    "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3.3.2",
    "weightBasis": "request_count",
    "objects": [
      {
        "sizeKB": 0.2,
        "weight": 1
      },
      {
        "sizeKB": 6,
        "weight": 1
      },
      {
        "sizeKB": 8,
        "weight": 1
      },
      {
        "sizeKB": 9,
        "weight": 1
      },
      {
        "sizeKB": 10,
        "weight": 1
      },
      {
        "sizeKB": 25,
        "weight": 1
      },
      {
        "sizeKB": 26,
        "weight": 1
      },
      {
        "sizeKB": 35,
        "weight": 1
      },
      {
        "sizeKB": 59,
        "weight": 1
      },
      {
        "sizeKB": 347,
        "weight": 1
      }
    ]
  },
  "tests": [
    {
      "id": "PERF-01",
      "section": "7.1",
      "nameKo": "응용 혼합 검사 처리량",
      "objective": "inspected_throughput_bps",
      "objectSizesKB": null,
      "objectSizeLevel": "use_case_profile",
      "transactionsPerConnection": null,
      "qualificationRules": [
        "F",
        "R",
        "Q_if_http3"
      ],
      "targetRules": [
        "F",
        "R",
        "Q_if_http3"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "inspected_throughput_bps",
        "application_tps",
        "ttlb_with_object_size"
      ],
      "dependsOn": [],
      "note": "TTLB MUST note and optional list overlap; retain object-specific TTLB. Traffic mix is selected and fully documented.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.1",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-02",
      "section": "7.2",
      "nameKo": "HTTP TCP 연결 생성률",
      "objective": "tcp_cps",
      "objectSizesKB": [
        1,
        2,
        4,
        16,
        64
      ],
      "objectSizeLevel": "RECOMMENDED",
      "transactionsPerConnection": 1,
      "qualificationRules": [
        "F",
        "R",
        "T",
        "C"
      ],
      "targetRules": [
        "F",
        "R",
        "T",
        "C",
        "B"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "tcp_cps"
      ],
      "dependsOn": [],
      "note": "Different fixed object sizes MUST be tested; FIN immediately after one completed transaction. Other KPI saturation invalidates a CPS result.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.2",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-03",
      "section": "7.3",
      "nameKo": "HTTP 검사 처리량",
      "objective": "inspected_throughput_bps",
      "objectSizesKB": [
        1,
        16,
        64,
        256
      ],
      "objectSizeLevel": "RECOMMENDED",
      "mixedObjects": true,
      "transactionsPerConnection": 10,
      "qualificationRules": [
        "F"
      ],
      "qualificationOptionalRules": [
        "T",
        "C"
      ],
      "targetRules": [
        "F",
        "T",
        "C"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "inspected_throughput_bps",
        "http_tps"
      ],
      "dependsOn": [],
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.3",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-04",
      "section": "7.4",
      "nameKo": "HTTP transaction 지연",
      "objective": "latency_at_50_percent_baseline",
      "objectSizesKB": [
        1,
        16,
        64
      ],
      "objectSizeLevel": "RECOMMENDED",
      "transactionsPerConnection": [
        1,
        10
      ],
      "qualificationRules": [
        "F",
        "R",
        "T",
        "C",
        "O_initial"
      ],
      "targetRules": [
        "F",
        "R",
        "T",
        "C",
        "O"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "ttfb_min_ms",
        "ttfb_avg_ms",
        "ttfb_max_ms",
        "ttlb_min_ms",
        "ttlb_avg_ms",
        "ttlb_max_ms"
      ],
      "dependsOn": [
        "PERF-02",
        "PERF-03"
      ],
      "scenarios": [
        {
          "transactions": 1,
          "baseline": "PERF-02",
          "metric": "tcp_cps",
          "factor": 0.5
        },
        {
          "transactions": 10,
          "baseline": "PERF-03",
          "metric": "inspected_throughput_bps",
          "factor": 0.5
        }
      ],
      "searchMaximum": false,
      "note": "Same HTTP version for both scenarios. O_initial is an explicit phase-specific interpretation of qualification versus validation(e).",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.4",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain"
    },
    {
      "id": "PERF-05",
      "section": "7.5",
      "nameKo": "HTTP 동시 TCP 연결 용량",
      "objective": "concurrent_tcp_connections",
      "objectSizesKB": [
        1
      ],
      "objectSizeLevel": "specified_test_parameter",
      "transactionsPerConnection": 10,
      "holdUntilRampDown": true,
      "rampCpsBaseline": "PERF-02",
      "rampCpsFactor": 0.5,
      "rampUpFormula": "trial_connection_target / ramp_cps",
      "thinkTimeFormula": "(ramp_up_seconds + sustain_seconds) / 10",
      "qualificationRules": [
        "F",
        "R",
        "T"
      ],
      "targetRules": [
        "F",
        "R",
        "T",
        "B"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "concurrent_tcp_connections_time_average"
      ],
      "dependsOn": [
        "PERF-02"
      ],
      "note": "All established connections remain until ramp down and close with FIN. Scheduling of late connections requires a documented interpretation.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.5",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-06",
      "section": "7.6",
      "nameKo": "HTTPS TCP 또는 QUIC 연결 생성률",
      "objective": "tcp_or_quic_cps",
      "objectSizesKB": [
        1,
        2,
        4,
        16,
        64
      ],
      "objectSizeLevel": "RECOMMENDED",
      "transactionsPerConnection": 1,
      "fullTlsHandshake": true,
      "cipherMatrix": true,
      "qualificationRules": [
        "F",
        "R_or_Q",
        "T",
        "C"
      ],
      "targetRules": [
        "F",
        "R_or_Q",
        "T",
        "C",
        "B"
      ],
      "validationWindow": "whole_test_for_errors_sustain_for_stability",
      "requiredKpis": [
        "tcp_cps_or_quic_cps"
      ],
      "optionalKpis": [
        "tls_handshake_rate_at_1_KB"
      ],
      "dependsOn": [],
      "note": "Performance KPIs remain sustain-only. Full-duration F/R/Q include ramp errors. Other KPI saturation invalidates the CPS result.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.6",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-07",
      "section": "7.7",
      "nameKo": "HTTPS 검사 처리량",
      "objective": "inspected_throughput_bps",
      "objectSizesKB": [
        1,
        16,
        64,
        256
      ],
      "objectSizeLevel": "RECOMMENDED",
      "mixedObjects": true,
      "transactionsPerConnection": 10,
      "fullTlsHandshake": true,
      "cipherMatrix": true,
      "qualificationRules": [
        "F"
      ],
      "qualificationOptionalRules": [
        "T",
        "C"
      ],
      "targetRules": [
        "F",
        "T",
        "C"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "inspected_throughput_bps",
        "https_tps"
      ],
      "dependsOn": [],
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.7",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    },
    {
      "id": "PERF-08",
      "section": "7.8",
      "nameKo": "HTTPS transaction 지연",
      "objective": "latency_at_50_percent_baseline",
      "objectSizesKB": [
        1,
        16,
        64
      ],
      "objectSizeLevel": "RECOMMENDED",
      "transactionsPerConnection": [
        1,
        10
      ],
      "fullTlsHandshake": true,
      "cipherMatrix": true,
      "qualificationRules": [
        "F",
        "R_or_Q",
        "T",
        "C",
        "O_initial"
      ],
      "targetRules": [
        "F",
        "R_or_Q",
        "T",
        "C",
        "O"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "ttfb_min_ms",
        "ttfb_avg_ms",
        "ttfb_max_ms",
        "ttlb_min_ms",
        "ttlb_avg_ms",
        "ttlb_max_ms"
      ],
      "dependsOn": [
        "PERF-06",
        "PERF-07"
      ],
      "scenarios": [
        {
          "transactions": 1,
          "baseline": "PERF-06",
          "metric": "tcp_or_quic_cps",
          "factor": 0.5
        },
        {
          "transactions": 10,
          "baseline": "PERF-07",
          "metric": "inspected_throughput_bps",
          "factor": 0.5
        }
      ],
      "searchMaximum": false,
      "note": "O_initial is a phase-specific interpretation; connection-origin latency and multiplexed transaction aggregation must be documented.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.8",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain"
    },
    {
      "id": "PERF-09",
      "section": "7.9",
      "nameKo": "HTTPS 동시 TCP 또는 QUIC 연결 용량",
      "objective": "concurrent_tcp_or_quic_connections",
      "objectSizesKB": [
        1
      ],
      "objectSizeLevel": "specified_test_parameter",
      "transactionsPerConnection": 10,
      "fullTlsHandshake": true,
      "cipherMatrix": true,
      "holdUntilRampDown": true,
      "rampCpsBaseline": "PERF-06",
      "rampCpsFactor": 0.5,
      "rampUpFormula": "trial_connection_target / ramp_cps",
      "thinkTimeFormula": "(ramp_up_seconds + sustain_seconds) / 10",
      "qualificationRules": [
        "F",
        "R_or_Q"
      ],
      "targetRules": [
        "F",
        "R_or_Q",
        "T",
        "B"
      ],
      "validationWindow": "sustain",
      "requiredKpis": [
        "concurrent_tcp_or_quic_connections_time_average"
      ],
      "dependsOn": [
        "PERF-06"
      ],
      "note": "7.9.4.1 qualification explicitly requires a,b. FIN wording in 7.9.3.2 needs QUIC interpretation using immediate close.",
      "source": "https://www.rfc-editor.org/rfc/rfc9411.html#section-7.9",
      "qualificationObjectiveRequired": true,
      "qualificationFractionOfTarget": 0.1,
      "reportKpiWindow": "sustain",
      "searchMaximum": true
    }
  ],
  "securityEffectiveness": {
    "id": "SEC-A",
    "source": "https://www.rfc-editor.org/rfc/rfc9411.html#appendix-A",
    "steps": [
      "background_validation",
      "cve_emulation_during_background_sustain"
    ],
    "cveSelection": {
      "minimumCount": 500,
      "ageCalendarYearsAtMost": 10,
      "cvssScoreRange": [
        7,
        10
      ],
      "wording": "lowercase_should_guidance"
    },
    "background": [
      {
        "baseline": "PERF-03",
        "objectSizeKB": 64,
        "fraction": 0.45
      },
      {
        "baseline": "PERF-07",
        "objectSizeKB": 64,
        "fraction": 0.45
      }
    ],
    "recommendedCveRatePerSecond": 10,
    "recommendedRepeatEachCve": true,
    "fixedRepeatCount": null,
    "validation": {
      "backgroundFailureFractionExclusive": 0.0001,
      "unexpectedBackgroundConnectionFailureFractionExclusive": 0.0001,
      "sustainForwardingDeviationExclusive": 0.05,
      "falsePositivesAllowed": 0
    },
    "validationWindow": "whole_test_for_errors_and_false_positives_sustain_for_rate",
    "universalThreatBlockPercentagePassThreshold": null,
    "ambiguity": [
      "QUIC error denominator is written as TCP in A.4(b)",
      "A.5 no-impact <=5% does not change A.4 validity <5%",
      "CVE unique/scenario/attempt aggregation needs an explicit plan"
    ]
  },
  "limitations": [
    "Not an official RFC schema",
    "NetSecOPEN extensions are documented separately in 04-netsecopen-certification.md",
    "Fixed values must retain the normative level in the prose documents",
    "No actual DUT test results are included"
  ]
}
```
