---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1614"
stix_id: "attack-pattern--c877e33f-1df6-40d6-b1e7-ce70f16f4979"
type: "technique"
name: "System Location Discovery"
url: "https://attack.mitre.org/techniques/T1614"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 1
platforms:
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0007"
    name: "Discovery"
    shortname: "discovery"
mitigations:
  []
---

# System Location Discovery

## ATT&CK Identity

- ATT&CK ID: `T1614`
- STIX ID: `attack-pattern--c877e33f-1df6-40d6-b1e7-ce70f16f4979`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1614>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0007 | Discovery | `discovery` |

## Technique Description

Adversaries may gather information in an attempt to calculate the geographical location of a victim host. Adversaries may use the information from System Location Discovery during automated discovery to shape follow-on behaviors, including whether or not the adversary fully infects the target and/or attempts specific actions.

Adversaries may attempt to infer the location of a system using various system checks, such as time zone, keyboard layout, and/or language settings. Windows API functions such as <code>GetLocaleInfoW</code> can also be used to determine the locale of the host. In cloud environments, an instance's availability zone may also be discovered by accessing the instance metadata service from the instance.

Adversaries may also attempt to infer the location of a victim host using IP addressing, such as via online geolocation IP-lookup services.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS, Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1614.001 | [[System Language Discovery.md\|T1614.001 System Language Discovery]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1614>

