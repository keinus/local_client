---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1127.003"
stix_id: "attack-pattern--7d356151-a69d-404e-896b-71618952702a"
type: "sub-technique"
name: "JamPlus"
url: "https://attack.mitre.org/techniques/T1127/003"
parent_attack_id: "T1127"
parent_name: "Trusted Developer Utilities Proxy Execution"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# JamPlus

## ATT&CK Identity

- ATT&CK ID: `T1127.003`
- STIX ID: `attack-pattern--7d356151-a69d-404e-896b-71618952702a`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1127/003>
- Parent technique: [[Trusted Developer Utilities Proxy Execution.md|T1127 Trusted Developer Utilities Proxy Execution]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may use `JamPlus` to proxy the execution of a malicious script. `JamPlus` is a build utility tool for code and data build systems. It works with several popular compilers and can be used for generating workspaces in code editors such as Visual Studio.

Adversaries may abuse the `JamPlus` build utility to execute malicious scripts via a `.jam` file, which describes the build process and required dependencies. Because the malicious script is executed from a reputable developer tool, it may subvert application control security systems such as Smart App Control.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1038 | Execution Prevention | Consider blocking or restricting JamPlus if not required. |
| M1042 | Disable or Remove Feature or Program | JamPlus may not be necessary within a given environment and should be removed if not used. |

## Mitigation Details

### M1038 Execution Prevention

- Technique-specific note: Consider blocking or restricting JamPlus if not required.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: JamPlus may not be necessary within a given environment and should be removed if not used.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1127/003>

