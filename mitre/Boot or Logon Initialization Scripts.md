---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1037"
stix_id: "attack-pattern--03259939-0b57-482f-8eb5-87c0e0d54334"
type: "technique"
name: "Boot or Logon Initialization Scripts"
url: "https://attack.mitre.org/techniques/T1037"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 5
platforms:
  - "macOS"
  - "Windows"
  - "Linux"
  - "Network Devices"
  - "ESXi"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1024"
    name: "Restrict Registry Permissions"
---

# Boot or Logon Initialization Scripts

## ATT&CK Identity

- ATT&CK ID: `T1037`
- STIX ID: `attack-pattern--03259939-0b57-482f-8eb5-87c0e0d54334`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1037>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may use scripts automatically executed at boot or logon initialization to establish persistence. Initialization scripts can be used to perform administrative functions, which may often execute other programs or send information to an internal logging server. These scripts can vary based on operating system and whether applied locally or remotely.

Adversaries may use these scripts to maintain persistence on a single system. Depending on the access configuration of the logon scripts, either local credentials or an administrator account may be necessary.

An adversary may also be able to escalate their privileges since some boot or logon initialization scripts run with higher privileges.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | macOS, Windows, Linux, Network Devices, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Restrict write access to logon scripts to specific administrators. |
| M1024 | Restrict Registry Permissions | Ensure proper permissions are set for Registry hives to prevent users from modifying keys for logon scripts that may lead to persistence. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Restrict write access to logon scripts to specific administrators.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1024 Restrict Registry Permissions

- Technique-specific note: Ensure proper permissions are set for Registry hives to prevent users from modifying keys for logon scripts that may lead to persistence.
- General mitigation description: Restricting registry permissions involves configuring access control settings for sensitive registry keys and hives to ensure that only authorized users or processes can make modifications. By limiting access, organizations can prevent unauthorized changes that adversaries might use for persistence, privilege escalation, or defense evasion.
- URL: <https://attack.mitre.org/mitigations/M1024>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1037.001 | [[Logon Script (Windows).md\|T1037.001 Logon Script (Windows)]] |
| T1037.002 | [[Login Hook.md\|T1037.002 Login Hook]] |
| T1037.003 | [[Network Logon Script.md\|T1037.003 Network Logon Script]] |
| T1037.004 | [[RC Scripts.md\|T1037.004 RC Scripts]] |
| T1037.005 | [[Startup Items.md\|T1037.005 Startup Items]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1037>

