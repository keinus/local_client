---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1195.001"
stix_id: "attack-pattern--191cc6af-1bb2-4344-ab5f-28e496638720"
type: "sub-technique"
name: "Compromise Software Dependencies and Development Tools"
url: "https://attack.mitre.org/techniques/T1195/001"
parent_attack_id: "T1195"
parent_name: "Supply Chain Compromise"
mitigation_count: 4
subtechnique_count: 0
platforms:
  - "Linux"
  - "macOS"
  - "Windows"
tactics:
  - id: "TA0001"
    name: "Initial Access"
    shortname: "initial-access"
mitigations:
  - id: "M1013"
    name: "Application Developer Guidance"
  - id: "M1016"
    name: "Vulnerability Scanning"
  - id: "M1033"
    name: "Limit Software Installation"
  - id: "M1051"
    name: "Update Software"
---

# Compromise Software Dependencies and Development Tools

## ATT&CK Identity

- ATT&CK ID: `T1195.001`
- STIX ID: `attack-pattern--191cc6af-1bb2-4344-ab5f-28e496638720`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1195/001>
- Parent technique: [[Supply Chain Compromise.md|T1195 Supply Chain Compromise]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0001 | Initial Access | `initial-access` |

## Technique Description

Adversaries may manipulate software dependencies and development tools prior to receipt by a final consumer for the purpose of data or system compromise. Applications often depend on external software to function properly. Popular open source projects that are used as dependencies in many applications, such as pip and NPM packages, may be targeted as a means to add malicious code to users of the dependency. This may also include abandoned packages, which in some cases could be re-registered by threat actors after being removed by adversaries. Adversaries may also employ "typosquatting" or name-confusion by choosing names similar to existing popular libraries or packages in order to deceive a user.

Additionally, CI/CD pipeline components, such as GitHub Actions, may be targeted in order to gain access to the building, testing, and deployment cycles of an application. By adding malicious code into a GitHub action, a threat actor may be able to collect runtime credentials (e.g., via Proc Filesystem) or insert further malicious components into the build pipelines for a second-order supply chain compromise. As GitHub Actions are often dependent on other GitHub Actions, threat actors may be able to infect a large number of repositories via the compromise of a single Action.

Targeting may be specific to a desired victim set or may be distributed to a broad set of consumers but only move on to additional tactics on specific victims.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Linux, macOS, Windows |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1013 | Application Developer Guidance | Application developers should be cautious when selecting third-party libraries to integrate into their application. Additionally, where possible, developers should lock software dependencies to specific versions rather than pulling the latest version on build. GitHub Actions may be pinned to a specific commit hash rather than a tag or branch. |
| M1016 | Vulnerability Scanning | Continuous monitoring of vulnerability sources and the use of automatic and manual code review tools should also be implemented as well. |
| M1033 | Limit Software Installation | Where possible, consider requiring developers to pull from internal repositories containing verified and approved packages rather than from external ones. |
| M1051 | Update Software | A patch management process should be implemented to check unused dependencies, unmaintained and/or previously vulnerable dependencies, unnecessary features, components, files, and documentation. |

## Mitigation Details

### M1013 Application Developer Guidance

- Technique-specific note: Application developers should be cautious when selecting third-party libraries to integrate into their application. Additionally, where possible, developers should lock software dependencies to specific versions rather than pulling the latest version on build. GitHub Actions may be pinned to a specific commit hash rather than a tag or branch.
- General mitigation description: Application Developer Guidance focuses on providing developers with the knowledge, tools, and best practices needed to write secure code, reduce vulnerabilities, and implement secure design principles. By integrating security throughout the software development lifecycle (SDLC), this mitigation aims to prevent the introduction of exploitable weaknesses in applications, systems, and APIs.
- URL: <https://attack.mitre.org/mitigations/M1013>

### M1016 Vulnerability Scanning

- Technique-specific note: Continuous monitoring of vulnerability sources and the use of automatic and manual code review tools should also be implemented as well.
- General mitigation description: Vulnerability scanning involves the automated or manual assessment of systems, applications, and networks to identify misconfigurations, unpatched software, or other security weaknesses. The process helps prioritize remediation efforts by classifying vulnerabilities based on risk and impact, reducing the likelihood of exploitation by adversaries.
- URL: <https://attack.mitre.org/mitigations/M1016>

### M1033 Limit Software Installation

- Technique-specific note: Where possible, consider requiring developers to pull from internal repositories containing verified and approved packages rather than from external ones.
- General mitigation description: Prevent users or groups from installing unauthorized or unapproved software to reduce the risk of introducing malicious or vulnerable applications. This can be achieved through allowlists, software restriction policies, endpoint management tools, and least privilege access principles.
- URL: <https://attack.mitre.org/mitigations/M1033>

### M1051 Update Software

- Technique-specific note: A patch management process should be implemented to check unused dependencies, unmaintained and/or previously vulnerable dependencies, unnecessary features, components, files, and documentation.
- General mitigation description: Software updates ensure systems are protected against known vulnerabilities by applying patches and upgrades provided by vendors. Regular updates reduce the attack surface and prevent adversaries from exploiting known security gaps. This includes patching operating systems, applications, drivers, and firmware.
- URL: <https://attack.mitre.org/mitigations/M1051>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1195/001>

