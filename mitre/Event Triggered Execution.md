---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1546"
stix_id: "attack-pattern--b6301b64-ef57-4cce-bb0b-77026f14a8db"
type: "technique"
name: "Event Triggered Execution"
url: "https://attack.mitre.org/techniques/T1546"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 18
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
  - "SaaS"
  - "IaaS"
  - "Office Suite"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1051"
    name: "Update Software"
---

# Event Triggered Execution

## ATT&CK Identity

- ATT&CK ID: `T1546`
- STIX ID: `attack-pattern--b6301b64-ef57-4cce-bb0b-77026f14a8db`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1546>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may establish persistence and/or elevate privileges using system mechanisms that trigger execution based on specific events. Various operating systems have means to monitor and subscribe to events such as logons or other user activity such as running specific applications/binaries. Cloud environments may also support various functions and services that monitor and can be invoked in response to specific cloud events.

Adversaries may abuse these mechanisms as a means of maintaining persistent access to a victim via repeatedly executing malicious code. After gaining access to a victim system, adversaries may create/modify event triggers to point to malicious content that will be executed whenever the event trigger is invoked.

Since the execution can be proxied by an account with higher permissions, such as SYSTEM or service accounts, an adversary may be able to abuse these triggered execution mechanisms to escalate their privileges.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows, SaaS, IaaS, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Manage the creation, modification, use, and permissions associated to privileged accounts, including SYSTEM and root. |
| M1051 | Update Software | Perform regular software updates to mitigate exploitation risk. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Manage the creation, modification, use, and permissions associated to privileged accounts, including SYSTEM and root.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1051 Update Software

- Technique-specific note: Perform regular software updates to mitigate exploitation risk.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1546.001 | [[Change Default File Association.md\|T1546.001 Change Default File Association]] |
| T1546.002 | [[Screensaver.md\|T1546.002 Screensaver]] |
| T1546.003 | [[Windows Management Instrumentation Event Subscription.md\|T1546.003 Windows Management Instrumentation Event Subscription]] |
| T1546.004 | [[Unix Shell Configuration Modification.md\|T1546.004 Unix Shell Configuration Modification]] |
| T1546.005 | [[Trap.md\|T1546.005 Trap]] |
| T1546.006 | [[LC_LOAD_DYLIB Addition.md\|T1546.006 LC_LOAD_DYLIB Addition]] |
| T1546.007 | [[Netsh Helper DLL.md\|T1546.007 Netsh Helper DLL]] |
| T1546.008 | [[Accessibility Features.md\|T1546.008 Accessibility Features]] |
| T1546.009 | [[AppCert DLLs.md\|T1546.009 AppCert DLLs]] |
| T1546.010 | [[AppInit DLLs.md\|T1546.010 AppInit DLLs]] |
| T1546.011 | [[Application Shimming.md\|T1546.011 Application Shimming]] |
| T1546.012 | [[Image File Execution Options Injection.md\|T1546.012 Image File Execution Options Injection]] |
| T1546.013 | [[PowerShell Profile.md\|T1546.013 PowerShell Profile]] |
| T1546.014 | [[Emond.md\|T1546.014 Emond]] |
| T1546.015 | [[Component Object Model Hijacking.md\|T1546.015 Component Object Model Hijacking]] |
| T1546.016 | [[Installer Packages.md\|T1546.016 Installer Packages]] |
| T1546.017 | [[Udev Rules.md\|T1546.017 Udev Rules]] |
| T1546.018 | [[Python Startup Hooks.md\|T1546.018 Python Startup Hooks]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1546>

