---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1496.001"
stix_id: "attack-pattern--a718a0c8-5768-41a1-9958-a1cc3f995e99"
type: "sub-technique"
name: "Compute Hijacking"
url: "https://attack.mitre.org/techniques/T1496/001"
parent_attack_id: "T1496"
parent_name: "Resource Hijacking"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "Windows"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Containers"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  []
---

# Compute Hijacking

## ATT&CK Identity

- ATT&CK ID: `T1496.001`
- STIX ID: `attack-pattern--a718a0c8-5768-41a1-9958-a1cc3f995e99`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1496/001>
- Parent technique: [[Resource Hijacking.md|T1496 Resource Hijacking]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may leverage the compute resources of co-opted systems to complete resource-intensive tasks, which may impact system and/or hosted service availability.

One common purpose for Compute Hijacking is to validate transactions of cryptocurrency networks and earn virtual currency. Adversaries may consume enough system resources to negatively impact and/or cause affected machines to become unresponsive. Servers and cloud-based systems are common targets because of the high potential for available resources, but user endpoint systems may also be compromised and used for Compute Hijacking and cryptocurrency mining. Containerized environments may also be targeted due to the ease of deployment via exposed APIs and the potential for scaling mining activities by deploying or compromising multiple containers within an environment or cluster.

Additionally, some cryptocurrency mining malware identify then kill off processes for competing malware to ensure it’s not competing for resources.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, IaaS, Linux, macOS, Containers |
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
- Technique URL: <https://attack.mitre.org/techniques/T1496/001>

