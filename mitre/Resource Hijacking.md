---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1496"
stix_id: "attack-pattern--cd25c1b4-935c-4f0e-ba8d-552f28bc4783"
type: "technique"
name: "Resource Hijacking"
url: "https://attack.mitre.org/techniques/T1496"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 4
platforms:
  - "Windows"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Containers"
  - "SaaS"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  []
---

# Resource Hijacking

## ATT&CK Identity

- ATT&CK ID: `T1496`
- STIX ID: `attack-pattern--cd25c1b4-935c-4f0e-ba8d-552f28bc4783`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1496>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may leverage the resources of co-opted systems to complete resource-intensive tasks, which may impact system and/or hosted service availability.

Resource hijacking may take a number of different forms. For example, adversaries may:

* Leverage compute resources in order to mine cryptocurrency
* Sell network bandwidth to proxy networks
* Generate SMS traffic for profit
* Abuse cloud-based messaging services to send large quantities of spam messages

In some cases, adversaries may leverage multiple types of Resource Hijacking at once.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, IaaS, Linux, macOS, Containers, SaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1496.001 | [[Compute Hijacking.md\|T1496.001 Compute Hijacking]] |
| T1496.002 | [[Bandwidth Hijacking.md\|T1496.002 Bandwidth Hijacking]] |
| T1496.003 | [[SMS Pumping.md\|T1496.003 SMS Pumping]] |
| T1496.004 | [[Cloud Service Hijacking.md\|T1496.004 Cloud Service Hijacking]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1496>

