---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1562.007"
stix_id: "attack-pattern--77532a55-c283-4cd2-bc5d-2d0b65e9d88c"
type: "sub-technique"
name: "Disable or Modify Cloud Firewall"
url: "https://attack.mitre.org/techniques/T1562/007"
parent_attack_id: "T1562"
parent_name: "Impair Defenses"
mitigation_count: 2
subtechnique_count: 0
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

# Disable or Modify Cloud Firewall

## ATT&CK Identity

- ATT&CK ID: `T1562.007`
- STIX ID: `attack-pattern--77532a55-c283-4cd2-bc5d-2d0b65e9d88c`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1562/007>
- Parent technique: [[Impair Defenses.md|T1562 Impair Defenses]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may disable or modify a firewall within a cloud environment to bypass controls that limit access to cloud resources. Cloud firewalls are separate from system firewalls that are described in Disable or Modify System Firewall.

Cloud environments typically utilize restrictive security groups and firewall rules that only allow network activity from trusted IP addresses via expected ports and protocols. An adversary with appropriate permissions may introduce new firewall rules or policies to allow access into a victim cloud environment and/or move laterally from the cloud control plane to the data plane. For example, an adversary may use a script or utility that creates new ingress rules in existing security groups (or creates new security groups entirely) to allow any TCP/IP connectivity to a cloud-hosted instance. They may also remove networking limitations to support traffic associated with malicious activity (such as cryptomining).

Modifying or disabling a cloud firewall may enable adversary C2 communications, lateral movement, and/or data exfiltration that would otherwise not be allowed. It may also be used to open up resources for Brute Force or Endpoint Denial of Service.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Ensure least privilege principles are applied to Identity and Access Management (IAM) security policies. |
| M1047 | Audit | Routinely check account role permissions to ensure only expected users and roles have permission to modify cloud firewalls. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Ensure least privilege principles are applied to Identity and Access Management (IAM) security policies.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1047 Audit

- Technique-specific note: Routinely check account role permissions to ensure only expected users and roles have permission to modify cloud firewalls.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1562/007>

