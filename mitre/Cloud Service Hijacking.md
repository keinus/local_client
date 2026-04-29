---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1496.004"
stix_id: "attack-pattern--924d273c-be0d-4d8d-af58-2dddb15ef1e2"
type: "sub-technique"
name: "Cloud Service Hijacking"
url: "https://attack.mitre.org/techniques/T1496/004"
parent_attack_id: "T1496"
parent_name: "Resource Hijacking"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "SaaS"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  []
---

# Cloud Service Hijacking

## ATT&CK Identity

- ATT&CK ID: `T1496.004`
- STIX ID: `attack-pattern--924d273c-be0d-4d8d-af58-2dddb15ef1e2`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1496/004>
- Parent technique: [[Resource Hijacking.md|T1496 Resource Hijacking]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may leverage compromised software-as-a-service (SaaS) applications to complete resource-intensive tasks, which may impact hosted service availability.

For example, adversaries may leverage email and messaging services, such as AWS Simple Email Service (SES), AWS Simple Notification Service (SNS), SendGrid, and Twilio, in order to send large quantities of spam / Phishing emails and SMS messages. Alternatively, they may engage in LLMJacking by leveraging reverse proxies to hijack the power of cloud-hosted AI models.

In some cases, adversaries may leverage services that the victim is already using. In others, particularly when the service is part of a larger cloud platform, they may first enable the service. Leveraging SaaS applications may cause the victim to incur significant financial costs, use up service quotas, and otherwise impact availability.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | SaaS |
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
- Technique URL: <https://attack.mitre.org/techniques/T1496/004>

