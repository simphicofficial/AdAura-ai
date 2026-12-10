#!/usr/bin/env bash
# Run one image on this VM (D45).
#   deploy.sh <registry>/adaura-api@sha256:...   pull that image and (re)start the containers
#   deploy.sh --start                              at boot: start the recorded image, if any
# The release pipeline calls it through `az vm run-command` (no SSH).
set -euo pipefail
. /etc/adaura/site.env
cd /opt/adaura

if [ "${1:-}" != "--start" ]; then
  image="${1:?usage: deploy.sh <image@digest> | --start}"
  case "$image" in
    "${REGISTRY}"/*@sha256:*) ;;
    *) echo "refusing ${image}: only ${REGISTRY} images pinned by digest" >&2; exit 2 ;;
  esac
  /opt/adaura/fetch-secrets.sh
  # Sign in to the registry with the VM's identity; the token lives only for this pull.
  aad=$(curl -sf -H Metadata:true \
    "http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01&client_id=${CLIENT_ID}&resource=https%3A%2F%2Fmanagement.azure.com%2F" \
    | jq -r .access_token)
  refresh=$(curl -sf -X POST "https://${REGISTRY}/oauth2/exchange" \
    --data-urlencode grant_type=access_token --data-urlencode "service=${REGISTRY}" \
    --data-urlencode "access_token=${aad}" | jq -r .refresh_token)
  printf '%s' "$refresh" | docker login "$REGISTRY" -u 00000000-0000-0000-0000-000000000000 --password-stdin >/dev/null
  trap 'docker logout "$REGISTRY" >/dev/null 2>&1 || true' EXIT
  docker pull --quiet "$image"
  printf 'ADAURA_IMAGE=%s\n' "$image" > /etc/adaura/image.env
  if [ "$ROLE" = queue ]; then
    # A changed Redis password takes effect now; queue truth is in Postgres (D45).
    systemctl restart redis-server.service
  fi
fi

if [ ! -f /etc/adaura/image.env ]; then
  echo "no image deployed yet"
  exit 0
fi
docker compose --project-name adaura --file compose.yaml --env-file /etc/adaura/image.env \
  up --detach --remove-orphans
# Keep the 64 GB disk small: drop images no container uses after three days.
docker image prune --all --force --filter "until=72h" >/dev/null || true
echo "running $(cat /etc/adaura/image.env)"
