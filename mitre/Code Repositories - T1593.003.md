---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1593.003"
stix_id: "attack-pattern--70910fbd-58dc-4c1c-8c48-814d11fcd022"
type: "sub-technique"
name: "Code Repositories"
url: "https://attack.mitre.org/techniques/T1593/003"
parent_attack_id: "T1593"
parent_name: "Search Open Websites/Domains"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "PRE"
tactics:
  - id: "TA0043"
    name: "Reconnaissance"
    shortname: "reconnaissance"
mitigations:
  - id: "M1013"
    name: "Application Developer Guidance"
  - id: "M1047"
    name: "Audit"
---

# Code Repositories

## ATT&CK Identity

- ATT&CK ID: `T1593.003`
- STIX ID: `attack-pattern--70910fbd-58dc-4c1c-8c48-814d11fcd022`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1593/003>
- Parent technique: [[Search Open Websites - Domains.md|T1593 Search Open Websites/Domains]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0043 | Reconnaissance | `reconnaissance` |

## Technique Description

Adversaries may search public code repositories for information about victims that can be used during targeting. Victims may store code in repositories on various third-party websites such as GitHub, GitLab, SourceForge, and BitBucket. Users typically interact with code repositories through a web application or command-line utilities such as git.

Adversaries may search various public code repositories for various information about a victim. Public code repositories can often be a source of various general information about victims, such as commonly used programming languages and libraries as well as the names of employees. Adversaries may also identify more sensitive data, including accidentally leaked credentials or API keys. Information from these sources may reveal opportunities for other forms of reconnaissance (ex: Phishing for Information), establishing operational resources (ex: Compromise Accounts or Compromise Infrastructure), and/or initial access (ex: Valid Accounts or Phishing).

**Note:** This is distinct from Code Repositories, which focuses on Collection from private and internally hosted code repositories.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | PRE |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1013 | Application Developer Guidance | Application developers uploading to public code repositories should be careful to avoid publishing sensitive information such as credentials and API keys. |
| M1047 | Audit | Scan public code repositories for exposed credentials or other sensitive information before making commits. Ensure that any leaked credentials are removed from the commit history, not just the current latest version of the code. |

## Mitigation Details

### M1013 Application Developer Guidance

- Technique-specific note: Application developers uploading to public code repositories should be careful to avoid publishing sensitive information such as credentials and API keys.
- General mitigation description: Application Developer Guidance focuses on providing developers with the knowledge, tools, and best practices needed to write secure code, reduce vulnerabilities, and implement secure design principles. By integrating security throughout the software development lifecycle (SDLC), this mitigation aims to prevent the introduction of exploitable weaknesses in applications, systems, and APIs.
- URL: <https://attack.mitre.org/mitigations/M1013>

### M1047 Audit

- Technique-specific note: Scan public code repositories for exposed credentials or other sensitive information before making commits. Ensure that any leaked credentials are removed from the commit history, not just the current latest version of the code.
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
- Technique URL: <https://attack.mitre.org/techniques/T1593/003>

