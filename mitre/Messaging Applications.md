---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1213.005"
stix_id: "attack-pattern--fb75213f-cfb0-40bf-a02f-3bad93d6601e"
type: "sub-technique"
name: "Messaging Applications"
url: "https://attack.mitre.org/techniques/T1213/005"
parent_attack_id: "T1213"
parent_name: "Data from Information Repositories"
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "SaaS"
  - "Office Suite"
tactics:
  - id: "TA0009"
    name: "Collection"
    shortname: "collection"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1047"
    name: "Audit"
  - id: "M1060"
    name: "Out-of-Band Communications Channel"
---

# Messaging Applications

## ATT&CK Identity

- ATT&CK ID: `T1213.005`
- STIX ID: `attack-pattern--fb75213f-cfb0-40bf-a02f-3bad93d6601e`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1213/005>
- Parent technique: [[Data from Information Repositories.md|T1213 Data from Information Repositories]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0009 | Collection | `collection` |

## Technique Description

Adversaries may leverage chat and messaging applications, such as Microsoft Teams, Google Chat, and Slack, to mine valuable information.

The following is a brief list of example information that may hold potential value to an adversary and may also be found on messaging applications:

* Testing / development credentials (i.e., Chat Messages)
* Source code snippets
* Links to network shares and other internal resources
* Proprietary data
* Discussions about ongoing incident response efforts

In addition to exfiltrating data from messaging applications, adversaries may leverage data from chat messages in order to improve their targeting - for example, by learning more about an environment or evading ongoing incident response efforts.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | SaaS, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Develop and publish policies that define acceptable information to be posted in chat applications. |
| M1047 | Audit | Preemptively search through communication services to find inappropriately shared data, and take actions to reduce exposure when found. |
| M1060 | Out-of-Band Communications Channel | Implement secure out-of-band communication channels to use as an alternative to in-network chat applications during a security incident. This ensures that critical communications remain secure even if primary messaging channels are compromised by adversaries. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Develop and publish policies that define acceptable information to be posted in chat applications.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1047 Audit

- Technique-specific note: Preemptively search through communication services to find inappropriately shared data, and take actions to reduce exposure when found.
- General mitigation description: Auditing is the process of recording activity and systematically reviewing and analyzing the activity and system configurations. The primary purpose of auditing is to detect anomalies and identify potential threats or weaknesses in the environment. Proper auditing configurations can also help to meet compliance requirements. The process of auditing encompasses regular analysis of user behaviors and system logs in support of proactive security measures.
- URL: <https://attack.mitre.org/mitigations/M1047>

### M1060 Out-of-Band Communications Channel

- Technique-specific note: Implement secure out-of-band communication channels to use as an alternative to in-network chat applications during a security incident. This ensures that critical communications remain secure even if primary messaging channels are compromised by adversaries.
- General mitigation description: Establish secure out-of-band communication channels to ensure the continuity of critical communications during security incidents, data integrity attacks, or in-network communication failures. Out-of-band communication refers to using an alternative, separate communication path that is not dependent on the potentially compromised primary network infrastructure. This method can include secure messaging apps, encrypted phone lines, satellite communications, or dedicated emergency communication systems. Leveraging these alternative channels reduces the risk of adversaries intercepting, disrupting, or tampering with sensitive communications and helps coordinate an effective incident response.
- URL: <https://attack.mitre.org/mitigations/M1060>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1213/005>

