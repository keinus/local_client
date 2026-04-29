---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1578.004"
stix_id: "attack-pattern--0708ae90-d0eb-4938-9a76-d0fc94f6eec1"
type: "sub-technique"
name: "Revert Cloud Instance"
url: "https://attack.mitre.org/techniques/T1578/004"
parent_attack_id: "T1578"
parent_name: "Modify Cloud Compute Infrastructure"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "IaaS"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  []
---

# Revert Cloud Instance

## ATT&CK Identity

- ATT&CK ID: `T1578.004`
- STIX ID: `attack-pattern--0708ae90-d0eb-4938-9a76-d0fc94f6eec1`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1578/004>
- Parent technique: [[Modify Cloud Compute Infrastructure.md|T1578 Modify Cloud Compute Infrastructure]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

An adversary may revert changes made to a cloud instance after they have performed malicious activities in attempt to evade detection and remove evidence of their presence. In highly virtualized environments, such as cloud-based infrastructure, this may be accomplished by restoring virtual machine (VM) or data storage snapshots through the cloud management dashboard or cloud APIs.

Another variation of this technique is to utilize temporary storage attached to the compute instance. Most cloud providers provide various types of storage including persistent, local, and/or ephemeral, with the ephemeral types often reset upon stop/restart of the VM.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS |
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
- Technique URL: <https://attack.mitre.org/techniques/T1578/004>

