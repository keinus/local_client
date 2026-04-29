---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1525"
stix_id: "attack-pattern--4fd8a28b-4b3a-4cd6-a8cf-85ba5f824a7f"
type: "technique"
name: "Implant Internal Image"
url: "https://attack.mitre.org/techniques/T1525"
parent_attack_id: ""
parent_name: ""
mitigation_count: 3
subtechnique_count: 0
platforms:
  - "IaaS"
  - "Containers"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
mitigations:
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1045"
    name: "Code Signing"
  - id: "M1047"
    name: "Audit"
---

# Implant Internal Image

## ATT&CK Identity

- ATT&CK ID: `T1525`
- STIX ID: `attack-pattern--4fd8a28b-4b3a-4cd6-a8cf-85ba5f824a7f`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1525>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |

## Technique Description

Adversaries may implant cloud or container images with malicious code to establish persistence after gaining access to an environment. Amazon Web Services (AWS) Amazon Machine Images (AMIs), Google Cloud Platform (GCP) Images, and Azure Images as well as popular container runtimes such as Docker can be implanted or backdoored. Unlike Upload Malware, this technique focuses on adversaries implanting an image in a registry within a victim’s environment. Depending on how the infrastructure is provisioned, this could provide persistent access if the infrastructure provisioning tool is instructed to always use the latest image.

A tool has been developed to facilitate planting backdoors in cloud container images. If an adversary has access to a compromised AWS instance, and permissions to list the available container images, they may implant a backdoor such as a Web Shell.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | IaaS, Containers |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1026 | Privileged Account Management | Limit permissions associated with creating and modifying platform images or containers based on the principle of least privilege. |
| M1045 | Code Signing | Several cloud service providers support content trust models that require container images be signed by trusted sources. |
| M1047 | Audit | Periodically check the integrity of images and containers used in cloud deployments to ensure they have not been modified to include malicious software. |

## Mitigation Details

### M1026 Privileged Account Management

- Technique-specific note: Limit permissions associated with creating and modifying platform images or containers based on the principle of least privilege.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1045 Code Signing

- Technique-specific note: Several cloud service providers support content trust models that require container images be signed by trusted sources.
- General mitigation description: Code Signing is a security process that ensures the authenticity and integrity of software by digitally signing executables, scripts, and other code artifacts. It prevents untrusted or malicious code from executing by verifying the digital signatures against trusted sources. Code signing protects against tampering, impersonation, and distribution of unauthorized or malicious software, forming a critical defense against supply chain and software exploitation attacks.
- URL: <https://attack.mitre.org/mitigations/M1045>

### M1047 Audit

- Technique-specific note: Periodically check the integrity of images and containers used in cloud deployments to ensure they have not been modified to include malicious software.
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
- Technique URL: <https://attack.mitre.org/techniques/T1525>

