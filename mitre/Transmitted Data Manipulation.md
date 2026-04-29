---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1565.002"
stix_id: "attack-pattern--d0613359-5781-4fd2-b5be-c269270be1f6"
type: "sub-technique"
name: "Transmitted Data Manipulation"
url: "https://attack.mitre.org/techniques/T1565/002"
parent_attack_id: "T1565"
parent_name: "Data Manipulation"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  - id: "M1041"
    name: "Encrypt Sensitive Information"
---

# Transmitted Data Manipulation

## ATT&CK Identity

- ATT&CK ID: `T1565.002`
- STIX ID: `attack-pattern--d0613359-5781-4fd2-b5be-c269270be1f6`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1565/002>
- Parent technique: [[Data Manipulation.md|T1565 Data Manipulation]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may alter data en route to storage or other systems in order to manipulate external outcomes or hide activity, thus threatening the integrity of the data. By manipulating transmitted data, adversaries may attempt to affect a business process, organizational understanding, and decision making.

Manipulation may be possible over a network connection or between system processes where there is an opportunity deploy a tool that will intercept and change information. The type of modification and the impact it will have depends on the target transmission mechanism as well as the goals and objectives of the adversary. For complex systems, an adversary would likely need special expertise and possibly access to specialized software related to the system that would typically be gained through a prolonged information gathering campaign in order to have the desired impact.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1041 | Encrypt Sensitive Information | Encrypt all important data flows to reduce the impact of tailored modifications on data in transit. |

## Mitigation Details

### M1041 Encrypt Sensitive Information

- Technique-specific note: Encrypt all important data flows to reduce the impact of tailored modifications on data in transit.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1565/002>

