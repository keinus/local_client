---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1176"
stix_id: "attack-pattern--389735f1-f21c-4208-b8f0-f8031e7169b8"
type: "technique"
name: "Software Extensions"
url: "https://attack.mitre.org/techniques/T1176"
parent_attack_id: ""
parent_name: ""
mitigation_count: 5
subtechnique_count: 2
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1047"
    name: "Audit"
  - id: "M1051"
    name: "Update Software"
---

# Software Extensions

## ATT&CK Identity

- ATT&CK ID: `T1176`
- STIX ID: `attack-pattern--389735f1-f21c-4208-b8f0-f8031e7169b8`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1176>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may abuse software extensions to establish persistent access to victim systems. Software extensions are modular components that enhance or customize the functionality of software applications, including web browsers, Integrated Development Environments (IDEs), and other platforms. Extensions are typically installed via official marketplaces, app stores, or manually loaded by users, and they often inherit the permissions and access levels of the host application.

Malicious extensions can be introduced through various methods, including social engineering, compromised marketplaces, or direct installation by users or by adversaries who have already gained access to a system. Malicious extensions can be named similarly or identically to benign extensions in marketplaces. Security mechanisms in extension marketplaces may be insufficient to detect malicious components, allowing adversaries to bypass automated scanners or exploit trust established during the installation process. Adversaries may also abuse benign extensions to achieve their objectives, such as using legitimate functionality to tunnel data or bypass security controls.

The modular nature of extensions and their integration with host applications make them an attractive target for adversaries seeking to exploit trusted software ecosystems. Detection can be challenging due to the inherent trust placed in extensions during installation and their ability to blend into normal application workflows.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Train users to minimize extension use, and to only install trusted extensions. |
| M1033 | Limit Software Installation | Only install extensions from trusted sources that can be verified. |
| M1038 | Execution Prevention | Set an extension allow or deny list as appropriate for your security policy. |
| M1047 | Audit | Ensure extensions that are installed are the intended ones, as many malicious extensions may masquerade as legitimate ones. |
| M1051 | Update Software | Ensure operating systems and software are using the most current version. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Train users to minimize extension use, and to only install trusted extensions.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1033 Limit Software Installation

- Technique-specific note: Only install extensions from trusted sources that can be verified.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1038 Execution Prevention

- Technique-specific note: Set an extension allow or deny list as appropriate for your security policy.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1047 Audit

- Technique-specific note: Ensure extensions that are installed are the intended ones, as many malicious extensions may masquerade as legitimate ones.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1051 Update Software

- Technique-specific note: Ensure operating systems and software are using the most current version.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1176.001 | [[Browser Extensions.md\|T1176.001 Browser Extensions]] |
| T1176.002 | [[IDE Extensions.md\|T1176.002 IDE Extensions]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1176>

