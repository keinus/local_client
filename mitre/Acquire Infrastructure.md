---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1583"
stix_id: "attack-pattern--0458aab9-ad42-4eac-9e22-706a95bafee2"
type: "technique"
name: "Acquire Infrastructure"
url: "https://attack.mitre.org/techniques/T1583"
parent_attack_id: ""
parent_name: ""
mitigation_count: 1
subtechnique_count: 8
platforms:
  - "PRE"
tactics:
  - id: "TA0042"
    name: "Resource Development"
    shortname: "resource-development"
mitigations:
  - id: "M1056"
    name: "Pre-compromise"
---

# Acquire Infrastructure

## ATT&CK Identity

- ATT&CK ID: `T1583`
- STIX ID: `attack-pattern--0458aab9-ad42-4eac-9e22-706a95bafee2`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1583>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0042 | Resource Development | `resource-development` |

## Technique Description

Adversaries may buy, lease, rent, or obtain infrastructure that can be used during targeting. A wide variety of infrastructure exists for hosting and orchestrating adversary operations. Infrastructure solutions include physical or cloud servers, domains, and third-party web services. Some infrastructure providers offer free trial periods, enabling infrastructure acquisition at limited to no cost. Additionally, botnets are available for rent or purchase.

Use of these infrastructure solutions allows adversaries to stage, launch, and execute operations. Solutions may help adversary operations blend in with traffic that is seen as normal, such as contacting third-party web services or acquiring infrastructure to support Proxy, including from residential proxy services. Depending on the implementation, adversaries may use infrastructure that makes it difficult to physically tie back to them as well as utilize infrastructure that can be rapidly provisioned, modified, and shut down.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | PRE |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1056 | Pre-compromise | This technique cannot be easily mitigated with preventive controls since it is based on behaviors performed outside of the scope of enterprise defenses and controls. |

## Mitigation Details

### M1056 Pre-compromise

- Technique-specific note: This technique cannot be easily mitigated with preventive controls since it is based on behaviors performed outside of the scope of enterprise defenses and controls.
- General mitigation description: Pre-compromise mitigations involve proactive measures and defenses implemented to prevent adversaries from successfully identifying and exploiting weaknesses during the Reconnaissance and Resource Development phases of an attack. These activities focus on reducing an organization's attack surface, identify adversarial preparation efforts, and increase the difficulty for attackers to conduct successful operations.
- URL: <https://attack.mitre.org/mitigations/M1056>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1583.001 | [[Domains - T1583.001.md\|T1583.001 Domains]] |
| T1583.002 | [[DNS Server - T1583.002.md\|T1583.002 DNS Server]] |
| T1583.003 | [[Virtual Private Server - T1583.003.md\|T1583.003 Virtual Private Server]] |
| T1583.004 | [[Server - T1583.004.md\|T1583.004 Server]] |
| T1583.005 | [[Botnet - T1583.005.md\|T1583.005 Botnet]] |
| T1583.006 | [[Web Services - T1583.006.md\|T1583.006 Web Services]] |
| T1583.007 | [[Serverless - T1583.007.md\|T1583.007 Serverless]] |
| T1583.008 | [[Malvertising.md\|T1583.008 Malvertising]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1583>

