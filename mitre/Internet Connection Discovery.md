---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1016.001"
stix_id: "attack-pattern--132d5b37-aac5-4378-a8dc-3127b18a73dc"
type: "sub-technique"
name: "Internet Connection Discovery"
url: "https://attack.mitre.org/techniques/T1016/001"
parent_attack_id: "T1016"
parent_name: "System Network Configuration Discovery"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "Windows"
  - "Linux"
  - "macOS"
  - "ESXi"
tactics:
  - id: "TA0007"
    name: "Discovery"
    shortname: "discovery"
mitigations:
  []
---

# Internet Connection Discovery

## ATT&CK Identity

- ATT&CK ID: `T1016.001`
- STIX ID: `attack-pattern--132d5b37-aac5-4378-a8dc-3127b18a73dc`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1016/001>
- Parent technique: [[System Network Configuration Discovery.md|T1016 System Network Configuration Discovery]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0007 | Discovery | `discovery` |

## Technique Description

Adversaries may check for Internet connectivity on compromised systems. This may be performed during automated discovery and can be accomplished in numerous ways such as using Ping, <code>tracert</code>, and GET requests to websites, or performing initial speed testing to confirm bandwidth.

Adversaries may use the results and responses from these requests to determine if the system is capable of communicating with their C2 servers before attempting to connect to them. The results may also be used to identify routes, redirectors, and proxy servers.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Linux, macOS, ESXi |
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
- Technique URL: <https://attack.mitre.org/techniques/T1016/001>

