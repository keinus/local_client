---
source: "MITRE ATT&CK Enterprise STIX 2.1"
collection_version: "18.1"
attack_spec_version: "3.3.0"
domain: "enterprise-attack"
generated_at: "2026-04-28T11:17:44.598Z"
technique_count: 691
top_level_technique_count: 216
subtechnique_count: 475
---

# MITRE ATT&CK Enterprise Technique Index

## Dataset

- Collection version: `18.1`
- Collection modified: `2025-11-13T14:00:00.188Z`
- Generated at: `2026-04-28T11:17:44.598Z`
- Source: <https://github.com/mitre-attack/attack-stix-data>

## Counts

- Technique and sub-technique files: 691
- Top-level techniques: 216
- Sub-techniques: 475

## Tactic Coverage

| Tactic | Technique files |
| --- | --- |
| Collection | 41 |
| Command and Control | 45 |
| Credential Access | 67 |
| Defense Evasion | 215 |
| Discovery | 49 |
| Execution | 46 |
| Exfiltration | 19 |
| Impact | 33 |
| Initial Access | 22 |
| Lateral Movement | 23 |
| Persistence | 126 |
| Privilege Escalation | 109 |
| Reconnaissance | 45 |
| Resource Development | 47 |

## Technique Files

| ATT&CK ID | Technique | Type | Tactics | Mitigations | File |
| --- | --- | --- | --- | --- | --- |
| T1001 | Data Obfuscation | technique | Command and Control | 1 | [[Data Obfuscation.md]] |
| T1001.001 | Junk Data | sub-technique | Command and Control | 1 | [[Junk Data.md]] |
| T1001.002 | Steganography | sub-technique | Command and Control | 1 | [[Steganography - T1001.002.md]] |
| T1001.003 | Protocol or Service Impersonation | sub-technique | Command and Control | 1 | [[Protocol or Service Impersonation.md]] |
| T1003 | OS Credential Dumping | technique | Credential Access | 9 | [[OS Credential Dumping.md]] |
| T1003.001 | LSASS Memory | sub-technique | Credential Access | 7 | [[LSASS Memory.md]] |
| T1003.002 | Security Account Manager | sub-technique | Credential Access | 4 | [[Security Account Manager.md]] |
| T1003.003 | NTDS | sub-technique | Credential Access | 4 | [[NTDS.md]] |
| T1003.004 | LSA Secrets | sub-technique | Credential Access | 3 | [[LSA Secrets.md]] |
| T1003.005 | Cached Domain Credentials | sub-technique | Credential Access | 5 | [[Cached Domain Credentials.md]] |
| T1003.006 | DCSync | sub-technique | Credential Access | 3 | [[DCSync.md]] |
| T1003.007 | Proc Filesystem | sub-technique | Credential Access | 2 | [[Proc Filesystem.md]] |
| T1003.008 | /etc/passwd and /etc/shadow | sub-technique | Credential Access | 2 | [[- etc - passwd and - etc - shadow.md]] |
| T1005 | Data from Local System | technique | Collection | 1 | [[Data from Local System.md]] |
| T1006 | Direct Volume Access | technique | Defense Evasion | 2 | [[Direct Volume Access.md]] |
| T1007 | System Service Discovery | technique | Discovery | 0 | [[System Service Discovery.md]] |
| T1008 | Fallback Channels | technique | Command and Control | 1 | [[Fallback Channels.md]] |
| T1010 | Application Window Discovery | technique | Discovery | 0 | [[Application Window Discovery.md]] |
| T1011 | Exfiltration Over Other Network Medium | technique | Exfiltration | 2 | [[Exfiltration Over Other Network Medium.md]] |
| T1011.001 | Exfiltration Over Bluetooth | sub-technique | Exfiltration | 2 | [[Exfiltration Over Bluetooth.md]] |
| T1012 | Query Registry | technique | Discovery | 0 | [[Query Registry.md]] |
| T1014 | Rootkit | technique | Defense Evasion | 0 | [[Rootkit.md]] |
| T1016 | System Network Configuration Discovery | technique | Discovery | 0 | [[System Network Configuration Discovery.md]] |
| T1016.001 | Internet Connection Discovery | sub-technique | Discovery | 0 | [[Internet Connection Discovery.md]] |
| T1016.002 | Wi-Fi Discovery | sub-technique | Discovery | 0 | [[Wi-Fi Discovery.md]] |
| T1018 | Remote System Discovery | technique | Discovery | 0 | [[Remote System Discovery.md]] |
| T1020 | Automated Exfiltration | technique | Exfiltration | 0 | [[Automated Exfiltration.md]] |
| T1020.001 | Traffic Duplication | sub-technique | Exfiltration | 3 | [[Traffic Duplication.md]] |
| T1021 | Remote Services | technique | Lateral Movement | 6 | [[Remote Services.md]] |
| T1021.001 | Remote Desktop Protocol | sub-technique | Lateral Movement | 8 | [[Remote Desktop Protocol.md]] |
| T1021.002 | SMB/Windows Admin Shares | sub-technique | Lateral Movement | 4 | [[SMB - Windows Admin Shares.md]] |
| T1021.003 | Distributed Component Object Model | sub-technique | Lateral Movement | 4 | [[Distributed Component Object Model.md]] |
| T1021.004 | SSH | sub-technique | Lateral Movement | 3 | [[SSH.md]] |
| T1021.005 | VNC | sub-technique | Lateral Movement | 4 | [[VNC.md]] |
| T1021.006 | Windows Remote Management | sub-technique | Lateral Movement | 3 | [[Windows Remote Management.md]] |
| T1021.007 | Cloud Services | sub-technique | Lateral Movement | 2 | [[Cloud Services.md]] |
| T1021.008 | Direct Cloud VM Connections | sub-technique | Lateral Movement | 2 | [[Direct Cloud VM Connections.md]] |
| T1025 | Data from Removable Media | technique | Collection | 1 | [[Data from Removable Media.md]] |
| T1027 | Obfuscated Files or Information | technique | Defense Evasion | 4 | [[Obfuscated Files or Information.md]] |
| T1027.001 | Binary Padding | sub-technique | Defense Evasion | 0 | [[Binary Padding.md]] |
| T1027.002 | Software Packing | sub-technique | Defense Evasion | 1 | [[Software Packing.md]] |
| T1027.003 | Steganography | sub-technique | Defense Evasion | 0 | [[Steganography - T1027.003.md]] |
| T1027.004 | Compile After Delivery | sub-technique | Defense Evasion | 0 | [[Compile After Delivery.md]] |
| T1027.005 | Indicator Removal from Tools | sub-technique | Defense Evasion | 0 | [[Indicator Removal from Tools.md]] |
| T1027.006 | HTML Smuggling | sub-technique | Defense Evasion | 1 | [[HTML Smuggling.md]] |
| T1027.007 | Dynamic API Resolution | sub-technique | Defense Evasion | 0 | [[Dynamic API Resolution.md]] |
| T1027.008 | Stripped Payloads | sub-technique | Defense Evasion | 0 | [[Stripped Payloads.md]] |
| T1027.009 | Embedded Payloads | sub-technique | Defense Evasion | 2 | [[Embedded Payloads.md]] |
| T1027.010 | Command Obfuscation | sub-technique | Defense Evasion | 2 | [[Command Obfuscation.md]] |
| T1027.011 | Fileless Storage | sub-technique | Defense Evasion | 1 | [[Fileless Storage.md]] |
| T1027.012 | LNK Icon Smuggling | sub-technique | Defense Evasion | 2 | [[LNK Icon Smuggling.md]] |
| T1027.013 | Encrypted/Encoded File | sub-technique | Defense Evasion | 2 | [[Encrypted - Encoded File.md]] |
| T1027.014 | Polymorphic Code | sub-technique | Defense Evasion | 2 | [[Polymorphic Code.md]] |
| T1027.015 | Compression | sub-technique | Defense Evasion | 1 | [[Compression.md]] |
| T1027.016 | Junk Code Insertion | sub-technique | Defense Evasion | 1 | [[Junk Code Insertion.md]] |
| T1027.017 | SVG Smuggling | sub-technique | Defense Evasion | 1 | [[SVG Smuggling.md]] |
| T1029 | Scheduled Transfer | technique | Exfiltration | 1 | [[Scheduled Transfer.md]] |
| T1030 | Data Transfer Size Limits | technique | Exfiltration | 1 | [[Data Transfer Size Limits.md]] |
| T1033 | System Owner/User Discovery | technique | Discovery | 0 | [[System Owner - User Discovery.md]] |
| T1036 | Masquerading | technique | Defense Evasion | 8 | [[Masquerading.md]] |
| T1036.001 | Invalid Code Signature | sub-technique | Defense Evasion | 1 | [[Invalid Code Signature.md]] |
| T1036.002 | Right-to-Left Override | sub-technique | Defense Evasion | 0 | [[Right-to-Left Override.md]] |
| T1036.003 | Rename Legitimate Utilities | sub-technique | Defense Evasion | 1 | [[Rename Legitimate Utilities.md]] |
| T1036.004 | Masquerade Task or Service | sub-technique | Defense Evasion | 0 | [[Masquerade Task or Service.md]] |
| T1036.005 | Match Legitimate Resource Name or Location | sub-technique | Defense Evasion | 3 | [[Match Legitimate Resource Name or Location.md]] |
| T1036.006 | Space after Filename | sub-technique | Defense Evasion | 0 | [[Space after Filename.md]] |
| T1036.007 | Double File Extension | sub-technique | Defense Evasion | 2 | [[Double File Extension.md]] |
| T1036.008 | Masquerade File Type | sub-technique | Defense Evasion | 3 | [[Masquerade File Type.md]] |
| T1036.009 | Break Process Trees | sub-technique | Defense Evasion | 0 | [[Break Process Trees.md]] |
| T1036.010 | Masquerade Account Name | sub-technique | Defense Evasion | 2 | [[Masquerade Account Name.md]] |
| T1036.011 | Overwrite Process Arguments | sub-technique | Defense Evasion | 0 | [[Overwrite Process Arguments.md]] |
| T1036.012 | Browser Fingerprint | sub-technique | Defense Evasion | 1 | [[Browser Fingerprint.md]] |
| T1037 | Boot or Logon Initialization Scripts | technique | Persistence, Privilege Escalation | 2 | [[Boot or Logon Initialization Scripts.md]] |
| T1037.001 | Logon Script (Windows) | sub-technique | Persistence, Privilege Escalation | 1 | [[Logon Script (Windows).md]] |
| T1037.002 | Login Hook | sub-technique | Persistence, Privilege Escalation | 1 | [[Login Hook.md]] |
| T1037.003 | Network Logon Script | sub-technique | Persistence, Privilege Escalation | 1 | [[Network Logon Script.md]] |
| T1037.004 | RC Scripts | sub-technique | Persistence, Privilege Escalation | 1 | [[RC Scripts.md]] |
| T1037.005 | Startup Items | sub-technique | Persistence, Privilege Escalation | 1 | [[Startup Items.md]] |
| T1039 | Data from Network Shared Drive | technique | Collection | 0 | [[Data from Network Shared Drive.md]] |
| T1040 | Network Sniffing | technique | Credential Access, Discovery | 4 | [[Network Sniffing.md]] |
| T1041 | Exfiltration Over C2 Channel | technique | Exfiltration | 2 | [[Exfiltration Over C2 Channel.md]] |
| T1046 | Network Service Discovery | technique | Discovery | 3 | [[Network Service Discovery.md]] |
| T1047 | Windows Management Instrumentation | technique | Execution | 4 | [[Windows Management Instrumentation.md]] |
| T1048 | Exfiltration Over Alternative Protocol | technique | Exfiltration | 6 | [[Exfiltration Over Alternative Protocol.md]] |
| T1048.001 | Exfiltration Over Symmetric Encrypted Non-C2 Protocol | sub-technique | Exfiltration | 3 | [[Exfiltration Over Symmetric Encrypted Non-C2 Protocol.md]] |
| T1048.002 | Exfiltration Over Asymmetric Encrypted Non-C2 Protocol | sub-technique | Exfiltration | 4 | [[Exfiltration Over Asymmetric Encrypted Non-C2 Protocol.md]] |
| T1048.003 | Exfiltration Over Unencrypted Non-C2 Protocol | sub-technique | Exfiltration | 4 | [[Exfiltration Over Unencrypted Non-C2 Protocol.md]] |
| T1049 | System Network Connections Discovery | technique | Discovery | 0 | [[System Network Connections Discovery.md]] |
| T1052 | Exfiltration Over Physical Medium | technique | Exfiltration | 3 | [[Exfiltration Over Physical Medium.md]] |
| T1052.001 | Exfiltration over USB | sub-technique | Exfiltration | 3 | [[Exfiltration over USB.md]] |
| T1053 | Scheduled Task/Job | technique | Execution, Persistence, Privilege Escalation | 5 | [[Scheduled Task - Job.md]] |
| T1053.002 | At | sub-technique | Execution, Persistence, Privilege Escalation | 4 | [[At.md]] |
| T1053.003 | Cron | sub-technique | Execution, Persistence, Privilege Escalation | 2 | [[Cron.md]] |
| T1053.005 | Scheduled Task | sub-technique | Execution, Persistence, Privilege Escalation | 4 | [[Scheduled Task.md]] |
| T1053.006 | Systemd Timers | sub-technique | Execution, Persistence, Privilege Escalation | 3 | [[Systemd Timers.md]] |
| T1053.007 | Container Orchestration Job | sub-technique | Execution, Persistence, Privilege Escalation | 2 | [[Container Orchestration Job.md]] |
| T1055 | Process Injection | technique | Privilege Escalation, Defense Evasion | 2 | [[Process Injection.md]] |
| T1055.001 | Dynamic-link Library Injection | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Dynamic-link Library Injection.md]] |
| T1055.002 | Portable Executable Injection | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Portable Executable Injection.md]] |
| T1055.003 | Thread Execution Hijacking | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Thread Execution Hijacking.md]] |
| T1055.004 | Asynchronous Procedure Call | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Asynchronous Procedure Call.md]] |
| T1055.005 | Thread Local Storage | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Thread Local Storage.md]] |
| T1055.008 | Ptrace System Calls | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Ptrace System Calls.md]] |
| T1055.009 | Proc Memory | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Proc Memory.md]] |
| T1055.011 | Extra Window Memory Injection | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Extra Window Memory Injection.md]] |
| T1055.012 | Process Hollowing | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Process Hollowing.md]] |
| T1055.013 | Process Doppelgänging | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Process Doppelgänging.md]] |
| T1055.014 | VDSO Hijacking | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[VDSO Hijacking.md]] |
| T1055.015 | ListPlanting | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[ListPlanting.md]] |
| T1056 | Input Capture | technique | Credential Access, Collection | 0 | [[Input Capture.md]] |
| T1056.001 | Keylogging | sub-technique | Credential Access, Collection | 0 | [[Keylogging.md]] |
| T1056.002 | GUI Input Capture | sub-technique | Credential Access, Collection | 1 | [[GUI Input Capture.md]] |
| T1056.003 | Web Portal Capture | sub-technique | Credential Access, Collection | 1 | [[Web Portal Capture.md]] |
| T1056.004 | Credential API Hooking | sub-technique | Credential Access, Collection | 0 | [[Credential API Hooking.md]] |
| T1057 | Process Discovery | technique | Discovery | 0 | [[Process Discovery.md]] |
| T1059 | Command and Scripting Interpreter | technique | Execution | 9 | [[Command and Scripting Interpreter.md]] |
| T1059.001 | PowerShell | sub-technique | Execution | 5 | [[PowerShell.md]] |
| T1059.002 | AppleScript | sub-technique | Execution | 2 | [[AppleScript.md]] |
| T1059.003 | Windows Command Shell | sub-technique | Execution | 1 | [[Windows Command Shell.md]] |
| T1059.004 | Unix Shell | sub-technique | Execution | 1 | [[Unix Shell.md]] |
| T1059.005 | Visual Basic | sub-technique | Execution | 5 | [[Visual Basic.md]] |
| T1059.006 | Python | sub-technique | Execution | 4 | [[Python.md]] |
| T1059.007 | JavaScript | sub-technique | Execution | 4 | [[JavaScript.md]] |
| T1059.008 | Network Device CLI | sub-technique | Execution | 3 | [[Network Device CLI.md]] |
| T1059.009 | Cloud API | sub-technique | Execution | 2 | [[Cloud API.md]] |
| T1059.010 | AutoHotKey & AutoIT | sub-technique | Execution | 1 | [[AutoHotKey & AutoIT.md]] |
| T1059.011 | Lua | sub-technique | Execution | 3 | [[Lua.md]] |
| T1059.012 | Hypervisor CLI | sub-technique | Execution | 0 | [[Hypervisor CLI.md]] |
| T1059.013 | Container CLI/API | sub-technique | Execution | 2 | [[Container CLI - API.md]] |
| T1068 | Exploitation for Privilege Escalation | technique | Privilege Escalation | 5 | [[Exploitation for Privilege Escalation.md]] |
| T1069 | Permission Groups Discovery | technique | Discovery | 0 | [[Permission Groups Discovery.md]] |
| T1069.001 | Local Groups | sub-technique | Discovery | 0 | [[Local Groups.md]] |
| T1069.002 | Domain Groups | sub-technique | Discovery | 0 | [[Domain Groups.md]] |
| T1069.003 | Cloud Groups | sub-technique | Discovery | 0 | [[Cloud Groups.md]] |
| T1070 | Indicator Removal | technique | Defense Evasion | 3 | [[Indicator Removal.md]] |
| T1070.001 | Clear Windows Event Logs | sub-technique | Defense Evasion | 3 | [[Clear Windows Event Logs.md]] |
| T1070.002 | Clear Linux or Mac System Logs | sub-technique | Defense Evasion | 3 | [[Clear Linux or Mac System Logs.md]] |
| T1070.003 | Clear Command History | sub-technique | Defense Evasion | 3 | [[Clear Command History.md]] |
| T1070.004 | File Deletion | sub-technique | Defense Evasion | 0 | [[File Deletion.md]] |
| T1070.005 | Network Share Connection Removal | sub-technique | Defense Evasion | 0 | [[Network Share Connection Removal.md]] |
| T1070.006 | Timestomp | sub-technique | Defense Evasion | 0 | [[Timestomp.md]] |
| T1070.007 | Clear Network Connection History and Configurations | sub-technique | Defense Evasion | 2 | [[Clear Network Connection History and Configurations.md]] |
| T1070.008 | Clear Mailbox Data | sub-technique | Defense Evasion | 3 | [[Clear Mailbox Data.md]] |
| T1070.009 | Clear Persistence | sub-technique | Defense Evasion | 2 | [[Clear Persistence.md]] |
| T1070.010 | Relocate Malware | sub-technique | Defense Evasion | 0 | [[Relocate Malware.md]] |
| T1071 | Application Layer Protocol | technique | Command and Control | 2 | [[Application Layer Protocol.md]] |
| T1071.001 | Web Protocols | sub-technique | Command and Control | 2 | [[Web Protocols.md]] |
| T1071.002 | File Transfer Protocols | sub-technique | Command and Control | 2 | [[File Transfer Protocols.md]] |
| T1071.003 | Mail Protocols | sub-technique | Command and Control | 2 | [[Mail Protocols.md]] |
| T1071.004 | DNS | sub-technique | Command and Control | 2 | [[DNS - T1071.004.md]] |
| T1071.005 | Publish/Subscribe Protocols | sub-technique | Command and Control | 2 | [[Publish - Subscribe Protocols.md]] |
| T1072 | Software Deployment Tools | technique | Execution, Lateral Movement | 10 | [[Software Deployment Tools.md]] |
| T1074 | Data Staged | technique | Collection | 0 | [[Data Staged.md]] |
| T1074.001 | Local Data Staging | sub-technique | Collection | 0 | [[Local Data Staging.md]] |
| T1074.002 | Remote Data Staging | sub-technique | Collection | 0 | [[Remote Data Staging.md]] |
| T1078 | Valid Accounts | technique | Initial Access, Persistence, Privilege Escalation, Defense Evasion | 8 | [[Valid Accounts.md]] |
| T1078.001 | Default Accounts | sub-technique | Initial Access, Persistence, Privilege Escalation, Defense Evasion | 2 | [[Default Accounts.md]] |
| T1078.002 | Domain Accounts | sub-technique | Initial Access, Persistence, Privilege Escalation, Defense Evasion | 5 | [[Domain Accounts.md]] |
| T1078.003 | Local Accounts | sub-technique | Initial Access, Persistence, Privilege Escalation, Defense Evasion | 4 | [[Local Accounts.md]] |
| T1078.004 | Cloud Accounts | sub-technique | Initial Access, Persistence, Privilege Escalation, Defense Evasion | 7 | [[Cloud Accounts - T1078.004.md]] |
| T1080 | Taint Shared Content | technique | Lateral Movement | 4 | [[Taint Shared Content.md]] |
| T1082 | System Information Discovery | technique | Discovery | 0 | [[System Information Discovery.md]] |
| T1083 | File and Directory Discovery | technique | Discovery | 0 | [[File and Directory Discovery.md]] |
| T1087 | Account Discovery | technique | Discovery | 2 | [[Account Discovery.md]] |
| T1087.001 | Local Account | sub-technique | Discovery | 1 | [[Local Account - T1087.001.md]] |
| T1087.002 | Domain Account | sub-technique | Discovery | 1 | [[Domain Account - T1087.002.md]] |
| T1087.003 | Email Account | sub-technique | Discovery | 0 | [[Email Account.md]] |
| T1087.004 | Cloud Account | sub-technique | Discovery | 2 | [[Cloud Account - T1087.004.md]] |
| T1090 | Proxy | technique | Command and Control | 3 | [[Proxy.md]] |
| T1090.001 | Internal Proxy | sub-technique | Command and Control | 1 | [[Internal Proxy.md]] |
| T1090.002 | External Proxy | sub-technique | Command and Control | 1 | [[External Proxy.md]] |
| T1090.003 | Multi-hop Proxy | sub-technique | Command and Control | 1 | [[Multi-hop Proxy.md]] |
| T1090.004 | Domain Fronting | sub-technique | Command and Control | 1 | [[Domain Fronting.md]] |
| T1091 | Replication Through Removable Media | technique | Initial Access, Lateral Movement | 3 | [[Replication Through Removable Media.md]] |
| T1092 | Communication Through Removable Media | technique | Command and Control | 2 | [[Communication Through Removable Media.md]] |
| T1095 | Non-Application Layer Protocol | technique | Command and Control | 4 | [[Non-Application Layer Protocol.md]] |
| T1098 | Account Manipulation | technique | Persistence, Privilege Escalation | 7 | [[Account Manipulation.md]] |
| T1098.001 | Additional Cloud Credentials | sub-technique | Persistence, Privilege Escalation | 5 | [[Additional Cloud Credentials.md]] |
| T1098.002 | Additional Email Delegate Permissions | sub-technique | Persistence, Privilege Escalation | 3 | [[Additional Email Delegate Permissions.md]] |
| T1098.003 | Additional Cloud Roles | sub-technique | Persistence, Privilege Escalation | 3 | [[Additional Cloud Roles.md]] |
| T1098.004 | SSH Authorized Keys | sub-technique | Persistence, Privilege Escalation | 3 | [[SSH Authorized Keys.md]] |
| T1098.005 | Device Registration | sub-technique | Persistence, Privilege Escalation | 1 | [[Device Registration.md]] |
| T1098.006 | Additional Container Cluster Roles | sub-technique | Persistence, Privilege Escalation | 2 | [[Additional Container Cluster Roles.md]] |
| T1098.007 | Additional Local or Domain Groups | sub-technique | Persistence, Privilege Escalation | 0 | [[Additional Local or Domain Groups.md]] |
| T1102 | Web Service | technique | Command and Control | 2 | [[Web Service.md]] |
| T1102.001 | Dead Drop Resolver | sub-technique | Command and Control | 2 | [[Dead Drop Resolver.md]] |
| T1102.002 | Bidirectional Communication | sub-technique | Command and Control | 2 | [[Bidirectional Communication.md]] |
| T1102.003 | One-Way Communication | sub-technique | Command and Control | 2 | [[One-Way Communication.md]] |
| T1104 | Multi-Stage Channels | technique | Command and Control | 1 | [[Multi-Stage Channels.md]] |
| T1105 | Ingress Tool Transfer | technique | Command and Control | 2 | [[Ingress Tool Transfer.md]] |
| T1106 | Native API | technique | Execution | 2 | [[Native API.md]] |
| T1110 | Brute Force | technique | Credential Access | 4 | [[Brute Force.md]] |
| T1110.001 | Password Guessing | sub-technique | Credential Access | 4 | [[Password Guessing.md]] |
| T1110.002 | Password Cracking | sub-technique | Credential Access | 2 | [[Password Cracking.md]] |
| T1110.003 | Password Spraying | sub-technique | Credential Access | 3 | [[Password Spraying.md]] |
| T1110.004 | Credential Stuffing | sub-technique | Credential Access | 4 | [[Credential Stuffing.md]] |
| T1111 | Multi-Factor Authentication Interception | technique | Credential Access | 1 | [[Multi-Factor Authentication Interception.md]] |
| T1112 | Modify Registry | technique | Persistence, Defense Evasion | 1 | [[Modify Registry.md]] |
| T1113 | Screen Capture | technique | Collection | 0 | [[Screen Capture.md]] |
| T1114 | Email Collection | technique | Collection | 4 | [[Email Collection.md]] |
| T1114.001 | Local Email Collection | sub-technique | Collection | 2 | [[Local Email Collection.md]] |
| T1114.002 | Remote Email Collection | sub-technique | Collection | 3 | [[Remote Email Collection.md]] |
| T1114.003 | Email Forwarding Rule | sub-technique | Collection | 4 | [[Email Forwarding Rule.md]] |
| T1115 | Clipboard Data | technique | Collection | 0 | [[Clipboard Data.md]] |
| T1119 | Automated Collection | technique | Collection | 2 | [[Automated Collection.md]] |
| T1120 | Peripheral Device Discovery | technique | Discovery | 0 | [[Peripheral Device Discovery.md]] |
| T1123 | Audio Capture | technique | Collection | 0 | [[Audio Capture.md]] |
| T1124 | System Time Discovery | technique | Discovery | 0 | [[System Time Discovery.md]] |
| T1125 | Video Capture | technique | Collection | 0 | [[Video Capture.md]] |
| T1127 | Trusted Developer Utilities Proxy Execution | technique | Defense Evasion | 3 | [[Trusted Developer Utilities Proxy Execution.md]] |
| T1127.001 | MSBuild | sub-technique | Defense Evasion | 2 | [[MSBuild.md]] |
| T1127.002 | ClickOnce | sub-technique | Defense Evasion | 3 | [[ClickOnce.md]] |
| T1127.003 | JamPlus | sub-technique | Defense Evasion | 2 | [[JamPlus.md]] |
| T1129 | Shared Modules | technique | Execution | 1 | [[Shared Modules.md]] |
| T1132 | Data Encoding | technique | Command and Control | 1 | [[Data Encoding.md]] |
| T1132.001 | Standard Encoding | sub-technique | Command and Control | 1 | [[Standard Encoding.md]] |
| T1132.002 | Non-Standard Encoding | sub-technique | Command and Control | 1 | [[Non-Standard Encoding.md]] |
| T1133 | External Remote Services | technique | Initial Access, Persistence | 5 | [[External Remote Services.md]] |
| T1134 | Access Token Manipulation | technique | Privilege Escalation, Defense Evasion | 2 | [[Access Token Manipulation.md]] |
| T1134.001 | Token Impersonation/Theft | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Token Impersonation - Theft.md]] |
| T1134.002 | Create Process with Token | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Create Process with Token.md]] |
| T1134.003 | Make and Impersonate Token | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Make and Impersonate Token.md]] |
| T1134.004 | Parent PID Spoofing | sub-technique | Privilege Escalation, Defense Evasion | 0 | [[Parent PID Spoofing.md]] |
| T1134.005 | SID-History Injection | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[SID-History Injection.md]] |
| T1135 | Network Share Discovery | technique | Discovery | 1 | [[Network Share Discovery.md]] |
| T1136 | Create Account | technique | Persistence | 4 | [[Create Account.md]] |
| T1136.001 | Local Account | sub-technique | Persistence | 2 | [[Local Account - T1136.001.md]] |
| T1136.002 | Domain Account | sub-technique | Persistence | 4 | [[Domain Account - T1136.002.md]] |
| T1136.003 | Cloud Account | sub-technique | Persistence | 3 | [[Cloud Account - T1136.003.md]] |
| T1137 | Office Application Startup | technique | Persistence | 4 | [[Office Application Startup.md]] |
| T1137.001 | Office Template Macros | sub-technique | Persistence | 2 | [[Office Template Macros.md]] |
| T1137.002 | Office Test | sub-technique | Persistence | 2 | [[Office Test.md]] |
| T1137.003 | Outlook Forms | sub-technique | Persistence | 2 | [[Outlook Forms.md]] |
| T1137.004 | Outlook Home Page | sub-technique | Persistence | 2 | [[Outlook Home Page.md]] |
| T1137.005 | Outlook Rules | sub-technique | Persistence | 2 | [[Outlook Rules.md]] |
| T1137.006 | Add-ins | sub-technique | Persistence | 1 | [[Add-ins.md]] |
| T1140 | Deobfuscate/Decode Files or Information | technique | Defense Evasion | 0 | [[Deobfuscate - Decode Files or Information.md]] |
| T1176 | Software Extensions | technique | Persistence | 5 | [[Software Extensions.md]] |
| T1176.001 | Browser Extensions | sub-technique | Persistence | 5 | [[Browser Extensions.md]] |
| T1176.002 | IDE Extensions | sub-technique | Persistence | 5 | [[IDE Extensions.md]] |
| T1185 | Browser Session Hijacking | technique | Collection | 2 | [[Browser Session Hijacking.md]] |
| T1187 | Forced Authentication | technique | Credential Access | 2 | [[Forced Authentication.md]] |
| T1189 | Drive-by Compromise | technique | Initial Access | 5 | [[Drive-by Compromise.md]] |
| T1190 | Exploit Public-Facing Application | technique | Initial Access | 8 | [[Exploit Public-Facing Application.md]] |
| T1195 | Supply Chain Compromise | technique | Initial Access | 6 | [[Supply Chain Compromise.md]] |
| T1195.001 | Compromise Software Dependencies and Development Tools | sub-technique | Initial Access | 4 | [[Compromise Software Dependencies and Development Tools.md]] |
| T1195.002 | Compromise Software Supply Chain | sub-technique | Initial Access | 2 | [[Compromise Software Supply Chain.md]] |
| T1195.003 | Compromise Hardware Supply Chain | sub-technique | Initial Access | 1 | [[Compromise Hardware Supply Chain.md]] |
| T1197 | BITS Jobs | technique | Persistence, Defense Evasion | 3 | [[BITS Jobs.md]] |
| T1199 | Trusted Relationship | technique | Initial Access | 3 | [[Trusted Relationship.md]] |
| T1200 | Hardware Additions | technique | Initial Access | 2 | [[Hardware Additions.md]] |
| T1201 | Password Policy Discovery | technique | Discovery | 1 | [[Password Policy Discovery.md]] |
| T1202 | Indirect Command Execution | technique | Defense Evasion | 0 | [[Indirect Command Execution.md]] |
| T1203 | Exploitation for Client Execution | technique | Execution | 3 | [[Exploitation for Client Execution.md]] |
| T1204 | User Execution | technique | Execution | 6 | [[User Execution.md]] |
| T1204.001 | Malicious Link | sub-technique | Execution | 3 | [[Malicious Link.md]] |
| T1204.002 | Malicious File | sub-technique | Execution | 3 | [[Malicious File.md]] |
| T1204.003 | Malicious Image | sub-technique | Execution | 4 | [[Malicious Image.md]] |
| T1204.004 | Malicious Copy and Paste | sub-technique | Execution | 3 | [[Malicious Copy and Paste.md]] |
| T1204.005 | Malicious Library | sub-technique | Execution | 3 | [[Malicious Library.md]] |
| T1205 | Traffic Signaling | technique | Persistence, Defense Evasion, Command and Control | 2 | [[Traffic Signaling.md]] |
| T1205.001 | Port Knocking | sub-technique | Persistence, Defense Evasion, Command and Control | 1 | [[Port Knocking.md]] |
| T1205.002 | Socket Filters | sub-technique | Persistence, Defense Evasion, Command and Control | 1 | [[Socket Filters.md]] |
| T1207 | Rogue Domain Controller | technique | Defense Evasion | 0 | [[Rogue Domain Controller.md]] |
| T1210 | Exploitation of Remote Services | technique | Lateral Movement | 8 | [[Exploitation of Remote Services.md]] |
| T1211 | Exploitation for Defense Evasion | technique | Defense Evasion | 4 | [[Exploitation for Defense Evasion.md]] |
| T1212 | Exploitation for Credential Access | technique | Credential Access | 5 | [[Exploitation for Credential Access.md]] |
| T1213 | Data from Information Repositories | technique | Collection | 7 | [[Data from Information Repositories.md]] |
| T1213.001 | Confluence | sub-technique | Collection | 3 | [[Confluence.md]] |
| T1213.002 | Sharepoint | sub-technique | Collection | 3 | [[Sharepoint.md]] |
| T1213.003 | Code Repositories | sub-technique | Collection | 4 | [[Code Repositories - T1213.003.md]] |
| T1213.004 | Customer Relationship Management Software | sub-technique | Collection | 4 | [[Customer Relationship Management Software.md]] |
| T1213.005 | Messaging Applications | sub-technique | Collection | 3 | [[Messaging Applications.md]] |
| T1213.006 | Databases | sub-technique | Collection | 5 | [[Databases.md]] |
| T1216 | System Script Proxy Execution | technique | Defense Evasion | 1 | [[System Script Proxy Execution.md]] |
| T1216.001 | PubPrn | sub-technique | Defense Evasion | 2 | [[PubPrn.md]] |
| T1216.002 | SyncAppvPublishingServer | sub-technique | Defense Evasion | 1 | [[SyncAppvPublishingServer.md]] |
| T1217 | Browser Information Discovery | technique | Discovery | 0 | [[Browser Information Discovery.md]] |
| T1218 | System Binary Proxy Execution | technique | Defense Evasion | 6 | [[System Binary Proxy Execution.md]] |
| T1218.001 | Compiled HTML File | sub-technique | Defense Evasion | 2 | [[Compiled HTML File.md]] |
| T1218.002 | Control Panel | sub-technique | Defense Evasion | 2 | [[Control Panel.md]] |
| T1218.003 | CMSTP | sub-technique | Defense Evasion | 2 | [[CMSTP.md]] |
| T1218.004 | InstallUtil | sub-technique | Defense Evasion | 2 | [[InstallUtil.md]] |
| T1218.005 | Mshta | sub-technique | Defense Evasion | 2 | [[Mshta.md]] |
| T1218.007 | Msiexec | sub-technique | Defense Evasion | 2 | [[Msiexec.md]] |
| T1218.008 | Odbcconf | sub-technique | Defense Evasion | 2 | [[Odbcconf.md]] |
| T1218.009 | Regsvcs/Regasm | sub-technique | Defense Evasion | 2 | [[Regsvcs - Regasm.md]] |
| T1218.010 | Regsvr32 | sub-technique | Defense Evasion | 1 | [[Regsvr32.md]] |
| T1218.011 | Rundll32 | sub-technique | Defense Evasion | 1 | [[Rundll32.md]] |
| T1218.012 | Verclsid | sub-technique | Defense Evasion | 3 | [[Verclsid.md]] |
| T1218.013 | Mavinject | sub-technique | Defense Evasion | 2 | [[Mavinject.md]] |
| T1218.014 | MMC | sub-technique | Defense Evasion | 2 | [[MMC.md]] |
| T1218.015 | Electron Applications | sub-technique | Defense Evasion | 3 | [[Electron Applications.md]] |
| T1219 | Remote Access Tools | technique | Command and Control | 5 | [[Remote Access Tools.md]] |
| T1219.001 | IDE Tunneling | sub-technique | Command and Control | 1 | [[IDE Tunneling.md]] |
| T1219.002 | Remote Desktop Software | sub-technique | Command and Control | 3 | [[Remote Desktop Software.md]] |
| T1219.003 | Remote Access Hardware | sub-technique | Command and Control | 1 | [[Remote Access Hardware.md]] |
| T1220 | XSL Script Processing | technique | Defense Evasion | 1 | [[XSL Script Processing.md]] |
| T1221 | Template Injection | technique | Defense Evasion | 4 | [[Template Injection.md]] |
| T1222 | File and Directory Permissions Modification | technique | Defense Evasion | 2 | [[File and Directory Permissions Modification.md]] |
| T1222.001 | Windows File and Directory Permissions Modification | sub-technique | Defense Evasion | 2 | [[Windows File and Directory Permissions Modification.md]] |
| T1222.002 | Linux and Mac File and Directory Permissions Modification | sub-technique | Defense Evasion | 2 | [[Linux and Mac File and Directory Permissions Modification.md]] |
| T1480 | Execution Guardrails | technique | Defense Evasion | 1 | [[Execution Guardrails.md]] |
| T1480.001 | Environmental Keying | sub-technique | Defense Evasion | 1 | [[Environmental Keying.md]] |
| T1480.002 | Mutual Exclusion | sub-technique | Defense Evasion | 1 | [[Mutual Exclusion.md]] |
| T1482 | Domain Trust Discovery | technique | Discovery | 2 | [[Domain Trust Discovery.md]] |
| T1484 | Domain or Tenant Policy Modification | technique | Privilege Escalation, Defense Evasion | 3 | [[Domain or Tenant Policy Modification.md]] |
| T1484.001 | Group Policy Modification | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Group Policy Modification.md]] |
| T1484.002 | Trust Modification | sub-technique | Privilege Escalation, Defense Evasion | 2 | [[Trust Modification.md]] |
| T1485 | Data Destruction | technique | Impact | 3 | [[Data Destruction.md]] |
| T1485.001 | Lifecycle-Triggered Deletion | sub-technique | Impact | 2 | [[Lifecycle-Triggered Deletion.md]] |
| T1486 | Data Encrypted for Impact | technique | Impact | 2 | [[Data Encrypted for Impact.md]] |
| T1489 | Service Stop | technique | Impact | 5 | [[Service Stop.md]] |
| T1490 | Inhibit System Recovery | technique | Impact | 4 | [[Inhibit System Recovery.md]] |
| T1491 | Defacement | technique | Impact | 1 | [[Defacement.md]] |
| T1491.001 | Internal Defacement | sub-technique | Impact | 1 | [[Internal Defacement.md]] |
| T1491.002 | External Defacement | sub-technique | Impact | 1 | [[External Defacement.md]] |
| T1495 | Firmware Corruption | technique | Impact | 3 | [[Firmware Corruption.md]] |
| T1496 | Resource Hijacking | technique | Impact | 0 | [[Resource Hijacking.md]] |
| T1496.001 | Compute Hijacking | sub-technique | Impact | 0 | [[Compute Hijacking.md]] |
| T1496.002 | Bandwidth Hijacking | sub-technique | Impact | 0 | [[Bandwidth Hijacking.md]] |
| T1496.003 | SMS Pumping | sub-technique | Impact | 1 | [[SMS Pumping.md]] |
| T1496.004 | Cloud Service Hijacking | sub-technique | Impact | 0 | [[Cloud Service Hijacking.md]] |
| T1497 | Virtualization/Sandbox Evasion | technique | Defense Evasion, Discovery | 0 | [[Virtualization - Sandbox Evasion.md]] |
| T1497.001 | System Checks | sub-technique | Defense Evasion, Discovery | 0 | [[System Checks.md]] |
| T1497.002 | User Activity Based Checks | sub-technique | Defense Evasion, Discovery | 0 | [[User Activity Based Checks.md]] |
| T1497.003 | Time Based Checks | sub-technique | Defense Evasion, Discovery | 0 | [[Time Based Checks.md]] |
| T1498 | Network Denial of Service | technique | Impact | 1 | [[Network Denial of Service.md]] |
| T1498.001 | Direct Network Flood | sub-technique | Impact | 1 | [[Direct Network Flood.md]] |
| T1498.002 | Reflection Amplification | sub-technique | Impact | 1 | [[Reflection Amplification.md]] |
| T1499 | Endpoint Denial of Service | technique | Impact | 1 | [[Endpoint Denial of Service.md]] |
| T1499.001 | OS Exhaustion Flood | sub-technique | Impact | 1 | [[OS Exhaustion Flood.md]] |
| T1499.002 | Service Exhaustion Flood | sub-technique | Impact | 1 | [[Service Exhaustion Flood.md]] |
| T1499.003 | Application Exhaustion Flood | sub-technique | Impact | 1 | [[Application Exhaustion Flood.md]] |
| T1499.004 | Application or System Exploitation | sub-technique | Impact | 1 | [[Application or System Exploitation.md]] |
| T1505 | Server Software Component | technique | Persistence | 7 | [[Server Software Component.md]] |
| T1505.001 | SQL Stored Procedures | sub-technique | Persistence | 3 | [[SQL Stored Procedures.md]] |
| T1505.002 | Transport Agent | sub-technique | Persistence | 3 | [[Transport Agent.md]] |
| T1505.003 | Web Shell | sub-technique | Persistence | 2 | [[Web Shell.md]] |
| T1505.004 | IIS Components | sub-technique | Persistence | 4 | [[IIS Components.md]] |
| T1505.005 | Terminal Services DLL | sub-technique | Persistence | 2 | [[Terminal Services DLL.md]] |
| T1505.006 | vSphere Installation Bundles | sub-technique | Persistence | 3 | [[vSphere Installation Bundles.md]] |
| T1518 | Software Discovery | technique | Discovery | 0 | [[Software Discovery.md]] |
| T1518.001 | Security Software Discovery | sub-technique | Discovery | 0 | [[Security Software Discovery.md]] |
| T1518.002 | Backup Software Discovery | sub-technique | Discovery | 0 | [[Backup Software Discovery.md]] |
| T1525 | Implant Internal Image | technique | Persistence | 3 | [[Implant Internal Image.md]] |
| T1526 | Cloud Service Discovery | technique | Discovery | 0 | [[Cloud Service Discovery.md]] |
| T1528 | Steal Application Access Token | technique | Credential Access | 4 | [[Steal Application Access Token.md]] |
| T1529 | System Shutdown/Reboot | technique | Impact | 0 | [[System Shutdown - Reboot.md]] |
| T1530 | Data from Cloud Storage | technique | Collection | 6 | [[Data from Cloud Storage.md]] |
| T1531 | Account Access Removal | technique | Impact | 0 | [[Account Access Removal.md]] |
| T1534 | Internal Spearphishing | technique | Lateral Movement | 0 | [[Internal Spearphishing.md]] |
| T1535 | Unused/Unsupported Cloud Regions | technique | Defense Evasion | 1 | [[Unused - Unsupported Cloud Regions.md]] |
| T1537 | Transfer Data to Cloud Account | technique | Exfiltration | 4 | [[Transfer Data to Cloud Account.md]] |
| T1538 | Cloud Service Dashboard | technique | Discovery | 1 | [[Cloud Service Dashboard.md]] |
| T1539 | Steal Web Session Cookie | technique | Credential Access | 6 | [[Steal Web Session Cookie.md]] |
| T1542 | Pre-OS Boot | technique | Persistence, Defense Evasion | 5 | [[Pre-OS Boot.md]] |
| T1542.001 | System Firmware | sub-technique | Persistence, Defense Evasion | 3 | [[System Firmware.md]] |
| T1542.002 | Component Firmware | sub-technique | Persistence, Defense Evasion | 1 | [[Component Firmware.md]] |
| T1542.003 | Bootkit | sub-technique | Persistence, Defense Evasion | 2 | [[Bootkit.md]] |
| T1542.004 | ROMMONkit | sub-technique | Persistence, Defense Evasion | 3 | [[ROMMONkit.md]] |
| T1542.005 | TFTP Boot | sub-technique | Persistence, Defense Evasion | 6 | [[TFTP Boot.md]] |
| T1543 | Create or Modify System Process | technique | Persistence, Privilege Escalation | 9 | [[Create or Modify System Process.md]] |
| T1543.001 | Launch Agent | sub-technique | Persistence, Privilege Escalation | 1 | [[Launch Agent.md]] |
| T1543.002 | Systemd Service | sub-technique | Persistence, Privilege Escalation | 4 | [[Systemd Service.md]] |
| T1543.003 | Windows Service | sub-technique | Persistence, Privilege Escalation | 5 | [[Windows Service.md]] |
| T1543.004 | Launch Daemon | sub-technique | Persistence, Privilege Escalation | 2 | [[Launch Daemon.md]] |
| T1543.005 | Container Service | sub-technique | Persistence, Privilege Escalation | 2 | [[Container Service.md]] |
| T1546 | Event Triggered Execution | technique | Persistence, Privilege Escalation | 2 | [[Event Triggered Execution.md]] |
| T1546.001 | Change Default File Association | sub-technique | Persistence, Privilege Escalation | 0 | [[Change Default File Association.md]] |
| T1546.002 | Screensaver | sub-technique | Persistence, Privilege Escalation | 2 | [[Screensaver.md]] |
| T1546.003 | Windows Management Instrumentation Event Subscription | sub-technique | Persistence, Privilege Escalation | 3 | [[Windows Management Instrumentation Event Subscription.md]] |
| T1546.004 | Unix Shell Configuration Modification | sub-technique | Persistence, Privilege Escalation | 1 | [[Unix Shell Configuration Modification.md]] |
| T1546.005 | Trap | sub-technique | Persistence, Privilege Escalation | 0 | [[Trap.md]] |
| T1546.006 | LC_LOAD_DYLIB Addition | sub-technique | Persistence, Privilege Escalation | 3 | [[LC_LOAD_DYLIB Addition.md]] |
| T1546.007 | Netsh Helper DLL | sub-technique | Persistence, Privilege Escalation | 0 | [[Netsh Helper DLL.md]] |
| T1546.008 | Accessibility Features | sub-technique | Persistence, Privilege Escalation | 3 | [[Accessibility Features.md]] |
| T1546.009 | AppCert DLLs | sub-technique | Persistence, Privilege Escalation | 1 | [[AppCert DLLs.md]] |
| T1546.010 | AppInit DLLs | sub-technique | Persistence, Privilege Escalation | 2 | [[AppInit DLLs.md]] |
| T1546.011 | Application Shimming | sub-technique | Persistence, Privilege Escalation | 2 | [[Application Shimming.md]] |
| T1546.012 | Image File Execution Options Injection | sub-technique | Persistence, Privilege Escalation | 0 | [[Image File Execution Options Injection.md]] |
| T1546.013 | PowerShell Profile | sub-technique | Persistence, Privilege Escalation | 3 | [[PowerShell Profile.md]] |
| T1546.014 | Emond | sub-technique | Persistence, Privilege Escalation | 1 | [[Emond.md]] |
| T1546.015 | Component Object Model Hijacking | sub-technique | Persistence, Privilege Escalation | 0 | [[Component Object Model Hijacking.md]] |
| T1546.016 | Installer Packages | sub-technique | Persistence, Privilege Escalation | 0 | [[Installer Packages.md]] |
| T1546.017 | Udev Rules | sub-technique | Persistence, Privilege Escalation | 0 | [[Udev Rules.md]] |
| T1546.018 | Python Startup Hooks | sub-technique | Persistence, Privilege Escalation | 0 | [[Python Startup Hooks.md]] |
| T1547 | Boot or Logon Autostart Execution | technique | Persistence, Privilege Escalation | 0 | [[Boot or Logon Autostart Execution.md]] |
| T1547.001 | Registry Run Keys / Startup Folder | sub-technique | Persistence, Privilege Escalation | 0 | [[Registry Run Keys - Startup Folder.md]] |
| T1547.002 | Authentication Package | sub-technique | Persistence, Privilege Escalation | 1 | [[Authentication Package.md]] |
| T1547.003 | Time Providers | sub-technique | Persistence, Privilege Escalation | 2 | [[Time Providers.md]] |
| T1547.004 | Winlogon Helper DLL | sub-technique | Persistence, Privilege Escalation | 2 | [[Winlogon Helper DLL.md]] |
| T1547.005 | Security Support Provider | sub-technique | Persistence, Privilege Escalation | 1 | [[Security Support Provider.md]] |
| T1547.006 | Kernel Modules and Extensions | sub-technique | Persistence, Privilege Escalation | 4 | [[Kernel Modules and Extensions.md]] |
| T1547.007 | Re-opened Applications | sub-technique | Persistence, Privilege Escalation | 2 | [[Re-opened Applications.md]] |
| T1547.008 | LSASS Driver | sub-technique | Persistence, Privilege Escalation | 3 | [[LSASS Driver.md]] |
| T1547.009 | Shortcut Modification | sub-technique | Persistence, Privilege Escalation | 3 | [[Shortcut Modification.md]] |
| T1547.010 | Port Monitors | sub-technique | Persistence, Privilege Escalation | 0 | [[Port Monitors.md]] |
| T1547.012 | Print Processors | sub-technique | Persistence, Privilege Escalation | 1 | [[Print Processors.md]] |
| T1547.013 | XDG Autostart Entries | sub-technique | Persistence, Privilege Escalation | 3 | [[XDG Autostart Entries.md]] |
| T1547.014 | Active Setup | sub-technique | Persistence, Privilege Escalation | 0 | [[Active Setup.md]] |
| T1547.015 | Login Items | sub-technique | Persistence, Privilege Escalation | 0 | [[Login Items.md]] |
| T1548 | Abuse Elevation Control Mechanism | technique | Privilege Escalation, Defense Evasion | 8 | [[Abuse Elevation Control Mechanism.md]] |
| T1548.001 | Setuid and Setgid | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Setuid and Setgid.md]] |
| T1548.002 | Bypass User Account Control | sub-technique | Privilege Escalation, Defense Evasion | 4 | [[Bypass User Account Control.md]] |
| T1548.003 | Sudo and Sudo Caching | sub-technique | Privilege Escalation, Defense Evasion | 3 | [[Sudo and Sudo Caching.md]] |
| T1548.004 | Elevated Execution with Prompt | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Elevated Execution with Prompt.md]] |
| T1548.005 | Temporary Elevated Cloud Access | sub-technique | Privilege Escalation, Defense Evasion | 1 | [[Temporary Elevated Cloud Access.md]] |
| T1548.006 | TCC Manipulation | sub-technique | Privilege Escalation, Defense Evasion | 3 | [[TCC Manipulation.md]] |
| T1550 | Use Alternate Authentication Material | technique | Defense Evasion, Lateral Movement | 7 | [[Use Alternate Authentication Material.md]] |
| T1550.001 | Application Access Token | sub-technique | Defense Evasion, Lateral Movement | 5 | [[Application Access Token.md]] |
| T1550.002 | Pass the Hash | sub-technique | Defense Evasion, Lateral Movement | 4 | [[Pass the Hash.md]] |
| T1550.003 | Pass the Ticket | sub-technique | Defense Evasion, Lateral Movement | 4 | [[Pass the Ticket.md]] |
| T1550.004 | Web Session Cookie | sub-technique | Defense Evasion, Lateral Movement | 1 | [[Web Session Cookie.md]] |
| T1552 | Unsecured Credentials | technique | Credential Access | 11 | [[Unsecured Credentials.md]] |
| T1552.001 | Credentials In Files | sub-technique | Credential Access | 4 | [[Credentials In Files.md]] |
| T1552.002 | Credentials in Registry | sub-technique | Credential Access | 3 | [[Credentials in Registry.md]] |
| T1552.003 | Shell History | sub-technique | Credential Access | 1 | [[Shell History.md]] |
| T1552.004 | Private Keys | sub-technique | Credential Access | 4 | [[Private Keys.md]] |
| T1552.005 | Cloud Instance Metadata API | sub-technique | Credential Access | 3 | [[Cloud Instance Metadata API.md]] |
| T1552.006 | Group Policy Preferences | sub-technique | Credential Access | 3 | [[Group Policy Preferences.md]] |
| T1552.007 | Container API | sub-technique | Credential Access | 4 | [[Container API.md]] |
| T1552.008 | Chat Messages | sub-technique | Credential Access | 2 | [[Chat Messages.md]] |
| T1553 | Subvert Trust Controls | technique | Defense Evasion | 5 | [[Subvert Trust Controls.md]] |
| T1553.001 | Gatekeeper Bypass | sub-technique | Defense Evasion | 1 | [[Gatekeeper Bypass.md]] |
| T1553.002 | Code Signing | sub-technique | Defense Evasion | 0 | [[Code Signing.md]] |
| T1553.003 | SIP and Trust Provider Hijacking | sub-technique | Defense Evasion | 3 | [[SIP and Trust Provider Hijacking.md]] |
| T1553.004 | Install Root Certificate | sub-technique | Defense Evasion | 2 | [[Install Root Certificate.md]] |
| T1553.005 | Mark-of-the-Web Bypass | sub-technique | Defense Evasion | 2 | [[Mark-of-the-Web Bypass.md]] |
| T1553.006 | Code Signing Policy Modification | sub-technique | Defense Evasion | 3 | [[Code Signing Policy Modification.md]] |
| T1554 | Compromise Host Software Binary | technique | Persistence | 1 | [[Compromise Host Software Binary.md]] |
| T1555 | Credentials from Password Stores | technique | Credential Access | 3 | [[Credentials from Password Stores.md]] |
| T1555.001 | Keychain | sub-technique | Credential Access | 1 | [[Keychain.md]] |
| T1555.002 | Securityd Memory | sub-technique | Credential Access | 0 | [[Securityd Memory.md]] |
| T1555.003 | Credentials from Web Browsers | sub-technique | Credential Access | 5 | [[Credentials from Web Browsers.md]] |
| T1555.004 | Windows Credential Manager | sub-technique | Credential Access | 1 | [[Windows Credential Manager.md]] |
| T1555.005 | Password Managers | sub-technique | Credential Access | 5 | [[Password Managers.md]] |
| T1555.006 | Cloud Secrets Management Stores | sub-technique | Credential Access | 1 | [[Cloud Secrets Management Stores.md]] |
| T1556 | Modify Authentication Process | technique | Persistence, Defense Evasion, Credential Access | 9 | [[Modify Authentication Process.md]] |
| T1556.001 | Domain Controller Authentication | sub-technique | Persistence, Defense Evasion, Credential Access | 4 | [[Domain Controller Authentication.md]] |
| T1556.002 | Password Filter DLL | sub-technique | Persistence, Defense Evasion, Credential Access | 1 | [[Password Filter DLL.md]] |
| T1556.003 | Pluggable Authentication Modules | sub-technique | Persistence, Defense Evasion, Credential Access | 2 | [[Pluggable Authentication Modules.md]] |
| T1556.004 | Network Device Authentication | sub-technique | Persistence, Defense Evasion, Credential Access | 2 | [[Network Device Authentication.md]] |
| T1556.005 | Reversible Encryption | sub-technique | Persistence, Defense Evasion, Credential Access | 2 | [[Reversible Encryption.md]] |
| T1556.006 | Multi-Factor Authentication | sub-technique | Persistence, Defense Evasion, Credential Access | 3 | [[Multi-Factor Authentication.md]] |
| T1556.007 | Hybrid Identity | sub-technique | Persistence, Defense Evasion, Credential Access | 3 | [[Hybrid Identity.md]] |
| T1556.008 | Network Provider DLL | sub-technique | Persistence, Defense Evasion, Credential Access | 3 | [[Network Provider DLL.md]] |
| T1556.009 | Conditional Access Policies | sub-technique | Persistence, Defense Evasion, Credential Access | 1 | [[Conditional Access Policies.md]] |
| T1557 | Adversary-in-the-Middle | technique | Credential Access, Collection | 7 | [[Adversary-in-the-Middle.md]] |
| T1557.001 | LLMNR/NBT-NS Poisoning and SMB Relay | sub-technique | Credential Access, Collection | 4 | [[LLMNR - NBT-NS Poisoning and SMB Relay.md]] |
| T1557.002 | ARP Cache Poisoning | sub-technique | Credential Access, Collection | 6 | [[ARP Cache Poisoning.md]] |
| T1557.003 | DHCP Spoofing | sub-technique | Credential Access, Collection | 2 | [[DHCP Spoofing.md]] |
| T1557.004 | Evil Twin | sub-technique | Credential Access, Collection | 2 | [[Evil Twin.md]] |
| T1558 | Steal or Forge Kerberos Tickets | technique | Credential Access | 6 | [[Steal or Forge Kerberos Tickets.md]] |
| T1558.001 | Golden Ticket | sub-technique | Credential Access | 2 | [[Golden Ticket.md]] |
| T1558.002 | Silver Ticket | sub-technique | Credential Access | 3 | [[Silver Ticket.md]] |
| T1558.003 | Kerberoasting | sub-technique | Credential Access | 3 | [[Kerberoasting.md]] |
| T1558.004 | AS-REP Roasting | sub-technique | Credential Access | 3 | [[AS-REP Roasting.md]] |
| T1558.005 | Ccache Files | sub-technique | Credential Access | 2 | [[Ccache Files.md]] |
| T1559 | Inter-Process Communication | technique | Execution | 6 | [[Inter-Process Communication.md]] |
| T1559.001 | Component Object Model | sub-technique | Execution | 2 | [[Component Object Model.md]] |
| T1559.002 | Dynamic Data Exchange | sub-technique | Execution | 4 | [[Dynamic Data Exchange.md]] |
| T1559.003 | XPC Services | sub-technique | Execution | 1 | [[XPC Services.md]] |
| T1560 | Archive Collected Data | technique | Collection | 1 | [[Archive Collected Data.md]] |
| T1560.001 | Archive via Utility | sub-technique | Collection | 1 | [[Archive via Utility.md]] |
| T1560.002 | Archive via Library | sub-technique | Collection | 0 | [[Archive via Library.md]] |
| T1560.003 | Archive via Custom Method | sub-technique | Collection | 0 | [[Archive via Custom Method.md]] |
| T1561 | Disk Wipe | technique | Impact | 1 | [[Disk Wipe.md]] |
| T1561.001 | Disk Content Wipe | sub-technique | Impact | 1 | [[Disk Content Wipe.md]] |
| T1561.002 | Disk Structure Wipe | sub-technique | Impact | 1 | [[Disk Structure Wipe.md]] |
| T1562 | Impair Defenses | technique | Defense Evasion | 7 | [[Impair Defenses.md]] |
| T1562.001 | Disable or Modify Tools | sub-technique | Defense Evasion | 5 | [[Disable or Modify Tools.md]] |
| T1562.002 | Disable Windows Event Logging | sub-technique | Defense Evasion | 4 | [[Disable Windows Event Logging.md]] |
| T1562.003 | Impair Command History Logging | sub-technique | Defense Evasion | 2 | [[Impair Command History Logging.md]] |
| T1562.004 | Disable or Modify System Firewall | sub-technique | Defense Evasion | 4 | [[Disable or Modify System Firewall.md]] |
| T1562.006 | Indicator Blocking | sub-technique | Defense Evasion | 3 | [[Indicator Blocking.md]] |
| T1562.007 | Disable or Modify Cloud Firewall | sub-technique | Defense Evasion | 2 | [[Disable or Modify Cloud Firewall.md]] |
| T1562.008 | Disable or Modify Cloud Logs | sub-technique | Defense Evasion | 1 | [[Disable or Modify Cloud Logs.md]] |
| T1562.009 | Safe Mode Boot | sub-technique | Defense Evasion | 2 | [[Safe Mode Boot.md]] |
| T1562.010 | Downgrade Attack | sub-technique | Defense Evasion | 2 | [[Downgrade Attack.md]] |
| T1562.011 | Spoof Security Alerting | sub-technique | Defense Evasion | 1 | [[Spoof Security Alerting.md]] |
| T1562.012 | Disable or Modify Linux Audit System | sub-technique | Defense Evasion | 2 | [[Disable or Modify Linux Audit System.md]] |
| T1562.013 | Disable or Modify Network Device Firewall | sub-technique | Defense Evasion | 3 | [[Disable or Modify Network Device Firewall.md]] |
| T1563 | Remote Service Session Hijacking | technique | Lateral Movement | 5 | [[Remote Service Session Hijacking.md]] |
| T1563.001 | SSH Hijacking | sub-technique | Lateral Movement | 4 | [[SSH Hijacking.md]] |
| T1563.002 | RDP Hijacking | sub-technique | Lateral Movement | 7 | [[RDP Hijacking.md]] |
| T1564 | Hide Artifacts | technique | Defense Evasion | 4 | [[Hide Artifacts.md]] |
| T1564.001 | Hidden Files and Directories | sub-technique | Defense Evasion | 0 | [[Hidden Files and Directories.md]] |
| T1564.002 | Hidden Users | sub-technique | Defense Evasion | 1 | [[Hidden Users.md]] |
| T1564.003 | Hidden Window | sub-technique | Defense Evasion | 2 | [[Hidden Window.md]] |
| T1564.004 | NTFS File Attributes | sub-technique | Defense Evasion | 1 | [[NTFS File Attributes.md]] |
| T1564.005 | Hidden File System | sub-technique | Defense Evasion | 0 | [[Hidden File System.md]] |
| T1564.006 | Run Virtual Instance | sub-technique | Defense Evasion | 3 | [[Run Virtual Instance.md]] |
| T1564.007 | VBA Stomping | sub-technique | Defense Evasion | 1 | [[VBA Stomping.md]] |
| T1564.008 | Email Hiding Rules | sub-technique | Defense Evasion | 1 | [[Email Hiding Rules.md]] |
| T1564.009 | Resource Forking | sub-technique | Defense Evasion | 1 | [[Resource Forking.md]] |
| T1564.010 | Process Argument Spoofing | sub-technique | Defense Evasion | 0 | [[Process Argument Spoofing.md]] |
| T1564.011 | Ignore Process Interrupts | sub-technique | Defense Evasion | 0 | [[Ignore Process Interrupts.md]] |
| T1564.012 | File/Path Exclusions | sub-technique | Defense Evasion | 2 | [[File - Path Exclusions.md]] |
| T1564.013 | Bind Mounts | sub-technique | Defense Evasion | 0 | [[Bind Mounts.md]] |
| T1564.014 | Extended Attributes | sub-technique | Defense Evasion | 1 | [[Extended Attributes.md]] |
| T1565 | Data Manipulation | technique | Impact | 4 | [[Data Manipulation.md]] |
| T1565.001 | Stored Data Manipulation | sub-technique | Impact | 3 | [[Stored Data Manipulation.md]] |
| T1565.002 | Transmitted Data Manipulation | sub-technique | Impact | 1 | [[Transmitted Data Manipulation.md]] |
| T1565.003 | Runtime Data Manipulation | sub-technique | Impact | 2 | [[Runtime Data Manipulation.md]] |
| T1566 | Phishing | technique | Initial Access | 6 | [[Phishing.md]] |
| T1566.001 | Spearphishing Attachment | sub-technique | Initial Access | 7 | [[Spearphishing Attachment - T1566.001.md]] |
| T1566.002 | Spearphishing Link | sub-technique | Initial Access | 5 | [[Spearphishing Link - T1566.002.md]] |
| T1566.003 | Spearphishing via Service | sub-technique | Initial Access | 5 | [[Spearphishing via Service.md]] |
| T1566.004 | Spearphishing Voice | sub-technique | Initial Access | 1 | [[Spearphishing Voice - T1566.004.md]] |
| T1567 | Exfiltration Over Web Service | technique | Exfiltration | 2 | [[Exfiltration Over Web Service.md]] |
| T1567.001 | Exfiltration to Code Repository | sub-technique | Exfiltration | 1 | [[Exfiltration to Code Repository.md]] |
| T1567.002 | Exfiltration to Cloud Storage | sub-technique | Exfiltration | 1 | [[Exfiltration to Cloud Storage.md]] |
| T1567.003 | Exfiltration to Text Storage Sites | sub-technique | Exfiltration | 1 | [[Exfiltration to Text Storage Sites.md]] |
| T1567.004 | Exfiltration Over Webhook | sub-technique | Exfiltration | 1 | [[Exfiltration Over Webhook.md]] |
| T1568 | Dynamic Resolution | technique | Command and Control | 2 | [[Dynamic Resolution.md]] |
| T1568.001 | Fast Flux DNS | sub-technique | Command and Control | 0 | [[Fast Flux DNS.md]] |
| T1568.002 | Domain Generation Algorithms | sub-technique | Command and Control | 2 | [[Domain Generation Algorithms.md]] |
| T1568.003 | DNS Calculation | sub-technique | Command and Control | 0 | [[DNS Calculation.md]] |
| T1569 | System Services | technique | Execution | 4 | [[System Services.md]] |
| T1569.001 | Launchctl | sub-technique | Execution | 1 | [[Launchctl.md]] |
| T1569.002 | Service Execution | sub-technique | Execution | 3 | [[Service Execution.md]] |
| T1569.003 | Systemctl | sub-technique | Execution | 1 | [[Systemctl.md]] |
| T1570 | Lateral Tool Transfer | technique | Lateral Movement | 2 | [[Lateral Tool Transfer.md]] |
| T1571 | Non-Standard Port | technique | Command and Control | 2 | [[Non-Standard Port.md]] |
| T1572 | Protocol Tunneling | technique | Command and Control | 2 | [[Protocol Tunneling.md]] |
| T1573 | Encrypted Channel | technique | Command and Control | 2 | [[Encrypted Channel.md]] |
| T1573.001 | Symmetric Cryptography | sub-technique | Command and Control | 1 | [[Symmetric Cryptography.md]] |
| T1573.002 | Asymmetric Cryptography | sub-technique | Command and Control | 2 | [[Asymmetric Cryptography.md]] |
| T1574 | Hijack Execution Flow | technique | Persistence, Privilege Escalation, Defense Evasion | 10 | [[Hijack Execution Flow.md]] |
| T1574.001 | DLL | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 5 | [[DLL.md]] |
| T1574.004 | Dylib Hijacking | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 1 | [[Dylib Hijacking.md]] |
| T1574.005 | Executable Installer File Permissions Weakness | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[Executable Installer File Permissions Weakness.md]] |
| T1574.006 | Dynamic Linker Hijacking | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 2 | [[Dynamic Linker Hijacking.md]] |
| T1574.007 | Path Interception by PATH Environment Variable | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[Path Interception by PATH Environment Variable.md]] |
| T1574.008 | Path Interception by Search Order Hijacking | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[Path Interception by Search Order Hijacking.md]] |
| T1574.009 | Path Interception by Unquoted Path | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[Path Interception by Unquoted Path.md]] |
| T1574.010 | Services File Permissions Weakness | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[Services File Permissions Weakness.md]] |
| T1574.011 | Services Registry Permissions Weakness | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 1 | [[Services Registry Permissions Weakness.md]] |
| T1574.012 | COR_PROFILER | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 3 | [[COR_PROFILER.md]] |
| T1574.013 | KernelCallbackTable | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 1 | [[KernelCallbackTable.md]] |
| T1574.014 | AppDomainManager | sub-technique | Persistence, Privilege Escalation, Defense Evasion | 1 | [[AppDomainManager.md]] |
| T1578 | Modify Cloud Compute Infrastructure | technique | Defense Evasion | 2 | [[Modify Cloud Compute Infrastructure.md]] |
| T1578.001 | Create Snapshot | sub-technique | Defense Evasion | 2 | [[Create Snapshot.md]] |
| T1578.002 | Create Cloud Instance | sub-technique | Defense Evasion | 2 | [[Create Cloud Instance.md]] |
| T1578.003 | Delete Cloud Instance | sub-technique | Defense Evasion | 2 | [[Delete Cloud Instance.md]] |
| T1578.004 | Revert Cloud Instance | sub-technique | Defense Evasion | 0 | [[Revert Cloud Instance.md]] |
| T1578.005 | Modify Cloud Compute Configurations | sub-technique | Defense Evasion | 2 | [[Modify Cloud Compute Configurations.md]] |
| T1580 | Cloud Infrastructure Discovery | technique | Discovery | 1 | [[Cloud Infrastructure Discovery.md]] |
| T1583 | Acquire Infrastructure | technique | Resource Development | 1 | [[Acquire Infrastructure.md]] |
| T1583.001 | Domains | sub-technique | Resource Development | 1 | [[Domains - T1583.001.md]] |
| T1583.002 | DNS Server | sub-technique | Resource Development | 1 | [[DNS Server - T1583.002.md]] |
| T1583.003 | Virtual Private Server | sub-technique | Resource Development | 1 | [[Virtual Private Server - T1583.003.md]] |
| T1583.004 | Server | sub-technique | Resource Development | 1 | [[Server - T1583.004.md]] |
| T1583.005 | Botnet | sub-technique | Resource Development | 1 | [[Botnet - T1583.005.md]] |
| T1583.006 | Web Services | sub-technique | Resource Development | 1 | [[Web Services - T1583.006.md]] |
| T1583.007 | Serverless | sub-technique | Resource Development | 1 | [[Serverless - T1583.007.md]] |
| T1583.008 | Malvertising | sub-technique | Resource Development | 1 | [[Malvertising.md]] |
| T1584 | Compromise Infrastructure | technique | Resource Development | 1 | [[Compromise Infrastructure.md]] |
| T1584.001 | Domains | sub-technique | Resource Development | 1 | [[Domains - T1584.001.md]] |
| T1584.002 | DNS Server | sub-technique | Resource Development | 1 | [[DNS Server - T1584.002.md]] |
| T1584.003 | Virtual Private Server | sub-technique | Resource Development | 1 | [[Virtual Private Server - T1584.003.md]] |
| T1584.004 | Server | sub-technique | Resource Development | 1 | [[Server - T1584.004.md]] |
| T1584.005 | Botnet | sub-technique | Resource Development | 1 | [[Botnet - T1584.005.md]] |
| T1584.006 | Web Services | sub-technique | Resource Development | 1 | [[Web Services - T1584.006.md]] |
| T1584.007 | Serverless | sub-technique | Resource Development | 1 | [[Serverless - T1584.007.md]] |
| T1584.008 | Network Devices | sub-technique | Resource Development | 1 | [[Network Devices.md]] |
| T1585 | Establish Accounts | technique | Resource Development | 1 | [[Establish Accounts.md]] |
| T1585.001 | Social Media Accounts | sub-technique | Resource Development | 1 | [[Social Media Accounts - T1585.001.md]] |
| T1585.002 | Email Accounts | sub-technique | Resource Development | 1 | [[Email Accounts - T1585.002.md]] |
| T1585.003 | Cloud Accounts | sub-technique | Resource Development | 1 | [[Cloud Accounts - T1585.003.md]] |
| T1586 | Compromise Accounts | technique | Resource Development | 1 | [[Compromise Accounts.md]] |
| T1586.001 | Social Media Accounts | sub-technique | Resource Development | 1 | [[Social Media Accounts - T1586.001.md]] |
| T1586.002 | Email Accounts | sub-technique | Resource Development | 1 | [[Email Accounts - T1586.002.md]] |
| T1586.003 | Cloud Accounts | sub-technique | Resource Development | 1 | [[Cloud Accounts - T1586.003.md]] |
| T1587 | Develop Capabilities | technique | Resource Development | 1 | [[Develop Capabilities.md]] |
| T1587.001 | Malware | sub-technique | Resource Development | 1 | [[Malware - T1587.001.md]] |
| T1587.002 | Code Signing Certificates | sub-technique | Resource Development | 1 | [[Code Signing Certificates - T1587.002.md]] |
| T1587.003 | Digital Certificates | sub-technique | Resource Development | 1 | [[Digital Certificates - T1587.003.md]] |
| T1587.004 | Exploits | sub-technique | Resource Development | 1 | [[Exploits - T1587.004.md]] |
| T1588 | Obtain Capabilities | technique | Resource Development | 1 | [[Obtain Capabilities.md]] |
| T1588.001 | Malware | sub-technique | Resource Development | 1 | [[Malware - T1588.001.md]] |
| T1588.002 | Tool | sub-technique | Resource Development | 1 | [[Tool.md]] |
| T1588.003 | Code Signing Certificates | sub-technique | Resource Development | 1 | [[Code Signing Certificates - T1588.003.md]] |
| T1588.004 | Digital Certificates | sub-technique | Resource Development | 1 | [[Digital Certificates - T1588.004.md]] |
| T1588.005 | Exploits | sub-technique | Resource Development | 1 | [[Exploits - T1588.005.md]] |
| T1588.006 | Vulnerabilities | sub-technique | Resource Development | 1 | [[Vulnerabilities.md]] |
| T1588.007 | Artificial Intelligence | sub-technique | Resource Development | 1 | [[Artificial Intelligence.md]] |
| T1589 | Gather Victim Identity Information | technique | Reconnaissance | 1 | [[Gather Victim Identity Information.md]] |
| T1589.001 | Credentials | sub-technique | Reconnaissance | 1 | [[Credentials.md]] |
| T1589.002 | Email Addresses | sub-technique | Reconnaissance | 1 | [[Email Addresses.md]] |
| T1589.003 | Employee Names | sub-technique | Reconnaissance | 1 | [[Employee Names.md]] |
| T1590 | Gather Victim Network Information | technique | Reconnaissance | 1 | [[Gather Victim Network Information.md]] |
| T1590.001 | Domain Properties | sub-technique | Reconnaissance | 1 | [[Domain Properties.md]] |
| T1590.002 | DNS | sub-technique | Reconnaissance | 1 | [[DNS - T1590.002.md]] |
| T1590.003 | Network Trust Dependencies | sub-technique | Reconnaissance | 1 | [[Network Trust Dependencies.md]] |
| T1590.004 | Network Topology | sub-technique | Reconnaissance | 1 | [[Network Topology.md]] |
| T1590.005 | IP Addresses | sub-technique | Reconnaissance | 1 | [[IP Addresses.md]] |
| T1590.006 | Network Security Appliances | sub-technique | Reconnaissance | 1 | [[Network Security Appliances.md]] |
| T1591 | Gather Victim Org Information | technique | Reconnaissance | 1 | [[Gather Victim Org Information.md]] |
| T1591.001 | Determine Physical Locations | sub-technique | Reconnaissance | 1 | [[Determine Physical Locations.md]] |
| T1591.002 | Business Relationships | sub-technique | Reconnaissance | 1 | [[Business Relationships.md]] |
| T1591.003 | Identify Business Tempo | sub-technique | Reconnaissance | 1 | [[Identify Business Tempo.md]] |
| T1591.004 | Identify Roles | sub-technique | Reconnaissance | 1 | [[Identify Roles.md]] |
| T1592 | Gather Victim Host Information | technique | Reconnaissance | 1 | [[Gather Victim Host Information.md]] |
| T1592.001 | Hardware | sub-technique | Reconnaissance | 1 | [[Hardware.md]] |
| T1592.002 | Software | sub-technique | Reconnaissance | 1 | [[Software.md]] |
| T1592.003 | Firmware | sub-technique | Reconnaissance | 1 | [[Firmware.md]] |
| T1592.004 | Client Configurations | sub-technique | Reconnaissance | 1 | [[Client Configurations.md]] |
| T1593 | Search Open Websites/Domains | technique | Reconnaissance | 2 | [[Search Open Websites - Domains.md]] |
| T1593.001 | Social Media | sub-technique | Reconnaissance | 1 | [[Social Media.md]] |
| T1593.002 | Search Engines | sub-technique | Reconnaissance | 1 | [[Search Engines.md]] |
| T1593.003 | Code Repositories | sub-technique | Reconnaissance | 2 | [[Code Repositories - T1593.003.md]] |
| T1594 | Search Victim-Owned Websites | technique | Reconnaissance | 1 | [[Search Victim-Owned Websites.md]] |
| T1595 | Active Scanning | technique | Reconnaissance | 1 | [[Active Scanning.md]] |
| T1595.001 | Scanning IP Blocks | sub-technique | Reconnaissance | 1 | [[Scanning IP Blocks.md]] |
| T1595.002 | Vulnerability Scanning | sub-technique | Reconnaissance | 1 | [[Vulnerability Scanning.md]] |
| T1595.003 | Wordlist Scanning | sub-technique | Reconnaissance | 2 | [[Wordlist Scanning.md]] |
| T1596 | Search Open Technical Databases | technique | Reconnaissance | 1 | [[Search Open Technical Databases.md]] |
| T1596.001 | DNS/Passive DNS | sub-technique | Reconnaissance | 1 | [[DNS - Passive DNS.md]] |
| T1596.002 | WHOIS | sub-technique | Reconnaissance | 1 | [[WHOIS.md]] |
| T1596.003 | Digital Certificates | sub-technique | Reconnaissance | 1 | [[Digital Certificates - T1596.003.md]] |
| T1596.004 | CDNs | sub-technique | Reconnaissance | 1 | [[CDNs.md]] |
| T1596.005 | Scan Databases | sub-technique | Reconnaissance | 1 | [[Scan Databases.md]] |
| T1597 | Search Closed Sources | technique | Reconnaissance | 1 | [[Search Closed Sources.md]] |
| T1597.001 | Threat Intel Vendors | sub-technique | Reconnaissance | 1 | [[Threat Intel Vendors.md]] |
| T1597.002 | Purchase Technical Data | sub-technique | Reconnaissance | 1 | [[Purchase Technical Data.md]] |
| T1598 | Phishing for Information | technique | Reconnaissance | 2 | [[Phishing for Information.md]] |
| T1598.001 | Spearphishing Service | sub-technique | Reconnaissance | 1 | [[Spearphishing Service.md]] |
| T1598.002 | Spearphishing Attachment | sub-technique | Reconnaissance | 2 | [[Spearphishing Attachment - T1598.002.md]] |
| T1598.003 | Spearphishing Link | sub-technique | Reconnaissance | 2 | [[Spearphishing Link - T1598.003.md]] |
| T1598.004 | Spearphishing Voice | sub-technique | Reconnaissance | 1 | [[Spearphishing Voice - T1598.004.md]] |
| T1599 | Network Boundary Bridging | technique | Defense Evasion | 5 | [[Network Boundary Bridging.md]] |
| T1599.001 | Network Address Translation Traversal | sub-technique | Defense Evasion | 5 | [[Network Address Translation Traversal.md]] |
| T1600 | Weaken Encryption | technique | Defense Evasion | 0 | [[Weaken Encryption.md]] |
| T1600.001 | Reduce Key Space | sub-technique | Defense Evasion | 0 | [[Reduce Key Space.md]] |
| T1600.002 | Disable Crypto Hardware | sub-technique | Defense Evasion | 0 | [[Disable Crypto Hardware.md]] |
| T1601 | Modify System Image | technique | Defense Evasion | 6 | [[Modify System Image.md]] |
| T1601.001 | Patch System Image | sub-technique | Defense Evasion | 6 | [[Patch System Image.md]] |
| T1601.002 | Downgrade System Image | sub-technique | Defense Evasion | 6 | [[Downgrade System Image.md]] |
| T1602 | Data from Configuration Repository | technique | Collection | 6 | [[Data from Configuration Repository.md]] |
| T1602.001 | SNMP (MIB Dump) | sub-technique | Collection | 6 | [[SNMP (MIB Dump).md]] |
| T1602.002 | Network Device Configuration Dump | sub-technique | Collection | 6 | [[Network Device Configuration Dump.md]] |
| T1606 | Forge Web Credentials | technique | Credential Access | 4 | [[Forge Web Credentials.md]] |
| T1606.001 | Web Cookies | sub-technique | Credential Access | 2 | [[Web Cookies.md]] |
| T1606.002 | SAML Tokens | sub-technique | Credential Access | 4 | [[SAML Tokens.md]] |
| T1608 | Stage Capabilities | technique | Resource Development | 1 | [[Stage Capabilities.md]] |
| T1608.001 | Upload Malware | sub-technique | Resource Development | 1 | [[Upload Malware.md]] |
| T1608.002 | Upload Tool | sub-technique | Resource Development | 1 | [[Upload Tool.md]] |
| T1608.003 | Install Digital Certificate | sub-technique | Resource Development | 1 | [[Install Digital Certificate.md]] |
| T1608.004 | Drive-by Target | sub-technique | Resource Development | 1 | [[Drive-by Target.md]] |
| T1608.005 | Link Target | sub-technique | Resource Development | 1 | [[Link Target.md]] |
| T1608.006 | SEO Poisoning | sub-technique | Resource Development | 1 | [[SEO Poisoning.md]] |
| T1609 | Container Administration Command | technique | Execution | 5 | [[Container Administration Command.md]] |
| T1610 | Deploy Container | technique | Execution, Defense Evasion | 4 | [[Deploy Container.md]] |
| T1611 | Escape to Host | technique | Privilege Escalation | 5 | [[Escape to Host.md]] |
| T1612 | Build Image on Host | technique | Defense Evasion | 4 | [[Build Image on Host.md]] |
| T1613 | Container and Resource Discovery | technique | Discovery | 3 | [[Container and Resource Discovery.md]] |
| T1614 | System Location Discovery | technique | Discovery | 0 | [[System Location Discovery.md]] |
| T1614.001 | System Language Discovery | sub-technique | Discovery | 0 | [[System Language Discovery.md]] |
| T1615 | Group Policy Discovery | technique | Discovery | 0 | [[Group Policy Discovery.md]] |
| T1619 | Cloud Storage Object Discovery | technique | Discovery | 1 | [[Cloud Storage Object Discovery.md]] |
| T1620 | Reflective Code Loading | technique | Defense Evasion | 0 | [[Reflective Code Loading.md]] |
| T1621 | Multi-Factor Authentication Request Generation | technique | Credential Access | 3 | [[Multi-Factor Authentication Request Generation.md]] |
| T1622 | Debugger Evasion | technique | Defense Evasion, Discovery | 0 | [[Debugger Evasion.md]] |
| T1647 | Plist File Modification | technique | Defense Evasion | 1 | [[Plist File Modification.md]] |
| T1648 | Serverless Execution | technique | Execution | 2 | [[Serverless Execution.md]] |
| T1649 | Steal or Forge Authentication Certificates | technique | Credential Access | 4 | [[Steal or Forge Authentication Certificates.md]] |
| T1650 | Acquire Access | technique | Resource Development | 1 | [[Acquire Access.md]] |
| T1651 | Cloud Administration Command | technique | Execution | 1 | [[Cloud Administration Command.md]] |
| T1652 | Device Driver Discovery | technique | Discovery | 0 | [[Device Driver Discovery.md]] |
| T1653 | Power Settings | technique | Persistence | 1 | [[Power Settings.md]] |
| T1654 | Log Enumeration | technique | Discovery | 1 | [[Log Enumeration.md]] |
| T1656 | Impersonation | technique | Defense Evasion | 2 | [[Impersonation.md]] |
| T1657 | Financial Theft | technique | Impact | 2 | [[Financial Theft.md]] |
| T1659 | Content Injection | technique | Initial Access, Command and Control | 2 | [[Content Injection.md]] |
| T1665 | Hide Infrastructure | technique | Command and Control | 0 | [[Hide Infrastructure.md]] |
| T1666 | Modify Cloud Resource Hierarchy | technique | Defense Evasion | 3 | [[Modify Cloud Resource Hierarchy.md]] |
| T1667 | Email Bombing | technique | Impact | 2 | [[Email Bombing.md]] |
| T1668 | Exclusive Control | technique | Persistence | 0 | [[Exclusive Control.md]] |
| T1669 | Wi-Fi Networks | technique | Initial Access | 3 | [[Wi-Fi Networks.md]] |
| T1671 | Cloud Application Integration | technique | Persistence | 2 | [[Cloud Application Integration.md]] |
| T1672 | Email Spoofing | technique | Defense Evasion | 1 | [[Email Spoofing.md]] |
| T1673 | Virtual Machine Discovery | technique | Discovery | 0 | [[Virtual Machine Discovery.md]] |
| T1674 | Input Injection | technique | Execution | 2 | [[Input Injection.md]] |
| T1675 | ESXi Administration Command | technique | Execution | 1 | [[ESXi Administration Command.md]] |
| T1677 | Poisoned Pipeline Execution | technique | Execution | 2 | [[Poisoned Pipeline Execution.md]] |
| T1678 | Delay Execution | technique | Defense Evasion | 0 | [[Delay Execution.md]] |
| T1679 | Selective Exclusion | technique | Defense Evasion | 0 | [[Selective Exclusion.md]] |
| T1680 | Local Storage Discovery | technique | Discovery | 0 | [[Local Storage Discovery.md]] |
| T1681 | Search Threat Vendor Data | technique | Reconnaissance | 1 | [[Search Threat Vendor Data.md]] |

