---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1552.001"
stix_id: "attack-pattern--837f9164-50af-4ac0-8219-379d8a74cefc"
type: "sub-technique"
name: "Credentials In Files"
url: "https://attack.mitre.org/techniques/T1552/001"
parent_attack_id: "T1552"
parent_name: "Unsecured Credentials"
mitigation_count: 4
subtechnique_count: 0
platforms:
  - "Containers"
  - "IaaS"
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0006"
    name: "Credential Access"
    shortname: "credential-access"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
  - id: "M1027"
    name: "Password Policies"
  - id: "M1047"
    name: "Audit"
---

# Credentials In Files

## ATT&CK Identity

- ATT&CK ID: `T1552.001`
- STIX ID: `attack-pattern--837f9164-50af-4ac0-8219-379d8a74cefc`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1552/001>
- Parent technique: [[Unsecured Credentials.md|T1552 Unsecured Credentials]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0006 | Credential Access | `credential-access` |

## Technique Description

Adversaries may search local file systems and remote file shares for files containing insecurely stored credentials. These can be files created by users to store their own credentials, shared credential stores for a group of individuals, configuration files containing passwords for a system or service, or source code/binary files containing embedded passwords.

It is possible to extract passwords from backups or saved virtual machines through OS Credential Dumping. Passwords may also be obtained from Group Policy Preferences stored on the Windows Domain Controller.

In cloud and/or containerized environments, authenticated user and service account credentials are often stored in local configuration and credential files. They may also be found as parameters to deployment commands in container logs. In some cases, these files can be copied and reused on another machine or the contents can be read and then used to authenticate without needing to copy any files.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Containers, IaaS, Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Ensure that developers and system administrators are aware of the risk associated with having plaintext passwords in software configuration files that may be left on endpoint systems or servers. |
| M1022 | Restrict File and Directory Permissions | Restrict file shares to specific directories with access only to necessary users. |
| M1027 | Password Policies | Establish an organizational policy that prohibits password storage in files. |
| M1047 | Audit | Preemptively search for files containing passwords and take actions to reduce the exposure risk when found. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Ensure that developers and system administrators are aware of the risk associated with having plaintext passwords in software configuration files that may be left on endpoint systems or servers.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Restrict file shares to specific directories with access only to necessary users.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

### M1027 Password Policies

- Technique-specific note: Establish an organizational policy that prohibits password storage in files.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1047 Audit

- Technique-specific note: Preemptively search for files containing passwords and take actions to reduce the exposure risk when found.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1552/001>

