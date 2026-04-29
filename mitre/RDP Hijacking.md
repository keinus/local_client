---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1563.002"
stix_id: "attack-pattern--e0033c16-a07e-48aa-8204-7c3ca669998c"
type: "sub-technique"
name: "RDP Hijacking"
url: "https://attack.mitre.org/techniques/T1563/002"
parent_attack_id: "T1563"
parent_name: "Remote Service Session Hijacking"
mitigation_count: 7
subtechnique_count: 0
platforms:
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
  - id: "M1028"
    name: "Operating System Configuration"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1035"
    name: "Limit Access to Resource Over Network"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1047"
    name: "Audit"
---

# RDP Hijacking

## ATT&CK Identity

- ATT&CK ID: `T1563.002`
- STIX ID: `attack-pattern--e0033c16-a07e-48aa-8204-7c3ca669998c`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1563/002>
- Parent technique: [[Remote Service Session Hijacking.md|T1563 Remote Service Session Hijacking]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may hijack a legitimate user’s remote desktop session to move laterally within an environment. Remote desktop is a common feature in operating systems. It allows a user to log into an interactive session with a system desktop graphical user interface on a remote system. Microsoft refers to its implementation of the Remote Desktop Protocol (RDP) as Remote Desktop Services (RDS).

Adversaries may perform RDP session hijacking which involves stealing a legitimate user's remote session. Typically, a user is notified when someone else is trying to steal their session. With System permissions and using Terminal Services Console, `c:\windows\system32\tscon.exe [session number to be stolen]`, an adversary can hijack a session without the need for credentials or prompts to the user. This can be done remotely or locally and with active or disconnected sessions. It can also lead to Remote System Discovery and Privilege Escalation by stealing a Domain Admin or higher privileged account session. All of this can be done by using native Windows commands, but it has also been added as a feature in red teaming tools.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit remote user permissions if remote access is necessary. |
| M1026 | Privileged Account Management | Consider removing the local Administrators group from the list of groups allowed to log in through RDP. |
| M1028 | Operating System Configuration | Change GPOs to define shorter timeouts sessions and maximum amount of time any single session can be active. Change GPOs to specify the maximum amount of time that a disconnected session stays active on the RD session host server. |
| M1030 | Network Segmentation | Enable firewall rules to block RDP traffic between network security zones within a network. |
| M1035 | Limit Access to Resource Over Network | Use remote desktop gateways. |
| M1042 | Disable or Remove Feature or Program | Disable the RDP service if it is unnecessary. |
| M1047 | Audit | Audit the Remote Desktop Users group membership regularly. Remove unnecessary accounts and groups from Remote Desktop Users groups. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit remote user permissions if remote access is necessary.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1026 Privileged Account Management

- Technique-specific note: Consider removing the local Administrators group from the list of groups allowed to log in through RDP.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1028 Operating System Configuration

- Technique-specific note: Change GPOs to define shorter timeouts sessions and maximum amount of time any single session can be active. Change GPOs to specify the maximum amount of time that a disconnected session stays active on the RD session host server.
- General mitigation description: Operating System Configuration involves adjusting system settings and hardening the default configurations of an operating system (OS) to mitigate adversary exploitation and prevent abuse of system functionality. Proper OS configurations address security vulnerabilities, limit attack surfaces, and ensure robust defense against a wide range of techniques.
- URL: <https://attack.mitre.org/mitigations/M1028>

### M1030 Network Segmentation

- Technique-specific note: Enable firewall rules to block RDP traffic between network security zones within a network.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1035 Limit Access to Resource Over Network

- Technique-specific note: Use remote desktop gateways.
- General mitigation description: Restrict access to network resources, such as file shares, remote systems, and services, to only those users, accounts, or systems with a legitimate business requirement. This can include employing technologies like network concentrators, RDP gateways, and zero-trust network access (ZTNA) models, alongside hardening services and protocols.
- URL: <https://attack.mitre.org/mitigations/M1035>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Disable the RDP service if it is unnecessary.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1047 Audit

- Technique-specific note: Audit the Remote Desktop Users group membership regularly. Remove unnecessary accounts and groups from Remote Desktop Users groups.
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
- Technique URL: <https://attack.mitre.org/techniques/T1563/002>

