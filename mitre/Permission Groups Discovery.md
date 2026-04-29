---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1069"
stix_id: "attack-pattern--15dbf668-795c-41e6-8219-f0447c0e64ce"
type: "technique"
name: "Permission Groups Discovery"
url: "https://attack.mitre.org/techniques/T1069"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 3
platforms:
  - "Containers"
  - "IaaS"
  - "Identity Provider"
  - "Linux"
  - "macOS"
  - "Office Suite"
  - "SaaS"
  - "Windows"
tactics:
  - id: "TA0007"
    name: "Discovery"
    shortname: "discovery"
mitigations:
  []
---

# Permission Groups Discovery

## ATT&CK Identity

- ATT&CK ID: `T1069`
- STIX ID: `attack-pattern--15dbf668-795c-41e6-8219-f0447c0e64ce`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1069>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0007 | Discovery | `discovery` |

## Technique Description

Adversaries may attempt to discover group and permission settings. This information can help adversaries determine which user accounts and groups are available, the membership of users in particular groups, and which users and groups have elevated permissions.

Adversaries may attempt to discover group permission settings in many different ways. This data may provide the adversary with information about the compromised environment that can be used in follow-on activity and targeting.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Containers, IaaS, Identity Provider, Linux, macOS, Office Suite, SaaS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1069.001 | [[Local Groups.md\|T1069.001 Local Groups]] |
| T1069.002 | [[Domain Groups.md\|T1069.002 Domain Groups]] |
| T1069.003 | [[Cloud Groups.md\|T1069.003 Cloud Groups]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1069>

