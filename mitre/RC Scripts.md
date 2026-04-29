---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1037.004"
stix_id: "attack-pattern--dca670cf-eeec-438f-8185-fd959d9ef211"
type: "sub-technique"
name: "RC Scripts"
url: "https://attack.mitre.org/techniques/T1037/004"
parent_attack_id: "T1037"
parent_name: "Boot or Logon Initialization Scripts"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "macOS"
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
---

# RC Scripts

## ATT&CK Identity

- ATT&CK ID: `T1037.004`
- STIX ID: `attack-pattern--dca670cf-eeec-438f-8185-fd959d9ef211`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1037/004>
- Parent technique: [[Boot or Logon Initialization Scripts.md|T1037 Boot or Logon Initialization Scripts]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may establish persistence by modifying RC scripts, which are executed during a Unix-like system’s startup. These files allow system administrators to map and start custom services at startup for different run levels. RC scripts require root privileges to modify.

Adversaries may establish persistence by adding a malicious binary path or shell commands to <code>rc.local</code>, <code>rc.common</code>, and other RC scripts specific to the Unix-like distribution. Upon reboot, the system executes the script's contents as root, resulting in persistence.

Adversary abuse of RC scripts is especially effective for lightweight Unix-like distributions using the root user as default, such as ESXi hypervisors, IoT, or embedded systems. As ESXi servers store most system files in memory and therefore discard changes on shutdown, leveraging `/etc/rc.local.d/local.sh` is one of the few mechanisms for enabling persistence across reboots.

Several Unix-like systems have moved to Systemd and deprecated the use of RC scripts. This is now a deprecated mechanism in macOS in favor of Launchd. This technique can be used on Mac OS X Panther v10.3 and earlier versions which still execute the RC scripts. To maintain backwards compatibility some systems, such as Ubuntu, will execute the RC scripts if they exist with the correct file permissions.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | macOS, Linux, Network Devices, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Limit privileges of user accounts so only authorized users can edit the `rc.common` file. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Limit privileges of user accounts so only authorized users can edit the `rc.common` file.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1037/004>

