---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1027.014"
stix_id: "attack-pattern--b577dfc1-0177-4522-8d5a-782127c8592b"
type: "sub-technique"
name: "Polymorphic Code"
url: "https://attack.mitre.org/techniques/T1027/014"
parent_attack_id: "T1027"
parent_name: "Obfuscated Files or Information"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Windows"
  - "macOS"
  - "Linux"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
  - id: "M1049"
    name: "Antivirus/Antimalware"
---

# Polymorphic Code

## ATT&CK Identity

- ATT&CK ID: `T1027.014`
- STIX ID: `attack-pattern--b577dfc1-0177-4522-8d5a-782127c8592b`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1027/014>
- Parent technique: [[Obfuscated Files or Information.md|T1027 Obfuscated Files or Information]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may utilize polymorphic code (also known as metamorphic or mutating code) to evade detection. Polymorphic code is a type of software capable of changing its runtime footprint during code execution. With each execution of the software, the code is mutated into a different version of itself that achieves the same purpose or objective as the original. This functionality enables the malware to evade traditional signature-based defenses, such as antivirus and antimalware tools.
Other obfuscation techniques can be used in conjunction with polymorphic code to accomplish the intended effects, including using mutation engines to conduct actions such as Software Packing, Command Obfuscation, or Encrypted/Encoded File.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, macOS, Linux |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1040 | Behavior Prevention on Endpoint | On Windows 10+, enable Attack Surface Reduction (ASR) rules to prevent execution of potentially obfuscated payloads |
| M1049 | Antivirus/Antimalware | Anti-virus can be used to automatically detect and quarantine suspicious files. Employment of advanced anti-malware techniques that make use of technologies like machine learning and behavior-based mechanisms to conduct signature-less malware detection will also be more effective than traditional indicator-based detection methods. |

## Mitigation Details

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10+, enable Attack Surface Reduction (ASR) rules to prevent execution of potentially obfuscated payloads
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

### M1049 Antivirus/Antimalware

- Technique-specific note: Anti-virus can be used to automatically detect and quarantine suspicious files. Employment of advanced anti-malware techniques that make use of technologies like machine learning and behavior-based mechanisms to conduct signature-less malware detection will also be more effective than traditional indicator-based detection methods.
- General mitigation description: Antivirus/Antimalware solutions utilize signatures, heuristics, and behavioral analysis to detect, block, and remediate malicious software, including viruses, trojans, ransomware, and spyware. These solutions continuously monitor endpoints and systems for known malicious patterns and suspicious behaviors that indicate compromise. Antivirus/Antimalware software should be deployed across all devices, with automated updates to ensure protection against the latest threats.
- URL: <https://attack.mitre.org/mitigations/M1049>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1027/014>

