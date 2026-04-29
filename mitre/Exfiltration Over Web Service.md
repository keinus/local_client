---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1567"
stix_id: "attack-pattern--40597f16-0963-4249-bf4c-ac93b7fb9807"
type: "technique"
name: "Exfiltration Over Web Service"
url: "https://attack.mitre.org/techniques/T1567"
parent_attack_id: ""
parent_name: ""
mitigation_count: 2
subtechnique_count: 4
platforms:
  - "ESXi"
  - "Linux"
  - "macOS"
  - "Office Suite"
  - "SaaS"
  - "Windows"
tactics:
  - id: "TA0010"
    name: "Exfiltration"
    shortname: "exfiltration"
mitigations:
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1057"
    name: "Data Loss Prevention"
---

# Exfiltration Over Web Service

## ATT&CK Identity

- ATT&CK ID: `T1567`
- STIX ID: `attack-pattern--40597f16-0963-4249-bf4c-ac93b7fb9807`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1567>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0010 | Exfiltration | `exfiltration` |

## Technique Description

Adversaries may use an existing, legitimate external Web service to exfiltrate data rather than their primary command and control channel. Popular Web services acting as an exfiltration mechanism may give a significant amount of cover due to the likelihood that hosts within a network are already communicating with them prior to compromise. Firewall rules may also already exist to permit traffic to these services.

Web service providers also commonly use SSL/TLS encryption, giving adversaries an added level of protection.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | ESXi, Linux, macOS, Office Suite, SaaS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1021 | Restrict Web-Based Content | Web proxies can be used to enforce an external network communication policy that prevents use of unauthorized external services. |
| M1057 | Data Loss Prevention | Data loss prevention can be detect and block sensitive data being uploaded to web services via web browsers. |

## Mitigation Details

### M1021 Restrict Web-Based Content

- Technique-specific note: Web proxies can be used to enforce an external network communication policy that prevents use of unauthorized external services.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1057 Data Loss Prevention

- Technique-specific note: Data loss prevention can be detect and block sensitive data being uploaded to web services via web browsers.
- General mitigation description: Data Loss Prevention (DLP) involves implementing strategies and technologies to identify, categorize, monitor, and control the movement of sensitive data within an organization. This includes protecting data formats indicative of Personally Identifiable Information (PII), intellectual property, or financial data from unauthorized access, transmission, or exfiltration. DLP solutions integrate with network, endpoint, and cloud platforms to enforce security policies and prevent accidental or malicious data leaks.
- URL: <https://attack.mitre.org/mitigations/M1057>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1567.001 | [[Exfiltration to Code Repository.md\|T1567.001 Exfiltration to Code Repository]] |
| T1567.002 | [[Exfiltration to Cloud Storage.md\|T1567.002 Exfiltration to Cloud Storage]] |
| T1567.003 | [[Exfiltration to Text Storage Sites.md\|T1567.003 Exfiltration to Text Storage Sites]] |
| T1567.004 | [[Exfiltration Over Webhook.md\|T1567.004 Exfiltration Over Webhook]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1567>

