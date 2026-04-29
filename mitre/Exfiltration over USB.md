---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1052.001"
stix_id: "attack-pattern--a3e1e6c5-9c74-4fc0-a16c-a9d228c17829"
type: "sub-technique"
name: "Exfiltration over USB"
url: "https://attack.mitre.org/techniques/T1052/001"
parent_attack_id: "T1052"
parent_name: "Exfiltration Over Physical Medium"
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Linux"
  - "Windows"
  - "macOS"
tactics:
  - id: "TA0010"
    name: "Exfiltration"
    shortname: "exfiltration"
mitigations:
  - id: "M1034"
    name: "Limit Hardware Installation"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1057"
    name: "Data Loss Prevention"
---

# Exfiltration over USB

## ATT&CK Identity

- ATT&CK ID: `T1052.001`
- STIX ID: `attack-pattern--a3e1e6c5-9c74-4fc0-a16c-a9d228c17829`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1052/001>
- Parent technique: [[Exfiltration Over Physical Medium.md|T1052 Exfiltration Over Physical Medium]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0010 | Exfiltration | `exfiltration` |

## Technique Description

Adversaries may attempt to exfiltrate data over a USB connected physical device. In certain circumstances, such as an air-gapped network compromise, exfiltration could occur via a USB device introduced by a user. The USB device could be used as the final exfiltration point or to hop between otherwise disconnected systems.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Windows, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1034 | Limit Hardware Installation | Limit the use of USB devices and removable media within a network. |
| M1042 | Disable or Remove Feature or Program | Disable Autorun if it is unnecessary.  Disallow or restrict removable media at an organizational policy level if they are not required for business operations. |
| M1057 | Data Loss Prevention | Data loss prevention can detect and block sensitive data being copied to USB devices. |

## Mitigation Details

### M1034 Limit Hardware Installation

- Technique-specific note: Limit the use of USB devices and removable media within a network.
- General mitigation description: Prevent unauthorized users or groups from installing or using hardware, such as external drives, peripheral devices, or unapproved internal hardware components, by enforcing hardware usage policies and technical controls. This includes disabling USB ports, restricting driver installation, and implementing endpoint security tools to monitor and block unapproved devices.
- URL: <https://attack.mitre.org/mitigations/M1034>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Disable Autorun if it is unnecessary. Disallow or restrict removable media at an organizational policy level if they are not required for business operations.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1057 Data Loss Prevention

- Technique-specific note: Data loss prevention can detect and block sensitive data being copied to USB devices.
- General mitigation description: Data Loss Prevention (DLP) involves implementing strategies and technologies to identify, categorize, monitor, and control the movement of sensitive data within an organization. This includes protecting data formats indicative of Personally Identifiable Information (PII), intellectual property, or financial data from unauthorized access, transmission, or exfiltration. DLP solutions integrate with network, endpoint, and cloud platforms to enforce security policies and prevent accidental or malicious data leaks.
- URL: <https://attack.mitre.org/mitigations/M1057>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1052/001>

