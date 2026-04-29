---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1070"
stix_id: "attack-pattern--799ace7f-e227-4411-baa0-8868704f2a69"
type: "technique"
name: "Indicator Removal"
url: "https://attack.mitre.org/techniques/T1070"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 10
platforms:
  - "Containers"
  - "ESXi"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Office Suite"
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1029"
    name: "Remote Data Storage"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
---

# Indicator Removal

## ATT&CK Identity

- ATT&CK ID: `T1070`
- STIX ID: `attack-pattern--799ace7f-e227-4411-baa0-8868704f2a69`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1070>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may delete or modify artifacts generated within systems to remove evidence of their presence or hinder defenses. Various artifacts may be created by an adversary or something that can be attributed to an adversary’s actions. Typically these artifacts are used as defensive indicators related to monitored events, such as strings from downloaded files, logs that are generated from user actions, and other data analyzed by defenders. Location, format, and type of artifact (such as command or login history) are often specific to each platform.

Removal of these indicators may interfere with event collection, reporting, or other processes used to detect intrusion activity. This may compromise the integrity of security solutions by causing notable events to go unreported. This activity may also impede forensic analysis and incident response, due to lack of sufficient data to determine what occurred.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Containers, ESXi, Linux, macOS, Network Devices, Office Suite, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Protect generated event files that are stored locally with proper permissions and authentication and limit opportunities for adversaries to increase privileges by preventing Privilege Escalation opportunities. |
| M1029 | Remote Data Storage | Automatically forward events to a log server or data repository to prevent conditions in which the adversary can locate and manipulate data on the local system. When possible, minimize time delay on event reporting to avoid prolonged storage on the local system. |
| M1041 | Encrypt Sensitive Information | Obfuscate/encrypt event files locally and in transit to avoid giving feedback to an adversary. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Protect generated event files that are stored locally with proper permissions and authentication and limit opportunities for adversaries to increase privileges by preventing Privilege Escalation opportunities.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1029 Remote Data Storage

- Technique-specific note: Automatically forward events to a log server or data repository to prevent conditions in which the adversary can locate and manipulate data on the local system. When possible, minimize time delay on event reporting to avoid prolonged storage on the local system.
- General mitigation description: Remote Data Storage focuses on moving critical data, such as security logs and sensitive files, to secure, off-host locations to minimize unauthorized access, tampering, or destruction by adversaries. By leveraging remote storage solutions, organizations enhance the protection of forensic evidence, sensitive information, and monitoring data.
- URL: <https://attack.mitre.org/mitigations/M1029>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Obfuscate/encrypt event files locally and in transit to avoid giving feedback to an adversary.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1070.001 | [[Clear Windows Event Logs.md\|T1070.001 Clear Windows Event Logs]] |
| T1070.002 | [[Clear Linux or Mac System Logs.md\|T1070.002 Clear Linux or Mac System Logs]] |
| T1070.003 | [[Clear Command History.md\|T1070.003 Clear Command History]] |
| T1070.004 | [[File Deletion.md\|T1070.004 File Deletion]] |
| T1070.005 | [[Network Share Connection Removal.md\|T1070.005 Network Share Connection Removal]] |
| T1070.006 | [[Timestomp.md\|T1070.006 Timestomp]] |
| T1070.007 | [[Clear Network Connection History and Configurations.md\|T1070.007 Clear Network Connection History and Configurations]] |
| T1070.008 | [[Clear Mailbox Data.md\|T1070.008 Clear Mailbox Data]] |
| T1070.009 | [[Clear Persistence.md\|T1070.009 Clear Persistence]] |
| T1070.010 | [[Relocate Malware.md\|T1070.010 Relocate Malware]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1070>

