---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1548.004"
stix_id: "attack-pattern--b84903f0-c7d5-435d-a69e-de47cc3578c0"
type: "sub-technique"
name: "Elevated Execution with Prompt"
url: "https://attack.mitre.org/techniques/T1548/004"
parent_attack_id: "T1548"
parent_name: "Abuse Elevation Control Mechanism"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "macOS"
tactics:
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1038"
    name: "Execution Prevention"
---

# Elevated Execution with Prompt

## ATT&CK Identity

- ATT&CK ID: `T1548.004`
- STIX ID: `attack-pattern--b84903f0-c7d5-435d-a69e-de47cc3578c0`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1548/004>
- Parent technique: [[Abuse Elevation Control Mechanism.md|T1548 Abuse Elevation Control Mechanism]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0004 | Privilege Escalation | `privilege-escalation` |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may leverage the <code>AuthorizationExecuteWithPrivileges</code> API to escalate privileges by prompting the user for credentials. The purpose of this API is to give application developers an easy way to perform operations with root privileges, such as for application installation or updating. This API does not validate that the program requesting root privileges comes from a reputable source or has been maliciously modified.

Although this API is deprecated, it still fully functions in the latest releases of macOS. When calling this API, the user will be prompted to enter their credentials but no checks on the origin or integrity of the program are made. The program calling the API may also load world writable files which can be modified to perform malicious behavior with elevated privileges.

Adversaries may abuse <code>AuthorizationExecuteWithPrivileges</code> to obtain root privileges in order to install malicious software on victims and install persistence mechanisms. This technique may be combined with Masquerading to trick the user into granting escalated privileges to malicious code. This technique has also been shown to work by modifying legitimate programs present on the machine that make use of this API.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1038 | Execution Prevention | System settings can prevent applications from running that haven't been downloaded through the Apple Store which may help mitigate some of these issues. Not allowing unsigned applications from being run may also mitigate some risk. |

## Mitigation Details

### M1038 Execution Prevention

- Technique-specific note: System settings can prevent applications from running that haven't been downloaded through the Apple Store which may help mitigate some of these issues. Not allowing unsigned applications from being run may also mitigate some risk.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1548/004>

