---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1003"
stix_id: "attack-pattern--0a3ead4e-6d47-4ccb-854c-a6a4f9d96b22"
type: "technique"
name: "OS Credential Dumping"
url: "https://attack.mitre.org/techniques/T1003"
parent_attack_id: ""
parent_name: ""
mitigation_count: 9
subtechnique_count: 8
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0006"
    name: "Credential Access"
    shortname: "credential-access"
mitigations:
  - id: "M1015"
    name: "Active Directory Configuration"
  - id: "M1017"
    name: "User Training"
  - id: "M1025"
    name: "Privileged Process Integrity"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1027"
    name: "Password Policies"
  - id: "M1028"
    name: "Operating System Configuration"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
  - id: "M1041"
    name: "Encrypt Sensitive Information"
  - id: "M1043"
    name: "Credential Access Protection"
---

# OS Credential Dumping

## ATT&CK Identity

- ATT&CK ID: `T1003`
- STIX ID: `attack-pattern--0a3ead4e-6d47-4ccb-854c-a6a4f9d96b22`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1003>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0006 | Credential Access | `credential-access` |

## Technique Description

Adversaries may attempt to dump credentials to obtain account login and credential material, normally in the form of a hash or a clear text password. Credentials can be obtained from OS caches, memory, or structures. Credentials can then be used to perform Lateral Movement and access restricted information.

Several of the tools mentioned in associated sub-techniques may be used by both adversaries and professional security testers. Additional custom tools likely exist as well.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1015 | Active Directory Configuration | Manage the access control list for “Replicating Directory Changes All” and other permissions associated with domain controller replication.   Consider adding users to the "Protected Users" Active Directory security group. This can help limit the caching of users' plaintext credentials. |
| M1017 | User Training | Limit credential overlap across accounts and systems by training users and administrators not to use the same password for multiple accounts. |
| M1025 | Privileged Process Integrity | On Windows 8.1 and Windows Server 2012 R2, enable Protected Process Light for LSA. |
| M1026 | Privileged Account Management | Windows:<br>Do not put user or admin domain accounts in the local administrator groups across systems unless they are tightly controlled, as this is often equivalent to having a local administrator account with the same password on all systems. Follow best practices for design and administration of an enterprise network to limit privileged account use across administrative tiers.<br><br>Linux:<br>Scraping the passwords from memory requires root privileges. Follow best practices in restricting access to privileged accounts to avoid hostile programs from accessing such sensitive regions of memory. |
| M1027 | Password Policies | Ensure that local administrator accounts have complex, unique passwords across all systems on the network. |
| M1028 | Operating System Configuration | Consider disabling or restricting NTLM. Consider disabling WDigest authentication. |
| M1040 | Behavior Prevention on Endpoint | On Windows 10, enable Attack Surface Reduction (ASR) rules to secure LSASS and prevent credential stealing. |
| M1041 | Encrypt Sensitive Information | Ensure Domain Controller backups are properly secured. |
| M1043 | Credential Access Protection | With Windows 10, Microsoft implemented new protections called Credential Guard to protect the LSA secrets that can be used to obtain credentials through forms of credential dumping. It is not configured by default and has hardware and firmware system requirements.  It also does not protect against all forms of credential dumping. |

## Mitigation Details

### M1015 Active Directory Configuration

- Technique-specific note: Manage the access control list for “Replicating Directory Changes All” and other permissions associated with domain controller replication. Consider adding users to the "Protected Users" Active Directory security group. This can help limit the caching of users' plaintext credentials.
- General mitigation description: Implement robust Active Directory (AD) configurations using group policies to secure user accounts, control access, and minimize the attack surface. AD configurations enable centralized control over account settings, logon policies, and permissions, reducing the risk of unauthorized access and lateral movement within the network.
- URL: <https://attack.mitre.org/mitigations/M1015>

### M1017 User Training

- Technique-specific note: Limit credential overlap across accounts and systems by training users and administrators not to use the same password for multiple accounts.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1025 Privileged Process Integrity

- Technique-specific note: On Windows 8.1 and Windows Server 2012 R2, enable Protected Process Light for LSA.
- General mitigation description: Privileged Process Integrity focuses on defending highly privileged processes (e.g., system services, antivirus, or authentication processes) from tampering, injection, or compromise by adversaries. These processes often interact with critical components, making them prime targets for techniques like code injection, privilege escalation, and process manipulation.
- URL: <https://attack.mitre.org/mitigations/M1025>

### M1026 Privileged Account Management

- Technique-specific note: Windows: Do not put user or admin domain accounts in the local administrator groups across systems unless they are tightly controlled, as this is often equivalent to having a local administrator account with the same password on all systems. Follow best practices for design and administration of an enterprise network to limit privileged account use across administrative tiers. Linux: Scraping the passwords from memory requires root privileges. Follow best practices in restricting access to privileged accounts to avoid hostile programs from accessing such sensitive regions of memory.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1027 Password Policies

- Technique-specific note: Ensure that local administrator accounts have complex, unique passwords across all systems on the network.
- General mitigation description: Set and enforce secure password policies for accounts to reduce the likelihood of unauthorized access. Strong password policies include enforcing password complexity, requiring regular password changes, and preventing password reuse.
- URL: <https://attack.mitre.org/mitigations/M1027>

### M1028 Operating System Configuration

- Technique-specific note: Consider disabling or restricting NTLM. Consider disabling WDigest authentication.
- General mitigation description: Operating System Configuration involves adjusting system settings and hardening the default configurations of an operating system (OS) to mitigate adversary exploitation and prevent abuse of system functionality. Proper OS configurations address security vulnerabilities, limit attack surfaces, and ensure robust defense against a wide range of techniques.
- URL: <https://attack.mitre.org/mitigations/M1028>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10, enable Attack Surface Reduction (ASR) rules to secure LSASS and prevent credential stealing.
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

### M1041 Encrypt Sensitive Information

- Technique-specific note: Ensure Domain Controller backups are properly secured.
- General mitigation description: Protect sensitive information at rest, in transit, and during processing by using strong encryption algorithms. Encryption ensures the confidentiality and integrity of data, preventing unauthorized access or tampering.
- URL: <https://attack.mitre.org/mitigations/M1041>

### M1043 Credential Access Protection

- Technique-specific note: With Windows 10, Microsoft implemented new protections called Credential Guard to protect the LSA secrets that can be used to obtain credentials through forms of credential dumping. It is not configured by default and has hardware and firmware system requirements. It also does not protect against all forms of credential dumping.
- General mitigation description: Credential Access Protection focuses on implementing measures to prevent adversaries from obtaining credentials, such as passwords, hashes, tokens, or keys, that could be used for unauthorized access. This involves restricting access to credential storage mechanisms, hardening configurations to block credential dumping methods, and using monitoring tools to detect suspicious credential-related activity.
- URL: <https://attack.mitre.org/mitigations/M1043>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1003.001 | [[LSASS Memory.md\|T1003.001 LSASS Memory]] |
| T1003.002 | [[Security Account Manager.md\|T1003.002 Security Account Manager]] |
| T1003.003 | [[NTDS.md\|T1003.003 NTDS]] |
| T1003.004 | [[LSA Secrets.md\|T1003.004 LSA Secrets]] |
| T1003.005 | [[Cached Domain Credentials.md\|T1003.005 Cached Domain Credentials]] |
| T1003.006 | [[DCSync.md\|T1003.006 DCSync]] |
| T1003.007 | [[Proc Filesystem.md\|T1003.007 Proc Filesystem]] |
| T1003.008 | [[- etc - passwd and - etc - shadow.md\|T1003.008 /etc/passwd and /etc/shadow]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1003>

