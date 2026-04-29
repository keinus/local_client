---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1049"
stix_id: "attack-pattern--7e150503-88e7-4861-866b-ff1ac82c4475"
type: "technique"
name: "System Network Connections Discovery"
url: "https://attack.mitre.org/techniques/T1049"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "Windows"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "ESXi"
tactics:
  - id: "TA0007"
    name: "Discovery"
    shortname: "discovery"
mitigations:
  []
---

# System Network Connections Discovery

## ATT&CK Identity

- ATT&CK ID: `T1049`
- STIX ID: `attack-pattern--7e150503-88e7-4861-866b-ff1ac82c4475`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1049>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0007 | Discovery | `discovery` |

## Technique Description

Adversaries may attempt to get a listing of network connections to or from the compromised system they are currently accessing or from remote systems by querying for information over the network.

An adversary who gains access to a system that is part of a cloud-based environment may map out Virtual Private Clouds or Virtual Networks in order to determine what systems and services are connected. The actions performed are likely the same types of discovery techniques depending on the operating system, but the resulting information may include details about the networked cloud environment relevant to the adversary's goals. Cloud providers may have different ways in which their virtual networks operate. Similarly, adversaries who gain access to network devices may also perform similar discovery activities to gather information about connected systems and services.

Utilities and commands that acquire this information include netstat, "net use," and "net session" with Net. In Mac and Linux, netstat and <code>lsof</code> can be used to list current connections. <code>who -a</code> and <code>w</code> can be used to show which users are currently logged in, similar to "net session". Additionally, built-in features native to network devices and Network Device CLI may be used (e.g. <code>show ip sockets</code>, <code>show tcp brief</code>). On ESXi servers, the command `esxi network ip connection list` can be used to list active network connections.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, IaaS, Linux, macOS, Network Devices, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1049>

