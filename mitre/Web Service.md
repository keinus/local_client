---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1102"
stix_id: "attack-pattern--830c9528-df21-472c-8c14-a036bf17d665"
type: "technique"
name: "Web Service"
url: "https://attack.mitre.org/techniques/T1102"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 3
platforms:
  - "ESXi"
  - "Linux"
  - "Windows"
  - "macOS"
tactics:
  - id: "TA0011"
    name: "Command and Control"
    shortname: "command-and-control"
mitigations:
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1031"
    name: "Network Intrusion Prevention"
---

# Web Service

## ATT&CK Identity

- ATT&CK ID: `T1102`
- STIX ID: `attack-pattern--830c9528-df21-472c-8c14-a036bf17d665`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1102>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0011 | Command and Control | `command-and-control` |

## Technique Description

Adversaries may use an existing, legitimate external Web service as a means for relaying data to/from a compromised system. Popular websites, cloud services, and social media acting as a mechanism for C2 may give a significant amount of cover due to the likelihood that hosts within a network are already communicating with them prior to a compromise. Using common services, such as those offered by Google, Microsoft, or Twitter, makes it easier for adversaries to hide in expected noise. Web service providers commonly use SSL/TLS encryption, giving adversaries an added level of protection.

Use of Web services may also protect back-end C2 infrastructure from discovery through malware binary analysis while also enabling operational resiliency (since this infrastructure may be dynamically changed).

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, Linux, Windows, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1021 | Restrict Web-Based Content | Web proxies can be used to enforce external network communication policy that prevents use of unauthorized external services. |
| M1031 | Network Intrusion Prevention | Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level. |

## Mitigation Details

### M1021 Restrict Web-Based Content

- Technique-specific note: Web proxies can be used to enforce external network communication policy that prevents use of unauthorized external services.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1031 Network Intrusion Prevention

- Technique-specific note: Network intrusion detection and prevention systems that use network signatures to identify traffic for specific adversary malware can be used to mitigate activity at the network level.
- General mitigation description: Use intrusion detection signatures to block traffic at network boundaries.
- URL: <https://attack.mitre.org/mitigations/M1031>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1102.001 | [[Dead Drop Resolver.md\|T1102.001 Dead Drop Resolver]] |
| T1102.002 | [[Bidirectional Communication.md\|T1102.002 Bidirectional Communication]] |
| T1102.003 | [[One-Way Communication.md\|T1102.003 One-Way Communication]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1102>

