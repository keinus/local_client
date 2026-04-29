---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
attack_id: "T1547.007"
stix_id: "attack-pattern--e5cc9e7a-e61a-46a1-b869-55fb6eab058e"
type: "sub-technique"
name: "Re-opened Applications"
url: "https://attack.mitre.org/techniques/T1547/007"
parent_attack_id: "T1547"
parent_name: "Boot or Logon Autostart Execution"
mitigation_count: 2
subtechnique_count: 0
platforms:
  - "macOS"
tactics:
  - id: "TA0003"
    name: "Persistence"
    shortname: "persistence"
  - id: "TA0004"
    name: "Privilege Escalation"
    shortname: "privilege-escalation"
mitigations:
  - id: "M1017"
    name: "User Training"
  - id: "M1042"
    name: "Disable or Remove Feature or Program"
---

# Re-opened Applications

## ATT&CK Identity

- ATT&CK ID: `T1547.007`
- STIX ID: `attack-pattern--e5cc9e7a-e61a-46a1-b869-55fb6eab058e`
- Type: `sub-technique`
- Domain: `enterprise-attack`
- Collection version: `18.1`
- ATT&CK spec version: `3.3.0`
- URL: <https://attack.mitre.org/techniques/T1547/007>
- Parent technique: [[Boot or Logon Autostart Execution.md|T1547 Boot or Logon Autostart Execution]]

## Tactics

| Tactic ID | Tactic | Shortname |
| --- | --- | --- |
| TA0003 | Persistence | `persistence` |
| TA0004 | Privilege Escalation | `privilege-escalation` |

## Technique Description

Adversaries may modify plist files to automatically run an application when a user logs in. When a user logs out or restarts via the macOS Graphical User Interface (GUI), a prompt is provided to the user with a checkbox to "Reopen windows when logging back in". When selected, all applications currently open are added to a property list file named <code>com.apple.loginwindow.[UUID].plist</code> within the <code>~/Library/Preferences/ByHost</code> directory. Applications listed in this file are automatically reopened upon the user’s next logon.

Adversaries can establish Persistence by adding a malicious application path to the <code>com.apple.loginwindow.[UUID].plist</code> file to execute payloads when a user logs in.

## Platforms And Requirements

| Field | Values |
| --- | --- |
| Platforms | macOS |
| Permissions required | None listed |
| Data sources | None listed |

## Mitigations

| Mitigation ID | Mitigation | Technique-specific note |
| --- | --- | --- |
| M1017 | User Training | Holding the Shift key while logging in prevents apps from opening automatically. |
| M1042 | Disable or Remove Feature or Program | This feature can be disabled entirely with the following terminal command: <code>defaults write -g ApplePersistence -bool no</code>. |

## Mitigation Details

### M1017 User Training

- Technique-specific note: Holding the Shift key while logging in prevents apps from opening automatically.
- General mitigation description: User Training involves educating employees and contractors on recognizing, reporting, and preventing cyber threats that rely on human interaction, such as phishing, social engineering, and other manipulative techniques. Comprehensive training programs create a human firewall by empowering users to be an active component of the organization's cybersecurity defenses.
- URL: <https://attack.mitre.org/mitigations/M1017>

### M1042 Disable or Remove Feature or Program

- Technique-specific note: This feature can be disabled entirely with the following terminal command: <code>defaults write -g ApplePersistence -bool no</code>.
- General mitigation description: Disable or remove unnecessary and potentially vulnerable software, features, or services to reduce the attack surface and prevent abuse by adversaries. This involves identifying software or features that are no longer needed or that could be exploited and ensuring they are either removed or properly disabled.
- URL: <https://attack.mitre.org/mitigations/M1042>

## Related Sub-techniques

_No child sub-techniques are mapped to this technique._

## Source

- Source dataset: MITRE ATT&CK Enterprise STIX 2.1
- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Raw STIX repository: <https://github.com/mitre-attack/attack-stix-data>
- Technique URL: <https://attack.mitre.org/techniques/T1547/007>

