---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1048"
stix_id: "attack-pattern--a19e86f8-1c0a-4fea-8407-23b73d615776"
type: "technique"
name: "Exfiltration Over Alternative Protocol"
url: "https://attack.mitre.org/techniques/T1048"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 3
platforms:
  - "ESXi"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Office Suite"
  - "SaaS"
  - "Windows"
tactics:
  - id: "TA0010"
    name: "Exfiltration"
    shortname: "exfiltration"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1031"
    name: "Network Intrusion Prevention"
  - id: "M1037"
    name: "Filter Network Traffic"
  - id: "M1057"
    name: "Data Loss Prevention"
---

# Exfiltration Over Alternative Protocol

## ATT&CK Identity

- ATT&CK ID: `T1048`
- STIX ID: `attack-pattern--a19e86f8-1c0a-4fea-8407-23b73d615776`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1048>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0010 | Exfiltration | `exfiltration` |

## Technique Description

Adversaries may steal data by exfiltrating it over a different protocol than that of the existing command and control channel. The data may also be sent to an alternate network location from the main command and control server.

Alternate protocols include FTP, SMTP, HTTP/S, DNS, SMB, or any other network protocol not being used as the main command and control channel. Adversaries may also opt to encrypt and/or obfuscate these alternate channels.

Exfiltration Over Alternative Protocol can be done using various common operating system utilities such as Net/SMB or FTP. On macOS and Linux <code>curl</code> may be used to invoke protocols such as HTTP/S or FTP/S to exfiltrate data from a system.

Many IaaS and SaaS platforms (such as Microsoft Exchange, Microsoft SharePoint, GitHub, and AWS S3) support the direct download of files, emails, source code, and other sensitive information via the web console or Cloud API.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, IaaS, Linux, macOS, Network Devices, Office Suite, SaaS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Configure user permissions groups and roles for access to cloud storage. Implement strict Identity and Access Management (IAM) controls to prevent access to storage solutions except for the applications, users, and services that require access. Ensure that temporary access tokens are issued rather than permanent credentials, especially when access is being granted to entities outside of the internal security boundary. |
| M1022 | Restrict File and Directory Permissions | Use access control lists on cloud storage systems and objects. |
| M1030 | Network Segmentation | Follow best practices for network firewall configurations to allow only necessary ports and traffic to enter and exit the network. |
| M1031 | Network Intrusion Prevention | Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary command and control infrastructure and malware can be used to mitigate activity at the network level. |
| M1037 | Filter Network Traffic | Enforce proxies and use dedicated servers for services such as DNS and only allow those systems to communicate over respective ports/protocols, instead of all systems within a network. Cloud service providers support IP-based restrictions when accessing cloud resources. Consider using IP allowlisting along with user account management to ensure that data access is restricted not only to valid users but only from expected IP ranges to mitigate the use of stolen credentials to access data. |
| M1057 | Data Loss Prevention | Data loss prevention can detect and block sensitive data being uploaded via web browsers. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Configure user permissions groups and roles for access to cloud storage. Implement strict Identity and Access Management (IAM) controls to prevent access to storage solutions except for the applications, users, and services that require access. Ensure that temporary access tokens are issued rather than permanent credentials, especially when access is being granted to entities outside of the internal security boundary.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Use access control lists on cloud storage systems and objects.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1030 Network Segmentation

- Technique-specific note: Follow best practices for network firewall configurations to allow only necessary ports and traffic to enter and exit the network.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1031 Network Intrusion Prevention

- Technique-specific note: Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary command and control infrastructure and malware can be used to mitigate activity at the network level.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

### M1037 Filter Network Traffic

- Technique-specific note: Enforce proxies and use dedicated servers for services such as DNS and only allow those systems to communicate over respective ports/protocols, instead of all systems within a network. Cloud service providers support IP-based restrictions when accessing cloud resources. Consider using IP allowlisting along with user account management to ensure that data access is restricted not only to valid users but only from expected IP ranges to mitigate the use of stolen credentials to access data.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

### M1057 Data Loss Prevention

- Technique-specific note: Data loss prevention can detect and block sensitive data being uploaded via web browsers.
- General mitigation description: Data Loss Prevention (DLP) involves implementing strategies and technologies to identify, categorize, monitor, and control the movement of sensitive data within an organization. This includes protecting data formats indicative of Personally Identifiable Information (PII), intellectual property, or financial data from unauthorized access, transmission, or exfiltration. DLP solutions integrate with network, endpoint, and cloud platforms to enforce security policies and prevent accidental or malicious data leaks.
- URL: <https://attack.mitre.org/mitigations/M1057>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1048.001 | [[Exfiltration Over Symmetric Encrypted Non-C2 Protocol.md\|T1048.001 Exfiltration Over Symmetric Encrypted Non-C2 Protocol]] |
| T1048.002 | [[Exfiltration Over Asymmetric Encrypted Non-C2 Protocol.md\|T1048.002 Exfiltration Over Asymmetric Encrypted Non-C2 Protocol]] |
| T1048.003 | [[Exfiltration Over Unencrypted Non-C2 Protocol.md\|T1048.003 Exfiltration Over Unencrypted Non-C2 Protocol]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1048>

