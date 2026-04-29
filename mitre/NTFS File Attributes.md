---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1564.004"
stix_id: "attack-pattern--f2857333-11d4-45bf-b064-2c28d8525be5"
type: "sub-technique"
name: "NTFS File Attributes"
url: "https://attack.mitre.org/techniques/T1564/004"
parent_attack_id: "T1564"
parent_name: "Hide Artifacts"
mitigation_count: 1
subtechnique_count: 0
platforms:
  - "Windows"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1022"
    name: "Restrict File and Directory Permissions"
---

# NTFS File Attributes

## ATT&CK Identity

- ATT&CK ID: `T1564.004`
- STIX ID: `attack-pattern--f2857333-11d4-45bf-b064-2c28d8525be5`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1564/004>
- Parent technique: [[Hide Artifacts.md|T1564 Hide Artifacts]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may use NTFS file attributes to hide their malicious data in order to evade detection. Every New Technology File System (NTFS) formatted partition contains a Master File Table (MFT) that maintains a record for every file/directory on the partition.  Within MFT entries are file attributes,  such as Extended Attributes (EA) and Data [known as Alternate Data Streams (ADSs) when more than one Data attribute is present], that can be used to store arbitrary data (and even complete files).

Adversaries may store malicious data or binaries in file attribute metadata instead of directly in files. This may be done to evade some defenses, such as static indicator scanning tools and anti-virus.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1022 | Restrict File and Directory Permissions | Consider adjusting read and write permissions for NTFS EA, though this should be tested to ensure routine OS operations are not impeded. |

## Mitigation Details

### M1022 Restrict File and Directory Permissions

- Technique-specific note: Consider adjusting read and write permissions for NTFS EA, though this should be tested to ensure routine OS operations are not impeded.
- General mitigation description: Restricting file and directory permissions involves setting access controls at the file system level to limit which users, groups, or processes can read, write, or execute files. By configuring permissions appropriately, organizations can reduce the attack surface for adversaries seeking to access sensitive data, plant malicious code, or tamper with system files.
- URL: <https://attack.mitre.org/mitigations/M1022>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1564/004>

