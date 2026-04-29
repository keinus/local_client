---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1588"
stix_id: "attack-pattern--ce0687a0-e692-4b77-964a-0784a8e54ff1"
type: "technique"
name: "Obtain Capabilities"
url: "https://attack.mitre.org/techniques/T1588"
parent_attack_id: ""
parent_name: ""
mitigation_count: 1
subtechnique_count: 7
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

# Obtain Capabilities

## ATT&CK Identity

- ATT&CK ID: `T1588`
- STIX ID: `attack-pattern--ce0687a0-e692-4b77-964a-0784a8e54ff1`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1588>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0042 | Resource Development | `resource-development` |

## Technique Description

Adversaries may buy and/or steal capabilities that can be used during targeting. Rather than developing their own capabilities in-house, adversaries may purchase, freely download, or steal them. Activities may include the acquisition of malware, software (including licenses), exploits, certificates, and information relating to vulnerabilities. Adversaries may obtain capabilities to support their operations throughout numerous phases of the adversary lifecycle.

In addition to downloading free malware, software, and exploits from the internet, adversaries may purchase these capabilities from third-party entities. Third-party entities can include technology companies that specialize in malware and exploits, criminal marketplaces, or from individuals.

In addition to purchasing capabilities, adversaries may steal capabilities from third-party entities (including other adversaries). This can include stealing software licenses, malware, SSL/TLS and code-signing certificates, or raiding closed databases of vulnerabilities or exploits.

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
| T1588.001 | [[Malware - T1588.001.md\|T1588.001 Malware]] |
| T1588.002 | [[Tool.md\|T1588.002 Tool]] |
| T1588.003 | [[Code Signing Certificates - T1588.003.md\|T1588.003 Code Signing Certificates]] |
| T1588.004 | [[Digital Certificates - T1588.004.md\|T1588.004 Digital Certificates]] |
| T1588.005 | [[Exploits - T1588.005.md\|T1588.005 Exploits]] |
| T1588.006 | [[Vulnerabilities.md\|T1588.006 Vulnerabilities]] |
| T1588.007 | [[Artificial Intelligence.md\|T1588.007 Artificial Intelligence]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1588>

