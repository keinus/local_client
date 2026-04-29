---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1053"
stix_id: "attack-pattern--35dd844a-b219-4e2b-a6bb-efa9a75995a9"
type: "technique"
name: "Scheduled Task/Job"
url: "https://attack.mitre.org/techniques/T1053"
parent_attack_id: ""
parent_name: ""
mitigation_count: 5
subtechnique_count: 5
platforms:
  - "Windows"
  - "Linux"
  - "macOS"
  - "Containers"
  - "ESXi"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1028"
    name: "Operating System Configuration"
  - id: "M1047"
    name: "Audit"
---

# Scheduled Task/Job

## ATT&CK Identity

- ATT&CK ID: `T1053`
- STIX ID: `attack-pattern--35dd844a-b219-4e2b-a6bb-efa9a75995a9`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1053>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may abuse task scheduling functionality to facilitate initial or recurring execution of malicious code. Utilities exist within all major operating systems to schedule programs or scripts to be executed at a specified date and time. A task can also be scheduled on a remote system, provided the proper authentication is met (ex: RPC and file and printer sharing in Windows environments). Scheduling a task on a remote system typically may require being a member of an admin or otherwise privileged group on the remote system.

Adversaries may use task scheduling to execute programs at system startup or on a scheduled basis for persistence. These mechanisms can also be abused to run a process under the context of a specified account (such as one with elevated permissions/privileges). Similar to System Binary Proxy Execution, adversaries have also abused task scheduling to potentially mask one-time execution under a trusted system process.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Linux, macOS, Containers, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit privileges of user accounts and remediate Privilege Escalation vectors so only authorized administrators can create scheduled tasks on remote systems. |
| M1022 | Restrict File and Directory Permissions | Restrict access by setting directory and file permissions that are not specific to users or privileged accounts. |
| M1026 | Privileged Account Management | Configure the Increase Scheduling Priority option to only allow the Administrators group the rights to schedule a priority process. This can be can be configured through GPO: Computer Configuration > [Policies] > Windows Settings > Security Settings > Local Policies > User Rights Assignment: Increase scheduling priority. |
| M1028 | Operating System Configuration | Configure settings for scheduled tasks to force tasks to run under the context of the authenticated account instead of allowing them to run as SYSTEM. The associated Registry key is located at <code>HKLM\SYSTEM\CurrentControlSet\Control\Lsa\SubmitControl</code>. The setting can be configured through GPO: Computer Configuration > [Policies] > Windows Settings > Security Settings > Local Policies > Security Options: Domain Controller: Allow server operators to schedule tasks, set to disabled. |
| M1047 | Audit | Toolkits like the PowerSploit framework contain PowerUp modules that can be used to explore systems for permission weaknesses in scheduled tasks that could be used to escalate privileges. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit privileges of user accounts and remediate Privilege Escalation vectors so only authorized administrators can create scheduled tasks on remote systems.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Restrict access by setting directory and file permissions that are not specific to users or privileged accounts.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1026 Privileged Account Management

- Technique-specific note: Configure the Increase Scheduling Priority option to only allow the Administrators group the rights to schedule a priority process. This can be can be configured through GPO: Computer Configuration > [Policies] > Windows Settings > Security Settings > Local Policies > User Rights Assignment: Increase scheduling priority.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1028 Operating System Configuration

- Technique-specific note: Configure settings for scheduled tasks to force tasks to run under the context of the authenticated account instead of allowing them to run as SYSTEM. The associated Registry key is located at <code>HKLM\SYSTEM\CurrentControlSet\Control\Lsa\SubmitControl</code>. The setting can be configured through GPO: Computer Configuration > [Policies] > Windows Settings > Security Settings > Local Policies > Security Options: Domain Controller: Allow server operators to schedule tasks, set to disabled.
- General mitigation description: Operating System Configuration involves adjusting system settings and hardening the default configurations of an operating system (OS) to mitigate adversary exploitation and prevent abuse of system functionality. Proper OS configurations address security vulnerabilities, limit attack surfaces, and ensure robust defense against a wide range of techniques.
- URL: <https://attack.mitre.org/mitigations/M1028>

### M1047 Audit

- Technique-specific note: Toolkits like the PowerSploit framework contain PowerUp modules that can be used to explore systems for permission weaknesses in scheduled tasks that could be used to escalate privileges.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1053.002 | [[At.md\|T1053.002 At]] |
| T1053.003 | [[Cron.md\|T1053.003 Cron]] |
| T1053.005 | [[Scheduled Task.md\|T1053.005 Scheduled Task]] |
| T1053.006 | [[Systemd Timers.md\|T1053.006 Systemd Timers]] |
| T1053.007 | [[Container Orchestration Job.md\|T1053.007 Container Orchestration Job]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1053>

