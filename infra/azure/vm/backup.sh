#!/usr/bin/env bash
# Nightly backup of the Supabase Free project, which keeps none (D45). Runs on VM-A.
#  1. pg_dump of the app schemas and storage    -> backups/db/<date>.dump (kept 14 days)
#  2. new or changed private Storage objects     -> backups/files/<path> (versioned 14 days)
#  3. one "supabase usage" line for the storage alert (70% of the free 1 GB)
set -euo pipefail
. /etc/adaura/site.env
secret_key=$(sed -n 's/^ADAURA_SUPABASE_SECRET_KEY=//p' /run/adaura/env)
bucket=adaura-private
day=$(date -u +%Y-%m-%d)
work=$(mktemp -d /var/tmp/adaura-backup.XXXXXX)
trap 'rm -rf "$work"' EXIT
manifest=/var/lib/adaura/backup-manifest
mkdir -p /var/lib/adaura && touch "$manifest"

storage_token=$(curl -sf -H Metadata:true \
  "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&client_id=${CLIENT_ID}&resource=https%3A%2F%2Fstorage.azure.com%2F" \
  | jq -r .access_token)
put_blob() {  # $1: local file, $2: blob name
  curl -sf -X PUT -H "Authorization: Bearer ${storage_token}" -H "x-ms-version: 2023-11-03" \
    -H "x-ms-blob-type: BlockBlob" --data-binary @"$1" \
    "https://${BACKUP_ACCOUNT}.blob.core.windows.net/backups/$2" >/dev/null
}

# 1. Database. backup-database-url is a session-pooler URL (IPv4) of a role that can read
#    every row; see DEPLOYMENT.md, "Backups".
db_url=$(cat /run/adaura/backup-database-url)
pg_dump "$db_url" --format=custom --no-owner --no-privileges --file "$work/db.dump" \
  --schema=adaura --schema=adaura_internal --schema=adaura_checkpoint --schema=storage
put_blob "$work/db.dump" "db/${day}.dump"
db_bytes=$(psql "$db_url" -Atc "select pg_database_size(current_database())")

# 2. Files. Folders come back with a null id; walk them.
list() {  # $1: prefix; prints one entry per line, 1000 per request
  local offset=0 page
  while :; do
    page=$(curl -sf -X POST -H "apikey: ${secret_key}" -H "Content-Type: application/json" \
      --data "$(jq -cn --arg p "$1" --argjson o "$offset" '{prefix: $p, limit: 1000, offset: $o}')" \
      "${SUPABASE_URL}/storage/v1/object/list/${bucket}")
    jq -c '.[]' <<<"$page"
    [ "$(jq length <<<"$page")" -lt 1000 ] && break
    offset=$((offset + 1000))
  done
}
walk() {  # $1: prefix; prints "path<TAB>updated_at<TAB>size"
  list "$1" | jq -r --arg p "$1" '
    if .id == null then "DIR\t\($p)\(.name)/"
    else "\($p)\(.name)\t\(.updated_at)\t\(.metadata.size // 0)" end' |
  while IFS=$'\t' read -r first second third; do
    if [ "$first" = DIR ]; then walk "$second"; else printf '%s\t%s\t%s\n' "$first" "$second" "$third"; fi
  done
}
walk "" > "$work/objects"
storage_bytes=0
copied=0
while IFS=$'\t' read -r path updated size; do
  storage_bytes=$((storage_bytes + size))
  if grep -qxF "${path}"$'\t'"${updated}" "$manifest"; then continue; fi
  curl -sf -H "apikey: ${secret_key}" -o "$work/object" \
    "${SUPABASE_URL}/storage/v1/object/${bucket}/${path}"
  put_blob "$work/object" "files/${path}"
  printf '%s\t%s\n' "$path" "$updated" >> "$manifest"
  copied=$((copied + 1))
done < "$work/objects"

jq -cn --argjson s "$storage_bytes" --argjson d "$db_bytes" --argjson c "$copied" \
  '{message: "supabase usage", storage_bytes: $s, database_bytes: $d, files_copied: $c}'
