---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1127"
stix_id: "attack-pattern--ff25900d-76d5-449b-a351-8824e62fc81b"
type: "technique"
name: "Trusted Developer Utilities Proxy Execution"
url: "https://attack.mitre.org/techniques/T1127"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 3
platforms:
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# Trusted Developer Utilities Proxy Execution

## ATT&CK Identity

- ATT&CK ID: `T1127`
- STIX ID: `attack-pattern--ff25900d-76d5-449b-a351-8824e62fc81b`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1127>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may take advantage of trusted developer utilities to proxy execution of malicious payloads. There are many utilities used for software development related tasks that can be used to execute code in various forms to assist in development, debugging, and reverse engineering. These utilities may often be signed with legitimate certificates that allow them to execute on a system and proxy execution of malicious code through a trusted process that effectively bypasses application control solutions.

Smart App Control is a feature of Windows that blocks applications it considers potentially malicious from running by verifying unsigned applications against a known safe list from a Microsoft cloud service before executing them. However, adversaries may leverage "reputation hijacking" to abuse an operating system’s trust of safe, signed applications that support the execution of arbitrary code. By leveraging Trusted Developer Utilities Proxy Execution to run their malicious code, adversaries may bypass Smart App Control protections.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1021 | Restrict Web-Based Content | Consider disabling software installation or execution from the internet via developer utilities. |
| M1038 | Execution Prevention | Certain developer utilities should be blocked or restricted if not required. |
| M1042 | Disable or Remove Feature or Program | Specific developer utilities may not be necessary within a given environment and should be removed if not used. |

## Mitigation Details

### M1021 Restrict Web-Based Content

- Technique-specific note: Consider disabling software installation or execution from the internet via developer utilities.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1038 Execution Prevention

- Technique-specific note: Certain developer utilities should be blocked or restricted if not required.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Specific developer utilities may not be necessary within a given environment and should be removed if not used.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1127.001 | [[MSBuild.md\|T1127.001 MSBuild]] |
| T1127.002 | [[ClickOnce.md\|T1127.002 ClickOnce]] |
| T1127.003 | [[JamPlus.md\|T1127.003 JamPlus]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1127>

