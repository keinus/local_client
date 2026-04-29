---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1555.002"
stix_id: "attack-pattern--1a80d097-54df-41d8-9d33-34e755ec5e72"
type: "sub-technique"
name: "Securityd Memory"
url: "https://attack.mitre.org/techniques/T1555/002"
parent_attack_id: "T1555"
parent_name: "Credentials from Password Stores"
mitigation_count: 0
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
tactics:
  - id: "TA0006"
    name: "Credential Access"
    shortname: "credential-access"
mitigations:
  []
---

# Securityd Memory

## ATT&CK Identity

- ATT&CK ID: `T1555.002`
- STIX ID: `attack-pattern--1a80d097-54df-41d8-9d33-34e755ec5e72`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1555/002>
- Parent technique: [[Credentials from Password Stores.md|T1555 Credentials from Password Stores]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0006 | Credential Access | `credential-access` |

## Technique Description

An adversary with root access may gather credentials by reading `securityd`’s memory. `securityd` is a service/daemon responsible for implementing security protocols such as encryption and authorization. A privileged adversary may be able to scan through `securityd`'s memory to find the correct sequence of keys to decrypt the user’s logon keychain. This may provide the adversary with various plaintext passwords, such as those for users, WiFi, mail, browsers, certificates, secure notes, etc.

In OS X prior to El Capitan, users with root access can read plaintext keychain passwords of logged-in users because Apple’s keychain implementation allows these credentials to be cached so that users are not repeatedly prompted for passwords. Apple’s `securityd` utility takes the user’s logon password, encrypts it with PBKDF2, and stores this master key in memory. Apple also uses a set of keys and algorithms to encrypt the user’s password, but once the master key is found, an adversary need only iterate over the other values to unlock the final password.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS |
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
- Technique URL: <https://attack.mitre.org/techniques/T1555/002>

