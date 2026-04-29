---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1505.003"
stix_id: "attack-pattern--5d0d3609-d06d-49e1-b9c9-b544e0c618cb"
type: "sub-technique"
name: "Web Shell"
url: "https://attack.mitre.org/techniques/T1505/003"
parent_attack_id: "T1505"
parent_name: "Server Software Component"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Network Devices"
  - "Windows"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# Web Shell

## ATT&CK Identity

- ATT&CK ID: `T1505.003`
- STIX ID: `attack-pattern--5d0d3609-d06d-49e1-b9c9-b544e0c618cb`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1505/003>
- Parent technique: [[Server Software Component.md|T1505 Server Software Component]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may backdoor web servers with web shells to establish persistent access to systems. A Web shell is a Web script that is placed on an openly accessible Web server to allow an adversary to access the Web server as a gateway into a network. A Web shell may provide a set of functions to execute or a command-line interface on the system that hosts the Web server.

In addition to a server-side script, a Web shell may have a client interface program that is used to talk to the Web server (e.g. China Chopper Web shell client).

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Network Devices, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | Enforce the principle of least privilege by limiting privileges of user accounts so only authorized accounts can modify the web directory. |
| M1042 | Disable or Remove Feature or Program | Consider disabling functions from web technologies such as PHP’s `evaI()` that may be abused for web shells. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: Enforce the principle of least privilege by limiting privileges of user accounts so only authorized accounts can modify the web directory.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Consider disabling functions from web technologies such as PHP’s `evaI()` that may be abused for web shells.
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
- Technique URL: <https://attack.mitre.org/techniques/T1505/003>

