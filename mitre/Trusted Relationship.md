---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1199"
stix_id: "attack-pattern--9fa07bef-9c81-421e-a8e5-ad4366c5a925"
type: "technique"
name: "Trusted Relationship"
url: "https://attack.mitre.org/techniques/T1199"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Windows"
  - "SaaS"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Identity Provider"
  - "Office Suite"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1030"
    name: "Network Segmentation"
  - id: "M1032"
    name: "Multi-factor Authentication"
---

# Trusted Relationship

## ATT&CK Identity

- ATT&CK ID: `T1199`
- STIX ID: `attack-pattern--9fa07bef-9c81-421e-a8e5-ad4366c5a925`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1199>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may breach or otherwise leverage organizations who have access to intended victims. Access through trusted third party relationship abuses an existing connection that may not be protected or receives less scrutiny than standard mechanisms of gaining access to a network.

Organizations often grant elevated access to second or third-party external providers in order to allow them to manage internal systems as well as cloud-based environments. Some examples of these relationships include IT services contractors, managed security providers, infrastructure contractors (e.g. HVAC, elevators, physical security). The third-party provider's access may be intended to be limited to the infrastructure being maintained, but may exist on the same network as the rest of the enterprise. As such, Valid Accounts used by the other party for access to internal network systems may be compromised and used.

In Office 365 environments, organizations may grant Microsoft partners or resellers delegated administrator permissions. By compromising a partner or reseller account, an adversary may be able to leverage existing delegated administrator relationships or send new delegated administrator offers to clients in order to gain administrative control over the victim tenant.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, SaaS, IaaS, Linux, macOS, Identity Provider, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Properly manage accounts and permissions used by parties in trusted relationships to minimize potential abuse by the party and if the party is compromised by an adversary. In Office 365 environments, partner relationships and roles can be viewed under the “Partner Relationships” page. |
| M1030 | Network Segmentation | Network segmentation can be used to isolate infrastructure components that do not require broad network access. |
| M1032 | Multi-factor Authentication | Require MFA for all delegated administrator accounts. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Properly manage accounts and permissions used by parties in trusted relationships to minimize potential abuse by the party and if the party is compromised by an adversary. In Office 365 environments, partner relationships and roles can be viewed under the “Partner Relationships” page.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1030 Network Segmentation

- Technique-specific note: Network segmentation can be used to isolate infrastructure components that do not require broad network access.
- General mitigation description: Network segmentation involves dividing a network into smaller, isolated segments to control and limit the flow of traffic between devices, systems, and applications. By segmenting networks, organizations can reduce the attack surface, restrict lateral movement by adversaries, and protect critical assets from compromise.
- URL: <https://attack.mitre.org/mitigations/M1030>

### M1032 Multi-factor Authentication

- Technique-specific note: Require MFA for all delegated administrator accounts.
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
- Technique URL: <https://attack.mitre.org/techniques/T1199>

