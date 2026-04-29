---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1552.008"
stix_id: "attack-pattern--9664ad0e-789e-40ac-82e2-d7b17fbe8fb3"
type: "sub-technique"
name: "Chat Messages"
url: "https://attack.mitre.org/techniques/T1552/008"
parent_attack_id: "T1552"
parent_name: "Unsecured Credentials"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "SaaS"
  - "Office Suite"
tactics:
  - id: "TA0006"
    name: "Credential Access"
    shortname: "credential-access"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1047"
    name: "Audit"
---

# Chat Messages

## ATT&CK Identity

- ATT&CK ID: `T1552.008`
- STIX ID: `attack-pattern--9664ad0e-789e-40ac-82e2-d7b17fbe8fb3`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1552/008>
- Parent technique: [[Unsecured Credentials.md|T1552 Unsecured Credentials]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0006 | Credential Access | `credential-access` |

## Technique Description

Adversaries may directly collect unsecured credentials stored or passed through user communication services. Credentials may be sent and stored in user chat communication applications such as email, chat services like Slack or Teams, collaboration tools like Jira or Trello, and any other services that support user communication. Users may share various forms of credentials (such as usernames and passwords, API keys, or authentication tokens) on private or public corporate internal communications channels.

Rather than accessing the stored chat logs (i.e., Credentials In Files), adversaries may directly access credentials within these services on the user endpoint, through servers hosting the services, or through administrator portals for cloud hosted services. Adversaries may also compromise integration tools like Slack Workflows to automatically search through messages to extract user credentials. These credentials may then be abused to perform follow-on activities such as lateral movement or privilege escalation .

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | SaaS, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Ensure that developers and system administrators are aware of the risk associated with sharing unsecured passwords across communication services. |
| M1047 | Audit | Preemptively search through communication services to find shared unsecured credentials. Searching for common patterns like "<code>password is </code>", “<code>password=</code>” and take actions to reduce exposure when found. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Ensure that developers and system administrators are aware of the risk associated with sharing unsecured passwords across communication services.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1047 Audit

- Technique-specific note: Preemptively search through communication services to find shared unsecured credentials. Searching for common patterns like "<code>password is </code>", “<code>password=</code>” and take actions to reduce exposure when found.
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
- Technique URL: <https://attack.mitre.org/techniques/T1552/008>

