---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1213.006"
stix_id: "attack-pattern--248d3fe1-7fe1-4d71-91c7-8bb7ef35cad3"
type: "sub-technique"
name: "Databases"
url: "https://attack.mitre.org/techniques/T1213/006"
parent_attack_id: "T1213"
parent_name: "Data from Information Repositories"
mitigation_count: 5
subtechnique_count: 0
platforms:
  - "Linux"
  - "Windows"
  - "macOS"
  - "IaaS"
  - "SaaS"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1018"
    name: "User Account Management"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1047"
    name: "Audit"
  - id: "M1054"
    name: "Software Configuration"
---

# Databases

## ATT&CK Identity

- ATT&CK ID: `T1213.006`
- STIX ID: `attack-pattern--248d3fe1-7fe1-4d71-91c7-8bb7ef35cad3`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1213/006>
- Parent technique: [[Data from Information Repositories.md|T1213 Data from Information Repositories]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may leverage databases to mine valuable information. These databases may be hosted on-premises or in the cloud (both in platform-as-a-service and software-as-a-service environments).

Examples of databases from which information may be collected include MySQL, PostgreSQL, MongoDB, Amazon Relational Database Service, Azure SQL Database, Google Firebase, and Snowflake. Databases may include a variety of information of interest to adversaries, such as usernames, hashed passwords, personally identifiable information, and financial data. Data collected from databases may be used for Lateral Movement, Command and Control, or Exfiltration. Data exfiltrated from databases may also be used to extort victims or may be sold for profit.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Windows, macOS, IaaS, SaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Develop and publish policies that define acceptable information to be stored in databases and acceptable handling of customer data. Only store information required for business operations. |
| M1018 | User Account Management | Enforce the principle of least-privilege. Consider implementing access control mechanisms that include both authentication and authorization. |
| M1041 | Encrypt Sensitive Information | Encrypt data stored at rest in databases. |
| M1047 | Audit | Consider periodic review of accounts and privileges for critical and sensitive databases. |
| M1054 | Software Configuration | Consider implementing data retention policies to automate periodically archiving and/or deleting data that is no longer needed. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Develop and publish policies that define acceptable information to be stored in databases and acceptable handling of customer data. Only store information required for business operations.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1018 User Account Management

- Technique-specific note: Enforce the principle of least-privilege. Consider implementing access control mechanisms that include both authentication and authorization.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Encrypt data stored at rest in databases.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1047 Audit

- Technique-specific note: Consider periodic review of accounts and privileges for critical and sensitive databases.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1054 Software Configuration

- Technique-specific note: Consider implementing data retention policies to automate periodically archiving and/or deleting data that is no longer needed.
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
- Technique URL: <https://attack.mitre.org/techniques/T1213/006>

