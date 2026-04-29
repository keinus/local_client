---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1602"
stix_id: "attack-pattern--0ad7bc5c-235a-4048-944b-3b286676cb74"
type: "technique"
name: "Data from Configuration Repository"
url: "https://attack.mitre.org/techniques/T1602"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 2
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

# Data from Configuration Repository

## ATT&CK Identity

- ATT&CK ID: `T1602`
- STIX ID: `attack-pattern--0ad7bc5c-235a-4048-944b-3b286676cb74`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1602>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may collect data related to managed devices from configuration repositories. Configuration repositories are used by management systems in order to configure, manage, and control data on remote systems. Configuration repositories may also facilitate remote access and administration of devices.

Adversaries may target these repositories in order to collect large quantities of sensitive system administration data. Data from configuration repositories may be exposed by various protocols and software and can store a wide variety of data, much of which may align with adversary Discovery objectives.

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
| M1031 | Network Intrusion Prevention | Configure intrusion prevention devices to detect SNMP queries and commands from unauthorized sources. |
| M1037 | Filter Network Traffic | Apply extended ACLs to block unauthorized protocols outside the trusted network. |
| M1041 | Encrypt Sensitive Information | Configure SNMPv3 to use the highest level of security (authPriv) available. |
| M1051 | Update Software | Keep system images and software updated and migrate to SNMPv3. |
| M1054 | Software Configuration | Allowlist MIB objects and implement SNMP views. |

## Mitigation Details

### M1030 Network Segmentation

- Technique-specific note: Segregate SNMP traffic on a separate management network.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1031 Network Intrusion Prevention

- Technique-specific note: Configure intrusion prevention devices to detect SNMP queries and commands from unauthorized sources.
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

- Technique-specific note: Allowlist MIB objects and implement SNMP views.
- General mitigation description: Software configuration refers to making security-focused adjustments to the settings of applications, middleware, databases, or other software to mitigate potential threats. These changes help reduce the attack surface, enforce best practices, and protect sensitive data.
- URL: <https://attack.mitre.org/mitigations/M1054>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1602.001 | [[SNMP (MIB Dump).md\|T1602.001 SNMP (MIB Dump)]] |
| T1602.002 | [[Network Device Configuration Dump.md\|T1602.002 Network Device Configuration Dump]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1602>

