---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1550.004"
stix_id: "attack-pattern--c3c8c916-2f3c-4e71-94b2-240bdfc996f0"
type: "sub-technique"
name: "Web Session Cookie"
url: "https://attack.mitre.org/techniques/T1550/004"
parent_attack_id: "T1550"
parent_name: "Use Alternate Authentication Material"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "SaaS"
  - "IaaS"
  - "Office Suite"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
  - id: "TA0008"
    name: "Lateral Movement"
    shortname: "lateral-movement"
mitigations:
  - id: "M1054"
    name: "Software Configuration"
---

# Web Session Cookie

## ATT&CK Identity

- ATT&CK ID: `T1550.004`
- STIX ID: `attack-pattern--c3c8c916-2f3c-4e71-94b2-240bdfc996f0`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1550/004>
- Parent technique: [[Use Alternate Authentication Material.md|T1550 Use Alternate Authentication Material]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |
| TA0008 | Lateral Movement | `lateral-movement` |

## Technique Description

Adversaries can use stolen session cookies to authenticate to web applications and services. This technique bypasses some multi-factor authentication protocols since the session is already authenticated.

Authentication cookies are commonly used in web applications, including cloud-based services, after a user has authenticated to the service so credentials are not passed and re-authentication does not need to occur as frequently. Cookies are often valid for an extended period of time, even if the web application is not actively used. After the cookie is obtained through Steal Web Session Cookie or Web Cookies, the adversary may then import the cookie into a browser they control and is then able to use the site or application as the user for as long as the session cookie is active. Once logged into the site, an adversary can access sensitive information, read email, or perform actions that the victim account has permissions to perform.

There have been examples of malware targeting session cookies to bypass multi-factor authentication systems.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | SaaS, IaaS, Office Suite |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1054 | Software Configuration | Configure browsers or tasks to regularly delete persistent cookies. |

## Mitigation Details

### M1054 Software Configuration

- Technique-specific note: Configure browsers or tasks to regularly delete persistent cookies.
- General mitigation description: Software configuration refers to making security-focused adjustments to the settings of applications, middleware, databases, or other software to mitigate potential threats. These changes help reduce the attack surface, enforce best practices, and protect sensitive data.
- URL: <https://attack.mitre.org/mitigations/M1054>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1550/004>

