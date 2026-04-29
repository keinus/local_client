---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1485.001"
stix_id: "attack-pattern--1001e0d6-ee09-4dfc-aa90-e9320ffc8fe4"
type: "sub-technique"
name: "Lifecycle-Triggered Deletion"
url: "https://attack.mitre.org/techniques/T1485/001"
parent_attack_id: "T1485"
parent_name: "Data Destruction"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "IaaS"
tactics:
  - id: "TA0040"
    name: "Impact"
    shortname: "impact"
mitigations:
  - id: "M1018"
    name: "User Account Management"
  - id: "M1053"
    name: "Data Backup"
---

# Lifecycle-Triggered Deletion

## ATT&CK Identity

- ATT&CK ID: `T1485.001`
- STIX ID: `attack-pattern--1001e0d6-ee09-4dfc-aa90-e9320ffc8fe4`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1485/001>
- Parent technique: [[Data Destruction.md|T1485 Data Destruction]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0040 | Impact | `impact` |

## Technique Description

Adversaries may modify the lifecycle policies of a cloud storage bucket to destroy all objects stored within.

Cloud storage buckets often allow users to set lifecycle policies to automate the migration, archival, or deletion of objects after a set period of time. If a threat actor has sufficient permissions to modify these policies, they may be able to delete all objects at once.

For example, in AWS environments, an adversary with the `PutLifecycleConfiguration` permission may use the `PutBucketLifecycle` API call to apply a lifecycle policy to an S3 bucket that deletes all objects in the bucket after one day. In addition to destroying data for purposes of extortion and Financial Theft, adversaries may also perform this action on buckets storing cloud logs for Indicator Removal.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1018 | User Account Management | In cloud environments, limit permissions to modify cloud bucket lifecycle policies (e.g., `PutLifecycleConfiguration` in AWS) to only those accounts that require it. In AWS environments, consider using Service Control policies to limit the use of the `PutBucketLifecycle` API call. |
| M1053 | Data Backup | Consider implementing IT disaster recovery plans that contain procedures for taking regular data backups that can be used to restore organizational data. Ensure backups are stored off system and protected from common methods adversaries may use to gain access and destroy the backups to prevent recovery. |

## Mitigation Details

### M1018 User Account Management

- Technique-specific note: In cloud environments, limit permissions to modify cloud bucket lifecycle policies (e.g., `PutLifecycleConfiguration` in AWS) to only those accounts that require it. In AWS environments, consider using Service Control policies to limit the use of the `PutBucketLifecycle` API call.
- General mitigation description: User Account Management involves implementing and enforcing policies for the lifecycle of user accounts, including creation, modification, and deactivation. Proper account management reduces the attack surface by limiting unauthorized access, managing account privileges, and ensuring accounts are used according to organizational policies.
- URL: <https://attack.mitre.org/mitigations/M1018>

### M1053 Data Backup

- Technique-specific note: Consider implementing IT disaster recovery plans that contain procedures for taking regular data backups that can be used to restore organizational data. Ensure backups are stored off system and protected from common methods adversaries may use to gain access and destroy the backups to prevent recovery.
- General mitigation description: Data Backup involves taking and securely storing backups of data from end-user systems and critical servers. It ensures that data remains available in the event of system compromise, ransomware attacks, or other disruptions. Backup processes should include hardening backup systems, implementing secure storage solutions, and keeping backups isolated from the corporate network to prevent compromise during active incidents.
- URL: <https://attack.mitre.org/mitigations/M1053>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1485/001>

