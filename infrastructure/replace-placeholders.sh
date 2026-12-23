#!/usr/bin/env bash
# Replace the CHANGE_ME placeholders in infrastructure/ with your own values.
# Edit the values on the right of each replace line, then run from the repo root:
#   bash infrastructure/replace-placeholders.sh
set -euo pipefail
cd "$(dirname "$0")/.."

replace() {
  grep -rl --exclude='*.md' --exclude='replace-placeholders.sh' "$1" infrastructure |
    xargs -r sed -i "s|$1|$2|g"
}

# Wazuh
replace CHANGE_ME_INDEXER_PASSWORD 'your-indexer-password'
replace CHANGE_ME_API_PASSWORD 'your-api-password'
replace CHANGE_ME_DASHBOARD_PASSWORD 'your-dashboard-password'
replace CHANGE_ME_WAZUH_PUBLIC_IP '203.0.113.10'
replace CHANGE_ME_INDEXER_HASH_ADMIN 'bcrypt-hash-for-admin'
replace CHANGE_ME_INDEXER_HASH_KIBANASERVER 'bcrypt-hash-for-kibanaserver'
replace CHANGE_ME_INDEXER_HASH_KIBANARO 'bcrypt-hash-for-kibanaro'
replace CHANGE_ME_INDEXER_HASH_LOGSTASH 'bcrypt-hash-for-logstash'
replace CHANGE_ME_INDEXER_HASH_READALL 'bcrypt-hash-for-readall'
replace CHANGE_ME_INDEXER_HASH_SNAPSHOTRESTORE 'bcrypt-hash-for-snapshotrestore'
replace CHANGE_ME_CLUSTER_KEY 'your-cluster-key'
replace CHANGE_ME_WAZUH_PASSWORD 'your-wazuh-api-password'
replace CHANGE_ME_WG_PRIVATE_KEY 'your-wireguard-private-key'

# Grafana and mini app
replace CHANGE_ME_GRAFANA_ADMIN_PASSWORD 'your-grafana-password'
replace CHANGE_ME_GRAFANA_PUBLIC_IP '203.0.113.10'

# DFIR-IRIS
replace CHANGE_ME_POSTGRES_PASSWORD 'your-iris-db-password'
replace CHANGE_ME_POSTGRES_ADMIN_PASSWORD 'your-postgres-admin-password'
replace CHANGE_ME_IRIS_SECRET_KEY 'your-iris-secret-key'
replace CHANGE_ME_IRIS_SECURITY_PASSWORD_SALT 'your-iris-salt'
replace CHANGE_ME_IRIS_ADM_PASSWORD 'your-iris-admin-password'
replace CHANGE_ME_IRIS_ADM_API_KEY 'your-iris-api-key'

# Shuffle and the workflow
replace CHANGE_ME_SHUFFLE_DEFAULT_PASSWORD 'your-shuffle-default-password'
replace CHANGE_ME_SHUFFLE_DEFAULT_APIKEY 'your-shuffle-api-key'
replace CHANGE_ME_SHUFFLE_ENCRYPTION_MODIFIER 'your-shuffle-encryption-modifier'
replace CHANGE_ME_SHUFFLE_OPENSEARCH_PASSWORD 'your-shuffle-opensearch-password'
replace CHANGE_ME_OPENSEARCH_INITIAL_ADMIN_PASSWORD 'your-opensearch-admin-password'
replace CHANGE_ME_VT_KEY 'your-virustotal-key'
replace CHANGE_ME_ABUSE_KEY 'your-abuseipdb-key'
replace CHANGE_ME_IRIS_KEY 'your-iris-shuffle-key'
replace CHANGE_ME_TG_TOKEN '1234567890:your-bot-token'
replace CHANGE_ME_MINIAPP_KEY 'your-miniapp-key'
replace CHANGE_ME_ABC_GROUP_CHAT_ID '-1001234567890'
replace CHANGE_ME_DEF_BANK_CHAT_ID '-1001234567891'
replace CHANGE_ME_SOC_CHAT_ID '-1001234567892'

# Terraform
replace CHANGE_ME_SSH_PUBLIC_KEY 'ssh-ed25519 AAAA... you@example.com'
