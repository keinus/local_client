---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1072"
stix_id: "attack-pattern--92a78814-b191-47ca-909c-1ccfe3777414"
type: "technique"
name: "Software Deployment Tools"
url: "https://attack.mitre.org/techniques/T1072"
parent_attack_id: ""
parent_name: ""
mitigation_count: 10
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "SaaS"
  - "Windows"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1015"
    name: "Active Directory Configuration"
  - id: "M1017"
    name: "User Training"
  - id: "M1018"
    name: "User Account Management"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1027"
    name: "Password Policies"
  - id: "M1029"
    name: "Remote Data Storage"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1032"
    name: "Multi-factor Authentication"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1051"
    name: "Update Software"
---

# Software Deployment Tools

## ATT&CK Identity

- ATT&CK ID: `T1072`
- STIX ID: `attack-pattern--92a78814-b191-47ca-909c-1ccfe3777414`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1072>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may gain access to and use centralized software suites installed within an enterprise to execute commands and move laterally through the network. Configuration management and software deployment applications may be used in an enterprise network or cloud environment for routine administration purposes. These systems may also be integrated into CI/CD pipelines. Examples of such solutions include: SCCM, HBSS, Altiris, AWS Systems Manager, Microsoft Intune, Azure Arc, and GCP Deployment Manager.

Access to network-wide or enterprise-wide endpoint management software may enable an adversary to achieve remote code execution on all connected systems. The access may be used to laterally move to other systems, gather information, or cause a specific effect, such as wiping the hard drives on all endpoints.

SaaS-based configuration management services may allow for broad Cloud Administration Command on cloud-hosted instances, as well as the execution of arbitrary commands on on-premises endpoints. For example, Microsoft Configuration Manager allows Global or Intune Administrators to run scripts as SYSTEM on on-premises devices joined to Entra ID. Such services may also utilize Web Protocols to communicate back to adversary owned infrastructure.

Network infrastructure devices may also have configuration management tools that can be similarly abused by adversaries.

The permissions required for this action vary by system configuration; local credentials may be sufficient with direct access to the third-party system, or specific domain credentials may be required. However, the system may require an administrative account to log in or to access specific functionality.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Network Devices, SaaS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1015 | Active Directory Configuration | Ensure proper system and access isolation for critical network systems through use of group policy. |
| M1017 | User Training | Have a strict approval policy for use of deployment systems. |
| M1018 | User Account Management | Ensure that any accounts used by third-party providers to access these systems are traceable to the third-party and are not used throughout the network or used by other third-party providers in the same environment. Ensure there are regular reviews of accounts provisioned to these systems to verify continued business need, and ensure there is governance to trace de-provisioning of access that is no longer required. Ensure proper system and access isolation for critical network systems through use of account privilege separation. |
| M1026 | Privileged Account Management | Grant access to application deployment systems only to a limited number of authorized administrators. |
| M1027 | Password Policies | Verify that account credentials that may be used to access deployment systems are unique and not used throughout the enterprise network. |
| M1029 | Remote Data Storage | If the application deployment system can be configured to deploy only signed binaries, then ensure that the trusted signing certificates are not co-located with the application deployment system and are instead located on a system that cannot be accessed remotely or to which remote access is tightly controlled. |
| M1030 | Network Segmentation | Ensure proper system isolation for critical network systems through use of firewalls. |
| M1032 | Multi-factor Authentication | Ensure proper system and access isolation for critical network systems through use of multi-factor authentication. |
| M1033 | Limit Software Installation | Restrict the use of third-party software suites installed within an enterprise network. |
| M1051 | Update Software | Patch deployment systems regularly to prevent potential remote access through Exploitation for Privilege Escalation. |

## Mitigation Details

### M1015 Active Directory Configuration

- Technique-specific note: Ensure proper system and access isolation for critical network systems through use of group policy.
- General mitigation description: Implement robust Active Directory (AD) configurations using group policies to secure user accounts, control access, and minimize the attack surface. AD configurations enable centralized control over account settings, logon policies, and permissions, reducing the risk of unauthorized access and lateral movement within the network.
- URL: <https://attack.mitre.org/mitigations/M1015>

### M1017 User Training

- Technique-specific note: Have a strict approval policy for use of deployment systems.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1018 User Account Management

- Technique-specific note: Ensure that any accounts used by third-party providers to access these systems are traceable to the third-party and are not used throughout the network or used by other third-party providers in the same environment. Ensure there are regular reviews of accounts provisioned to these systems to verify continued business need, and ensure there is governance to trace de-provisioning of access that is no longer required. Ensure proper system and access isolation for critical network systems through use of account privilege separation.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1026 Privileged Account Management

- Technique-specific note: Grant access to application deployment systems only to a limited number of authorized administrators.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1027 Password Policies

- Technique-specific note: Verify that account credentials that may be used to access deployment systems are unique and not used throughout the enterprise network.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1029 Remote Data Storage

- Technique-specific note: If the application deployment system can be configured to deploy only signed binaries, then ensure that the trusted signing certificates are not co-located with the application deployment system and are instead located on a system that cannot be accessed remotely or to which remote access is tightly controlled.
- General mitigation description: Remote Data Storage focuses on moving critical data, such as security logs and sensitive files, to secure, off-host locations to minimize unauthorized access, tampering, or destruction by adversaries. By leveraging remote storage solutions, organizations enhance the protection of forensic evidence, sensitive information, and monitoring data.
- URL: <https://attack.mitre.org/mitigations/M1029>

### M1030 Network Segmentation

- Technique-specific note: Ensure proper system isolation for critical network systems through use of firewalls.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1032 Multi-factor Authentication

- Technique-specific note: Ensure proper system and access isolation for critical network systems through use of multi-factor authentication.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

### M1033 Limit Software Installation

- Technique-specific note: Restrict the use of third-party software suites installed within an enterprise network.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1051 Update Software

- Technique-specific note: Patch deployment systems regularly to prevent potential remote access through Exploitation for Privilege Escalation.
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
- Technique URL: <https://attack.mitre.org/techniques/T1072>

