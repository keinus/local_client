---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1136.001"
stix_id: "attack-pattern--635cbe30-392d-4e27-978e-66774357c762"
type: "sub-technique"
name: "Local Account"
url: "https://attack.mitre.org/techniques/T1136/001"
parent_attack_id: "T1136"
parent_name: "Create Account"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
  - "Network Devices"
  - "Containers"
  - "ESXi"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1032"
    name: "Multi-factor Authentication"
---

# Local Account

## ATT&CK Identity

- ATT&CK ID: `T1136.001`
- STIX ID: `attack-pattern--635cbe30-392d-4e27-978e-66774357c762`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1136/001>
- Parent technique: [[Create Account.md|T1136 Create Account]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may create a local account to maintain access to victim systems. Local accounts are those configured by an organization for use by users, remote support, services, or for administration on a single system or service.

For example, with a sufficient level of access, the Windows <code>net user /add</code> command can be used to create a local account.  In Linux, the `useradd` command can be used, while on macOS systems, the <code>dscl -create</code> command can be used. Local accounts may also be added to network devices, often via common Network Device CLI commands such as <code>username</code>, to ESXi servers via `esxcli system account add`, or to Kubernetes clusters using the `kubectl` utility.

Adversaries may also create new local accounts on network firewall management consoles – for example, by exploiting a vulnerable firewall management system, threat actors may be able to establish super-admin accounts that could be used to modify firewall rules and gain further access to the network.

Such accounts may be used to establish secondary credentialed access that do not require persistent remote access tools to be deployed on the system.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows, Network Devices, Containers, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Limit the number of accounts permitted to create other accounts. Limit the usage of local administrator accounts to be used for day-to-day operations that may expose them to potential adversaries. |
| M1032 | Multi-factor Authentication | Use multi-factor authentication for user and privileged accounts. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Limit the number of accounts permitted to create other accounts. Limit the usage of local administrator accounts to be used for day-to-day operations that may expose them to potential adversaries.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1032 Multi-factor Authentication

- Technique-specific note: Use multi-factor authentication for user and privileged accounts.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1136/001>

