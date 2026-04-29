---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1589.003"
stix_id: "attack-pattern--76551c52-b111-4884-bc47-ff3e728f0156"
type: "sub-technique"
name: "Employee Names"
url: "https://attack.mitre.org/techniques/T1589/003"
parent_attack_id: "T1589"
parent_name: "Gather Victim Identity Information"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "PRE"
tactics:
  - id: "TA0043"
    name: "Reconnaissance"
    shortname: "reconnaissance"
mitigations:
  - id: "M1056"
    name: "Pre-compromise"
---

# Employee Names

## ATT&CK Identity

- ATT&CK ID: `T1589.003`
- STIX ID: `attack-pattern--76551c52-b111-4884-bc47-ff3e728f0156`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1589/003>
- Parent technique: [[Gather Victim Identity Information.md|T1589 Gather Victim Identity Information]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0043 | Reconnaissance | `reconnaissance` |

## Technique Description

Adversaries may gather employee names that can be used during targeting. Employee names be used to derive email addresses as well as to help guide other reconnaissance efforts and/or craft more-believable lures.

Adversaries may easily gather employee names, since they may be readily available and exposed via online or other accessible data sets (ex: Social Media or Search Victim-Owned Websites). Gathering this information may reveal opportunities for other forms of reconnaissance (ex: Search Open Websites/Domains or Phishing for Information), establishing operational resources (ex: Compromise Accounts), and/or initial access (ex: Phishing or Valid Accounts).

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | PRE |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1056 | Pre-compromise | This technique cannot be easily mitigated with preventive controls since it is based on behaviors performed outside of the scope of enterprise defenses and controls. Efforts should focus on minimizing the amount and sensitivity of data available to external parties. |

## Mitigation Details

### M1056 Pre-compromise

- Technique-specific note: This technique cannot be easily mitigated with preventive controls since it is based on behaviors performed outside of the scope of enterprise defenses and controls. Efforts should focus on minimizing the amount and sensitivity of data available to external parties.
- General mitigation description: Pre-compromise mitigations involve proactive measures and defenses implemented to prevent adversaries from successfully identifying and exploiting weaknesses during the Reconnaissance and Resource Development phases of an attack. These activities focus on reducing an organization's attack surface, identify adversarial preparation efforts, and increase the difficulty for attackers to conduct successful operations.
- URL: <https://attack.mitre.org/mitigations/M1056>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1589/003>

