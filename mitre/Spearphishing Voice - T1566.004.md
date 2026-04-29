---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1566.004"
stix_id: "attack-pattern--bb5e59c4-abe7-40c7-8196-e373cb1e5974"
type: "sub-technique"
name: "Spearphishing Voice"
url: "https://attack.mitre.org/techniques/T1566/004"
parent_attack_id: "T1566"
parent_name: "Phishing"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
  - "Identity Provider"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1017"
    name: "User Training"
---

# Spearphishing Voice

## ATT&CK Identity

- ATT&CK ID: `T1566.004`
- STIX ID: `attack-pattern--bb5e59c4-abe7-40c7-8196-e373cb1e5974`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1566/004>
- Parent technique: [[Phishing.md|T1566 Phishing]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may use voice communications to ultimately gain access to victim systems. Spearphishing voice is a specific variant of spearphishing. It is different from other forms of spearphishing in that it employs the use of manipulating a user into providing access to systems through a phone call or other forms of voice communications. Spearphishing frequently involves social engineering techniques, such as posing as a trusted source (ex: Impersonation) and/or creating a sense of urgency or alarm for the recipient.

All forms of phishing are electronically delivered social engineering. In this scenario, adversaries are not directly sending malware to a victim vice relying on User Execution for delivery and execution. For example, victims may receive phishing messages that instruct them to call a phone number where they are directed to visit a malicious URL, download malware, or install adversary-accessible remote management tools (Remote Access Tools) onto their computer.

Adversaries may also combine voice phishing with Multi-Factor Authentication Request Generation in order to trick users into divulging MFA credentials or accepting authentication prompts.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows, Identity Provider |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Users can be trained to identify and report social engineering techniques and spearphishing attempts, while also being suspicious of and verifying the identify of callers. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Users can be trained to identify and report social engineering techniques and spearphishing attempts, while also being suspicious of and verifying the identify of callers.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1566/004>

