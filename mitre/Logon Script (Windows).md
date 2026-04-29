---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1037.001"
stix_id: "attack-pattern--eb125d40-0b2d-41ac-a71a-3229241c2cd3"
type: "sub-technique"
name: "Logon Script (Windows)"
url: "https://attack.mitre.org/techniques/T1037/001"
parent_attack_id: "T1037"
parent_name: "Boot or Logon Initialization Scripts"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1024"
    name: "Restrict Registry Permissions"
---

# Logon Script (Windows)

## ATT&CK Identity

- ATT&CK ID: `T1037.001`
- STIX ID: `attack-pattern--eb125d40-0b2d-41ac-a71a-3229241c2cd3`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1037/001>
- Parent technique: [[Boot or Logon Initialization Scripts.md|T1037 Boot or Logon Initialization Scripts]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may use Windows logon scripts automatically executed at logon initialization to establish persistence. Windows allows logon scripts to be run whenever a specific user or group of users log into a system. This is done via adding a path to a script to the <code>HKCU\Environment\UserInitMprLogonScript</code> Registry key.

Adversaries may use these scripts to maintain persistence on a single system. Depending on the access configuration of the logon scripts, either local credentials or an administrator account may be necessary.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1024 | Restrict Registry Permissions | Ensure proper permissions are set for Registry hives to prevent users from modifying keys for logon scripts that may lead to persistence. |

## Mitigation Details

### M1024 Restrict Registry Permissions

- Technique-specific note: Ensure proper permissions are set for Registry hives to prevent users from modifying keys for logon scripts that may lead to persistence.
- General mitigation description: Restricting registry permissions involves configuring access control settings for sensitive registry keys and hives to ensure that only authorized users or processes can make modifications. By limiting access, organizations can prevent unauthorized changes that adversaries might use for persistence, privilege escalation, or defense evasion.
- URL: <https://attack.mitre.org/mitigations/M1024>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1037/001>

