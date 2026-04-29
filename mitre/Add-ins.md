---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1137.006"
stix_id: "attack-pattern--34f1d81d-fe88-4f97-bd3b-a3164536255d"
type: "sub-technique"
name: "Add-ins"
url: "https://attack.mitre.org/techniques/T1137/006"
parent_attack_id: "T1137"
parent_name: "Office Application Startup"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Windows"
  - "Office Suite"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
---

# Add-ins

## ATT&CK Identity

- ATT&CK ID: `T1137.006`
- STIX ID: `attack-pattern--34f1d81d-fe88-4f97-bd3b-a3164536255d`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1137/006>
- Parent technique: [[Office Application Startup.md|T1137 Office Application Startup]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may abuse Microsoft Office add-ins to obtain persistence on a compromised system. Office add-ins can be used to add functionality to Office programs.  There are different types of add-ins that can be used by the various Office products; including Word/Excel add-in Libraries (WLL/XLL), VBA add-ins, Office Component Object Model (COM) add-ins, automation add-ins, VBA Editor (VBE), Visual Studio Tools for Office (VSTO) add-ins, and Outlook add-ins.

Add-ins can be used to obtain persistence because they can be set to execute code when an Office application starts.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1040 | Behavior Prevention on Endpoint | On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent Office applications from creating child processes and from writing potentially malicious executable content to disk. |

## Mitigation Details

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent Office applications from creating child processes and from writing potentially malicious executable content to disk.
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
- Technique URL: <https://attack.mitre.org/techniques/T1137/006>

