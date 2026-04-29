---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1059"
stix_id: "attack-pattern--7385dfaf-6886-4229-9ecd-6fd678040830"
type: "technique"
name: "Command and Scripting Interpreter"
url: "https://attack.mitre.org/techniques/T1059"
parent_attack_id: ""
parent_name: ""
mitigation_count: 9
subtechnique_count: 13
platforms:
  - "ESXi"
  - "IaaS"
  - "Identity Provider"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Office Suite"
  - "Windows"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
mitigations:
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1045"
    name: "Code Signing"
  - id: "M1047"
    name: "Audit"
  - id: "M1049"
    name: "Antivirus/Antimalware"
---

# Command and Scripting Interpreter

## ATT&CK Identity

- ATT&CK ID: `T1059`
- STIX ID: `attack-pattern--7385dfaf-6886-4229-9ecd-6fd678040830`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1059>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |

## Technique Description

Adversaries may abuse command and script interpreters to execute commands, scripts, or binaries. These interfaces and languages provide ways of interacting with computer systems and are a common feature across many different platforms. Most systems come with some built-in command-line interface and scripting capabilities, for example, macOS and Linux distributions include some flavor of Unix Shell while Windows installations include the Windows Command Shell and PowerShell.

There are also cross-platform interpreters such as Python, as well as those commonly associated with client applications such as JavaScript and Visual Basic.

Adversaries may abuse these technologies in various ways as a means of executing arbitrary commands. Commands and scripts can be embedded in Initial Access payloads delivered to victims as lure documents or as secondary payloads downloaded from an existing C2. Adversaries may also execute commands through interactive terminals/shells, as well as utilize various Remote Services in order to achieve remote Execution.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, IaaS, Identity Provider, Linux, macOS, Network Devices, Office Suite, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1021 | Restrict Web-Based Content | Script blocking extensions can help prevent the execution of scripts and HTA files that may commonly be used during the exploitation process. For malicious code served up through ads, adblockers can help prevent that code from executing in the first place. |
| M1026 | Privileged Account Management | When PowerShell is necessary, consider restricting PowerShell execution policy to administrators. Be aware that there are methods of bypassing the PowerShell execution policy, depending on environment configuration.<br><br>PowerShell JEA (Just Enough Administration) may also be used to sandbox administration and limit what commands admins/users can execute through remote PowerShell sessions. |
| M1033 | Limit Software Installation | Prevent user installation of unrequired command and scripting interpreters. |
| M1038 | Execution Prevention | Use application control where appropriate. For example, PowerShell Constrained Language mode can be used to restrict access to sensitive or otherwise dangerous language elements such as those used to execute arbitrary Windows APIs or files (e.g., `Add-Type`). |
| M1040 | Behavior Prevention on Endpoint | On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent Visual Basic and JavaScript scripts from executing potentially malicious downloaded content . |
| M1042 | Disable or Remove Feature or Program | Disable or remove any unnecessary or unused shells or interpreters. |
| M1045 | Code Signing | Where possible, only permit execution of signed scripts. |
| M1047 | Audit | Inventory systems for unauthorized command and scripting interpreter installations. |
| M1049 | Antivirus/Antimalware | Anti-virus can be used to automatically quarantine suspicious files. |

## Mitigation Details

### M1021 Restrict Web-Based Content

- Technique-specific note: Script blocking extensions can help prevent the execution of scripts and HTA files that may commonly be used during the exploitation process. For malicious code served up through ads, adblockers can help prevent that code from executing in the first place.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1026 Privileged Account Management

- Technique-specific note: When PowerShell is necessary, consider restricting PowerShell execution policy to administrators. Be aware that there are methods of bypassing the PowerShell execution policy, depending on environment configuration. PowerShell JEA (Just Enough Administration) may also be used to sandbox administration and limit what commands admins/users can execute through remote PowerShell sessions.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1033 Limit Software Installation

- Technique-specific note: Prevent user installation of unrequired command and scripting interpreters.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1038 Execution Prevention

- Technique-specific note: Use application control where appropriate. For example, PowerShell Constrained Language mode can be used to restrict access to sensitive or otherwise dangerous language elements such as those used to execute arbitrary Windows APIs or files (e.g., `Add-Type`).
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent Visual Basic and JavaScript scripts from executing potentially malicious downloaded content .
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Disable or remove any unnecessary or unused shells or interpreters.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1045 Code Signing

- Technique-specific note: Where possible, only permit execution of signed scripts.
- General mitigation description: Code Signing is a security process that ensures the authenticity and integrity of software by digitally signing executables, scripts, and other code artifacts. It prevents untrusted or malicious code from executing by verifying the digital signatures against trusted sources. Code signing protects against tampering, impersonation, and distribution of unauthorized or malicious software, forming a critical defense against supply chain and software exploitation attacks.
- URL: <https://attack.mitre.org/mitigations/M1045>

### M1047 Audit

- Technique-specific note: Inventory systems for unauthorized command and scripting interpreter installations.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1049 Antivirus/Antimalware

- Technique-specific note: Anti-virus can be used to automatically quarantine suspicious files.
- General mitigation description: Antivirus/Antimalware solutions utilize signatures, heuristics, and behavioral analysis to detect, block, and remediate malicious software, including viruses, trojans, ransomware, and spyware. These solutions continuously monitor endpoints and systems for known malicious patterns and suspicious behaviors that indicate compromise. Antivirus/Antimalware software should be deployed across all devices, with automated updates to ensure protection against the latest threats.
- URL: <https://attack.mitre.org/mitigations/M1049>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1059.001 | [[PowerShell.md\|T1059.001 PowerShell]] |
| T1059.002 | [[AppleScript.md\|T1059.002 AppleScript]] |
| T1059.003 | [[Windows Command Shell.md\|T1059.003 Windows Command Shell]] |
| T1059.004 | [[Unix Shell.md\|T1059.004 Unix Shell]] |
| T1059.005 | [[Visual Basic.md\|T1059.005 Visual Basic]] |
| T1059.006 | [[Python.md\|T1059.006 Python]] |
| T1059.007 | [[JavaScript.md\|T1059.007 JavaScript]] |
| T1059.008 | [[Network Device CLI.md\|T1059.008 Network Device CLI]] |
| T1059.009 | [[Cloud API.md\|T1059.009 Cloud API]] |
| T1059.010 | [[AutoHotKey & AutoIT.md\|T1059.010 AutoHotKey & AutoIT]] |
| T1059.011 | [[Lua.md\|T1059.011 Lua]] |
| T1059.012 | [[Hypervisor CLI.md\|T1059.012 Hypervisor CLI]] |
| T1059.013 | [[Container CLI - API.md\|T1059.013 Container CLI/API]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1059>

