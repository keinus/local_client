---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1059.012"
stix_id: "attack-pattern--d2d642da-61ff-4211-b4df-7923c9ca220c"
type: "sub-technique"
name: "Hypervisor CLI"
url: "https://attack.mitre.org/techniques/T1059/012"
parent_attack_id: "T1059"
parent_name: "Command and Scripting Interpreter"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "ESXi"
tactics:
  - id: "TA0002"
    name: "Execution"
    shortname: "execution"
mitigations:
  []
---

# Hypervisor CLI

## ATT&CK Identity

- ATT&CK ID: `T1059.012`
- STIX ID: `attack-pattern--d2d642da-61ff-4211-b4df-7923c9ca220c`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1059/012>
- Parent technique: [[Command and Scripting Interpreter.md|T1059 Command and Scripting Interpreter]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0002 | Execution | `execution` |

## Technique Description

Adversaries may abuse hypervisor command line interpreters (CLIs) to execute malicious commands. Hypervisor CLIs typically enable a wide variety of functionality for managing both the hypervisor itself and the guest virtual machines it hosts.

For example, on ESXi systems, tools such as `esxcli` and `vim-cmd` allow administrators to configure firewall rules and log forwarding on the hypervisor, list virtual machines, start and stop virtual machines, and more. Adversaries may be able to leverage these tools in order to support further actions, such as File and Directory Discovery or Data Encrypted for Impact.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

_No mitigation mapping was present in the STIX data._
## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1059/012>

