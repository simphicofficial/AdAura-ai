# Deploying the AdAura backend (Azure for Students MVP)

**Status (10 December 2026):** the infrastructure is provisioned in **East Asia** (70 resources; a second plan shows no drift), and the Supabase project `adaura-mvp` is in **Singapore** (`tdevpzpwtlikyhknlsqp`). Both VMs finished cloud-init. Secrets, the GitHub environment and the first release are done (11 December 2026): the API is at `https://ca-adaura-mvp-api.icysea-cd413c33.eastasia.azurecontainerapps.io`. The Clerk webhook secret and the Vercel settings are still open (PROGRESS → Open follow-ups). The decision is [D45](ALIGNMENT.md); the approved plan with a reason for every practice is [AZURE-STUDENT-PLAN.md](deploy/AZURE-STUDENT-PLAN.md). The [GCP free-tier plan](deploy/GCP-FREE-TIER-PLAN.md) is kept as an alternative and is not active.

This runbook covers first setup, releases, rollback, secret rotation, backups and restore, logs and alerts, and the free limits. Commands are PowerShell on the owner's PC unless a step says otherwise.

## What runs where

| Process | Where | Size | Notes |
|---|---|---|---|
| FastAPI API | Azure Container Apps `ca-adaura-mvp-api` | 0.5 vCPU, 1 GiB, scale 0–1 | Managed HTTPS; probes on `/health`; multiple-revision mode for rollback |
| Redis (queues) | VM-A `vm-adaura-mvp-queue`, 10.20.1.10 | B2pts v2 (2 Arm vCPU, 1 GiB) | Ubuntu package; password; `noeviction`; AOF; reachable only from the API subnet and the VM subnet |
| Scheduler and batch worker | VM-A, Docker Compose | — | `compose.queue.yaml` |
| Interactive worker | VM-B `vm-adaura-mvp-media`, 10.20.1.11 | B2ats v2 (2 vCPU, 1 GiB) | `compose.media.yaml`; the publish worker joins in P4 |
| Postgres and files | Supabase Free project `adaura-mvp` (`tdevpzpwtlikyhknlsqp`) | — | Singapore (ap-southeast-1), about 35 ms from East Asia |
| Images | Azure Container Registry Standard | — | Pulled by managed identity; admin user off |
| Secrets | Key Vault `kv-adaura-mvp-<suffix>` | — | RBAC; one secret per value; each identity reads only its own |
| Logs | Log Analytics `log-adaura-mvp` | 0.15 GB/day cap | Container Apps logs, plus the VM table `AdauraVm_CL` |
| Backups | Storage account `stadauramvp<suffix>`, container `backups` | — | Nightly at 02:00 UTC from VM-A |

Every Python process runs the **same image digest**. The VMs have no public IP and no inbound rule. They reach the internet through the subnet's default outbound access and are administered only with `az vm run-command`.

Files:
- `infra/azure/terraform/`: all Azure resources.
- `infra/azure/vm/`: the cloud-init template, Compose files, `redis.conf` and the VM scripts.
- `infra/azure/scripts/`: the owner's one-time scripts.
- `.github/workflows/deploy.yml`: releases.

## Free amounts this design relies on (checked 10 December 2026)

| Item | Free amount | Period |
|---|---|---|
| Student credit | $100, no card. The subscription is **disabled at $0, never billed**. | 12 months |
| Linux VMs | 750 h a month **per size**: B1s, B2ats v2, B2pts v2. That is why VM-A and VM-B are different sizes. | 12 months |
| Container Apps | 180,000 vCPU-s, 360,000 GiB-s and 2 M requests a month | Always |
| Container Registry | One Standard registry | 12 months |
| Data out | First 100 GB a month | Always |
| Log Analytics | First 5 GB a month per billing account | Always |
| Not free | Public IPv4 (none used); Key Vault operations (cents); log alert rules (about $1–2 a month); Blob storage and managed disks (not on Microsoft's student pages, so **check the portal's Free services blade in step 0**) | — |

Expected use of the credit is $1–4 a month, about $8 at worst if the disks are billed. The budget emails at 50% and 100% of $6 a month.

**Rules to remember:**
- **The 90-day rule.** Azure for Students may remove resources after 90 days with no activity. Terraform rebuilds everything, and backups live in the storage account. Sign in to the portal at least once a month.
- **Month 12.** The free VMs and registry end after 12 months. Before then, renew the student offer if still eligible, or move to Pay-As-You-Go. A paid setup would run the workers on Container Apps with KEDA scaling.
- **Supabase Free.** It has 500 MB of database, **1 GB of files** and **no backups**, and it pauses after 7 idle days. The scheduler's queries keep it active; this is unverified until a quiet week passes. An alert fires at 70% of file storage.
- **AI models.** `ai_provider = "fixture"` answers every AI job with made-up results. To use a real model for one job, name it in `ai_models`, for example `ai_models = { plan = "gemini:gemini-3.5-flash-lite" }`; the API and both VMs get the same values. A backup follows after a comma: `plan = "gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite"` ([settings](DATA-AND-API.md#model-list-and-settings-d58)). Gemini's free tier has no image quota, and Google may use free-tier prompts, so send it test data only. Cloudflare pictures also work on the MVP test site since 29 December 2026 (D67): their two secrets are in Key Vault, and [Real AI models](#real-ai-models-on-the-mvp-d58-d67) has the steps. **Nothing else stops free models here:** the production guard does not cover the `mvp` environment.
- **Azure AI (Foundry) on the student subscription, checked 22 December 2026; nothing deployed.** Microsoft's [quota page](https://learn.microsoft.com/en-us/azure/foundry/openai/quotas-limits) fixes student subscriptions at Tier 0, with no increases: `gpt-4.1-mini` 200 requests and 200,000 tokens a minute, `text-embedding-3-small`, `o4-mini` (already past its retirement date) and `gpt-5-mini` at 0. No image model is in that table; student quota for FLUX and MAI-Image is unknown. Claude and other Marketplace models are excluded. The subscription's region policy allows Korea Central, UAE North, Malaysia West, Austria East and East Asia; `gpt-4.1-mini` GlobalStandard is listed in Korea Central and UAE North ($0.40 in, $1.60 out per 1M tokens; "Legacy", retires 14 April 2027). `Microsoft.CognitiveServices` is not registered, so real quota is unproven. Using it also needs a new AI adapter, because the app supports only Gemini. The credit terms say "most Azure products" and do not name Azure OpenAI.

## First setup

### 0. Owner only: account and checks

1. Activate **Azure for Students** from the GitHub Student Developer Pack and sign in to the portal.
2. Read your allowed regions under **Policy → Assignments → "Allowed resource deployment regions"**. Pick the first allowed region in this list, with its Supabase region:
   1. Central India ↔ ap-south-1 Mumbai.
   2. Southeast Asia ↔ ap-southeast-1 Singapore.
   3. West Europe or Germany West Central ↔ eu-central-1 Frankfurt.
   4. East US ↔ us-east-1 N. Virginia.
3. In **Subscriptions → Free services**, check and write down, with the date:
   - that B1s and B2ats v2 are offered in that region;
   - whether **P6 managed disks** and **Blob storage** appear;
   - the Log Analytics free amount.

   **What this subscription had (10 December 2026):** allowed regions Austria East, Korea Central, Malaysia West, UAE North and East Asia. No allowed region offers B1s. Only **East Asia** offers both B2ats v2 and B2pts v2 (Malaysia West and Austria East report B2ats v2 as "NotAvailableForSubscription"; Korea Central and UAE North offer neither). So the deployment is in East Asia with VM-A on **B2pts v2 (Arm)** and VM-B on B2ats v2, and Supabase is in Singapore, the nearest Supabase region. The release builds the image for amd64 and arm64, and Terraform picks the arm64 Ubuntu image for an Arm size. The disks are `StandardSSD_LRS` 32 GB, because the free P6 disks could not be confirmed.

   If P6 is not listed, set `os_disk_type = "StandardSSD_LRS"` and `os_disk_size_gb = 32`. If B2ats v2 is missing, use `media_vm_size = "Standard_B2pts_v2"` (Arm). CI must then build an arm64 image too; see Open follow-ups in PROGRESS.
4. Create a free Supabase project **`adaura-mvp`** in the matching region. Note its project ref and its **session pooler** host from **Connect** (the pooler is reachable over IPv4).
5. Use a Clerk **development** instance and a Paddle **sandbox**. Live money stays out (AGENTS.md).

### 1. Tools and sign-in

```powershell
winget install --source winget --id Microsoft.AzureCLI
```

```powershell
winget install --source winget --id Hashicorp.Terraform
```

```powershell
az login
```

`az login` opens the browser. The owner types the password and MFA; Claude never sees them.

### 2. Database

Apply the migrations to `adaura-mvp`, in order:
- **With the Supabase CLI:** `supabase db push --db-url "<postgres URL>" --yes` from `api/`.
- **Or with the pipeline:** add the `SUPABASE_MIGRATION_DB_URL` environment secret described in step 5.

Then, in the Supabase dashboard:
- **Storage** shows the private bucket `adaura-private`, created by migration `20261206184245_creative_assets.sql`.
- **Advisors** shows no security errors.

The migrations create the runtime roles `adaura_api` and `adaura_worker` without login; step 4 gives them passwords.

### 3. Terraform

```powershell
.\infra\azure\scripts\bootstrap-state.ps1 -SubscriptionId <subscription id> -Location <region>
```

This creates the state storage account and writes `infra/azure/terraform/backend.hcl` (git-ignored, no secret).

Copy `terraform.tfvars.example` to `terraform.tfvars` (git-ignored) and fill it in. Leave `api_image` out for now. Then, from `infra/azure/terraform`:

```powershell
terraform init -backend-config=backend.hcl
```

```powershell
terraform plan -out tfplan
```

Set `budget_start` to the first day of the current month. Read the plan before applying it. It creates:
- the resource group, VNet, NSG, two VMs, registry, Key Vault with placeholder secrets, Log Analytics and alerts;
- the backup storage, identities, the Container Apps environment and the budget.

It must not create a public IP.

```powershell
terraform apply tfplan
```

If the apply stops with a 403 on a Key Vault secret, the role it just gave you has not reached Key Vault yet. Wait two minutes, then run `terraform plan -out tfplan` and `terraform apply tfplan` again.

```powershell
terraform output github_variables
```

### 4. Secrets (owner only)

Three scripts set every secret without anyone seeing a value. Each value reaches the Azure or GitHub CLI through a temporary file that is deleted at once; nothing is printed or logged. They share helpers in `common.ps1`.

1. **Runtime passwords**, generated: `adaura_api`, `adaura_worker` and Redis. The URLs go to Key Vault, and the script prints `ALTER ROLE` statements that carry each password as a **SCRAM-SHA-256 verifier**, never as text. A verifier cannot be used to log in, so the SQL is safe to paste into the SQL editor or to run through the Supabase connector.

   ```powershell
   .\infra\azure\scripts\set-db-passwords.ps1 -VaultName <key_vault_name> -ProjectRef <ref> -PoolerHost <pooler host>
   ```

2. **Supabase admin password and secret key**, through the Management API. Supabase refuses `ALTER ROLE postgres` from SQL ("Only superusers can alter privileged roles"), so the script sets a generated password with `PATCH /v1/projects/{ref}/database/password`, stores its URL as `backup-database-url` and as the GitHub secret `SUPABASE_MIGRATION_DB_URL`, and creates a secret API key (`adaura_backend_<timestamp>`) for `supabase-secret-key`. It needs a Supabase CLI login, which the owner approves in the browser, and a GitHub CLI login that is an admin of the repository. Sign the CLI out afterwards:

   ```powershell
   npx -y supabase@latest login
   .\infra\azure\scripts\set-supabase-secrets.ps1 -VaultName <key_vault_name> -ProjectRef <ref> -PoolerHost <pooler host>
   npx -y supabase@latest logout --yes
   ```

3. **Clerk and Paddle secrets**, which only the owner can copy from a dashboard: hidden prompts, Enter to skip. They are the Clerk secret key and webhook secret, the Paddle **sandbox** API key (`pdl_sdbx_apikey_…`; the script and the settings refuse any other key) and the Paddle notification destination's secret key (D52). `-LocalEnv` also writes the Paddle key to `api/.env` for local tests. Never paste these into a chat or a ticket.

   ```powershell
   .\infra\azure\scripts\set-app-secrets.ps1 -VaultName <key_vault_name> -LocalEnv
   ```

4. **Paddle on a queue VM built before D52.** A VM keeps the secret list it was built with, so VM-A must be told once to read `paddle-api-key`. Run after `terraform apply` has created the secret and its read access; the next deploy then passes the key to the batch worker and the scheduler:

   ```powershell
   az vm run-command invoke -g <resource_group> -n <queue_vm> --command-id RunShellScript --scripts "grep -q paddle-api-key /etc/adaura/site.env || sed -i 's/^SECRETS=\"\(.*\)\"$/SECRETS=\"\1 paddle-api-key\"/' /etc/adaura/site.env; grep -c paddle-api-key /etc/adaura/site.env"
   ```

5. **New API settings reach users only through a release.** The API runs in Multiple revision mode, so a `terraform apply` that adds settings creates a new revision with **no traffic**, and restarting a revision does not add settings it was created without. Approve a Deploy run after such an apply; it builds a revision from the current template, smoke-tests it and moves traffic (16 December 2026: the Paddle settings went live this way). The same holds for the readiness probe (D79).

**If `az login` on a laptop fails with AADSTS530035** ("Access has been blocked by security defaults"; seen 16 December 2026 on an unregistered device on a new network), run the same steps in **Azure Cloud Shell** from the portal: Bash, "No storage account required", the subscription, and *untick* "Use an existing private virtual network". Upload `terraform.tfvars` and `backend.hcl`, clone the repository, and run `terraform init -backend-config=backend.hcl` and `terraform plan` there. Enter secrets with `read -rsp` into a `umask 077` temporary file passed to `az keyvault secret set --file`, then delete it. Do not turn off security defaults.

Any other secret can be set from a file, which keeps it out of the shell history:

```powershell
az keyvault secret set --vault-name <key_vault_name> --name <name> --file <path> --output none
```

The pooler host for `adaura-mvp` is `aws-0-ap-southeast-1.pooler.supabase.com`. A wrong shard answers "tenant/user not found", the right one "user not found" or "password authentication failed".

**GitHub CLI logins live in this app's private `%APPDATA%`** when Claude Code signs them in, so a script that writes a GitHub secret must run from the same app session, not from a separate terminal.

`clerk-jwt-key` is Clerk's **public** key, so it needs no owner step: it is built from `https://<instance>/.well-known/jwks.json` (PEM, RS256).

| Secret | Read by | Value |
|---|---|---|
| `database-url` | API | Set by the script (`adaura_api`) |
| `worker-database-url` | Both VMs | Set by the script (`adaura_worker`) |
| `redis-password`, `redis-url` | VM-A (password); API and both VMs (URL) | Set by the script |
| `supabase-secret-key` | API and both VMs | Set by `set-supabase-secrets.ps1` (a secret API key) |
| `clerk-jwt-key`, `clerk-secret-key`, `clerk-webhook-secret` | API | The Clerk development instance |
| `paddle-api-key` | API and VM-A | The Paddle **sandbox** API key (D52); without it billing answers 503 and Paddle events wait in the inbox |
| `paddle-webhook-secret` | API | The Paddle notification destination's secret key; without it `/v1/webhooks/paddle` answers 503 |
| `resend-api-key` | VM-A | Resend's "Sending access" key for the sending domain (D53). Store it before `email_provider` is `resend` |
| `resend-webhook-secret` | API | The Resend webhook's signing secret; without it `/v1/webhooks/resend` answers 503 |
| `gemini-api-key` | Both VMs | Only if `ai_models` names a `gemini:` model, and store it first: without it the workers refuse to start. Otherwise leave it `unset` |
| `backup-database-url` | VM-A | For now, the `postgres` session-pooler URL, because no read-only backup role exists yet (Open follow-ups) |

VMs read their secrets into `/run` (memory) at boot and before every deploy. Compose hands them to the containers as environment variables, which Docker keeps in each container's root-only config on the OS disk; Azure encrypts that disk at rest.

Terraform created every secret with the value `unset` and never changes the value afterwards. Settings treat `unset` as not set (`PLACEHOLDER` in `adaura/settings.py`): a required one stops the process at start, an optional one (the Clerk secret key and webhook secret) leaves that feature off. `ADAURA_ENVIRONMENT=mvp` also refuses to start a process that lacks a required setting, and names each missing one.

### 5. GitHub

0. Check the repository's OIDC subject format: `gh api repos/<owner>/<name>/actions/oidc/customization/sub`. If `use_immutable_subject` is true (GitHub's default for new repositories; true for `simphicofficial/AdAura-ai`), set `github_ids` in `terraform.tfvars` to the owner and repository IDs it shows and apply. Otherwise the release fails at `azure/login` with AADSTS700213 ("No matching federated identity record"), as the first release did on 10 December 2026.
1. Create the environment **`mvp`**, with the owner as **required reviewer** and only `main` allowed to deploy.
2. Add the `github_variables` output as **environment variables** of `mvp`. None of them is a secret.
3. Optional: add the environment secret `SUPABASE_MIGRATION_DB_URL` so the pipeline applies migrations. It is the `postgres` URL until a migration role exists.
4. Set the repository variable `AZURE_DEPLOY_ENABLED` to `true`. Until it is set, the Deploy workflow does nothing, which is why it is safe on `main` before Azure exists.

### 6. First release (two phases)

The Container Apps app is created only once an image exists.

1. Run **Deploy (Azure MVP)** by hand (workflow_dispatch) and approve it. It builds and pushes the image and deploys both VMs. It skips the API steps and prints the image digest in the run summary.
2. Set `api_image = "<that digest>"` in `terraform.tfvars`, then `terraform plan -out tfplan` and `terraform apply tfplan`. This creates the API app, gives the deployer `Contributor` on it and turns the log alerts on. They stay off until then, because there is no heartbeat before the first release.
3. Add `AZURE_API_APP` from `terraform output github_variables` to the `mvp` environment, then run the workflow again. From now on every green push to `main` that changes the backend asks for approval and releases.

### 7. Owner only: uptime monitor

Create a free external monitor, for example UptimeRobot, on `https://<api>/health` and `https://<api>/ready` every 5 minutes, alerting your email. Azure's standard availability tests are billed per run, so they are not used.

## Releasing

Every push to `main` whose **Foundation** run succeeds starts the Deploy workflow. It first compares the commit with the last successful release: if nothing under `api/` or `.github/workflows/deploy.yml` changed (documentation or client-only commits; Vercel deploys the client), the run ends there without asking for approval. The last release is the newest commit named in the titles of the recent successful runs (`Deploy <commit>`), because GitHub records a different commit for a run that another workflow started: whatever `main` pointed to at that moment. A commit that the last release already contains is not released again. A manual run (`workflow_dispatch`) always deploys. Otherwise it waits for **Security** and **CodeQL** on the same commit, then for the owner's approval in the `mvp` environment. Then it:

1. Builds `api/Dockerfile` once and pushes it to the registry by digest.
2. Applies migrations, if `SUPABASE_MIGRATION_DB_URL` is set. Migrations are additive only (TECHNICAL-PLAN), so the running revision keeps working. The Supabase CLI version is pinned in the workflow; before changing it, run `db push` with a pending migration against a throwaway Postgres.
3. Pins API traffic to the current revision and creates a new revision of the same digest with no traffic.
4. Checks `/health` and `/ready` on the new revision's own URL, then moves 100% of traffic to it.
5. Runs `/opt/adaura/deploy.sh <digest>` on VM-A and VM-B with run-command. Each VM re-reads its secrets, signs in to the registry with its identity, pulls the digest and restarts Compose. VM-A also restarts Redis so a rotated password takes effect. Workers go after the API, so a consumer never meets a message from code it does not know.
6. Runs the queue round trip: `python -m adaura.workers.smoke --persist` on VM-A sends a task through Redis to VM-B's interactive worker and checks its receipt in Postgres.
7. Keeps the last three images and deactivates old revisions, except the one before this release.

`deploy.sh` refuses any image that is not from our registry and pinned by digest.

## Rollback

**API (seconds).** The previous revision stays active with no traffic.

```powershell
az containerapp ingress traffic set -n ca-adaura-mvp-api -g rg-adaura-mvp --revision-weight <previous revision>=100
```

**Workers (minutes).** Take the previous digest from the earlier run's summary and run it on each VM:

```powershell
az vm run-command invoke -g rg-adaura-mvp -n vm-adaura-mvp-media --command-id RunShellScript --scripts "/opt/adaura/deploy.sh '<previous digest>'"
```

**Schema.** Never roll back a migration. Migrations are additive, so older code runs on the newer schema.

Interrupted jobs are not lost on a restart, deploy or rollback. Compose gives each container 20 s to stop, and a job whose lease expires is picked up again by the reconcilers (proven by the P3 kill tests).

## Rotating secrets

- **Database and Redis passwords:** run `set-db-passwords.ps1` again, run the SQL it prints, then release, or restart the VMs and the API revision.
- **Supabase admin password and secret key:** run `set-supabase-secrets.ps1` again, release, then delete the older `adaura_backend_*` key in the dashboard.
- **Any other secret:** `az keyvault secret set ... --file`, then the same restart. VMs read secrets at boot and before every deploy.
- **Container Apps:** a new value reaches the API with the **next revision**, so run a release (or wait for Container Apps' periodic secret refresh, up to about 30 minutes, and then restart). A revision restart alone keeps the cached value: on 11 December 2026 the API still answered webhooks with 503 after `az containerapp revision restart`, and accepted them after the next release.

## Backups and restore

`backup.sh` runs on VM-A every night at 02:00 UTC (`adaura-backup.timer`; a missed run starts at the next boot). It writes:
- `backups/db/<date>.dump`: a `pg_dump` (client 17) of the schemas `adaura`, `adaura_internal`, `adaura_checkpoint` and `storage`. Kept 14 days.
- `backups/files/<path>`: every new or changed object of the `adaura-private` bucket. The bucket is versioned, so old copies are kept 14 days after a change.
- One `supabase usage` log line with the file and database sizes, which feeds the storage alert.

**Restore test** (before testers arrive, then every month):
1. Download a dump:

   ```powershell
   az storage blob download --auth-mode login --account-name <account> -c backups -n db/<date>.dump -f db.dump
   ```

2. Restore it into a **local** Postgres 17:

   ```powershell
   pg_restore --no-owner --dbname <local url> db.dump
   ```

3. Compare row counts of the main tables with the live project.
4. Download a few files with `az storage blob download-batch` and compare their checksums with Supabase.

Record the result in PROGRESS.

A real restore into Supabase uses the same dump with `pg_restore --clean --if-exists --data-only` after the migrations. The files are uploaded back with the storage adapter. Write down the steps you used the first time.

## Logs and alerts

- **API logs:** Container Apps sends them to `log-adaura-mvp` (`ContainerAppConsoleLogs_CL`).
- **VM logs:** `ship-logs.sh` runs every minute. It posts the containers' lines, the backup job's lines and one `vm resources` line (memory, swap and disk percentages) to the table **`AdauraVm_CL`** through the Logs Ingestion API, using the VM's identity. It is about 60 lines of shell instead of an agent, which would need 100 MB or more of a 1 GiB VM.
- **Scheduler heartbeat:** the scheduler logs one `scheduler heartbeat` line a minute with the lease holder and, per pool, how many messages are `waiting` (not yet delivered), `running` (delivered, not acknowledged) and how many `consumers` read it (`api/adaura/workers/health.py`).

Alerts email the owner once when they fire and once when they resolve. They are evaluated every 15 minutes, the cheapest frequency:

| Alert | Fires when |
|---|---|
| `scheduler-silent` | No heartbeat for 15 minutes |
| `queue-not-draining` | A pool had messages waiting on 3 or more heartbeats in a row, or the scheduler logged `relay pass failed` or `tick_failed` 3 or more times in 15 minutes: work is then stuck in Postgres and waits in no pool. A failed sweep is tried again after 3 minutes |
| `vm-memory` | A VM used more than 85% of its memory on 3 or more minutes |
| `supabase-storage` | Supabase files above 700 MB, 70% of the free 1 GB (checked hourly over a day) |
| `api-errors` | The API answered 500 or above 3 or more times in 15 minutes. Read those `http_request` lines; `database_unavailable` lines name the cause when it was the database |
| `billing-inbox` | `work_lost`: work was given up for good (`adaura.dead_letters` has the row and its reason; the member was told). Or an email could not be sent (see Email), or the batch worker or scheduler logged `paddle_event_failed`, `paddle_event_unmatched` or `paddle_event_conflict` in the last 30 minutes (wider than the 15-minute check, so a late line is not missed): a Paddle event did not reach a business. Run the billing health check. A sandbox simulation (`ntfsimevt_` IDs) has no AdAura checkout and also ends `unmatched` |
| Budget | 50% and 100% of $6 a month |
| Uptime monitor (external) | `/health` or `/ready` fails |

**The alerts read words in log lines.** `api/tests/unit/test_alerts.py` fails when the code no longer writes a word an alert waits for. `api-errors`, `work_lost` and the scheduler failures are in Terraform since 28 December 2026 and work after the next `terraform apply`.

**Worker lines were missing until the 25 December 2026 fix.** `ship-logs.sh` called Compose without `--env-file /etc/adaura/image.env`. The Compose file refuses to load without the image name, so only `vm` and `backup` lines reached Azure: `scheduler-silent` stayed fired from 10 December, and `queue-not-draining` and `billing-inbox` could not fire. `api/tests/unit/test_vm_scripts.py` guards it. A VM built before the fix needs it once, on **both** VMs (it changes the one script, restarts nothing, and the timer uses it the next minute):

```powershell
az vm run-command invoke -g rg-adaura-mvp -n <vm> --command-id RunShellScript --scripts "grep -q env-file /opt/adaura/ship-logs.sh || sed -i 's#--file /opt/adaura/compose.yaml#& --env-file /etc/adaura/image.env#' /opt/adaura/ship-logs.sh; bash -n /opt/adaura/ship-logs.sh && grep -c env-file /opt/adaura/ship-logs.sh"
```

After any change to logging, check that each service still arrives: `AdauraVm_CL | where TimeGenerated > ago(15m) | summarize count() by Service`.

Useful queries:

```kusto
AdauraVm_CL | where Service == "interactive" | order by TimeGenerated desc | take 100
```

```kusto
AdauraVm_CL | where RawData has "scheduler heartbeat" | project TimeGenerated, RawData | take 20
```

### Billing health check

[`api/scripts/billing_health.sql`](../../api/scripts/billing_health.sql) only reads. Each row it returns is a problem; no rows means billing is consistent. It checks for a bucket below zero, a hold older than an hour, two open subscriptions for one business, a paid period without exactly one base grant, a period granted more than the largest plan, monthly credits left after the plan ended, a Paddle event unprocessed after 10 minutes, and `failed`, `unmatched` or `conflict` events in the last 30 days. It reads across businesses, so run it as an operator (Supabase connector `execute_sql`, or `psql` as `postgres`), never as `adaura_api` or `adaura_worker`.

Run it after every release that touches billing, before and after a sandbox acceptance check, and when `billing-inbox` fires. On 22 December 2026 it returned one row on `adaura-mvp`: the Paddle dashboard simulation of 20 December (`ntfsimevt_01maabx07z5wypy1x03b8dz2wh`, `unmatched`, expected). The `billing-inbox` alert was created on 25 December 2026.

## Email (D53, D56)

Occasion emails are off until these steps are done, in this order. A worker that is told to use Resend without a key refuses to start, and VM-A's scheduler and batch worker do everything else too, so **the key comes before the setting**.

1. **Domain.** In Resend, Domains > Add: a subdomain (for AdAura `adaura.simphic.com`), so its reputation stays apart from the company's own mail. Leave open and click tracking off. Copy the records Resend shows (DKIM and the return path's SPF and MX) to where the domain's DNS is managed, then press Verify. Add a TXT record `_dmarc.<subdomain>` with `v=DMARC1; p=none;` and make it stricter after some weeks without problems.
2. **Webhook.** Resend, Webhooks > Add: `https://<api>/v1/webhooks/resend`, events `email.delivered`, `email.bounced`, `email.complained`, `email.suppressed` and `email.failed`. Copy its signing secret.
3. **Secrets.** Run `terraform apply` once so both secrets exist, then `set-app-secrets.ps1` for `resend-api-key` (Sending access, limited to this domain) and `resend-webhook-secret`.
4. **Settings.** In `terraform.tfvars`: `email_provider = "resend"`, `email_from`, `web_url` and `email_postal_address`. Apply.
5. **VM-A was built before D56**, and a VM keeps the list and settings it was built with. Tell it once, with the same values:

   ```powershell
   az vm run-command invoke -g <resource_group> -n <queue_vm> --command-id RunShellScript --scripts "grep -q resend-api-key /etc/adaura/site.env || sed -i 's/^SECRETS=\"\(.*\)\"$/SECRETS=\"\1 resend-api-key\"/' /etc/adaura/site.env; sed -i '/^ADAURA_EMAIL_\|^ADAURA_WEB_URL/d' /etc/adaura/config.env; printf '%s\n' 'ADAURA_EMAIL_PROVIDER=resend' 'ADAURA_EMAIL_FROM=AdAura <notifications@SUBDOMAIN>' 'ADAURA_WEB_URL=https://WEB_APP' 'ADAURA_EMAIL_POSTAL_ADDRESS=ADDRESS' >> /etc/adaura/config.env; grep -c resend-api-key /etc/adaura/site.env"
   ```

6. **Release.** Approve a Deploy run; it applies the migration, passes the key to the workers and gives the API its new settings.
7. **Check.** The Notifications page no longer says that emails are not switched on. Send to `bounced@resend.dev` and look for `email_report` in the API log.

**To stop all emails at once**, set `ADAURA_EMAIL_PROVIDER=off` in `/etc/adaura/config.env` on VM-A and restart its services. No new email is written, so nothing piles up; written ones wait up to 23 hours and are then given up.

**When `billing-inbox` reports `email_failed` or `email_misconfigured`:** the line holds the reason. `email_misconfigured` is a wrong key or an unverified domain, and the email is tried again every hour. `expired` means it was given up after 23 hours. To unblock an address after a mistake, an operator deletes its row from `adaura.email_suppressions`.

## Real AI models on the MVP (D58, D67)

**Gemini cannot be used from the current region.** Google refuses calls from East Asia (Hong Kong), seen on the live servers on 29 December 2026. Before a provider is switched on, call it once from a VM, not only from a laptop. [What is open](PROGRESS.md#real-ai-on-the-live-site-29-december-2026-d67).


Until these steps are done the live site answers with made-up plans, texts, scores and pictures marked FIXTURE. A worker that names a model without its key refuses to start, so **the keys come before the setting**.

1. **Secrets exist.** `terraform apply` once, with `ai_models` still empty. It adds `cloudflare-account-id` and `cloudflare-api-token`.
2. **Store the keys** (owner): `set-app-secrets.ps1 -VaultName <key_vault_name>`, for `gemini-api-key`, `cloudflare-account-id` and `cloudflare-api-token`. Press Enter for the others.
3. **Settings for the API.** Put the `ai_models` block of `terraform.tfvars.example` in `terraform.tfvars` and apply.
4. **Settings for both VMs.** They keep the list and settings they were built with, so run [set-ai-models.sh](../../infra/azure/scripts/set-ai-models.sh) once on each. It holds the same models as step 3 and can be run again:

   ```powershell
   az vm run-command invoke -g <resource_group> -n <queue_vm> --command-id RunShellScript --scripts "@infra/azure/scripts/set-ai-models.sh"
   az vm run-command invoke -g <resource_group> -n <media_vm> --command-id RunShellScript --scripts "@infra/azure/scripts/set-ai-models.sh"
   ```

5. **Release.** Approve a Deploy run. It gives the API its new settings and restarts the workers with the keys.
6. **Check.** Draft a plan, make pictures and a text, and read `adaura.ai_usage`: the models must be the chosen ones, not `fixture-…`.

**To go back**, remove the `ADAURA_AI_…` lines from step 4 on both VMs, restart their services, empty `ai_models` and release. **Limits:** both are free plans with a daily quota, and Google may use free-tier prompts, so use made-up brands and photos only. When a quota is used up, the work fails with a message and the credits return.

## Going live with Paddle (not done)

AdAura is sandbox-only by decision (D52; owner, 22 December 2026). Taking real money is a separate owner decision and needs, in order:

1. An approved Paddle **live** account: business verification and an approved website domain (Paddle checks the domain, its pricing page, terms, privacy and refund policy).
2. Final prices from the owner's cost calculation, created as live products and prices with `custom_data {adaura_code, catalog_version}`, and a **new catalog version** migration that carries the live price IDs (never an edit of version 2). Set each price's `quantity` to minimum 1, maximum 1: Paddle's default lets the buyer raise it at checkout, pay a multiple and still get one plan (happened in the sandbox on 25 December 2026; the three sandbox prices are limited since then).
3. Live secrets in Key Vault: a live API key (`pdl_live_apikey_…`), the live notification destination's secret (destination URL `https://<api>/v1/webhooks/paddle`, the same events as the sandbox one), and a live client-side token (`live_…`) in Vercel.
4. Code changes, reviewed and released like any other: the key prefix check in `api/adaura/settings.py` and `SANDBOX_API`/`SANDBOX_KEY_PREFIX` in `api/adaura/adapters/paddle.py` become environment-driven; `client/src/features/billing/paddle.ts` sets the environment from configuration instead of `"sandbox"` and accepts a `live_` token; the webhook route stops accepting `ntfsimevt_` simulations in live mode; the screens drop the "SANDBOX TEST" wording.
5. Before switching: run the billing health check, the cloud billing tests and one live purchase with a real card and a refund, then record the evidence.

## Decisions made while building (10 December 2026)

All of these can be changed later.

- **VM logs go through a short script, not Fluent Bit.** Fluent Bit's managed-identity support for the Logs Ingestion API was uncertain. The script uses only `curl`, `jq` and the VM's identity.
- **There is no migration role yet.** TECHNICAL-PLAN intends one; until it exists, `SUPABASE_MIGRATION_DB_URL` and `backup-database-url` hold the `postgres` URL. They are stored only in the `mvp` environment and in Key Vault (read by VM-A). A dedicated migration role and a read-only backup role are open follow-ups.
- **The API app is created in a second apply,** from the first pushed image (`api_image`), instead of from a placeholder image that would fail our probes.
- **Old images are pruned by the pipeline** (the last three are kept). The Standard registry has no retention policy.
- **Deploy identity:**
  - `Reader` on the resource group, to find resources by name.
  - `AcrPush` and `AcrDelete` on the registry.
  - `Contributor` on the API app only.
  - `Virtual Machine Contributor` on each VM, for run-command.
  - It signs in only from jobs in the `mvp` environment (federated subject `repo:<owner>/<repo>:environment:mvp`).
  - Terraform runs only from the owner's PC.
- **The pipeline reuses the existing worker smoke command** (`adaura.workers.smoke --persist`) for the queue round trip, instead of a new script. An authenticated read with a test user is an open follow-up.
- **The VM SSH key exists only in Terraform state.** Azure requires one, but no rule lets SSH in.
- **A VM keeps the setup it was built with.** Terraform ignores later changes to the cloud-init template, because a change would otherwise replace the VM without warning. A change in `infra/azure/vm/` therefore reaches a VM only when you rebuild it. Its disk and Redis data are lost; queue truth is in Postgres, and the backups are in Blob:

  ```powershell
  terraform apply -replace='azurerm_linux_virtual_machine.vm[\"queue\"]'
  ```

  Then run the last release again so the VM gets its image.
- **Redis restarts on every deploy of VM-A,** so a rotated password applies at once. Queue truth is in Postgres, and Redis keeps its AOF. The `interactive` worker on VM-B then exits with a `Connection closed by server` traceback and Compose starts it again within seconds; one such traceback per release in Log Analytics is expected.
- **Supabase is reached through the session pooler** (IPv4). The direct host is IPv6-only, and the VMs have IPv4 outbound only.
- **Container memory limits:** scheduler 256 MB, batch worker 320 MB, interactive worker 720 MB. The 1.5 GB swap file absorbs peaks. On 10 December 2026, importing the scheduler took about 90 MB and importing the worker tasks about 120 MB (measured on Windows; Linux is similar). Watch the `vm resources` lines during the first fixture sets.
- **The release smoke test uses `docker run`** with the deployed image and the VM's settings, without a memory limit, so it cannot be killed by the scheduler's limit.

## Verification still to do

None of the following has been exercised; each is in PROGRESS → Open follow-ups.
- Owner step 0, then `terraform apply`.
- Nothing public: no public IP, and Redis unreachable from outside.
- Each identity can read only its own secrets.
- The first release, and a fixture set end to end.
- Restart VM-B in the middle of a set.
- Stop Redis for a minute while the API stays up.
- A full-length SSE stream (225 s) through ingress, with its reconnect.
- Backup, then a restore test.
- Trigger each alert once.
- After a week: the cost report and Supabase activity.
