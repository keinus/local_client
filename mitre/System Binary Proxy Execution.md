---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1218"
stix_id: "attack-pattern--457c7820-d331-465a-915e-42f85500ccc4"
type: "technique"
name: "System Binary Proxy Execution"
url: "https://attack.mitre.org/techniques/T1218"
parent_attack_id: ""
parent_name: ""
mitigation_count: 6
subtechnique_count: 14
platforms:
  - "Windows"
  - "Linux"
  - "macOS"
tactics:
  - id: "TA0005"
    name: "Defense Evasion"
    shortname: "defense-evasion"
mitigations:
  - id: "M1021"
    name: "Restrict Web-Based Content"
  - id: "M1026"
    name: "Privileged Account Management"
  - id: "M1037"
    name: "Filter Network Traffic"
  - id: "M1038"
    name: "Execution Prevention"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
  - id: "M1050"
    name: "Exploit Protection"
---

# System Binary Proxy Execution

## ATT&CK Identity

- ATT&CK ID: `T1218`
- STIX ID: `attack-pattern--457c7820-d331-465a-915e-42f85500ccc4`
- Type: `technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1218>
- Parent technique: none

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0005 | Defense Evasion | `defense-evasion` |

## Technique Description

Adversaries may bypass process and/or signature-based defenses by proxying execution of malicious content with signed, or otherwise trusted, binaries. Binaries used in this technique are often Microsoft-signed files, indicating that they have been either downloaded from Microsoft or are already native in the operating system. Binaries signed with trusted digital certificates can typically execute on Windows systems protected by digital signature validation. Several Microsoft signed binaries that are default on Windows installations can be used to proxy execution of other files or commands.

Similarly, on Linux systems adversaries may abuse trusted binaries such as <code>split</code> to proxy execution of malicious commands.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | Windows, Linux, macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1021 | Restrict Web-Based Content | Restrict use of certain websites, block downloads/attachments, block Javascript, restrict browser extensions, etc. |
| M1026 | Privileged Account Management | Restrict execution of particularly vulnerable binaries to privileged accounts or groups that need to use it to lessen the opportunities for malicious usage. |
| M1037 | Filter Network Traffic | Use network appliances to filter ingress or egress traffic and perform protocol-based filtering. Configure software on endpoints to filter network traffic. |
| M1038 | Execution Prevention | Consider using application control to prevent execution of binaries that are susceptible to abuse and not required for a given system or network. |
| M1042 | Disable or Remove Feature or Program | Many native binaries may not be necessary within a given environment. |
| M1050 | Exploit Protection | Microsoft's Enhanced Mitigation Experience Toolkit (EMET) Attack Surface Reduction (ASR) feature can be used to block methods of using using trusted binaries to bypass application control. |

## Mitigation Details

### M1021 Restrict Web-Based Content

- Technique-specific note: Restrict use of certain websites, block downloads/attachments, block Javascript, restrict browser extensions, etc.
- General mitigation description: Restricting web-based content involves enforcing policies and technologies that limit access to potentially malicious websites, unsafe downloads, and unauthorized browser behaviors. This can include URL filtering, download restrictions, script blocking, and extension control to protect against exploitation, phishing, and malware delivery.
- URL: <https://attack.mitre.org/mitigations/M1021>

### M1026 Privileged Account Management

- Technique-specific note: Restrict execution of particularly vulnerable binaries to privileged accounts or groups that need to use it to lessen the opportunities for malicious usage.
- General mitigation description: Privileged Account Management focuses on implementing policies, controls, and tools to securely manage privileged accounts (e.g., SYSTEM, root, or administrative accounts). This includes restricting access, limiting the scope of permissions, monitoring privileged account usage, and ensuring accountability through logging and auditing.
- URL: <https://attack.mitre.org/mitigations/M1026>

### M1037 Filter Network Traffic

- Technique-specific note: Use network appliances to filter ingress or egress traffic and perform protocol-based filtering. Configure software on endpoints to filter network traffic.
- General mitigation description: Employ network appliances and endpoint software to filter ingress, egress, and lateral network traffic. This includes protocol-based filtering, enforcing firewall rules, and blocking or restricting traffic based on predefined conditions to limit adversary movement and data exfiltration.
- URL: <https://attack.mitre.org/mitigations/M1037>

### M1038 Execution Prevention

- Technique-specific note: Consider using application control to prevent execution of binaries that are susceptible to abuse and not required for a given system or network.
- General mitigation description: Prevent the execution of unauthorized or malicious code on systems by implementing application control, script blocking, and other execution prevention mechanisms. This ensures that only trusted and authorized code is executed, reducing the risk of malware and unauthorized actions.
- URL: <https://attack.mitre.org/mitigations/M1038>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: Many native binaries may not be necessary within a given environment.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

### M1050 Exploit Protection

- Technique-specific note: Microsoft's Enhanced Mitigation Experience Toolkit (EMET) Attack Surface Reduction (ASR) feature can be used to block methods of using using trusted binaries to bypass application control.
- General mitigation description: Deploy capabilities that detect, block, and mitigate conditions indicative of software exploits. These capabilities aim to prevent exploitation by addressing vulnerabilities, monitoring anomalous behaviors, and applying exploit-mitigation techniques to harden systems and software.
- URL: <https://attack.mitre.org/mitigations/M1050>

## Related Sub-techniques

| Sub-technique ID | Sub-technique |
| --- | --- |
| T1218.001 | [[Compiled HTML File.md\|T1218.001 Compiled HTML File]] |
| T1218.002 | [[Control Panel.md\|T1218.002 Control Panel]] |
| T1218.003 | [[CMSTP.md\|T1218.003 CMSTP]] |
| T1218.004 | [[InstallUtil.md\|T1218.004 InstallUtil]] |
| T1218.005 | [[Mshta.md\|T1218.005 Mshta]] |
| T1218.007 | [[Msiexec.md\|T1218.007 Msiexec]] |
| T1218.008 | [[Odbcconf.md\|T1218.008 Odbcconf]] |
| T1218.009 | [[Regsvcs - Regasm.md\|T1218.009 Regsvcs/Regasm]] |
| T1218.010 | [[Regsvr32.md\|T1218.010 Regsvr32]] |
| T1218.011 | [[Rundll32.md\|T1218.011 Rundll32]] |
| T1218.012 | [[Verclsid.md\|T1218.012 Verclsid]] |
| T1218.013 | [[Mavinject.md\|T1218.013 Mavinject]] |
| T1218.014 | [[MMC.md\|T1218.014 MMC]] |
| T1218.015 | [[Electron Applications.md\|T1218.015 Electron Applications]] |

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1218>

