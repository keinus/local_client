---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1059.011"
stix_id: "attack-pattern--afddee82-3385-4682-ad90-eeced33f2d07"
type: "sub-technique"
name: "Lua"
url: "https://attack.mitre.org/techniques/T1059/011"
parent_attack_id: "T1059"
parent_name: "Command and Scripting Interpreter"
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "Linux"
  - "Network Devices"
  - "Windows"
  - "macOS"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
mitigations:
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1047"
    name: "Audit"
---

# Lua

## ATT&CK Identity

- ATT&CK ID: `T1059.011`
- STIX ID: `attack-pattern--afddee82-3385-4682-ad90-eeced33f2d07`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1059/011>
- Parent technique: [[Command and Scripting Interpreter.md|T1059 Command and Scripting Interpreter]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |

## Technique Description

Adversaries may abuse Lua commands and scripts for execution. Lua is a cross-platform scripting and programming language primarily designed for embedded use in applications. Lua can be executed on the command-line (through the stand-alone lua interpreter), via scripts (<code>.lua</code>), or from Lua-embedded programs (through the <code>struct lua_State</code>).

Lua scripts may be executed by adversaries for malicious purposes. Adversaries may incorporate, abuse, or replace existing Lua interpreters to allow for malicious Lua command execution at runtime.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, Network Devices, Windows, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1033 | Limit Software Installation | Prevent users from installing Lua where not required. |
| M1038 | Execution Prevention | Denylist Lua interpreters where appropriate. |
| M1047 | Audit | Inventory systems for unauthorized Lua installations. |

## Mitigation Details

### M1033 Limit Software Installation

- Technique-specific note: Prevent users from installing Lua where not required.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1038 Execution Prevention

- Technique-specific note: Denylist Lua interpreters where appropriate.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1047 Audit

- Technique-specific note: Inventory systems for unauthorized Lua installations.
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
- Technique URL: <https://attack.mitre.org/techniques/T1059/011>

