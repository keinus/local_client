---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1195.002"
stix_id: "attack-pattern--bd369cd9-abb8-41ce-b5bb-fff23ee86c00"
type: "sub-technique"
name: "Compromise Software Supply Chain"
url: "https://attack.mitre.org/techniques/T1195/002"
parent_attack_id: "T1195"
parent_name: "Supply Chain Compromise"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Linux"
  - "Windows"
  - "macOS"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1016"
    name: "Vulnerability Scanning"
  - id: "M1051"
    name: "Update Software"
---

# Compromise Software Supply Chain

## ATT&CK Identity

- ATT&CK ID: `T1195.002`
- STIX ID: `attack-pattern--bd369cd9-abb8-41ce-b5bb-fff23ee86c00`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1195/002>
- Parent technique: [[Supply Chain Compromise.md|T1195 Supply Chain Compromise]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may manipulate application software prior to receipt by a final consumer for the purpose of data or system compromise. Supply chain compromise of software can take place in a number of ways, including manipulation of the application source code, manipulation of the update/distribution mechanism for that software, or replacing compiled releases with a modified version.

Targeting may be specific to a desired victim set or may be distributed to a broad set of consumers but only move on to additional tactics on specific victims.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Windows, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1016 | Vulnerability Scanning | Continuous monitoring of vulnerability sources and the use of automatic and manual code review tools should also be implemented as well. |
| M1051 | Update Software | A patch management process should be implemented to check unused applications, unmaintained and/or previously vulnerable software, unnecessary features, components, files, and documentation. |

## Mitigation Details

### M1016 Vulnerability Scanning

- Technique-specific note: Continuous monitoring of vulnerability sources and the use of automatic and manual code review tools should also be implemented as well.
- General mitigation description: Vulnerability scanning involves the automated or manual assessment of systems, applications, and networks to identify misconfigurations, unpatched software, or other security weaknesses. The process helps prioritize remediation efforts by classifying vulnerabilities based on risk and impact, reducing the likelihood of exploitation by adversaries.
- URL: <https://attack.mitre.org/mitigations/M1016>

### M1051 Update Software

- Technique-specific note: A patch management process should be implemented to check unused applications, unmaintained and/or previously vulnerable software, unnecessary features, components, files, and documentation.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1195/002>

