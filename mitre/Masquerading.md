---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1036"
stix_id: "attack-pattern--42e8de7b-37b2-4258-905a-6897815e58e0"
type: "technique"
name: "Masquerading"
url: "https://attack.mitre.org/techniques/T1036"
parent_attack_id: ""
parent_name: ""
mitigation_count: 8
subtechnique_count: 12
platforms:
  - "Containers"
  - "ESXi"
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1018"
    name: "User Account Management"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
  - id: "M1045"
    name: "Code Signing"
  - id: "M1047"
    name: "Audit"
  - id: "M1049"
    name: "Antivirus/Antimalware"
---

# Masquerading

## ATT&CK Identity

- ATT&CK ID: `T1036`
- STIX ID: `attack-pattern--42e8de7b-37b2-4258-905a-6897815e58e0`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1036>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may attempt to manipulate features of their artifacts to make them appear legitimate or benign to users and/or security tools. Masquerading occurs when the name or location of an object, legitimate or malicious, is manipulated or abused for the sake of evading defenses and observation. This may include manipulating file metadata, tricking users into misidentifying the file type, and giving legitimate task or service names.

Renaming abusable system utilities to evade security monitoring is also a form of Masquerading.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Containers, ESXi, Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Train users not to open email attachments or click unknown links (URLs). Such training fosters more secure habits within your organization and will limit many of the risks. |
| M1018 | User Account Management | Consider defining and enforcing a naming convention for user accounts to more easily spot generic account names that do not fit the typical schema. |
| M1022 | Restrict File and Directory Permissions | Use file system access controls to protect folders such as C:\\Windows\\System32. |
| M1038 | Execution Prevention | Use tools that restrict program execution via application control by attributes other than file name for common operating system utilities that are needed. |
| M1040 | Behavior Prevention on Endpoint | Implement security controls on the endpoint, such as a Host Intrusion Prevention System (HIPS), to identify and prevent execution of potentially malicious files (such as those with mismatching file signatures). |
| M1045 | Code Signing | Require signed binaries. |
| M1047 | Audit | Audit user accounts to ensure that each one has a defined purpose. |
| M1049 | Antivirus/Antimalware | Anti-virus can be used to automatically quarantine suspicious files. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Train users not to open email attachments or click unknown links (URLs). Such training fosters more secure habits within your organization and will limit many of the risks.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1018 User Account Management

- Technique-specific note: Consider defining and enforcing a naming convention for user accounts to more easily spot generic account names that do not fit the typical schema.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Use file system access controls to protect folders such as C:\\Windows\\System32.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1038 Execution Prevention

- Technique-specific note: Use tools that restrict program execution via application control by attributes other than file name for common operating system utilities that are needed.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: Implement security controls on the endpoint, such as a Host Intrusion Prevention System (HIPS), to identify and prevent execution of potentially malicious files (such as those with mismatching file signatures).
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

### M1045 Code Signing

- Technique-specific note: Require signed binaries.
- General mitigation description: Code Signing is a security process that ensures the authenticity and integrity of software by digitally signing executables, scripts, and other code artifacts. It prevents untrusted or malicious code from executing by verifying the digital signatures against trusted sources. Code signing protects against tampering, impersonation, and distribution of unauthorized or malicious software, forming a critical defense against supply chain and software exploitation attacks.
- URL: <https://attack.mitre.org/mitigations/M1045>

### M1047 Audit

- Technique-specific note: Audit user accounts to ensure that each one has a defined purpose.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1049 Antivirus/Antimalware

- Technique-specific note: Anti-virus can be used to automatically quarantine suspicious files.
- General mitigation description: Antivirus/Antimalware solutions utilize signatures, heuristics, and behavioral analysis to detect, block, and remediate malicious software, including viruses, trojans, ransomware, and spyware. These solutions continuously monitor endpoints and systems for known malicious patterns and suspicious behaviors that indicate compromise. Antivirus/Antimalware software should be deployed across all devices, with automated updates to ensure protection against the latest threats.
- URL: <https://attack.mitre.org/mitigations/M1049>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1036.001 | [[Invalid Code Signature.md\|T1036.001 Invalid Code Signature]] |
| T1036.002 | [[Right-to-Left Override.md\|T1036.002 Right-to-Left Override]] |
| T1036.003 | [[Rename Legitimate Utilities.md\|T1036.003 Rename Legitimate Utilities]] |
| T1036.004 | [[Masquerade Task or Service.md\|T1036.004 Masquerade Task or Service]] |
| T1036.005 | [[Match Legitimate Resource Name or Location.md\|T1036.005 Match Legitimate Resource Name or Location]] |
| T1036.006 | [[Space after Filename.md\|T1036.006 Space after Filename]] |
| T1036.007 | [[Double File Extension.md\|T1036.007 Double File Extension]] |
| T1036.008 | [[Masquerade File Type.md\|T1036.008 Masquerade File Type]] |
| T1036.009 | [[Break Process Trees.md\|T1036.009 Break Process Trees]] |
| T1036.010 | [[Masquerade Account Name.md\|T1036.010 Masquerade Account Name]] |
| T1036.011 | [[Overwrite Process Arguments.md\|T1036.011 Overwrite Process Arguments]] |
| T1036.012 | [[Browser Fingerprint.md\|T1036.012 Browser Fingerprint]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1036>

