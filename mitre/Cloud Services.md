---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1021.007"
stix_id: "attack-pattern--8861073d-d1b8-4941-82ce-dce621d398f0"
type: "sub-technique"
name: "Cloud Services"
url: "https://attack.mitre.org/techniques/T1021/007"
parent_attack_id: "T1021"
parent_name: "Remote Services"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "IaaS"
  - "Identity Provider"
  - "Office Suite"
  - "SaaS"
tactics:
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1032"
    name: "Multi-factor Authentication"
---

# Cloud Services

## ATT&CK Identity

- ATT&CK ID: `T1021.007`
- STIX ID: `attack-pattern--8861073d-d1b8-4941-82ce-dce621d398f0`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1021/007>
- Parent technique: [[Remote Services.md|T1021 Remote Services]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries may log into accessible cloud services within a compromised environment using Valid Accounts that are synchronized with or federated to on-premises user identities. The adversary may then perform management actions or access cloud-hosted resources as the logged-on user.

Many enterprises federate centrally managed user identities to cloud services, allowing users to login with their domain credentials in order to access the cloud control plane. Similarly, adversaries may connect to available cloud services through the web console or through the cloud command line interface (CLI) (e.g., Cloud API), using commands such as <code>Connect-AZAccount</code> for Azure PowerShell, <code>Connect-MgGraph</code> for Microsoft Graph PowerShell, and <code>gcloud auth login</code> for the Google Cloud CLI.

In some cases, adversaries may be able to authenticate to these services via Application Access Token instead of a username and password.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS, Identity Provider, Office Suite, SaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Limit the number of high-privileged domain and cloud accounts, and ensure that these are not used for day-to-day operations. Ensure that on-premises accounts do not have privileged cloud permissions and that isolated, cloud-only accounts are used for managing cloud environments. |
| M1032 | Multi-factor Authentication | Use multi-factor authentication on cloud services whenever possible. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Limit the number of high-privileged domain and cloud accounts, and ensure that these are not used for day-to-day operations. Ensure that on-premises accounts do not have privileged cloud permissions and that isolated, cloud-only accounts are used for managing cloud environments.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1032 Multi-factor Authentication

- Technique-specific note: Use multi-factor authentication on cloud services whenever possible.
- General mitigation description: Multi-Factor Authentication (MFA) enhances security by requiring users to provide at least two forms of verification to prove their identity before granting access. These factors typically include:
- URL: <https://attack.mitre.org/mitigations/M1032>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1021/007>

