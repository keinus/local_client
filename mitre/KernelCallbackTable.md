---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1574.013"
stix_id: "attack-pattern--a4657bc9-d22f-47d2-a7b7-dd6ec33f3dde"
type: "sub-technique"
name: "KernelCallbackTable"
url: "https://attack.mitre.org/techniques/T1574/013"
parent_attack_id: "T1574"
parent_name: "Hijack Execution Flow"
mitigation_count: 1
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
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
---

# KernelCallbackTable

## ATT&CK Identity

- ATT&CK ID: `T1574.013`
- STIX ID: `attack-pattern--a4657bc9-d22f-47d2-a7b7-dd6ec33f3dde`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1574/013>
- Parent technique: [[Hijack Execution Flow.md|T1574 Hijack Execution Flow]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may abuse the <code>KernelCallbackTable</code> of a process to hijack its execution flow in order to run their own payloads. The <code>KernelCallbackTable</code> can be found in the Process Environment Block (PEB) and is initialized to an array of graphic functions available to a GUI process once <code>user32.dll</code> is loaded.

An adversary may hijack the execution flow of a process using the <code>KernelCallbackTable</code> by replacing an original callback function with a malicious payload. Modifying callback functions can be achieved in various ways involving related behaviors such as Reflective Code Loading or Process Injection into another process.

A pointer to the memory address of the <code>KernelCallbackTable</code> can be obtained by locating the PEB (ex: via a call to the <code>NtQueryInformationProcess()</code> Native API function). Once the pointer is located, the <code>KernelCallbackTable</code> can be duplicated, and a function in the table (e.g., <code>fnCOPYDATA</code>) set to the address of a malicious payload (ex: via <code>WriteProcessMemory()</code>). The PEB is then updated with the new address of the table. Once the tampered function is invoked, the malicious payload will be triggered.

The tampered function is typically invoked using a Windows message. After the process is hijacked and malicious code is executed, the <code>KernelCallbackTable</code> may also be restored to its original state by the rest of the malicious payload. Use of the <code>KernelCallbackTable</code> to hijack execution flow may evade detection from security products since the execution can be masked under a legitimate process.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1040 | Behavior Prevention on Endpoint | Some endpoint security solutions can be configured to block some types of behaviors related to process injection/memory tampering based on common sequences of indicators (ex: execution of specific API functions). |

## Mitigation Details

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: Some endpoint security solutions can be configured to block some types of behaviors related to process injection/memory tampering based on common sequences of indicators (ex: execution of specific API functions).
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
- Technique URL: <https://attack.mitre.org/techniques/T1574/013>

