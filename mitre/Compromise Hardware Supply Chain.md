---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1195.003"
stix_id: "attack-pattern--39131305-9282-45e4-ac3b-591d2d4fc3ef"
type: "sub-technique"
name: "Compromise Hardware Supply Chain"
url: "https://attack.mitre.org/techniques/T1195/003"
parent_attack_id: "T1195"
parent_name: "Supply Chain Compromise"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1046"
    name: "Boot Integrity"
---

# Compromise Hardware Supply Chain

## ATT&CK Identity

- ATT&CK ID: `T1195.003`
- STIX ID: `attack-pattern--39131305-9282-45e4-ac3b-591d2d4fc3ef`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1195/003>
- Parent technique: [[Supply Chain Compromise.md|T1195 Supply Chain Compromise]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may manipulate hardware components in products prior to receipt by a final consumer for the purpose of data or system compromise. By modifying hardware or firmware in the supply chain, adversaries can insert a backdoor into consumer networks that may be difficult to detect and give the adversary a high degree of control over the system. Hardware backdoors may be inserted into various devices, such as servers, workstations, network infrastructure, or peripherals.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1046 | Boot Integrity | Use Trusted Platform Module technology and a secure or trusted boot process to prevent system integrity from being compromised. Check the integrity of the existing BIOS or EFI to determine if it is vulnerable to modification. |

## Mitigation Details

### M1046 Boot Integrity

- Technique-specific note: Use Trusted Platform Module technology and a secure or trusted boot process to prevent system integrity from being compromised. Check the integrity of the existing BIOS or EFI to determine if it is vulnerable to modification.
- General mitigation description: Boot Integrity ensures that a system starts securely by verifying the integrity of its boot process, operating system, and associated components. This mitigation focuses on leveraging secure boot mechanisms, hardware-rooted trust, and runtime integrity checks to prevent tampering during the boot sequence. It is designed to thwart adversaries attempting to modify system firmware, bootloaders, or critical OS components.
- URL: <https://attack.mitre.org/mitigations/M1046>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1195/003>

