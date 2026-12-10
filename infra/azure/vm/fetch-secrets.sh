#!/usr/bin/env bash
# Read this VM's secrets from Key Vault with its managed identity (D45). Values go to /run
# (memory), readable by root (and Redis for its password), and never to logs. Compose passes
# them to the containers as environment variables, which Docker keeps in each container's
# root-only config on the OS disk (encrypted at rest by Azure).
set -euo pipefail
. /etc/adaura/site.env

token() {  # $1: resource
  curl -sf -H Metadata:true --retry 5 --retry-delay 3 \
    "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&client_id=${CLIENT_ID}&resource=$1" \
    | jq -r .access_token
}

vault_token=$(token "https%3A%2F%2Fvault.azure.net")
install -d -m 0751 /run/adaura
umask 077
env_file=$(mktemp /run/adaura/env.XXXXXX)
for name in $SECRETS; do
  value=$(curl -sf --retry 3 -H "Authorization: Bearer ${vault_token}" \
    "https://${VAULT}.vault.azure.net/secrets/${name}?api-version=7.4" | jq -r .value)
  case "$name" in
    redis-password)
      printf 'requirepass "%s"\n' "$value" > /run/adaura/redis-password.conf
      chgrp redis /run/adaura/redis-password.conf && chmod 0640 /run/adaura/redis-password.conf ;;
    backup-database-url)
      printf '%s' "$value" > /run/adaura/backup-database-url ;;
    *)
      printf 'ADAURA_%s=%s\n' "$(printf '%s' "$name" | tr 'a-z-' 'A-Z_')" "$value" >> "$env_file" ;;
  esac
done
mv -f "$env_file" /run/adaura/env
echo "secrets read: ${SECRETS}"
