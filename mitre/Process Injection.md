---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1055"
stix_id: "attack-pattern--43e7dc91-05b2-474c-b9ac-2ed4fe101f4d"
type: "technique"
name: "Process Injection"
url: "https://attack.mitre.org/techniques/T1055"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 12
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
---

# Process Injection

## ATT&CK Identity

- ATT&CK ID: `T1055`
- STIX ID: `attack-pattern--43e7dc91-05b2-474c-b9ac-2ed4fe101f4d`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1055>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0004 | Privilege Escalation | `privilege-escalation` |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may inject code into processes in order to evade process-based defenses as well as possibly elevate privileges. Process injection is a method of executing arbitrary code in the address space of a separate live process. Running code in the context of another process may allow access to the process's memory, system/network resources, and possibly elevated privileges. Execution via process injection may also evade detection from security products since the execution is masked under a legitimate process.

There are many different ways to inject code into a process, many of which abuse legitimate functionalities. These implementations exist for every major OS but are typically platform specific.

More sophisticated samples may perform multiple process injections to segment modules and further evade detection, utilizing named pipes or other inter-process communication (IPC) mechanisms as a communication channel.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Utilize Yama (ex: /proc/sys/kernel/yama/ptrace_scope) to mitigate ptrace based process injection by restricting the use of ptrace to privileged users only. Other mitigation controls involve the deployment of security kernel modules that provide advanced access control and process restrictions such as SELinux, grsecurity, and AppArmor. |
| M1040 | Behavior Prevention on Endpoint | Some endpoint security solutions can be configured to block some types of process injection based on common sequences of behavior that occur during the injection process. For example, on Windows 10, Attack Surface Reduction (ASR) rules may prevent Office applications from code injection. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Utilize Yama (ex: /proc/sys/kernel/yama/ptrace_scope) to mitigate ptrace based process injection by restricting the use of ptrace to privileged users only. Other mitigation controls involve the deployment of security kernel modules that provide advanced access control and process restrictions such as SELinux, grsecurity, and AppArmor.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: Some endpoint security solutions can be configured to block some types of process injection based on common sequences of behavior that occur during the injection process. For example, on Windows 10, Attack Surface Reduction (ASR) rules may prevent Office applications from code injection.
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1055.001 | [[Dynamic-link Library Injection.md\|T1055.001 Dynamic-link Library Injection]] |
| T1055.002 | [[Portable Executable Injection.md\|T1055.002 Portable Executable Injection]] |
| T1055.003 | [[Thread Execution Hijacking.md\|T1055.003 Thread Execution Hijacking]] |
| T1055.004 | [[Asynchronous Procedure Call.md\|T1055.004 Asynchronous Procedure Call]] |
| T1055.005 | [[Thread Local Storage.md\|T1055.005 Thread Local Storage]] |
| T1055.008 | [[Ptrace System Calls.md\|T1055.008 Ptrace System Calls]] |
| T1055.009 | [[Proc Memory.md\|T1055.009 Proc Memory]] |
| T1055.011 | [[Extra Window Memory Injection.md\|T1055.011 Extra Window Memory Injection]] |
| T1055.012 | [[Process Hollowing.md\|T1055.012 Process Hollowing]] |
| T1055.013 | [[Process Doppelgänging.md\|T1055.013 Process Doppelgänging]] |
| T1055.014 | [[VDSO Hijacking.md\|T1055.014 VDSO Hijacking]] |
| T1055.015 | [[ListPlanting.md\|T1055.015 ListPlanting]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1055>

