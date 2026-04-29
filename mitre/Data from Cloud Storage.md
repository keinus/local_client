---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1530"
stix_id: "attack-pattern--3298ce88-1628-43b1-87d9-0b5336b193d7"
type: "technique"
name: "Data from Cloud Storage"
url: "https://attack.mitre.org/techniques/T1530"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 0
platforms:
  - "IaaS"
  - "Office Suite"
  - "SaaS"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1032"
    name: "Multi-factor Authentication"
  - id: "M1037"
    name: "Filter Network Traffic"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1047"
    name: "Audit"
---

# Data from Cloud Storage

## ATT&CK Identity

- ATT&CK ID: `T1530`
- STIX ID: `attack-pattern--3298ce88-1628-43b1-87d9-0b5336b193d7`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1530>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may access data from cloud storage.

Many IaaS providers offer solutions for online data object storage such as Amazon S3, Azure Storage, and Google Cloud Storage. Similarly, SaaS enterprise platforms such as Office 365 and Google Workspace provide cloud-based document storage to users through services such as OneDrive and Google Drive, while SaaS application providers such as Slack, Confluence, Salesforce, and Dropbox may provide cloud storage solutions as a peripheral or primary use case of their platform.

In some cases, as with IaaS-based cloud storage, there exists no overarching application (such as SQL or Elasticsearch) with which to interact with the stored objects: instead, data from these solutions is retrieved directly though the Cloud API. In SaaS applications, adversaries may be able to collect this data directly from APIs or backend cloud storage objects, rather than through their front-end application or interface (i.e., Data from Information Repositories).

Adversaries may collect sensitive data from these cloud storage solutions. Providers typically offer security guides to help end users configure systems, though misconfigurations are a common problem. There have been numerous incidents where cloud storage has been improperly secured, typically by unintentionally allowing public access to unauthenticated users, overly-broad access by all users, or even access for any anonymous person outside the control of the Identity Access Management system without even needing basic user permissions.

This open access may expose various types of sensitive data, such as credit cards, personally identifiable information, or medical records.

Adversaries may also obtain then abuse leaked credentials from source repositories, logs, or other means as a way to gain access to cloud storage objects.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS, Office Suite, SaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Configure user permissions groups and roles for access to cloud storage. Implement strict Identity and Access Management (IAM) controls to prevent access to storage solutions except for the applications, users, and services that require access. Ensure that temporary access tokens are issued rather than permanent credentials, especially when access is being granted to entities outside of the internal security boundary. |
| M1022 | Restrict File and Directory Permissions | Use access control lists on storage systems and objects. |
| M1032 | Multi-factor Authentication | Consider using multi-factor authentication to restrict access to resources and cloud storage APIs. |
| M1037 | Filter Network Traffic | Cloud service providers support IP-based restrictions when accessing cloud resources. Consider using IP allowlisting along with user account management to ensure that data access is restricted not only to valid users but only from expected IP ranges to mitigate the use of stolen credentials to access data. |
| M1041 | Encrypt Sensitive Information | Encrypt data stored at rest in cloud storage. Managed encryption keys can be rotated by most providers. At a minimum, ensure an incident response plan to storage breach includes rotating the keys and test for impact on client applications. |
| M1047 | Audit | Frequently check permissions on cloud storage to ensure proper permissions are set to deny open or unprivileged access to resources. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Configure user permissions groups and roles for access to cloud storage. Implement strict Identity and Access Management (IAM) controls to prevent access to storage solutions except for the applications, users, and services that require access. Ensure that temporary access tokens are issued rather than permanent credentials, especially when access is being granted to entities outside of the internal security boundary.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Use access control lists on storage systems and objects.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1032 Multi-factor Authentication

- Technique-specific note: Consider using multi-factor authentication to restrict access to resources and cloud storage APIs.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

### M1037 Filter Network Traffic

- Technique-specific note: Cloud service providers support IP-based restrictions when accessing cloud resources. Consider using IP allowlisting along with user account management to ensure that data access is restricted not only to valid users but only from expected IP ranges to mitigate the use of stolen credentials to access data.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Encrypt data stored at rest in cloud storage. Managed encryption keys can be rotated by most providers. At a minimum, ensure an incident response plan to storage breach includes rotating the keys and test for impact on client applications.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1047 Audit

- Technique-specific note: Frequently check permissions on cloud storage to ensure proper permissions are set to deny open or unprivileged access to resources.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1530>

