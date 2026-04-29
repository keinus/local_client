---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1098.005"
stix_id: "attack-pattern--7decb26c-715c-40cf-b7e0-026f7d7cc215"
type: "sub-technique"
name: "Device Registration"
url: "https://attack.mitre.org/techniques/T1098/005"
parent_attack_id: "T1098"
parent_name: "Account Manipulation"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Windows"
  - "Identity Provider"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1032"
    name: "Multi-factor Authentication"
---

# Device Registration

## ATT&CK Identity

- ATT&CK ID: `T1098.005`
- STIX ID: `attack-pattern--7decb26c-715c-40cf-b7e0-026f7d7cc215`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1098/005>
- Parent technique: [[Account Manipulation.md|T1098 Account Manipulation]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may register a device to an adversary-controlled account. Devices may be registered in a multifactor authentication (MFA) system, which handles authentication to the network, or in a device management system, which handles device access and compliance.

MFA systems, such as Duo or Okta, allow users to associate devices with their accounts in order to complete MFA requirements. An adversary that compromises a user’s credentials may enroll a new device in order to bypass initial MFA requirements and gain persistent access to a network. In some cases, the MFA self-enrollment process may require only a username and password to enroll the account's first device or to enroll a device to an inactive account.

Similarly, an adversary with existing access to a network may register a device or a virtual machine to Entra ID and/or its device management system, Microsoft Intune, in order to access sensitive data or resources while bypassing conditional access policies.

Devices registered in Entra ID may be able to conduct Internal Spearphishing campaigns via intra-organizational emails, which are less likely to be treated as suspicious by the email client. Additionally, an adversary may be able to perform a Service Exhaustion Flood on an Entra ID tenant by registering a large number of devices.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Identity Provider |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1032 | Multi-factor Authentication | Require multi-factor authentication to register devices in Entra ID. Configure multi-factor authentication systems to disallow enrolling new devices for inactive accounts. When first enrolling MFA, use conditional access policies to restrict device enrollment to trusted locations or devices, and consider using temporary access passes as an initial MFA solution to enroll a device. |

## Mitigation Details

### M1032 Multi-factor Authentication

- Technique-specific note: Require multi-factor authentication to register devices in Entra ID. Configure multi-factor authentication systems to disallow enrolling new devices for inactive accounts. When first enrolling MFA, use conditional access policies to restrict device enrollment to trusted locations or devices, and consider using temporary access passes as an initial MFA solution to enroll a device.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1098/005>

