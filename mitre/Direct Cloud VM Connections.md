---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1021.008"
stix_id: "attack-pattern--45241b9e-9bbc-4826-a2cc-78855e51ca09"
type: "sub-technique"
name: "Direct Cloud VM Connections"
url: "https://attack.mitre.org/techniques/T1021/008"
parent_attack_id: "T1021"
parent_name: "Remote Services"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "IaaS"
tactics:
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# Direct Cloud VM Connections

## ATT&CK Identity

- ATT&CK ID: `T1021.008`
- STIX ID: `attack-pattern--45241b9e-9bbc-4826-a2cc-78855e51ca09`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1021/008>
- Parent technique: [[Remote Services.md|T1021 Remote Services]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may leverage Valid Accounts to log directly into accessible cloud hosted compute infrastructure through cloud native methods. Many cloud providers offer interactive connections to virtual infrastructure that can be accessed through the Cloud API, such as Azure Serial Console, AWS EC2 Instance Connect, and AWS System Manager..

Methods of authentication for these connections can include passwords, application access tokens, or SSH keys. These cloud native methods may, by default, allow for privileged access on the host with SYSTEM or root level access.

Adversaries may utilize these cloud native methods to directly access virtual infrastructure and pivot through an environment. These connections typically provide direct console access to the VM rather than the execution of scripts (i.e., Cloud Administration Command).

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Limit which users are allowed to access compute infrastructure via cloud native methods. |
| M1042 | Disable or Remove Feature or Program | If direct virtual machine connections are not required for administrative use, disable these connection types where feasible. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Limit which users are allowed to access compute infrastructure via cloud native methods.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: If direct virtual machine connections are not required for administrative use, disable these connection types where feasible.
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
- Technique URL: <https://attack.mitre.org/techniques/T1021/008>

