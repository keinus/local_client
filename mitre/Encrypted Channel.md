---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1573"
stix_id: "attack-pattern--b8902400-e6c5-4ba2-95aa-2d35b442b118"
type: "technique"
name: "Encrypted Channel"
url: "https://attack.mitre.org/techniques/T1573"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 2
platforms:
  - "ESXi"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Windows"
tactics:
  - id: "TA0011"
    name: "Command and Control"
    shortname: "command-and-control"
mitigations:
  - id: "M1020"
    name: "SSL/TLS Inspection"
  - id: "M1031"
    name: "Network Intrusion Prevention"
---

# Encrypted Channel

## ATT&CK Identity

- ATT&CK ID: `T1573`
- STIX ID: `attack-pattern--b8902400-e6c5-4ba2-95aa-2d35b442b118`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1573>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0011 | Command and Control | `command-and-control` |

## Technique Description

Adversaries may employ an encryption algorithm to conceal command and control traffic rather than relying on any inherent protections provided by a communication protocol. Despite the use of a secure algorithm, these implementations may be vulnerable to reverse engineering if secret keys are encoded and/or generated within malware samples/configuration files.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, Linux, macOS, Network Devices, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1020 | SSL/TLS Inspection | SSL/TLS inspection can be used to see the contents of encrypted sessions to look for network-based indicators of malware communication protocols. |
| M1031 | Network Intrusion Prevention | Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level. |

## Mitigation Details

### M1020 SSL/TLS Inspection

- Technique-specific note: SSL/TLS inspection can be used to see the contents of encrypted sessions to look for network-based indicators of malware communication protocols.
- General mitigation description: SSL/TLS inspection involves decrypting encrypted network traffic to examine its content for signs of malicious activity. This capability is crucial for detecting threats that use encryption to evade detection, such as phishing, malware, or data exfiltration. After inspection, the traffic is re-encrypted and forwarded to its destination.
- URL: <https://attack.mitre.org/mitigations/M1020>

### M1031 Network Intrusion Prevention

- Technique-specific note: Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1573.001 | [[Symmetric Cryptography.md\|T1573.001 Symmetric Cryptography]] |
| T1573.002 | [[Asymmetric Cryptography.md\|T1573.002 Asymmetric Cryptography]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1573>

