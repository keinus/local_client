---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1010"
stix_id: "attack-pattern--4ae4f953-fe58-4cc8-a327-33257e30a830"
type: "technique"
name: "Application Window Discovery"
url: "https://attack.mitre.org/techniques/T1010"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "Linux"
  - "Windows"
  - "macOS"
tactics:
  - id: "TA0007"
    name: "Discovery"
    shortname: "discovery"
mitigations:
  []
---

# Application Window Discovery

## ATT&CK Identity

- ATT&CK ID: `T1010`
- STIX ID: `attack-pattern--4ae4f953-fe58-4cc8-a327-33257e30a830`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1010>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0007 | Discovery | `discovery` |

## Technique Description

Adversaries may attempt to get a listing of open application windows. Window listings could convey information about how the system is used. For example, information about application windows could be used identify potential data to collect as well as identifying security tooling (Security Software Discovery) to evade.

Adversaries typically abuse system features for this type of enumeration. For example, they may gather information through native system features such as Command and Scripting Interpreter commands and Native API functions.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Windows, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1010>

