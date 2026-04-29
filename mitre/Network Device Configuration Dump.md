---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1602.002"
stix_id: "attack-pattern--52759bf1-fe12-4052-ace6-c5b0cf7dd7fd"
type: "sub-technique"
name: "Network Device Configuration Dump"
url: "https://attack.mitre.org/techniques/T1602/002"
parent_attack_id: "T1602"
parent_name: "Data from Configuration Repository"
mitigation_count: 6
subtechnique_count: 0
platforms:
  - "Network Devices"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1031"
    name: "Network Intrusion Prevention"
  - id: "M1037"
    name: "Filter Network Traffic"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1051"
    name: "Update Software"
  - id: "M1054"
    name: "Software Configuration"
---

# Network Device Configuration Dump

## ATT&CK Identity

- ATT&CK ID: `T1602.002`
- STIX ID: `attack-pattern--52759bf1-fe12-4052-ace6-c5b0cf7dd7fd`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1602/002>
- Parent technique: [[Data from Configuration Repository.md|T1602 Data from Configuration Repository]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may access network configuration files to collect sensitive data about the device and the network. The network configuration is a file containing parameters that determine the operation of the device. The device typically stores an in-memory copy of the configuration while operating, and a separate configuration on non-volatile storage to load after device reset. Adversaries can inspect the configuration files to reveal information about the target network and its layout, the network device and its software, or identifying legitimate accounts and credentials for later use.

Adversaries can use common management tools and protocols, such as Simple Network Management Protocol (SNMP) and Smart Install (SMI), to access network configuration files. These tools may be used to query specific data from a configuration repository or configure the device to export the configuration for later analysis.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Network Devices |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1030 | Network Segmentation | Segregate SNMP traffic on a separate management network. |
| M1031 | Network Intrusion Prevention | Configure intrusion prevention devices to detect SNMP queries and commands from unauthorized sources. Create signatures to detect Smart Install (SMI) usage from sources other than trusted director. |
| M1037 | Filter Network Traffic | Apply extended ACLs to block unauthorized protocols outside the trusted network. |
| M1041 | Encrypt Sensitive Information | Configure SNMPv3 to use the highest level of security (authPriv) available. |
| M1051 | Update Software | Keep system images and software updated and migrate to SNMPv3. |
| M1054 | Software Configuration | Allowlist MIB objects and implement SNMP views. Disable Smart Install (SMI) if not used. |

## Mitigation Details

### M1030 Network Segmentation

- Technique-specific note: Segregate SNMP traffic on a separate management network.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1031 Network Intrusion Prevention

- Technique-specific note: Configure intrusion prevention devices to detect SNMP queries and commands from unauthorized sources. Create signatures to detect Smart Install (SMI) usage from sources other than trusted director.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

### M1037 Filter Network Traffic

- Technique-specific note: Apply extended ACLs to block unauthorized protocols outside the trusted network.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Configure SNMPv3 to use the highest level of security (authPriv) available.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1051 Update Software

- Technique-specific note: Keep system images and software updated and migrate to SNMPv3.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

### M1054 Software Configuration

- Technique-specific note: Allowlist MIB objects and implement SNMP views. Disable Smart Install (SMI) if not used.
- General mitigation description: Software configuration refers to making security-focused adjustments to the settings of applications, middleware, databases, or other software to mitigate potential threats. These changes help reduce the attack surface, enforce best practices, and protect sensitive data.
- URL: <https://attack.mitre.org/mitigations/M1054>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1602/002>

