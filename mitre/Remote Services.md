---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1021"
stix_id: "attack-pattern--54a649ff-439a-41a4-9856-8d144a2551ba"
type: "technique"
name: "Remote Services"
url: "https://attack.mitre.org/techniques/T1021"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 8
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
  - "IaaS"
  - "ESXi"
tactics:
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1027"
    name: "Password Policies"
  - id: "M1032"
    name: "Multi-factor Authentication"
  - id: "M1035"
    name: "Limit Access to Resource Over Network"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1047"
    name: "Audit"
---

# Remote Services

## ATT&CK Identity

- ATT&CK ID: `T1021`
- STIX ID: `attack-pattern--54a649ff-439a-41a4-9856-8d144a2551ba`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1021>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may use Valid Accounts to log into a service that accepts remote connections, such as telnet, SSH, and VNC. The adversary may then perform actions as the logged-on user.

In an enterprise environment, servers and workstations can be organized into domains. Domains provide centralized identity management, allowing users to login using one set of credentials across the entire network. If an adversary is able to obtain a set of valid domain credentials, they could login to many different machines using remote access protocols such as secure shell (SSH) or remote desktop protocol (RDP). They could also login to accessible SaaS or IaaS services, such as those that federate their identities to the domain, or management platforms for internal virtualization environments such as VMware vCenter.

Legitimate applications (such as Software Deployment Tools and other administrative programs) may utilize Remote Services to access remote hosts. For example, Apple Remote Desktop (ARD) on macOS is native software used for remote management. ARD leverages a blend of protocols, including VNC to send the screen and control buffers and SSH for secure file transfer. Adversaries can abuse applications such as ARD to gain remote code execution and perform lateral movement. In versions of macOS prior to 10.14, an adversary can escalate an SSH session to an ARD session which enables an adversary to accept TCC (Transparency, Consent, and Control) prompts without user interaction and gain access to data.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows, IaaS, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit the accounts that may use remote services. Limit the permissions for accounts that are at higher risk of compromise; for example, configure SSH so users can only run specific programs. |
| M1027 | Password Policies | Do not reuse local administrator account passwords across systems. Ensure password complexity and uniqueness such that the passwords cannot be cracked or guessed. |
| M1032 | Multi-factor Authentication | Use multi-factor authentication on remote service logons where possible. |
| M1035 | Limit Access to Resource Over Network | Prevent unnecessary remote access to file shares, hypervisors, sensitive systems, etc. Mechanisms to limit access may include use of network concentrators, RDP gateways, etc. |
| M1042 | Disable or Remove Feature or Program | If remote services, such as the ability to make direct connections to cloud virtual machines, are not required, disable these connection types where feasible. On ESXi servers, consider enabling lockdown mode, which disables direct access to an ESXi host and requires that the host be managed remotely using vCenter. |
| M1047 | Audit | Perform audits or scans of systems, permissions, insecure software, insecure configurations, etc. to identify potential weaknesses. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit the accounts that may use remote services. Limit the permissions for accounts that are at higher risk of compromise; for example, configure SSH so users can only run specific programs.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1027 Password Policies

- Technique-specific note: Do not reuse local administrator account passwords across systems. Ensure password complexity and uniqueness such that the passwords cannot be cracked or guessed.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1032 Multi-factor Authentication

- Technique-specific note: Use multi-factor authentication on remote service logons where possible.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

### M1035 Limit Access to Resource Over Network

- Technique-specific note: Prevent unnecessary remote access to file shares, hypervisors, sensitive systems, etc. Mechanisms to limit access may include use of network concentrators, RDP gateways, etc.
- General mitigation description: Restrict access to network resources, such as file shares, remote systems, and services, to only those users, accounts, or systems with a legitimate business requirement. This can include employing technologies like network concentrators, RDP gateways, and zero-trust network access (ZTNA) models, alongside hardening services and protocols.
- URL: <https://attack.mitre.org/mitigations/M1035>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: If remote services, such as the ability to make direct connections to cloud virtual machines, are not required, disable these connection types where feasible. On ESXi servers, consider enabling lockdown mode, which disables direct access to an ESXi host and requires that the host be managed remotely using vCenter.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1047 Audit

- Technique-specific note: Perform audits or scans of systems, permissions, insecure software, insecure configurations, etc. to identify potential weaknesses.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1021.001 | [[Remote Desktop Protocol.md\|T1021.001 Remote Desktop Protocol]] |
| T1021.002 | [[SMB - Windows Admin Shares.md\|T1021.002 SMB/Windows Admin Shares]] |
| T1021.003 | [[Distributed Component Object Model.md\|T1021.003 Distributed Component Object Model]] |
| T1021.004 | [[SSH.md\|T1021.004 SSH]] |
| T1021.005 | [[VNC.md\|T1021.005 VNC]] |
| T1021.006 | [[Windows Remote Management.md\|T1021.006 Windows Remote Management]] |
| T1021.007 | [[Cloud Services.md\|T1021.007 Cloud Services]] |
| T1021.008 | [[Direct Cloud VM Connections.md\|T1021.008 Direct Cloud VM Connections]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1021>

