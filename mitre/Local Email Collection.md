---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1114.001"
stix_id: "attack-pattern--1e9eb839-294b-48cc-b0d3-c45555a2a004"
type: "sub-technique"
name: "Local Email Collection"
url: "https://attack.mitre.org/techniques/T1114/001"
parent_attack_id: "T1114"
parent_name: "Email Collection"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1060"
    name: "Out-of-Band Communications Channel"
---

# Local Email Collection

## ATT&CK Identity

- ATT&CK ID: `T1114.001`
- STIX ID: `attack-pattern--1e9eb839-294b-48cc-b0d3-c45555a2a004`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1114/001>
- Parent technique: [[Email Collection.md|T1114 Email Collection]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may target user email on local systems to collect sensitive information. Files containing email data can be acquired from a user’s local system, such as Outlook storage or cache files.

Outlook stores data locally in offline data files with an extension of .ost. Outlook 2010 and later supports .ost file sizes up to 50GB, while earlier versions of Outlook support up to 20GB. IMAP accounts in Outlook 2013 (and earlier) and POP accounts use Outlook Data Files (.pst) as opposed to .ost, whereas IMAP accounts in Outlook 2016 (and later) use .ost files. Both types of Outlook data files are typically stored in `C:\Users\<username>\Documents\Outlook Files` or `C:\Users\<username>\AppData\Local\Microsoft\Outlook`.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1041 | Encrypt Sensitive Information | Use of encryption provides an added layer of security to sensitive information sent over email. Encryption using public key cryptography requires the adversary to obtain the private certificate along with an encryption key to decrypt messages. |
| M1060 | Out-of-Band Communications Channel | Implement secure out-of-band alerts to notify security teams of unusual local email activities, such as mass forwarding or large attachments being sent, indicating potential data exfiltration attempts. |

## Mitigation Details

### M1041 Encrypt Sensitive Information

- Technique-specific note: Use of encryption provides an added layer of security to sensitive information sent over email. Encryption using public key cryptography requires the adversary to obtain the private certificate along with an encryption key to decrypt messages.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1060 Out-of-Band Communications Channel

- Technique-specific note: Implement secure out-of-band alerts to notify security teams of unusual local email activities, such as mass forwarding or large attachments being sent, indicating potential data exfiltration attempts.
- General mitigation description: Establish secure out-of-band communication channels to ensure the continuity of critical communications during security incidents, data integrity attacks, or in-network communication failures. Out-of-band communication refers to using an alternative, separate communication path that is not dependent on the potentially compromised primary network infrastructure. This method can include secure messaging apps, encrypted phone lines, satellite communications, or dedicated emergency communication systems. Leveraging these alternative channels reduces the risk of adversaries intercepting, disrupting, or tampering with sensitive communications and helps coordinate an effective incident response.
- URL: <https://attack.mitre.org/mitigations/M1060>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1114/001>

