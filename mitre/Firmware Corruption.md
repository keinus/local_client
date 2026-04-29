---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1495"
stix_id: "attack-pattern--f5bb433e-bdf6-4781-84bc-35e97e43be89"
type: "technique"
name: "Firmware Corruption"
url: "https://attack.mitre.org/techniques/T1495"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Windows"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1046"
    name: "Boot Integrity"
  - id: "M1051"
    name: "Update Software"
---

# Firmware Corruption

## ATT&CK Identity

- ATT&CK ID: `T1495`
- STIX ID: `attack-pattern--f5bb433e-bdf6-4781-84bc-35e97e43be89`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1495>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may overwrite or corrupt the flash memory contents of system BIOS or other firmware in devices attached to a system in order to render them inoperable or unable to boot, thus denying the availability to use the devices and/or the system. Firmware is software that is loaded and executed from non-volatile memory on hardware devices in order to initialize and manage device functionality. These devices may include the motherboard, hard drive, or video cards.

In general, adversaries may manipulate, overwrite, or corrupt firmware in order to deny the use of the system or devices. For example, corruption of firmware responsible for loading the operating system for network devices may render the network devices inoperable. Depending on the device, this attack may also result in Data Destruction.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Network Devices, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Prevent adversary access to privileged accounts or access necessary to replace system firmware. |
| M1046 | Boot Integrity | Check the integrity of the existing BIOS and device firmware to determine if it is vulnerable to modification. |
| M1051 | Update Software | Patch the BIOS and other firmware as necessary to prevent successful use of known vulnerabilities. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Prevent adversary access to privileged accounts or access necessary to replace system firmware.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1046 Boot Integrity

- Technique-specific note: Check the integrity of the existing BIOS and device firmware to determine if it is vulnerable to modification.
- General mitigation description: Boot Integrity ensures that a system starts securely by verifying the integrity of its boot process, operating system, and associated components. This mitigation focuses on leveraging secure boot mechanisms, hardware-rooted trust, and runtime integrity checks to prevent tampering during the boot sequence. It is designed to thwart adversaries attempting to modify system firmware, bootloaders, or critical OS components.
- URL: <https://attack.mitre.org/mitigations/M1046>

### M1051 Update Software

- Technique-specific note: Patch the BIOS and other firmware as necessary to prevent successful use of known vulnerabilities.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1495>

