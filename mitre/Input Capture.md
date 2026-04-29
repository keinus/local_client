---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1056"
stix_id: "attack-pattern--bb5a00de-e086-4859-a231-fa793f6797e2"
type: "technique"
name: "Input Capture"
url: "https://attack.mitre.org/techniques/T1056"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 4
platforms:
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Windows"
tactics:
  - id: "TA0006"
    name: "Credential Access"
    shortname: "credential-access"
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  []
---

# Input Capture

## ATT&CK Identity

- ATT&CK ID: `T1056`
- STIX ID: `attack-pattern--bb5a00de-e086-4859-a231-fa793f6797e2`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1056>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0006 | Credential Access | `credential-access` |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may use methods of capturing user input to obtain credentials or collect information. During normal system usage, users often provide credentials to various different locations, such as login pages/portals or system dialog boxes. Input capture mechanisms may be transparent to the user (e.g. Credential API Hooking) or rely on deceiving the user into providing input into what they believe to be a genuine service (e.g. Web Portal Capture).

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Network Devices, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1056.001 | [[Keylogging.md\|T1056.001 Keylogging]] |
| T1056.002 | [[GUI Input Capture.md\|T1056.002 GUI Input Capture]] |
| T1056.003 | [[Web Portal Capture.md\|T1056.003 Web Portal Capture]] |
| T1056.004 | [[Credential API Hooking.md\|T1056.004 Credential API Hooking]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1056>

