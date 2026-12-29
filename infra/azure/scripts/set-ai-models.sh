#!/usr/bin/env bash
# Tell a running worker VM which model does each AI job (D58, D67). A VM keeps the settings it was
# built with, so Terraform's ai_models alone does not reach it. Keep both lists the same. Run it on
# both VMs with `az vm run-command invoke ... --scripts @set-ai-models.sh`, then release.
# It can be run again at any time. Store the keys first: a worker refuses to start without them.
set -euo pipefail
dir="${ADAURA_CONFIG_DIR:-/etc/adaura}"

for name in gemini-api-key cloudflare-account-id cloudflare-api-token; do
  grep -Eq "^SECRETS=.*[\" ]${name}[\" ]" "$dir/site.env" ||
    sed -i "s/^SECRETS=\"\(.*\)\"\$/SECRETS=\"\1 ${name}\"/" "$dir/site.env"
done

sed -i -E '/^ADAURA_AI_(PLAN|COPY|REVIEW|FASHION_MODEL|FITTING|VISUAL|EDIT)=/d' "$dir/config.env"
[ -z "$(tail -c1 "$dir/config.env")" ] || echo >> "$dir/config.env"
cat >> "$dir/config.env" <<'MODELS'
ADAURA_AI_PLAN=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_COPY=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_REVIEW=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_FASHION_MODEL=cloudflare:flux-2-klein-4b,cloudflare:flux-1-schnell
ADAURA_AI_FITTING=cloudflare:flux-2-klein-4b
ADAURA_AI_VISUAL=cloudflare:flux-2-klein-4b
ADAURA_AI_EDIT=cloudflare:flux-2-klein-4b
MODELS

grep "^SECRETS=" "$dir/site.env"
grep "^ADAURA_AI_" "$dir/config.env"
