---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1537"
stix_id: "attack-pattern--d4bdbdea-eaec-4071-b4f9-5105e12ea4b6"
type: "technique"
name: "Transfer Data to Cloud Account"
url: "https://attack.mitre.org/techniques/T1537"
parent_attack_id: ""
parent_name: ""
mitigation_count: 4
subtechnique_count: 0
platforms:
  - "IaaS"
  - "Office Suite"
  - "SaaS"
tactics:
  - id: "TA0010"
    name: "Exfiltration"
    shortname: "exfiltration"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1037"
    name: "Filter Network Traffic"
  - id: "M1054"
    name: "Software Configuration"
  - id: "M1057"
    name: "Data Loss Prevention"
---

# Transfer Data to Cloud Account

## ATT&CK Identity

- ATT&CK ID: `T1537`
- STIX ID: `attack-pattern--d4bdbdea-eaec-4071-b4f9-5105e12ea4b6`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1537>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0010 | Exfiltration | `exfiltration` |

## Technique Description

Adversaries may exfiltrate data by transferring the data, including through sharing/syncing and creating backups of cloud environments, to another cloud account they control on the same service.

A defender who is monitoring for large transfers to outside the cloud environment through normal file transfers or over command and control channels may not be watching for data transfers to another account within the same cloud provider. Such transfers may utilize existing cloud provider APIs and the internal address space of the cloud provider to blend into normal traffic or avoid data transfers over external network interfaces.

Adversaries may also use cloud-native mechanisms to share victim data with adversary-controlled cloud accounts, such as creating anonymous file sharing links or, in Azure, a shared access signature (SAS) URI.

Incidents have been observed where adversaries have created backups of cloud instances and transferred them to separate accounts.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS, Office Suite, SaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit user account and IAM policies to the least privileges required. |
| M1037 | Filter Network Traffic | Implement network-based filtering restrictions to prohibit data transfers to untrusted VPCs. |
| M1054 | Software Configuration | Configure appropriate data sharing restrictions in cloud services. For example, external sharing in Microsoft SharePoint and Google Drive can be turned off altogether, blocked for certain domains, or restricted to certain users. |
| M1057 | Data Loss Prevention | Data loss prevention can prevent and block sensitive data from being shared with individuals outside an organization. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit user account and IAM policies to the least privileges required.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1037 Filter Network Traffic

- Technique-specific note: Implement network-based filtering restrictions to prohibit data transfers to untrusted VPCs.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

### M1054 Software Configuration

- Technique-specific note: Configure appropriate data sharing restrictions in cloud services. For example, external sharing in Microsoft SharePoint and Google Drive can be turned off altogether, blocked for certain domains, or restricted to certain users.
- General mitigation description: Software configuration refers to making security-focused adjustments to the settings of applications, middleware, databases, or other software to mitigate potential threats. These changes help reduce the attack surface, enforce best practices, and protect sensitive data.
- URL: <https://attack.mitre.org/mitigations/M1054>

### M1057 Data Loss Prevention

- Technique-specific note: Data loss prevention can prevent and block sensitive data from being shared with individuals outside an organization.
- General mitigation description: Data Loss Prevention (DLP) involves implementing strategies and technologies to identify, categorize, monitor, and control the movement of sensitive data within an organization. This includes protecting data formats indicative of Personally Identifiable Information (PII), intellectual property, or financial data from unauthorized access, transmission, or exfiltration. DLP solutions integrate with network, endpoint, and cloud platforms to enforce security policies and prevent accidental or malicious data leaks.
- URL: <https://attack.mitre.org/mitigations/M1057>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1537>

