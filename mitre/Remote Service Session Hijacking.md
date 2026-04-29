---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1563"
stix_id: "attack-pattern--5b0ad6f8-6a16-4966-a4ef-d09ea6e2a9f5"
type: "technique"
name: "Remote Service Session Hijacking"
url: "https://attack.mitre.org/techniques/T1563"
parent_attack_id: ""
parent_name: ""
mitigation_count: 5
subtechnique_count: 2
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1027"
    name: "Password Policies"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# Remote Service Session Hijacking

## ATT&CK Identity

- ATT&CK ID: `T1563`
- STIX ID: `attack-pattern--5b0ad6f8-6a16-4966-a4ef-d09ea6e2a9f5`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1563>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may take control of preexisting sessions with remote services to move laterally in an environment. Users may use valid credentials to log into a service specifically designed to accept remote connections, such as telnet, SSH, and RDP. When a user logs into a service, a session will be established that will allow them to maintain a continuous interaction with that service.

Adversaries may commandeer these sessions to carry out actions on remote systems. Remote Service Session Hijacking differs from use of Remote Services because it hijacks an existing session rather than creating a new session using Valid Accounts.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit remote user permissions if remote access is necessary. |
| M1026 | Privileged Account Management | Do not allow remote access to services as a privileged account unless necessary. |
| M1027 | Password Policies | Set and enforce secure password policies for accounts. |
| M1030 | Network Segmentation | Enable firewall rules to block unnecessary traffic between network security zones within a network. |
| M1042 | Disable or Remove Feature or Program | Disable the remote service (ex: SSH, RDP, etc.) if it is unnecessary. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit remote user permissions if remote access is necessary.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1026 Privileged Account Management

- Technique-specific note: Do not allow remote access to services as a privileged account unless necessary.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1027 Password Policies

- Technique-specific note: Set and enforce secure password policies for accounts.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1030 Network Segmentation

- Technique-specific note: Enable firewall rules to block unnecessary traffic between network security zones within a network.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Disable the remote service (ex: SSH, RDP, etc.) if it is unnecessary.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1563.001 | [[SSH Hijacking.md\|T1563.001 SSH Hijacking]] |
| T1563.002 | [[RDP Hijacking.md\|T1563.002 RDP Hijacking]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1563>

