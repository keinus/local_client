---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1200"
stix_id: "attack-pattern--d40239b3-05ff-46d8-9bdd-b46d13463ef9"
type: "technique"
name: "Hardware Additions"
url: "https://attack.mitre.org/techniques/T1200"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Windows"
  - "Linux"
  - "macOS"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1034"
    name: "Limit Hardware Installation"
  - id: "M1035"
    name: "Limit Access to Resource Over Network"
---

# Hardware Additions

## ATT&CK Identity

- ATT&CK ID: `T1200`
- STIX ID: `attack-pattern--d40239b3-05ff-46d8-9bdd-b46d13463ef9`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1200>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may physically introduce computer accessories, networking hardware, or other computing devices into a system or network that can be used as a vector to gain access. Rather than just connecting and distributing payloads via removable storage (i.e. Replication Through Removable Media), more robust hardware additions can be used to introduce new functionalities and/or features into a system that can then be abused.

While public references of usage by threat actors are scarce, many red teams/penetration testers leverage hardware additions for initial access. Commercial and open source products can be leveraged with capabilities such as passive network tapping, network traffic modification (i.e. Adversary-in-the-Middle), keystroke injection, kernel memory reading via DMA, addition of new wireless access points to an existing network, and others.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Linux, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1034 | Limit Hardware Installation | Block unknown devices and accessories by endpoint security configuration and monitoring agent. |
| M1035 | Limit Access to Resource Over Network | Establish network access control policies, such as using device certificates and the 802.1x standard.  Restrict use of DHCP to registered devices to prevent unregistered devices from communicating with trusted systems. |

## Mitigation Details

### M1034 Limit Hardware Installation

- Technique-specific note: Block unknown devices and accessories by endpoint security configuration and monitoring agent.
- General mitigation description: Prevent unauthorized users or groups from installing or using hardware, such as external drives, peripheral devices, or unapproved internal hardware components, by enforcing hardware usage policies and technical controls. This includes disabling USB ports, restricting driver installation, and implementing endpoint security tools to monitor and block unapproved devices.
- URL: <https://attack.mitre.org/mitigations/M1034>

### M1035 Limit Access to Resource Over Network

- Technique-specific note: Establish network access control policies, such as using device certificates and the 802.1x standard. Restrict use of DHCP to registered devices to prevent unregistered devices from communicating with trusted systems.
- General mitigation description: Restrict access to network resources, such as file shares, remote systems, and services, to only those users, accounts, or systems with a legitimate business requirement. This can include employing technologies like network concentrators, RDP gateways, and zero-trust network access (ZTNA) models, alongside hardening services and protocols.
- URL: <https://attack.mitre.org/mitigations/M1035>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1200>

