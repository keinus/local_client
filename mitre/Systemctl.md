---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1569.003"
stix_id: "attack-pattern--4b46767d-4a61-4f30-995e-c19a75c2e536"
type: "sub-technique"
name: "Systemctl"
url: "https://attack.mitre.org/techniques/T1569/003"
parent_attack_id: "T1569"
parent_name: "System Services"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Linux"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
mitigations:
  - id: "M1018"
    name: "User Account Management"
---

# Systemctl

## ATT&CK Identity

- ATT&CK ID: `T1569.003`
- STIX ID: `attack-pattern--4b46767d-4a61-4f30-995e-c19a75c2e536`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1569/003>
- Parent technique: [[System Services.md|T1569 System Services]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |

## Technique Description

Adversaries may abuse systemctl to execute commands or programs. Systemctl is the primary interface for systemd, the Linux init system and service manager. Typically invoked from a shell, Systemctl can also be integrated into scripts or applications.

Adversaries may use systemctl to execute commands or programs as Systemd Services. Common subcommands include: `systemctl start`, `systemctl stop`, `systemctl enable`, `systemctl disable`, and `systemctl status`.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit user access to `systemctl` to only users who have a legitimate need. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit user access to `systemctl` to only users who have a legitimate need.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1569/003>

