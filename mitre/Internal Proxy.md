---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1090.001"
stix_id: "attack-pattern--f6dacc85-b37d-458e-b58d-74fc4bbf5755"
type: "sub-technique"
name: "Internal Proxy"
url: "https://attack.mitre.org/techniques/T1090/001"
parent_attack_id: "T1090"
parent_name: "Proxy"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Linux"
  - "Network Devices"
  - "Windows"
  - "macOS"
  - "ESXi"
tactics:
  - id: "TA0011"
    name: "Command and Control"
    shortname: "command-and-control"
mitigations:
  - id: "M1031"
    name: "Network Intrusion Prevention"
---

# Internal Proxy

## ATT&CK Identity

- ATT&CK ID: `T1090.001`
- STIX ID: `attack-pattern--f6dacc85-b37d-458e-b58d-74fc4bbf5755`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1090/001>
- Parent technique: [[Proxy.md|T1090 Proxy]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0011 | Command and Control | `command-and-control` |

## Technique Description

Adversaries may use an internal proxy to direct command and control traffic between two or more systems in a compromised environment. Many tools exist that enable traffic redirection through proxies or port redirection, including HTRAN, ZXProxy, and ZXPortMap.  Adversaries use internal proxies to manage command and control communications inside a compromised environment, to reduce the number of simultaneous outbound network connections, to provide resiliency in the face of connection loss, or to ride over existing trusted communications paths between infected systems to avoid suspicion. Internal proxy connections may use common peer-to-peer (p2p) networking protocols, such as SMB, to better blend in with the environment.

By using a compromised internal system as a proxy, adversaries may conceal the true destination of C2 traffic while reducing the need for numerous connections to external systems.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Network Devices, Windows, macOS, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1031 | Network Intrusion Prevention | Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level. Signatures are often for unique indicators within protocols and may be based on the specific C2 protocol used by a particular adversary or tool, and will likely be different across various malware families and versions. Adversaries will likely change tool C2 signatures over time or construct protocols in such a way as to avoid detection by common defensive tools. |

## Mitigation Details

### M1031 Network Intrusion Prevention

- Technique-specific note: Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level. Signatures are often for unique indicators within protocols and may be based on the specific C2 protocol used by a particular adversary or tool, and will likely be different across various malware families and versions. Adversaries will likely change tool C2 signatures over time or construct protocols in such a way as to avoid detection by common defensive tools.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1090/001>

