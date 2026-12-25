#!/usr/bin/env bash
# Every minute: send the containers' log lines, the backup job's lines and one resource line
# to Log Analytics (table AdauraVm_CL) with the VM's identity (D45). An agent would need
# 100+ MB of this 1 GiB VM.
set -euo pipefail
. /etc/adaura/site.env
state_dir=/var/lib/adaura
mkdir -p "$state_dir"
since=$(cat "$state_dir/logs-since" 2>/dev/null || date -u -d '-1 min' +%Y-%m-%dT%H:%M:%SZ)
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
host=$(hostname)
batch=$(mktemp /run/adaura/logs.XXXXXX)
trap 'rm -f "$batch"' EXIT

compose() {  # The Compose file does not load without the deployed image's name.
  docker compose --project-name adaura --file /opt/adaura/compose.yaml --env-file /etc/adaura/image.env "$@"
}
record() {  # stdin: raw lines; $1: service
  jq -Rc --arg s "$1" --arg c "$host" --arg t "$now" \
    '{TimeGenerated: $t, Computer: $c, Service: $s, RawData: .}'
}
{
  if [ -f /etc/adaura/image.env ]; then
    for service in $(compose config --services); do
      compose logs --no-color --no-log-prefix --since "$since" --until "$now" "$service" \
        2>/dev/null | record "$service"
    done
  fi
  journalctl --unit adaura-backup.service --since "$since" --until "$now" --output cat --quiet \
    2>/dev/null | record backup
  mem=$(awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{printf "%d", (t-a)*100/t}' /proc/meminfo)
  swap=$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{if (t>0) printf "%d", (t-f)*100/t; else print 0}' /proc/meminfo)
  disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
  jq -cn --argjson m "$mem" --argjson s "$swap" --argjson d "$disk" \
    '{message: "vm resources", mem_used_pct: $m, swap_used_pct: $s, disk_used_pct: $d}' | record vm
} > "$batch"

token=$(curl -sf -H Metadata:true \
  "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&client_id=${CLIENT_ID}&resource=https%3A%2F%2Fmonitor.azure.com" \
  | jq -r .access_token)
# The Logs Ingestion API takes up to 1 MB per call: send 500 records at a time.
jq -sc '. as $all | range(0; length; 500) as $i | $all[$i:$i+500]' "$batch" | while read -r chunk; do
  curl -sf -X POST -H "Authorization: Bearer ${token}" -H "Content-Type: application/json" \
    --data-binary "$chunk" \
    "${LOGS_ENDPOINT}/dataCollectionRules/${LOGS_RULE}/streams/Custom-AdauraVm_CL?api-version=2023-01-01"
done
echo "$now" > "$state_dir/logs-since"
