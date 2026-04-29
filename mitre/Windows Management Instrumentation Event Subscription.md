---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1546.003"
stix_id: "attack-pattern--910906dd-8c0a-475a-9cc1-5e029e2fad58"
type: "sub-technique"
name: "Windows Management Instrumentation Event Subscription"
url: "https://attack.mitre.org/techniques/T1546/003"
parent_attack_id: "T1546"
parent_name: "Event Triggered Execution"
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
---

# Windows Management Instrumentation Event Subscription

## ATT&CK Identity

- ATT&CK ID: `T1546.003`
- STIX ID: `attack-pattern--910906dd-8c0a-475a-9cc1-5e029e2fad58`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1546/003>
- Parent technique: [[Event Triggered Execution.md|T1546 Event Triggered Execution]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may establish persistence and elevate privileges by executing malicious content triggered by a Windows Management Instrumentation (WMI) event subscription. WMI can be used to install event filters, providers, consumers, and bindings that execute code when a defined event occurs. Examples of events that may be subscribed to are the wall clock time, user login, or the computer's uptime.

Adversaries may use the capabilities of WMI to subscribe to an event and execute arbitrary code when that event occurs, providing persistence on a system. Adversaries may also compile WMI scripts – using `mofcomp.exe`  –into Windows Management Object (MOF) files (.mof extension) that can be used to create a malicious subscription.

WMI subscription execution is proxied by the WMI Provider Host process (WmiPrvSe.exe) and thus may result in elevated SYSTEM privileges.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | By default, only administrators are allowed to connect remotely using WMI; restrict other users that are allowed to connect, or disallow all users from connecting remotely to WMI. |
| M1026 | Privileged Account Management | Prevent credential overlap across systems of administrator and privileged accounts. |
| M1040 | Behavior Prevention on Endpoint | On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent malware from abusing WMI to attain persistence. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: By default, only administrators are allowed to connect remotely using WMI; restrict other users that are allowed to connect, or disallow all users from connecting remotely to WMI.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1026 Privileged Account Management

- Technique-specific note: Prevent credential overlap across systems of administrator and privileged accounts.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent malware from abusing WMI to attain persistence.
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1546/003>

