---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1197"
stix_id: "attack-pattern--c8e87b83-edbb-48d4-9295-4974897525b7"
type: "technique"
name: "BITS Jobs"
url: "https://attack.mitre.org/techniques/T1197"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1028"
    name: "Operating System Configuration"
  - id: "M1037"
    name: "Filter Network Traffic"
---

# BITS Jobs

## ATT&CK Identity

- ATT&CK ID: `T1197`
- STIX ID: `attack-pattern--c8e87b83-edbb-48d4-9295-4974897525b7`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1197>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may abuse BITS jobs to persistently execute code and perform various background tasks. Windows Background Intelligent Transfer Service (BITS) is a low-bandwidth, asynchronous file transfer mechanism exposed through Component Object Model (COM). BITS is commonly used by updaters, messengers, and other applications preferred to operate in the background (using available idle bandwidth) without interrupting other networked applications. File transfer tasks are implemented as BITS jobs, which contain a queue of one or more file operations.

The interface to create and manage BITS jobs is accessible through PowerShell and the BITSAdmin tool.

Adversaries may abuse BITS to download (e.g. Ingress Tool Transfer), execute, and even clean up after running malicious code (e.g. Indicator Removal). BITS tasks are self-contained in the BITS job database, without new files or registry modifications, and often permitted by host firewalls. BITS enabled execution may also enable persistence by creating long-standing jobs (the default maximum lifetime is 90 days and extendable) or invoking an arbitrary program when a job completes or errors (including after system reboots).

BITS upload functionalities can also be used to perform Exfiltration Over Alternative Protocol.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Consider limiting access to the BITS interface to specific users or groups. |
| M1028 | Operating System Configuration | Consider reducing the default BITS job lifetime in Group Policy or by editing the <code>JobInactivityTimeout</code> and <code>MaxDownloadTime</code> Registry values in <code> HKEY_LOCAL_MACHINE\Software\Policies\Microsoft\Windows\BITS</code>. |
| M1037 | Filter Network Traffic | Modify network and/or host firewall rules, as well as other network controls, to only allow legitimate BITS traffic. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Consider limiting access to the BITS interface to specific users or groups.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1028 Operating System Configuration

- Technique-specific note: Consider reducing the default BITS job lifetime in Group Policy or by editing the <code>JobInactivityTimeout</code> and <code>MaxDownloadTime</code> Registry values in <code> HKEY_LOCAL_MACHINE\Software\Policies\Microsoft\Windows\BITS</code>.
- General mitigation description: Operating System Configuration involves adjusting system settings and hardening the default configurations of an operating system (OS) to mitigate adversary exploitation and prevent abuse of system functionality. Proper OS configurations address security vulnerabilities, limit attack surfaces, and ensure robust defense against a wide range of techniques.
- URL: <https://attack.mitre.org/mitigations/M1028>

### M1037 Filter Network Traffic

- Technique-specific note: Modify network and/or host firewall rules, as well as other network controls, to only allow legitimate BITS traffic.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1197>

