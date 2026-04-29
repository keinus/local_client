---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1565"
stix_id: "attack-pattern--ac9e6b22-11bf-45d7-9181-c1cb08360931"
type: "technique"
name: "Data Manipulation"
url: "https://attack.mitre.org/techniques/T1565"
parent_attack_id: ""
parent_name: ""
mitigation_count: 4
subtechnique_count: 3
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1029"
    name: "Remote Data Storage"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
---

# Data Manipulation

## ATT&CK Identity

- ATT&CK ID: `T1565`
- STIX ID: `attack-pattern--ac9e6b22-11bf-45d7-9181-c1cb08360931`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1565>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may insert, delete, or manipulate data in order to influence external outcomes or hide activity, thus threatening the integrity of the data. By manipulating data, adversaries may attempt to affect a business process, organizational understanding, or decision making.

The type of modification and the impact it will have depends on the target application and process as well as the goals and objectives of the adversary. For complex systems, an adversary would likely need special expertise and possibly access to specialized software related to the system that would typically be gained through a prolonged information gathering campaign in order to have the desired impact.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Ensure least privilege principles are applied to important information resources to reduce exposure to data manipulation risk. |
| M1029 | Remote Data Storage | Consider implementing IT disaster recovery plans that contain procedures for taking regular data backups that can be used to restore organizational data. Ensure backups are stored off system and is protected from common methods adversaries may use to gain access and manipulate backups. |
| M1030 | Network Segmentation | Identify critical business and system processes that may be targeted by adversaries and work to isolate and secure those systems against unauthorized access and tampering. |
| M1041 | Encrypt Sensitive Information | Consider encrypting important information to reduce an adversary’s ability to perform tailored data modifications. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Ensure least privilege principles are applied to important information resources to reduce exposure to data manipulation risk.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1029 Remote Data Storage

- Technique-specific note: Consider implementing IT disaster recovery plans that contain procedures for taking regular data backups that can be used to restore organizational data. Ensure backups are stored off system and is protected from common methods adversaries may use to gain access and manipulate backups.
- General mitigation description: Remote Data Storage focuses on moving critical data, such as security logs and sensitive files, to secure, off-host locations to minimize unauthorized access, tampering, or destruction by adversaries. By leveraging remote storage solutions, organizations enhance the protection of forensic evidence, sensitive information, and monitoring data.
- URL: <https://attack.mitre.org/mitigations/M1029>

### M1030 Network Segmentation

- Technique-specific note: Identify critical business and system processes that may be targeted by adversaries and work to isolate and secure those systems against unauthorized access and tampering.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Consider encrypting important information to reduce an adversary’s ability to perform tailored data modifications.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1565.001 | [[Stored Data Manipulation.md\|T1565.001 Stored Data Manipulation]] |
| T1565.002 | [[Transmitted Data Manipulation.md\|T1565.002 Transmitted Data Manipulation]] |
| T1565.003 | [[Runtime Data Manipulation.md\|T1565.003 Runtime Data Manipulation]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1565>

