---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1567.004"
stix_id: "attack-pattern--43f2776f-b4bd-4118-94b8-fee47e69676d"
type: "sub-technique"
name: "Exfiltration Over Webhook"
url: "https://attack.mitre.org/techniques/T1567/004"
parent_attack_id: "T1567"
parent_name: "Exfiltration Over Web Service"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Windows"
  - "macOS"
  - "Linux"
  - "SaaS"
  - "Office Suite"
  - "ESXi"
tactics:
  - id: "TA0010"
    name: "Exfiltration"
    shortname: "exfiltration"
mitigations:
  - id: "M1057"
    name: "Data Loss Prevention"
---

# Exfiltration Over Webhook

## ATT&CK Identity

- ATT&CK ID: `T1567.004`
- STIX ID: `attack-pattern--43f2776f-b4bd-4118-94b8-fee47e69676d`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1567/004>
- Parent technique: [[Exfiltration Over Web Service.md|T1567 Exfiltration Over Web Service]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0010 | Exfiltration | `exfiltration` |

## Technique Description

Adversaries may exfiltrate data to a webhook endpoint rather than over their primary command and control channel. Webhooks are simple mechanisms for allowing a server to push data over HTTP/S to a client without the need for the client to continuously poll the server. Many public and commercial services, such as Discord, Slack, and `webhook.site`, support the creation of webhook endpoints that can be used by other services, such as Github, Jira, or Trello. When changes happen in the linked services (such as pushing a repository update or modifying a ticket), these services will automatically post the data to the webhook endpoint for use by the consuming application.

Adversaries may link an adversary-owned environment to a victim-owned SaaS service to achieve repeated Automated Exfiltration of emails, chat messages, and other data. Alternatively, instead of linking the webhook endpoint to a service, an adversary can manually post staged data directly to the URL in order to exfiltrate it.

Access to webhook endpoints is often over HTTPS, which gives the adversary an additional level of protection. Exfiltration leveraging webhooks can also blend in with normal network traffic if the webhook endpoint points to a commonly used SaaS application or collaboration service.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, macOS, Linux, SaaS, Office Suite, ESXi |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1057 | Data Loss Prevention | Data loss prevention can be detect and block sensitive data being uploaded to web services via web browsers. |

## Mitigation Details

### M1057 Data Loss Prevention

- Technique-specific note: Data loss prevention can be detect and block sensitive data being uploaded to web services via web browsers.
- General mitigation description: Data Loss Prevention (DLP) involves implementing strategies and technologies to identify, categorize, monitor, and control the movement of sensitive data within an organization. This includes protecting data formats indicative of Personally Identifiable Information (PII), intellectual property, or financial data from unauthorized access, transmission, or exfiltration. DLP solutions integrate with network, endpoint, and cloud platforms to enforce security policies and prevent accidental or malicious data leaks.
- URL: <https://attack.mitre.org/mitigations/M1057>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1567/004>

