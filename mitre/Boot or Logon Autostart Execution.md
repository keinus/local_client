---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1547"
stix_id: "attack-pattern--1ecb2399-e8ba-4f6b-8ba7-5c27d49405cf"
type: "technique"
name: "Boot or Logon Autostart Execution"
url: "https://attack.mitre.org/techniques/T1547"
parent_attack_id: ""
parent_name: ""
mitigation_count: 0
subtechnique_count: 14
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
  - "Network Devices"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  []
---

# Boot or Logon Autostart Execution

## ATT&CK Identity

- ATT&CK ID: `T1547`
- STIX ID: `attack-pattern--1ecb2399-e8ba-4f6b-8ba7-5c27d49405cf`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1547>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may configure system settings to automatically execute a program during system boot or logon to maintain persistence or gain higher-level privileges on compromised systems. Operating systems may have mechanisms for automatically running a program on system boot or account logon. These mechanisms may include automatically executing programs that are placed in specially designated directories or are referenced by repositories that store configuration information, such as the Windows Registry. An adversary may achieve the same goal by modifying or extending features of the kernel.

Since some boot or logon autostart programs run with higher privileges, an adversary may leverage these to elevate privileges.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows, Network Devices |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1547.001 | [[Registry Run Keys - Startup Folder.md\|T1547.001 Registry Run Keys / Startup Folder]] |
| T1547.002 | [[Authentication Package.md\|T1547.002 Authentication Package]] |
| T1547.003 | [[Time Providers.md\|T1547.003 Time Providers]] |
| T1547.004 | [[Winlogon Helper DLL.md\|T1547.004 Winlogon Helper DLL]] |
| T1547.005 | [[Security Support Provider.md\|T1547.005 Security Support Provider]] |
| T1547.006 | [[Kernel Modules and Extensions.md\|T1547.006 Kernel Modules and Extensions]] |
| T1547.007 | [[Re-opened Applications.md\|T1547.007 Re-opened Applications]] |
| T1547.008 | [[LSASS Driver.md\|T1547.008 LSASS Driver]] |
| T1547.009 | [[Shortcut Modification.md\|T1547.009 Shortcut Modification]] |
| T1547.010 | [[Port Monitors.md\|T1547.010 Port Monitors]] |
| T1547.012 | [[Print Processors.md\|T1547.012 Print Processors]] |
| T1547.013 | [[XDG Autostart Entries.md\|T1547.013 XDG Autostart Entries]] |
| T1547.014 | [[Active Setup.md\|T1547.014 Active Setup]] |
| T1547.015 | [[Login Items.md\|T1547.015 Login Items]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1547>

