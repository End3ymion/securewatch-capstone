# Rebuild guide

Terraform creates the three Ubuntu 24.04 hosts. The services on them are installed by hand from the captured files.

| Folder | Contents |
|---|---|
| [terraform/](terraform/README.md) | Terraform for the EC2 layer: three instances, volumes, security groups, key pair and two Elastic IPs. |
| [host-config/](host-config/README.md) | Captured configuration for Wazuh, Grafana, Shuffle, DFIR-IRIS and the mini app. |

## Prerequisites

AWS CLI and Terraform 1.5 or newer, an SSH key pair, and Docker Engine with the Compose plugin on each host. The full platform also needs a Telegram bot and chat ids, VirusTotal and AbuseIPDB keys, and a domain for the mini app.

## Replace placeholders

No real credentials are committed. The secrets and host-specific values are `CHANGE_ME_*` placeholders in the captured files. Find them from the repository root:

```bash
grep -rn CHANGE_ME infrastructure
```

To replace them with your own values, edit the values in [replace-placeholders.sh](replace-placeholders.sh) and run it from the repository root:

```bash
bash infrastructure/replace-placeholders.sh
```

The script uses `sed` with `|` as the delimiter. If a value contains `|`, `&` or a backslash, escape it or edit the files by hand.

## 1. Create the hosts

```bash
cd infrastructure/terraform
cp terraform.tfvars.example terraform.tfvars   # replace CHANGE_ME_SSH_PUBLIC_KEY and restrict admin_cidr
terraform init && terraform apply
```

Reach the InternalTools host through a public host:

```bash
ssh -J ubuntu@<wazuh-public-ip> ubuntu@<internal-tools-private-ip>
```

## 2. Wazuh server

```bash
git clone https://github.com/wazuh/wazuh-docker.git ~/wazuh-docker
cp -r infrastructure/host-config/wazuh-server/wazuh-docker/multi-node ~/wazuh-docker/
cp infrastructure/host-config/wazuh-server/wazuh-docker/.env.example ~/wazuh-docker/.env
```

Replace the `CHANGE_ME_*` tokens in `multi-node/docker-compose.yml`, `wazuh.yml` and `internal_users.yml`, for example by editing and running [replace-placeholders.sh](replace-placeholders.sh), then start the stack:

```bash
cd ~/wazuh-docker/multi-node
docker compose -f generate-indexer-certs.yml run --rm generator
docker compose up -d
```

Load the captured rules, decoder and active-response config, then restart the manager:

```bash
docker cp <repo>/infrastructure/host-config/wazuh-server/container-config/. multi-node-wazuh.master-1:/tmp/
docker exec multi-node-wazuh.master-1 sh -c 'cp /tmp/local_rules.xml /tmp/1002*.xml /var/ossec/etc/rules/ && cp /tmp/local_decoder.xml /var/ossec/etc/decoders/ && cp /tmp/ar.conf /var/ossec/etc/shared/ar.conf && /var/ossec/bin/wazuh-control restart'
```

Register agents and tenant groups as described in report sections 7.8 and 7.9.

## 3. Grafana server

```bash
mkdir -p ~/grafana ~/securewatch-miniapp
cp -r infrastructure/host-config/grafana-server/docker ~/grafana/client-1
cp -r infrastructure/host-config/grafana-server/miniapp ~/securewatch-miniapp/securewatch-miniapp

cd ~/grafana/client-1
cp .env.example .env   # set CHANGE_ME_GRAFANA_ADMIN_PASSWORD
docker compose up -d
```

Set `extra_hosts` in the Compose file to the new Wazuh private IP. Recreate the organisations, datasources and dashboards from `infrastructure/host-config/grafana-server/grafana-export/`.

For the mini app:

```bash
cd ~/securewatch-miniapp/securewatch-miniapp
cp tenants.example.json tenants.json   # set the user ids and CHANGE_ME_GRAFANA_PUBLIC_IP
# create .env with the variables used in server.js
docker compose up -d --build
```

Point the domain at this host.

## 4. InternalTools server

**Shuffle:**

```bash
git clone https://github.com/frikky/Shuffle.git ~/Shuffle
cp infrastructure/host-config/internal-tools-server/shuffle/docker-compose.yml ~/Shuffle/
cp infrastructure/host-config/internal-tools-server/shuffle/.env.example ~/Shuffle/.env
cd ~/Shuffle
docker compose up -d
```

Import `infrastructure/host-config/internal-tools-server/shuffle/shuffle-workflow.json` and replace its `CHANGE_ME_*` tokens.

**DFIR-IRIS:**

```bash
git clone https://github.com/dfir-iris/iris-web.git ~/iris-web
cd ~/iris-web && git checkout v2.4.29
cp infrastructure/host-config/internal-tools-server/iris/docker-compose.yml .
cp infrastructure/host-config/internal-tools-server/iris/docker-compose.base.yml .
cp -r infrastructure/host-config/internal-tools-server/iris/patches .
cp infrastructure/host-config/internal-tools-server/iris/.env.example .env
docker compose -f docker-compose.yml up -d
```
