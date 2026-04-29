---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1578"
stix_id: "attack-pattern--144e007b-e638-431d-a894-45d90c54ab90"
type: "technique"
name: "Modify Cloud Compute Infrastructure"
url: "https://attack.mitre.org/techniques/T1578"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 5
platforms:
  - "IaaS"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1047"
    name: "Audit"
---

# Modify Cloud Compute Infrastructure

## ATT&CK Identity

- ATT&CK ID: `T1578`
- STIX ID: `attack-pattern--144e007b-e638-431d-a894-45d90c54ab90`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1578>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

An adversary may attempt to modify a cloud account's compute service infrastructure to evade defenses. A modification to the compute service infrastructure can include the creation, deletion, or modification of one or more components such as compute instances, virtual machines, and snapshots.

Permissions gained from the modification of infrastructure components may bypass restrictions that prevent access to existing infrastructure. Modifying infrastructure components may also allow an adversary to evade detection and remove evidence of their presence.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit permissions for creating, deleting, and otherwise altering compute components in accordance with least privilege. Organizations should limit the number of users within the organization with an IAM role that has administrative privileges, strive to reduce all permanent privileged role assignments, and conduct periodic entitlement reviews on IAM users, roles and policies. |
| M1047 | Audit | Routinely monitor user permissions to ensure only the expected users have the capability to modify cloud compute infrastructure components. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit permissions for creating, deleting, and otherwise altering compute components in accordance with least privilege. Organizations should limit the number of users within the organization with an IAM role that has administrative privileges, strive to reduce all permanent privileged role assignments, and conduct periodic entitlement reviews on IAM users, roles and policies.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1047 Audit

- Technique-specific note: Routinely monitor user permissions to ensure only the expected users have the capability to modify cloud compute infrastructure components.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1578.001 | [[Create Snapshot.md\|T1578.001 Create Snapshot]] |
| T1578.002 | [[Create Cloud Instance.md\|T1578.002 Create Cloud Instance]] |
| T1578.003 | [[Delete Cloud Instance.md\|T1578.003 Delete Cloud Instance]] |
| T1578.004 | [[Revert Cloud Instance.md\|T1578.004 Revert Cloud Instance]] |
| T1578.005 | [[Modify Cloud Compute Configurations.md\|T1578.005 Modify Cloud Compute Configurations]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1578>

