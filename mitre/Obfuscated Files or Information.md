---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1027"
stix_id: "attack-pattern--b3d682b6-98f2-4fb0-aa3b-b4df007ca70a"
type: "technique"
name: "Obfuscated Files or Information"
url: "https://attack.mitre.org/techniques/T1027"
parent_attack_id: ""
parent_name: ""
mitigation_count: 4
subtechnique_count: 17
platforms:
  - "ESXi"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
  - id: "M1047"
    name: "Audit"
  - id: "M1049"
    name: "Antivirus/Antimalware"
---

# Obfuscated Files or Information

## ATT&CK Identity

- ATT&CK ID: `T1027`
- STIX ID: `attack-pattern--b3d682b6-98f2-4fb0-aa3b-b4df007ca70a`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1027>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may attempt to make an executable or file difficult to discover or analyze by encrypting, encoding, or otherwise obfuscating its contents on the system or in transit. This is common behavior that can be used across different platforms and the network to evade defenses.

Payloads may be compressed, archived, or encrypted in order to avoid detection. These payloads may be used during Initial Access or later to mitigate detection. Sometimes a user's action may be required to open and Deobfuscate/Decode Files or Information for User Execution. The user may also be required to input a password to open a password protected compressed/encrypted file that was provided by the adversary.  Adversaries may also use compressed or archived scripts, such as JavaScript.

Portions of files can also be encoded to hide the plain-text strings that would otherwise help defenders with discovery.  Payloads may also be split into separate, seemingly benign files that only reveal malicious functionality when reassembled.

Adversaries may also abuse Command Obfuscation to obscure commands executed from payloads or directly via Command and Scripting Interpreter. Environment variables, aliases, characters, and other platform/language specific semantics can be used to evade signature based detections and application control mechanisms.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, Linux, macOS, Network Devices, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Ensure that a finite amount of ingress points to a software deployment system exist with restricted access for those required to allow and enable newly deployed software. |
| M1040 | Behavior Prevention on Endpoint | On Windows 10+, enable Attack Surface Reduction (ASR) rules to prevent execution of potentially obfuscated payloads. |
| M1047 | Audit | Consider periodic review of common fileless storage locations (such as the Registry or WMI repository) to potentially identify abnormal and malicious data. |
| M1049 | Antivirus/Antimalware | Anti-virus can be used to automatically detect and quarantine suspicious files. Consider utilizing the Antimalware Scan Interface (AMSI) on Windows 10+ to analyze commands after being processed/interpreted. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Ensure that a finite amount of ingress points to a software deployment system exist with restricted access for those required to allow and enable newly deployed software.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10+, enable Attack Surface Reduction (ASR) rules to prevent execution of potentially obfuscated payloads.
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

### M1047 Audit

- Technique-specific note: Consider periodic review of common fileless storage locations (such as the Registry or WMI repository) to potentially identify abnormal and malicious data.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1049 Antivirus/Antimalware

- Technique-specific note: Anti-virus can be used to automatically detect and quarantine suspicious files. Consider utilizing the Antimalware Scan Interface (AMSI) on Windows 10+ to analyze commands after being processed/interpreted.
- General mitigation description: Antivirus/Antimalware solutions utilize signatures, heuristics, and behavioral analysis to detect, block, and remediate malicious software, including viruses, trojans, ransomware, and spyware. These solutions continuously monitor endpoints and systems for known malicious patterns and suspicious behaviors that indicate compromise. Antivirus/Antimalware software should be deployed across all devices, with automated updates to ensure protection against the latest threats.
- URL: <https://attack.mitre.org/mitigations/M1049>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1027.001 | [[Binary Padding.md\|T1027.001 Binary Padding]] |
| T1027.002 | [[Software Packing.md\|T1027.002 Software Packing]] |
| T1027.003 | [[Steganography - T1027.003.md\|T1027.003 Steganography]] |
| T1027.004 | [[Compile After Delivery.md\|T1027.004 Compile After Delivery]] |
| T1027.005 | [[Indicator Removal from Tools.md\|T1027.005 Indicator Removal from Tools]] |
| T1027.006 | [[HTML Smuggling.md\|T1027.006 HTML Smuggling]] |
| T1027.007 | [[Dynamic API Resolution.md\|T1027.007 Dynamic API Resolution]] |
| T1027.008 | [[Stripped Payloads.md\|T1027.008 Stripped Payloads]] |
| T1027.009 | [[Embedded Payloads.md\|T1027.009 Embedded Payloads]] |
| T1027.010 | [[Command Obfuscation.md\|T1027.010 Command Obfuscation]] |
| T1027.011 | [[Fileless Storage.md\|T1027.011 Fileless Storage]] |
| T1027.012 | [[LNK Icon Smuggling.md\|T1027.012 LNK Icon Smuggling]] |
| T1027.013 | [[Encrypted - Encoded File.md\|T1027.013 Encrypted/Encoded File]] |
| T1027.014 | [[Polymorphic Code.md\|T1027.014 Polymorphic Code]] |
| T1027.015 | [[Compression.md\|T1027.015 Compression]] |
| T1027.016 | [[Junk Code Insertion.md\|T1027.016 Junk Code Insertion]] |
| T1027.017 | [[SVG Smuggling.md\|T1027.017 SVG Smuggling]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1027>

