# SecureWatch

SecureWatch is a managed security service project built around Wazuh, Shuffle, DFIR-IRIS, Grafana and Telegram. It collects security events from customer computers, enriches and prioritises alerts, automates containment, and gives each customer a private dashboard and a Telegram mini app. The demonstration ran two customers, ABC-Group and DEF-Bank, on one Wazuh cluster.

The project is complete and the AWS lab that hosted it was shut down on 23 December 2026. This repository keeps the final report, the infrastructure as code and the captured server configuration.

## Report

[SecureWatch - Final Report.pdf](report/SecureWatch%20-%20Final%20Report.pdf) is the 56-page capstone report. Chapter 7 covers the architecture and Chapter 8 the detection and response workflow.

## How it works

1. Wazuh agents on customer computers send events to the Wazuh cluster, which applies detection rules and stores alerts.
2. Shuffle receives each alert, looks up addresses in AbuseIPDB and file hashes in VirusTotal, sets severity, opens DFIR-IRIS alerts and cases, and sends the Telegram messages.
3. Matching rules trigger a Wazuh active response, such as blocking an address or removing a file.
4. Grafana and the Telegram mini app show each customer only its own alerts.

## Technologies

| Technology | What it does |
|---|---|
| Wazuh | Security monitoring. Agents send events to the manager cluster, which applies detection rules, stores alerts in the indexer and runs active responses. |
| Shuffle | Automation and response. It receives Wazuh alerts, enriches them with AbuseIPDB and VirusTotal, sets severity and sends the IRIS and Telegram calls. |
| DFIR-IRIS | Incident case management. It stores every alert and opens a case for Critical alerts, with notes, assets, timeline and evidence. |
| Grafana | Dashboards. It reads the Wazuh indexer and shows each customer its own organisation, datasource and dashboard. |
| Telegram | Notification and chat. It delivers alerts to customer chats and the SOC group, and hosts the mini app. |
| SecureWatch mini app | A Node.js web app inside Telegram. It shows each customer its own alerts and lets them answer Not us, This was us or Contact SOC. |
| WireGuard | An optional encrypted tunnel from the Wazuh host to the team web server. It is not part of the alert path. |

## Repository layout

| Path | What it is |
|---|---|
| [report/](report/) | The final report PDF. |
| [docs/infrastructure-record.md](docs/infrastructure-record.md) | A short record of the AWS hosts and network used for the project. |
| [infrastructure/README.md](infrastructure/README.md) | Steps and commands to rebuild the platform. |
| [infrastructure/terraform/](infrastructure/terraform/) | Terraform for the EC2 hosts and network. |
| [infrastructure/host-config/](infrastructure/host-config/) | Captured Wazuh, Grafana, Shuffle, DFIR-IRIS and mini app configuration. |

## Rebuild

Terraform creates three empty Ubuntu 24.04 hosts. The services are installed by hand from the captured files. Full steps and commands, including replacing the `CHANGE_ME_*` placeholders with your own values, are in [infrastructure/README.md](infrastructure/README.md).
