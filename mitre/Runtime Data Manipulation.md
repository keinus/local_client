---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1565.003"
stix_id: "attack-pattern--32ad5c86-2bcf-47d8-8fdc-d7f3d79a7490"
type: "sub-technique"
name: "Runtime Data Manipulation"
url: "https://attack.mitre.org/techniques/T1565/003"
parent_attack_id: "T1565"
parent_name: "Data Manipulation"
mitigation_count: 2
subtechnique_count: 0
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
  - id: "M1030"
    name: "Network Segmentation"
---

# Runtime Data Manipulation

## ATT&CK Identity

- ATT&CK ID: `T1565.003`
- STIX ID: `attack-pattern--32ad5c86-2bcf-47d8-8fdc-d7f3d79a7490`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1565/003>
- Parent technique: [[Data Manipulation.md|T1565 Data Manipulation]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may modify systems in order to manipulate the data as it is accessed and displayed to an end user, thus threatening the integrity of the data. By manipulating runtime data, adversaries may attempt to affect a business process, organizational understanding, and decision making.

Adversaries may alter application binaries used to display data in order to cause runtime manipulations. Adversaries may also conduct Change Default File Association and Masquerading to cause a similar effect. The type of modification and the impact it will have depends on the target application and process as well as the goals and objectives of the adversary. For complex systems, an adversary would likely need special expertise and possibly access to specialized software related to the system that would typically be gained through a prolonged information gathering campaign in order to have the desired impact.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Prevent critical business and system processes from being replaced, overwritten, or reconfigured to load potentially malicious code. |
| M1030 | Network Segmentation | Identify critical business and system processes that may be targeted by adversaries and work to isolate and secure those systems against unauthorized access and tampering. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Prevent critical business and system processes from being replaced, overwritten, or reconfigured to load potentially malicious code.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1030 Network Segmentation

- Technique-specific note: Identify critical business and system processes that may be targeted by adversaries and work to isolate and secure those systems against unauthorized access and tampering.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1565/003>

