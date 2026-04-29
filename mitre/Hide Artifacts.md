---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1564"
stix_id: "attack-pattern--22905430-4901-4c2a-84f6-98243cb173f8"
type: "technique"
name: "Hide Artifacts"
url: "https://attack.mitre.org/techniques/T1564"
parent_attack_id: ""
parent_name: ""
mitigation_count: 4
subtechnique_count: 14
platforms:
  - "Linux"
  - "Office Suite"
  - "Windows"
  - "macOS"
  - "ESXi"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1013"
    name: "Application Developer Guidance"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1047"
    name: "Audit"
  - id: "M1049"
    name: "Antivirus/Antimalware"
---

# Hide Artifacts

## ATT&CK Identity

- ATT&CK ID: `T1564`
- STIX ID: `attack-pattern--22905430-4901-4c2a-84f6-98243cb173f8`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1564>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may attempt to hide artifacts associated with their behaviors to evade detection. Operating systems may have features to hide various artifacts, such as important system files and administrative task execution, to avoid disrupting user work environments and prevent users from changing files or features on the system. Adversaries may abuse these features to hide artifacts such as files, directories, user accounts, or other system activity to evade detection.

Adversaries may also attempt to hide artifacts associated with malicious behavior by creating computing regions that are isolated from common security instrumentation, such as through the use of virtualization technology.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Office Suite, Windows, macOS, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1013 | Application Developer Guidance | Application developers should consider limiting the requirements for custom or otherwise difficult to manage file/folder exclusions. Where possible, install applications to trusted system folder paths that are already protected by restricted file and directory permissions. |
| M1033 | Limit Software Installation | Restrict the installation of software that may be abused to create hidden desktops, such as hVNC, to user groups that require it. |
| M1047 | Audit | Periodically audit virtual machines for abnormalities. |
| M1049 | Antivirus/Antimalware | Review and audit file/folder exclusions, and limit scope of exclusions to only what is required where possible. |

## Mitigation Details

### M1013 Application Developer Guidance

- Technique-specific note: Application developers should consider limiting the requirements for custom or otherwise difficult to manage file/folder exclusions. Where possible, install applications to trusted system folder paths that are already protected by restricted file and directory permissions.
- General mitigation description: Application Developer Guidance focuses on providing developers with the knowledge, tools, and best practices needed to write secure code, reduce vulnerabilities, and implement secure design principles. By integrating security throughout the software development lifecycle (SDLC), this mitigation aims to prevent the introduction of exploitable weaknesses in applications, systems, and APIs.
- URL: <https://attack.mitre.org/mitigations/M1013>

### M1033 Limit Software Installation

- Technique-specific note: Restrict the installation of software that may be abused to create hidden desktops, such as hVNC, to user groups that require it.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1047 Audit

- Technique-specific note: Periodically audit virtual machines for abnormalities.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1049 Antivirus/Antimalware

- Technique-specific note: Review and audit file/folder exclusions, and limit scope of exclusions to only what is required where possible.
- General mitigation description: Antivirus/Antimalware solutions utilize signatures, heuristics, and behavioral analysis to detect, block, and remediate malicious software, including viruses, trojans, ransomware, and spyware. These solutions continuously monitor endpoints and systems for known malicious patterns and suspicious behaviors that indicate compromise. Antivirus/Antimalware software should be deployed across all devices, with automated updates to ensure protection against the latest threats.
- URL: <https://attack.mitre.org/mitigations/M1049>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1564.001 | [[Hidden Files and Directories.md\|T1564.001 Hidden Files and Directories]] |
| T1564.002 | [[Hidden Users.md\|T1564.002 Hidden Users]] |
| T1564.003 | [[Hidden Window.md\|T1564.003 Hidden Window]] |
| T1564.004 | [[NTFS File Attributes.md\|T1564.004 NTFS File Attributes]] |
| T1564.005 | [[Hidden File System.md\|T1564.005 Hidden File System]] |
| T1564.006 | [[Run Virtual Instance.md\|T1564.006 Run Virtual Instance]] |
| T1564.007 | [[VBA Stomping.md\|T1564.007 VBA Stomping]] |
| T1564.008 | [[Email Hiding Rules.md\|T1564.008 Email Hiding Rules]] |
| T1564.009 | [[Resource Forking.md\|T1564.009 Resource Forking]] |
| T1564.010 | [[Process Argument Spoofing.md\|T1564.010 Process Argument Spoofing]] |
| T1564.011 | [[Ignore Process Interrupts.md\|T1564.011 Ignore Process Interrupts]] |
| T1564.012 | [[File - Path Exclusions.md\|T1564.012 File/Path Exclusions]] |
| T1564.013 | [[Bind Mounts.md\|T1564.013 Bind Mounts]] |
| T1564.014 | [[Extended Attributes.md\|T1564.014 Extended Attributes]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1564>

