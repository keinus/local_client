---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1053.007"
stix_id: "attack-pattern--1126cab1-c700-412f-a510-61f4937bb096"
type: "sub-technique"
name: "Container Orchestration Job"
url: "https://attack.mitre.org/techniques/T1053/007"
parent_attack_id: "T1053"
parent_name: "Scheduled Task/Job"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Containers"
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
  - id: "M1026"
    name: "Privileged Account Management"
---

# Container Orchestration Job

## ATT&CK Identity

- ATT&CK ID: `T1053.007`
- STIX ID: `attack-pattern--1126cab1-c700-412f-a510-61f4937bb096`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1053/007>
- Parent technique: [[Scheduled Task - Job.md|T1053 Scheduled Task/Job]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may abuse task scheduling functionality provided by container orchestration tools such as Kubernetes to schedule deployment of containers configured to execute malicious code. Container orchestration jobs run these automated tasks at a specific date and time, similar to cron jobs on a Linux system. Deployments of this type can also be configured to maintain a quantity of containers over time, automating the process of maintaining persistence within a cluster.

In Kubernetes, a CronJob may be used to schedule a Job that runs one or more containers to perform specific tasks. An adversary therefore may utilize a CronJob to schedule deployment of a Job that executes malicious code in various nodes within a cluster.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Containers |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit privileges of user accounts and remediate privilege escalation vectors so only authorized administrators can create container orchestration jobs. |
| M1026 | Privileged Account Management | Ensure containers are not running as root by default. In Kubernetes environments, consider defining Pod Security Standards that prevent pods from running privileged containers. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit privileges of user accounts and remediate privilege escalation vectors so only authorized administrators can create container orchestration jobs.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1026 Privileged Account Management

- Technique-specific note: Ensure containers are not running as root by default. In Kubernetes environments, consider defining Pod Security Standards that prevent pods from running privileged containers.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1053/007>

