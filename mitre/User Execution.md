---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1204"
stix_id: "attack-pattern--8c32eb4d-805f-4fc5-bf60-c4d476c131b5"
type: "technique"
name: "User Execution"
url: "https://attack.mitre.org/techniques/T1204"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 5
platforms:
  - "Linux"
  - "Windows"
  - "macOS"
  - "IaaS"
  - "Containers"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1031"
    name: "Network Intrusion Prevention"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1040"
    name: "Behavior Prevention on Endpoint"
---

# User Execution

## ATT&CK Identity

- ATT&CK ID: `T1204`
- STIX ID: `attack-pattern--8c32eb4d-805f-4fc5-bf60-c4d476c131b5`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1204>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |

## Technique Description

An adversary may rely upon specific actions by a user in order to gain execution. Users may be subjected to social engineering to get them to execute malicious code by, for example, opening a malicious document file or link. These user actions will typically be observed as follow-on behavior from forms of Phishing.

While User Execution frequently occurs shortly after Initial Access it may occur at other phases of an intrusion, such as when an adversary places a file in a shared directory or on a user's desktop hoping that a user will click on it. This activity may also be seen shortly after Internal Spearphishing.

Adversaries may also deceive users into performing actions such as:

* Enabling Remote Access Tools, allowing direct control of the system to the adversary
* Running malicious JavaScript in their browser, allowing adversaries to Steal Web Session Cookies
* Downloading and executing malware for User Execution
* Coerceing users to copy, paste, and execute malicious code manually

For example, tech support scams can be facilitated through Phishing, vishing, or various forms of user interaction. Adversaries can use a combination of these methods, such as spoofing and promoting toll-free numbers or call centers that are used to direct victims to malicious websites, to deliver and execute payloads containing malware or Remote Access Tools.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Windows, macOS, IaaS, Containers |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Use user training as a way to bring awareness to common phishing and spearphishing techniques and how to raise suspicion for potentially malicious events. |
| M1021 | Restrict Web-Based Content | If a link is being visited by a user, block unknown or unused files in transit by default that should not be downloaded or by policy from suspicious sites as a best practice to prevent some vectors, such as .scr, .exe, .pif, .cpl, etc. Some download scanning devices can open and analyze compressed and encrypted formats, such as zip and rar that may be used to conceal malicious files. |
| M1031 | Network Intrusion Prevention | If a link is being visited by a user, network intrusion prevention systems and systems designed to scan and remove malicious downloads can be used to block activity. |
| M1033 | Limit Software Installation | Where possible, consider requiring developers to pull from internal repositories containing verified and approved packages rather than from external ones. |
| M1038 | Execution Prevention | Application control may be able to prevent the running of executables masquerading as other files. |
| M1040 | Behavior Prevention on Endpoint | On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent executable files from running unless they meet a prevalence, age, or trusted list criteria and to prevent Office applications from creating potentially malicious executable content by blocking malicious code from being written to disk. Note: cloud-delivered protection must be enabled to use certain rules. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Use user training as a way to bring awareness to common phishing and spearphishing techniques and how to raise suspicion for potentially malicious events.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1021 Restrict Web-Based Content

- Technique-specific note: If a link is being visited by a user, block unknown or unused files in transit by default that should not be downloaded or by policy from suspicious sites as a best practice to prevent some vectors, such as .scr, .exe, .pif, .cpl, etc. Some download scanning devices can open and analyze compressed and encrypted formats, such as zip and rar that may be used to conceal malicious files.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1031 Network Intrusion Prevention

- Technique-specific note: If a link is being visited by a user, network intrusion prevention systems and systems designed to scan and remove malicious downloads can be used to block activity.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

### M1033 Limit Software Installation

- Technique-specific note: Where possible, consider requiring developers to pull from internal repositories containing verified and approved packages rather than from external ones.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1038 Execution Prevention

- Technique-specific note: Application control may be able to prevent the running of executables masquerading as other files.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1040 Behavior Prevention on Endpoint

- Technique-specific note: On Windows 10, enable Attack Surface Reduction (ASR) rules to prevent executable files from running unless they meet a prevalence, age, or trusted list criteria and to prevent Office applications from creating potentially malicious executable content by blocking malicious code from being written to disk. Note: cloud-delivered protection must be enabled to use certain rules.
- General mitigation description: Behavior Prevention on Endpoint refers to the use of technologies and strategies to detect and block potentially malicious activities by analyzing the behavior of processes, files, API calls, and other endpoint events. Rather than relying solely on known signatures, this approach leverages heuristics, machine learning, and real-time monitoring to identify anomalous patterns indicative of an attack.
- URL: <https://attack.mitre.org/mitigations/M1040>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1204.001 | [[Malicious Link.md\|T1204.001 Malicious Link]] |
| T1204.002 | [[Malicious File.md\|T1204.002 Malicious File]] |
| T1204.003 | [[Malicious Image.md\|T1204.003 Malicious Image]] |
| T1204.004 | [[Malicious Copy and Paste.md\|T1204.004 Malicious Copy and Paste]] |
| T1204.005 | [[Malicious Library.md\|T1204.005 Malicious Library]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1204>

