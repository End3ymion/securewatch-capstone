# Host configuration

These folders are the sanitized configuration that was pulled from the three servers on 23 December 2026, before they were shut down. They are not an installer. They record what ran on each host so it can be rebuilt or audited.

| Folder | Host | What it holds |
|---|---|---|
| `wazuh-server/` | Wazuh server, m5.xlarge, 100 GiB gp3 | The Wazuh 4.14.9 multi-node Docker deployment, manager and worker configs, indexer and dashboard configs, custom rules and decoders, active-response config, agent list, indexer security roles and Wazuh API roles and users. |
| `grafana-server/` | Grafana server, t3.small, 20 GiB gp3 | The Grafana Docker Compose file, the API export of organisations, datasources and dashboards, and the SecureWatch Telegram mini app source. |
| `internal-tools-server/` | InternalTools server, m7i.xlarge, 50 GiB gp3, no public IP | The Shuffle Docker Compose file, the live Shuffle workflow exported from the Shuffle OpenSearch `workflow-000001` index, the DFIR-IRIS Compose files, the local IRIS UI patches and postgres/IRIS `.env` template. |

## Folder map

| Path | Contents |
|---|---|
| `wazuh-server/wazuh-docker/` | The Wazuh Docker tree captured from `~/wazuh-docker`: `.env.example`, `multi-node/docker-compose.yml`, certificate generator, and the manager, worker, indexer, dashboard and nginx configuration. |
| `wazuh-server/container-config/` | Files copied out of the running manager containers: custom rules and decoders, `ar.conf`, manager and worker `ossec.conf`, `agent-list.txt` and `docker-inventory.txt`. |
| `wazuh-server/security/indexer/` | Indexer users, roles, role mappings and action groups exported from the Wazuh indexer security API. |
| `wazuh-server/security/wazuh-api/` | Wazuh API roles, users and policies exported from the Wazuh API on port 55000. |
| `wazuh-server/wireguard/` | `wg0.conf` with the private key replaced by `CHANGE_ME_WG_PRIVATE_KEY`. |
| `grafana-server/docker/` | Grafana Compose file, `.env.example` and the indexer `root-ca.pem`. |
| `grafana-server/grafana-export/` | The API export of organisations, datasources and dashboards, kept per organisation. |
| `grafana-server/miniapp/` | Source of the SecureWatch Telegram mini app: `server.js`, `public/index.html`, Dockerfile, Caddyfile, Compose file, `alerts.json` and `tenants.example.json`. |
| `grafana-server/docker-inventory.txt` | The containers and images that were running on the host. |
| `internal-tools-server/shuffle/` | Shuffle Compose file, `.env.example` and the live `shuffle-workflow.json`. |
| `internal-tools-server/iris/` | DFIR-IRIS Compose files, `.env.example`, the modified files under `patches/` and the upstream versions under `patches-orig/`. |
| `internal-tools-server/docker-inventory.txt` | The containers and images that were running on the host. |

## Reading the capture

- `.env.example` files carry the same keys as the live `.env` with secret values replaced by `CHANGE_ME_*` tokens. Supply your own values if you rebuild.
- `wazuh-server/wazuh-docker/` mirrors the layout on the host. `container-config/` was copied out of the Docker containers, and `security/` was exported from the Wazuh indexer and Wazuh API security endpoints.
- `grafana-server/grafana-export/` was exported through the Grafana API per organisation. Dashboards keep their original UIDs and titles, including earlier copies that were left in the organisation.
- `internal-tools-server/shuffle/shuffle-workflow.json` is the workflow named "Capstone 2" (id `d9311077-2430-4a03-b523-1cc47203d175`), last edited on 13 December 2026. Workflow variables that held keys, the bot token, the Wazuh password and chat IDs are placeholders.
- `internal-tools-server/iris/patches/` holds the modified IRIS frontend files, and `patches-orig/` holds the upstream versions they replaced. `docker-compose.base.yml.bak-utc7b` is the backup taken before the timezone fix.

Secrets were removed. All placeholders start with `CHANGE_ME`. List them with `grep -rn CHANGE_ME .` and replace them with [replace-placeholders.sh](../replace-placeholders.sh) or by hand.
