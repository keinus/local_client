---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1114"
stix_id: "attack-pattern--1608f3e1-598a-42f4-a01a-2e252e81728f"
type: "technique"
name: "Email Collection"
url: "https://attack.mitre.org/techniques/T1114"
parent_attack_id: ""
parent_name: ""
mitigation_count: 4
subtechnique_count: 3
platforms:
  - "Windows"
  - "macOS"
  - "Linux"
  - "Office Suite"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1032"
    name: "Multi-factor Authentication"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1047"
    name: "Audit"
  - id: "M1060"
    name: "Out-of-Band Communications Channel"
---

# Email Collection

## ATT&CK Identity

- ATT&CK ID: `T1114`
- STIX ID: `attack-pattern--1608f3e1-598a-42f4-a01a-2e252e81728f`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1114>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may target user email to collect sensitive information. Emails may contain sensitive data, including trade secrets or personal information, that can prove valuable to adversaries. Emails may also contain details of ongoing incident response operations, which may allow adversaries to adjust their techniques in order to maintain persistence or evade defenses. Adversaries can collect or forward email from mail servers or clients.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, macOS, Linux, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1032 | Multi-factor Authentication | Use of multi-factor authentication for public-facing webmail servers is a recommended best practice to minimize the usefulness of usernames and passwords to adversaries. |
| M1041 | Encrypt Sensitive Information | Use of encryption provides an added layer of security to sensitive information sent over email. Encryption using public key cryptography requires the adversary to obtain the private certificate along with an encryption key to decrypt messages. |
| M1047 | Audit | Enterprise email solutions have monitoring mechanisms that may include the ability to audit auto-forwarding rules on a regular basis.<br><br>In an Exchange environment, Administrators can use Get-InboxRule to discover and remove potentially malicious auto-forwarding rules. |
| M1060 | Out-of-Band Communications Channel | Use secure out-of-band authentication methods to verify the authenticity of critical actions initiated via email, such as password resets, financial transactions, or access requests. For highly sensitive information, utilize out-of-band communication channels instead of relying solely on email to prevent adversaries from collecting data through compromised email accounts. |

## Mitigation Details

### M1032 Multi-factor Authentication

- Technique-specific note: Use of multi-factor authentication for public-facing webmail servers is a recommended best practice to minimize the usefulness of usernames and passwords to adversaries.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Use of encryption provides an added layer of security to sensitive information sent over email. Encryption using public key cryptography requires the adversary to obtain the private certificate along with an encryption key to decrypt messages.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1047 Audit

- Technique-specific note: Enterprise email solutions have monitoring mechanisms that may include the ability to audit auto-forwarding rules on a regular basis. In an Exchange environment, Administrators can use Get-InboxRule to discover and remove potentially malicious auto-forwarding rules.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1060 Out-of-Band Communications Channel

- Technique-specific note: Use secure out-of-band authentication methods to verify the authenticity of critical actions initiated via email, such as password resets, financial transactions, or access requests. For highly sensitive information, utilize out-of-band communication channels instead of relying solely on email to prevent adversaries from collecting data through compromised email accounts.
- General mitigation description: Establish secure out-of-band communication channels to ensure the continuity of critical communications during security incidents, data integrity attacks, or in-network communication failures. Out-of-band communication refers to using an alternative, separate communication path that is not dependent on the potentially compromised primary network infrastructure. This method can include secure messaging apps, encrypted phone lines, satellite communications, or dedicated emergency communication systems. Leveraging these alternative channels reduces the risk of adversaries intercepting, disrupting, or tampering with sensitive communications and helps coordinate an effective incident response.
- URL: <https://attack.mitre.org/mitigations/M1060>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1114.001 | [[Local Email Collection.md\|T1114.001 Local Email Collection]] |
| T1114.002 | [[Remote Email Collection.md\|T1114.002 Remote Email Collection]] |
| T1114.003 | [[Email Forwarding Rule.md\|T1114.003 Email Forwarding Rule]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1114>

