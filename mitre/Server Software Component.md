---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1505"
stix_id: "attack-pattern--d456de47-a16f-4e46-8980-e67478a12dcb"
type: "technique"
name: "Server Software Component"
url: "https://attack.mitre.org/techniques/T1505"
parent_attack_id: ""
parent_name: ""
mitigation_count: 7
subtechnique_count: 6
platforms:
  - "Windows"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "ESXi"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1024"
    name: "Restrict Registry Permissions"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1045"
    name: "Code Signing"
  - id: "M1046"
    name: "Boot Integrity"
  - id: "M1047"
    name: "Audit"
---

# Server Software Component

## ATT&CK Identity

- ATT&CK ID: `T1505`
- STIX ID: `attack-pattern--d456de47-a16f-4e46-8980-e67478a12dcb`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1505>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may abuse legitimate extensible development features of servers to establish persistent access to systems. Enterprise server applications may include features that allow developers to write and install software or scripts to extend the functionality of the main application. Adversaries may install malicious components to extend and abuse server applications.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Linux, macOS, Network Devices, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Enforce the principle of least privilege by limiting privileges of user accounts so only authorized accounts can modify and/or add server software components. |
| M1024 | Restrict Registry Permissions | Consider using Group Policy to configure and block modifications to service and other critical server parameters in the Registry. |
| M1026 | Privileged Account Management | Do not allow administrator accounts that have permissions to add component software on these services to be used for day-to-day operations that may expose them to potential adversaries on unprivileged systems. |
| M1042 | Disable or Remove Feature or Program | Consider disabling software components from servers when possible to prevent abuse by adversaries. |
| M1045 | Code Signing | Ensure all application component binaries are signed by the correct application developers. |
| M1046 | Boot Integrity | Enabling secure boot allows validation of software and drivers during initial system boot. |
| M1047 | Audit | Regularly check component software on critical services that adversaries may target for persistence to verify the integrity of the systems and identify if unexpected changes have been made. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Enforce the principle of least privilege by limiting privileges of user accounts so only authorized accounts can modify and/or add server software components.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1024 Restrict Registry Permissions

- Technique-specific note: Consider using Group Policy to configure and block modifications to service and other critical server parameters in the Registry.
- General mitigation description: Restricting registry permissions involves configuring access control settings for sensitive registry keys and hives to ensure that only authorized users or processes can make modifications. By limiting access, organizations can prevent unauthorized changes that adversaries might use for persistence, privilege escalation, or defense evasion.
- URL: <https://attack.mitre.org/mitigations/M1024>

### M1026 Privileged Account Management

- Technique-specific note: Do not allow administrator accounts that have permissions to add component software on these services to be used for day-to-day operations that may expose them to potential adversaries on unprivileged systems.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Consider disabling software components from servers when possible to prevent abuse by adversaries.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1045 Code Signing

- Technique-specific note: Ensure all application component binaries are signed by the correct application developers.
- General mitigation description: Code Signing is a security process that ensures the authenticity and integrity of software by digitally signing executables, scripts, and other code artifacts. It prevents untrusted or malicious code from executing by verifying the digital signatures against trusted sources. Code signing protects against tampering, impersonation, and distribution of unauthorized or malicious software, forming a critical defense against supply chain and software exploitation attacks.
- URL: <https://attack.mitre.org/mitigations/M1045>

### M1046 Boot Integrity

- Technique-specific note: Enabling secure boot allows validation of software and drivers during initial system boot.
- General mitigation description: Boot Integrity ensures that a system starts securely by verifying the integrity of its boot process, operating system, and associated components. This mitigation focuses on leveraging secure boot mechanisms, hardware-rooted trust, and runtime integrity checks to prevent tampering during the boot sequence. It is designed to thwart adversaries attempting to modify system firmware, bootloaders, or critical OS components.
- URL: <https://attack.mitre.org/mitigations/M1046>

### M1047 Audit

- Technique-specific note: Regularly check component software on critical services that adversaries may target for persistence to verify the integrity of the systems and identify if unexpected changes have been made.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1505.001 | [[SQL Stored Procedures.md\|T1505.001 SQL Stored Procedures]] |
| T1505.002 | [[Transport Agent.md\|T1505.002 Transport Agent]] |
| T1505.003 | [[Web Shell.md\|T1505.003 Web Shell]] |
| T1505.004 | [[IIS Components.md\|T1505.004 IIS Components]] |
| T1505.005 | [[Terminal Services DLL.md\|T1505.005 Terminal Services DLL]] |
| T1505.006 | [[vSphere Installation Bundles.md\|T1505.006 vSphere Installation Bundles]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1505>

