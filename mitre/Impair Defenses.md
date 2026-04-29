---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1562"
stix_id: "attack-pattern--3d333250-30e4-4a82-9edc-756c68afc529"
type: "technique"
name: "Impair Defenses"
url: "https://attack.mitre.org/techniques/T1562"
parent_attack_id: ""
parent_name: ""
mitigation_count: 7
subtechnique_count: 12
platforms:
  - "Windows"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Containers"
  - "Network Devices"
  - "Identity Provider"
  - "Office Suite"
  - "ESXi"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1024"
    name: "Restrict Registry Permissions"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1047"
    name: "Audit"
  - id: "M1054"
    name: "Software Configuration"
---

# Impair Defenses

## ATT&CK Identity

- ATT&CK ID: `T1562`
- STIX ID: `attack-pattern--3d333250-30e4-4a82-9edc-756c68afc529`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1562>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may maliciously modify components of a victim environment in order to hinder or disable defensive mechanisms. This not only involves impairing preventative defenses, such as firewalls and anti-virus, but also detection capabilities that defenders can use to audit activity and identify malicious behavior. This may also span both native defenses as well as supplemental capabilities installed by users and administrators.

Adversaries may also impair routine operations that contribute to defensive hygiene, such as blocking users from logging out, preventing a system from shutting down, or disabling or modifying the update process. Adversaries could also target event aggregation and analysis mechanisms, or otherwise disrupt these procedures by altering other system components. These restrictions can further enable malicious operations as well as the continued propagation of incidents.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, IaaS, Linux, macOS, Containers, Network Devices, Identity Provider, Office Suite, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Ensure proper user permissions are in place to prevent adversaries from disabling or interfering with security/logging services. |
| M1022 | Restrict File and Directory Permissions | Ensure proper process and file permissions are in place to prevent adversaries from disabling or interfering with security/logging services. |
| M1024 | Restrict Registry Permissions | Ensure proper Registry permissions are in place to prevent adversaries from disabling or interfering with security/logging services. |
| M1038 | Execution Prevention | Use application control where appropriate, especially regarding the execution of tools outside of the organization's security policies (such as rootkit removal tools) that have been abused to impair system defenses. Ensure that only approved security applications are used and running on enterprise systems. |
| M1042 | Disable or Remove Feature or Program | Consider removing previous versions of tools that are unnecessary to the environment when possible. |
| M1047 | Audit | Routinely check account role permissions to ensure only expected users and roles have permission to modify defensive tools and settings. Periodically verify that tools such as EDRs are functioning as expected. |
| M1054 | Software Configuration | Consider implementing policies on internal web servers, such HTTP Strict Transport Security, that enforce the use of HTTPS/network traffic encryption to prevent insecure connections. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Ensure proper user permissions are in place to prevent adversaries from disabling or interfering with security/logging services.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Ensure proper process and file permissions are in place to prevent adversaries from disabling or interfering with security/logging services.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1024 Restrict Registry Permissions

- Technique-specific note: Ensure proper Registry permissions are in place to prevent adversaries from disabling or interfering with security/logging services.
- General mitigation description: Restricting registry permissions involves configuring access control settings for sensitive registry keys and hives to ensure that only authorized users or processes can make modifications. By limiting access, organizations can prevent unauthorized changes that adversaries might use for persistence, privilege escalation, or defense evasion.
- URL: <https://attack.mitre.org/mitigations/M1024>

### M1038 Execution Prevention

- Technique-specific note: Use application control where appropriate, especially regarding the execution of tools outside of the organization's security policies (such as rootkit removal tools) that have been abused to impair system defenses. Ensure that only approved security applications are used and running on enterprise systems.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Consider removing previous versions of tools that are unnecessary to the environment when possible.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1047 Audit

- Technique-specific note: Routinely check account role permissions to ensure only expected users and roles have permission to modify defensive tools and settings. Periodically verify that tools such as EDRs are functioning as expected.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1054 Software Configuration

- Technique-specific note: Consider implementing policies on internal web servers, such HTTP Strict Transport Security, that enforce the use of HTTPS/network traffic encryption to prevent insecure connections.
- General mitigation description: Software configuration refers to making security-focused adjustments to the settings of applications, middleware, databases, or other software to mitigate potential threats. These changes help reduce the attack surface, enforce best practices, and protect sensitive data.
- URL: <https://attack.mitre.org/mitigations/M1054>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1562.001 | [[Disable or Modify Tools.md\|T1562.001 Disable or Modify Tools]] |
| T1562.002 | [[Disable Windows Event Logging.md\|T1562.002 Disable Windows Event Logging]] |
| T1562.003 | [[Impair Command History Logging.md\|T1562.003 Impair Command History Logging]] |
| T1562.004 | [[Disable or Modify System Firewall.md\|T1562.004 Disable or Modify System Firewall]] |
| T1562.006 | [[Indicator Blocking.md\|T1562.006 Indicator Blocking]] |
| T1562.007 | [[Disable or Modify Cloud Firewall.md\|T1562.007 Disable or Modify Cloud Firewall]] |
| T1562.008 | [[Disable or Modify Cloud Logs.md\|T1562.008 Disable or Modify Cloud Logs]] |
| T1562.009 | [[Safe Mode Boot.md\|T1562.009 Safe Mode Boot]] |
| T1562.010 | [[Downgrade Attack.md\|T1562.010 Downgrade Attack]] |
| T1562.011 | [[Spoof Security Alerting.md\|T1562.011 Spoof Security Alerting]] |
| T1562.012 | [[Disable or Modify Linux Audit System.md\|T1562.012 Disable or Modify Linux Audit System]] |
| T1562.013 | [[Disable or Modify Network Device Firewall.md\|T1562.013 Disable or Modify Network Device Firewall]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1562>

