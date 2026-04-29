---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1078.001"
stix_id: "attack-pattern--6151cbea-819b-455a-9fa6-99a1cc58797d"
type: "sub-technique"
name: "Default Accounts"
url: "https://attack.mitre.org/techniques/T1078/001"
parent_attack_id: "T1078"
parent_name: "Valid Accounts"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Windows"
  - "SaaS"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Containers"
  - "Network Devices"
  - "Office Suite"
  - "Identity Provider"
  - "ESXi"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1027"
    name: "Password Policies"
  - id: "M1032"
    name: "Multi-factor Authentication"
---

# Default Accounts

## ATT&CK Identity

- ATT&CK ID: `T1078.001`
- STIX ID: `attack-pattern--6151cbea-819b-455a-9fa6-99a1cc58797d`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1078/001>
- Parent technique: [[Valid Accounts.md|T1078 Valid Accounts]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may obtain and abuse credentials of a default account as a means of gaining Initial Access, Persistence, Privilege Escalation, or Defense Evasion. Default accounts are those that are built-into an OS, such as the Guest or Administrator accounts on Windows systems. Default accounts also include default factory/provider set accounts on other types of systems, software, or devices, including the root user account in AWS, the root user account in ESXi, and the default service account in Kubernetes.

Default accounts are not limited to client machines; rather, they also include accounts that are preset for equipment such as network devices and computer applications, whether they are internal, open source, or commercial. Appliances that come preset with a username and password combination pose a serious threat to organizations that do not change it post installation, as they are easy targets for an adversary. Similarly, adversaries may also utilize publicly disclosed or stolen Private Keys or credential materials to legitimately connect to remote environments via Remote Services.

Default accounts may be created on a system after initial setup by connecting or integrating it with another application. For example, when an ESXi server is connected to a vCenter server, a default privileged account called `vpxuser` is created on the ESXi server. If a threat actor is able to compromise this account’s credentials (for example, via Exploitation for Credential Access on the vCenter host), they will then have access to the ESXi server.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, SaaS, IaaS, Linux, macOS, Containers, Network Devices, Office Suite, Identity Provider, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1027 | Password Policies | Applications and appliances that utilize default username and password should be changed immediately after the installation, and before deployment to a production environment. |
| M1032 | Multi-factor Authentication | Implement multi-factor authentication (MFA) for default accounts whenever possible to prevent unauthorized access, even if credentials for these accounts are compromised. MFA adds an additional layer of security that requires more than just a username and password, making it significantly harder for adversaries to exploit these accounts for initial access or lateral movement. |

## Mitigation Details

### M1027 Password Policies

- Technique-specific note: Applications and appliances that utilize default username and password should be changed immediately after the installation, and before deployment to a production environment.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1032 Multi-factor Authentication

- Technique-specific note: Implement multi-factor authentication (MFA) for default accounts whenever possible to prevent unauthorized access, even if credentials for these accounts are compromised. MFA adds an additional layer of security that requires more than just a username and password, making it significantly harder for adversaries to exploit these accounts for initial access or lateral movement.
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
- Technique URL: <https://attack.mitre.org/techniques/T1078/001>

