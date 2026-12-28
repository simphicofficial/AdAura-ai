# Plan: deploy the AdAura backend on Azure for Students (MVP, about $0–3 a month from the student credit)

> **Status:** active deployment plan, approved by the owner on 10 December 2026. The runbook that follows from it is [DEPLOYMENT.md](../DEPLOYMENT.md); decision D45 in [ALIGNMENT](../ALIGNMENT.md). Where the build differs from this plan (a log script instead of Fluent Bit, the `postgres` URL until the migration and backup roles exist, the existing worker smoke command instead of a new script), the runbook's "Decisions made while building" records it.

## Context

The backend is complete through P3: the FastAPI API, three Taskiq worker pools and the leased scheduler, all in `api/`. It runs only locally and in CI. The owner's GCP trial credit has expired. The owner has the **GitHub Student Developer Pack**, which includes **Azure for Students**:
- $100 credit for 12 months.
- No credit card.
- 12-month free services and 65+ always-free services.

The owner asked for two things:
1. **Save** the GCP free-tier plan. It is kept verbatim in the appendix and written to the repository in step 1.
2. **Plan an Azure deployment** of the MVP in full running form, following best practice, with a reason for every practice.

**Facts this plan relies on.** Items marked *verify* are confirmed in step 0 and dated in the runbook.

- **Azure for Students:**
  - $100 to use within 12 months; no card.
  - When the credit is spent, the subscription is **disabled, not billed**. That is a built-in hard spending cap.
  - Resources may be removed after 90 days of inactivity.
  - Each student subscription allows only about **5 deployment regions**, set by a policy named "Allowed resource deployment regions". The list differs per student, so we read ours in step 0.
- **Free VMs:** 750 hours a month each of **B1s** (1 vCPU, 1 GiB), **B2ats v2** (2 vCPU AMD, 1 GiB) and **B2pts v2** (Arm). Free for **12 months**, confirmed on the Students page. Free disks are not listed there; see the next section.
- **Container Apps:** 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests free every month (always free). Health-probe requests are not billed.
- **Container Registry:** one Standard registry free for 12 months.
- **Public IPv4:** not free. Avoided; see the next section.
- **Container Apps ingress** closes requests idle for 4 minutes. Our SSE stream sends a keep-alive every 15 s and ends itself after 225 s (`ADAURA_STREAM_MAX_SECONDS`; 900 s before 28 December 2026), so streams are not cut.

**Decisions carried over:**
- Terraform for all infrastructure.
- One instance per process.
- One MVP environment.
- Money stays sandbox (Paddle sandbox, no live Meta).
- Real AI images stay off. Gemini's free tier has no image quota and the Azure credit cannot pay Google, so `ADAURA_IMAGE_PROVIDER=fixture`.

**This changes D10** (GCP Cloud Run): hosting moves to Azure. It is recorded as owner amendment D45 in ALIGNMENT, with TECHNICAL-PLAN and README updated.

## What Azure for Students gives, checked against this plan (10 December 2026)

Sources: the Azure for Students page, Microsoft Learn's student-program page and Azure's pricing pages. "Not on the pages" means Microsoft's public pages do not list it, so step 0 checks the portal's **Free services** blade.

| Service | What students get | Period | How this plan uses it | Cost to us |
|---|---|---|---|---|
| $100 credit, no card | Credit to use within 12 months; at $0 the subscription is disabled, never billed; renewable each year while a student (whether the credit and free amounts renew too is not stated) | 12 months | Pays the few small items below; budget alerts at $3/$6 a month | — |
| Linux VMs | **750 h each** of B1s, B2pts v2 (Arm) and B2ats v2 (AMD) | 12 months | VM-A on B1s, VM-B on B2ats v2. Different sizes, so both are free all month. | $0 |
| Container Apps | 180,000 vCPU-s, 360,000 GiB-s, 2 M requests a month | Always free | The API, scale 0–1 | $0 |
| Container Registry | 1 Standard registry, 100 GB | 12 months | Images | $0 |
| Data transfer out | First **100 GB/month** free in every region | Always free | Image uploads to Supabase and responses | $0 |
| Log Analytics | First **5 GB/month** per billing account | Always free | All logs, with a daily cap | $0 |
| PostgreSQL Flexible Server | **750 h of B1MS** (1 vCore, 2 GiB), 32 GB storage, 32 GB backup | 12 months | **Not used.** Owner decision (10 December 2026): keep Supabase Free, with no code changes. This is the upgrade path if Supabase's 500 MB / 1 GB limits are reached; it needs a Blob storage adapter and migrations adapted for Azure. | — |
| Functions, Static Web Apps, Azure SQL, Cosmos DB, AI Speech/Vision… | Various | Mixed | Not needed by the backend. Static Web Apps is a later frontend option. | — |
| Managed disks (2× P6 64 GB in the regular free account) | **Not on the pages** | ? | OS disks of the two VMs. If not free: 2× Standard SSD 32 GB. | $0, or a few $ a month |
| Public IPv4 | **Not free** (no free hours listed) | — | **Removed from the plan.** VMs use the subnet's default outbound access (`defaultOutboundAccess = true`), which is allowed and free. New VNets default to private since 31 March 2026, so Terraform sets it explicitly. | $0 |
| Blob storage (5 GB in the regular free account) | **Not on the pages** | ? | Nightly backups, under 2 GB | Cents a month |
| Key Vault | No free amount; billed per 10,000 operations | — | Secrets are read only at start | Cents a month |
| Azure Monitor alerts | Log-search alert rules are billed per rule; App Insights ping tests are listed free but are being retired | — | 3 log alerts at 15-minute frequency, plus a free external uptime monitor | About $1–2 a month |
| Redis | **No free managed Redis** | — | Redis on VM-A (as planned) | $0 |

**Result:** the core (API, workers, scheduler, Redis, registry, logs, egress) is free for 12 months. Credit use is expected at about **$1–4 a month**, worst case about $8 if the disks are not free, so the $100 lasts the year.

**Plan changes from this check:**
- Public IPs are removed in favour of default outbound access.
- Disk type is decided in step 0 from the Free services blade.
- The VMs are free for **12 months**, not always. A decision is needed before month 12: renew the student offer, or move the workers to Container Apps with KEDA scaling.

## Target architecture

```
Browser / Vercel (later) ─HTTPS─> Azure Container Apps: adaura-api   (scale 0–1, managed TLS, *.azurecontainerapps.io
                                     │                                 or api.<your>.me from the Student Pack)
                                     │ same VNet (Container Apps env subnet ↔ VM subnet)
                   ┌─────────────────┴──────────────────┐
     VM-A "queue"  B1s (1 GiB)                  VM-B "media"  B2ats v2 (2 vCPU, 1 GiB)
       ├─ redis-server (private IP, password,     ├─ worker interactive (image work)
       │  noeviction, AOF)                        └─ worker publish (added in P4)
       ├─ scheduler (Postgres lease)
       └─ worker batch (reviews)
     both VMs: P6 64 GB SSD OS disk, no inbound ports, managed identity, deploy by az vm run-command
                   └───────────── TLS ─────────────┐
            Supabase Free project "adaura-mvp" in the Supabase region beside the chosen Azure region
            (Central India ↔ Supabase ap-south-1 Mumbai preferred): Postgres + private Storage
Azure Container Registry · Key Vault · Log Analytics · Storage account (backups) · Budget alerts
```

**Why this shape:**
- **API on Container Apps:** the always-free grant (about 100 active hours a month at 0.5 vCPU) covers an MVP. It scales to zero when idle and provides HTTPS and a URL with no load balancer to pay for.
- **Workers and Redis on two free VMs:** workers and the scheduler must run 24/7. An always-on Container Apps replica is billed even when idle, and Redis has no free managed tier with enough commands (Upstash Free allows 500,000 a month; our idle consumers alone use about 1.3 million each). Two free VMs give 2 GiB of RAM in total, double the GCP plan.
- **Why the processes are split this way:** image work, the heaviest, gets its own 2-vCPU machine (VM-B). The light processes share VM-A.
- **Keep Supabase rather than Azure Postgres:** the storage adapter, migrations, RLS roles and the cloud tests are built on Supabase. Moving would need a new storage adapter and a migration audit, which is not MVP work. Supabase Free in Mumbai beside Azure Central India keeps database round trips at a few milliseconds and about 30–60 ms to Pakistan.
- **Region:** chosen in step 0 from **our** allowed list. The rule is the allowed Azure region nearest Pakistan that has a Supabase region in the same metro:
  1. Central India ↔ Mumbai.
  2. Southeast Asia ↔ Singapore.
  3. West Europe or Germany West Central ↔ Frankfurt.
  4. East US ↔ N. Virginia.

## Who does what

There is no Azure connector in this session. I work through the Azure CLI (`az`) and Terraform on this PC. Today `az`, `terraform`, the Supabase CLI and Docker are **not installed** (only `gh` is). Images are built in GitHub Actions, so Docker is not needed locally.

| I can do (you approve each outward step) | Only you can do |
|---|---|
| Write all code, Terraform, cloud-init, the pipeline, the runbook and the docs; run the local gate; push to `main` | Activate Azure for Students (student verification and account creation) |
| Install `az` and `terraform` with `winget` (official Microsoft and HashiCorp packages) | Sign in: `az login` opens your browser. You type the password and MFA; I never see them. |
| After your sign-in: read your allowed regions and free-service usage; run `terraform plan`; show it to you; `apply` after your yes | Put secret values into Key Vault (Clerk, Gemini, Supabase secret key, Paddle webhook secret) with commands I give you. By our rule I never handle them. |
| Create the free `adaura-mvp` Supabase project with the Supabase connector (after your yes); apply migrations; run advisors | Run `infra/azure/scripts/set-db-passwords.ps1` once. It generates the runtime-role passwords and writes them straight into Supabase and Key Vault without showing them. |
| Configure GitHub with `gh`: the `mvp` environment with you as required reviewer, and the OIDC IDs (not secrets) | Approve each deploy in GitHub |
| Configure the Clerk development instance (allowed origins, webhook URL) with the Clerk connector, if you want | Claim a free domain from the Student Pack and add DNS records (optional) |
| Deploy, run the smoke test and the step-5 checks, and record the evidence | Confirm the budget alert emails reach you |

## Review (10 December 2026): corrections made to this plan

1. **Uptime checks are not free.** Azure "standard" availability tests are billed per run, and the free classic ping tests are retired. *Change:* a free external monitor (for example UptimeRobot's free plan, your sign-up) checks `/health` and `/ready` every 5 minutes. Azure keeps only log alerts at 15-minute frequency: missing scheduler heartbeat, oldest job above 10 minutes, VM memory above 85%. That is about $1–2 a month of credit.
2. **Free VM hours are per size.** The two VMs must be **different sizes** (B1s and B2ats v2). If one is missing in your region, the fallback is B2pts v2 (Arm). Then CI builds a **multi-arch image** (amd64 + arm64); everything in `api/` has Arm wheels.
3. **Database login passwords are per project.** The migrations create `adaura_api` and `adaura_worker`, but their passwords must be set in the new project. *Change:* the one-time owner script above.
4. **The storage bucket needs no manual step.** Migration `20261206184245_creative_assets.sql` creates `adaura-private`. Verification checks it exists.
5. **Cold start.** With the API scaled to zero, the first request after an idle period takes about 10–20 s. Clerk and Paddle retry webhooks, so nothing is lost. If testers find it slow, set `minReplicas=1`, which is billed at the idle rate from the credit. This is noted in the runbook.
6. **Outbound internet for the VMs.** Since 31 March 2026, new VNets create private subnets with no outbound access, and public IPv4 has no free hours. *Change:* Terraform sets `default_outbound_access_enabled = true` on the VM subnet, so there is no public IP and no cost. Inbound internet stays denied by the NSG.
7. **Least privilege for CI.** Terraform (infrastructure) runs only from your signed-in PC, never from CI. The CI identity gets only `AcrPush` on the registry, `Container Apps Contributor` on the API app, and `Virtual Machine Contributor` on the two VMs (for run-command).
8. **VM logs need a collection rule.** Fluent Bit sends to Log Analytics through the Logs Ingestion API. Terraform creates the data collection endpoint and rule, and VM-A and VM-B's identities get `Monitoring Metrics Publisher` on that rule only.
9. **Supabase free projects.** You have one project (`AdAura`, us-west-2), so `adaura-mvp` is the second free project and fits.
10. **Migrations from CI** use the Supabase CLI action (`supabase/setup-cli`). The migration-role database URL is the only secret stored in GitHub, in the `mvp` environment, and it is readable only by the approved deploy job.

## Free limits and how we stay inside them

| Limit | Risk | What we do |
|---|---|---|
| Student credit $100 / 12 months; subscription disabled at $0 | Unexpected spend ends the MVP early | **Budget alerts at $3 and $6 per month**, so $100 lasts the year. No NAT gateway, Bastion, load balancer, Redis Cache or Postgres Flexible. |
| Free VMs: 750 h each size for 12 months; free disks not confirmed on Microsoft's pages | Disks may be billed | Exactly two VMs with no data disks. The OS disk is a 64 GB P6 if the Free services blade lists it, otherwise a 32 GB Standard SSD. The type is pinned in Terraform. |
| 1 GiB RAM per VM | OOM kills | A 1.5 GB swap file on each VM; memory limits per container; `ADAURA_IMAGE_CONCURRENCY=1` and `ADAURA_CREATIVE_SLOT_CONCURRENCY=1`; a memory and swap log every minute with an alert at 85%. |
| Public IPv4 is not free | About $3.65 per address per month | No public IPs. The subnet's default outbound access is set explicitly, and the NSG denies all inbound. |
| Container Apps free grant | Open SSE streams keep the API active | `maxReplicas=1`, concurrency 40, 0.5 vCPU / 1 GiB. Streams end after 225 s, and the frontend reconnects only while a job runs (frontend follow-up). `ADAURA_STREAM_MAX_SECONDS` becomes a setting. |
| Container Registry Standard, 12 months | A paid registry in year 2 | Retention policy keeps the last 3 images. Year 2 fallback: GitHub Container Registry from GitHub Pro (Student Pack, 2 GB). |
| Log Analytics free ingestion (*verify*, commonly 5 GB/month) | Verbose logs cost money | Daily cap of 0.15 GB on the workspace; INFO level; no request bodies. |
| Supabase Free: 500 MB database, **1 GB storage**, **no backups**, pauses after 7 idle days | Storage fills after about 100 sets; nothing to restore | A daily size log with an alert at 70%; our own nightly backups to Azure Blob; the scheduler's queries keep the project active (verify after a quiet week). |
| Student subscription: resources removed after 90 idle days; regions limited | Surprise teardown | Terraform can rebuild everything; backups live outside the VMs; the runbook notes the 90-day rule. |
| Gemini free tier: no image quota; Google may use free-tier prompts | No real images; privacy | Image provider `fixture`; text on Gemini free only with test data. |

## Best practices: what we do and why

### 1. Accounts and cost protection

| Practice | What we do | Why |
|---|---|---|
| One resource group per environment | `rg-adaura-mvp`, with every resource tagged `env`, `component`, `owner` | One place to see cost, permissions and everything to delete. |
| Budget alerts | Cost Management budgets at $3 and $6 per month, emailed to the owner | $100 over 12 months is about $8 a month, so we hear about drift long before the credit is gone. |
| Built-in hard cap | Azure for Students has no card; at $0 the subscription is disabled, never charged | A mistake cannot cost real money. Budget alerts give warning before that point. |
| Caps on everything scalable | `maxReplicas=1`, AI daily caps (D40) at 0 for paid providers, Log Analytics daily cap | Free limits are broken by scaling, logs and AI calls; caps keep the worst case small. |
| Money stays sandbox | Paddle sandbox, no live Meta | AGENTS.md: real spend is a separate owner decision. |

### 2. Infrastructure as code

| Practice | What we do | Why |
|---|---|---|
| Terraform (`azurerm`) for every resource | `infra/azure/terraform/` creates the VNet and subnets, NSGs, two VMs, the Container Apps environment and app, ACR, Key Vault, Log Analytics, storage account, managed identities, role assignments, budgets and alerts | Repeatable and reviewable; the same code with larger sizes becomes the paid setup; rebuilds after the 90-day rule are quick. |
| Remote state | An `azurerm` backend in a separate storage account with versioning and blob lease locking | State survives a lost laptop, and two runs cannot overwrite each other. |
| No secret values in Terraform | Terraform creates Key Vault and access; the owner adds values with `az keyvault secret set` | Terraform state is readable by its operators. |
| VMs described as code | `infra/azure/vm/cloud-init-{queue,media}.yaml` install swap, Docker, Redis and the compose units; `compose.queue.yaml`, `compose.media.yaml`, `redis.conf` and `backup.sh` live in git | VMs are disposable and rebuilt identically. |

### 3. Build, release and rollback

| Practice | What we do | Why |
|---|---|---|
| Build once, run one digest everywhere | GitHub Actions builds `api/Dockerfile` once per commit, tags it with the SHA and pushes it to ACR. Container Apps and both VMs run **that digest**. | The API and the workers always agree on queue messages. |
| No stored cloud passwords in CI | GitHub OIDC with a **user-assigned managed identity with a federated credential**, scoped to this repository's `main` | No long-lived secret to leak. A managed identity also works in student tenants where creating app registrations is blocked. |
| Gated deploy | `deploy.yml` runs only after Foundation, Security and CodeQL pass, and waits for approval in a GitHub Environment `mvp` | Nothing untested reaches testers, and each release has a recorded approver. |
| Migrations first, additive only | Supabase CLI `db push` with the migration role (TECHNICAL-PLAN rule) | Old and new code run on the new schema, so a code rollback needs no schema rollback. |
| API first, then workers | New Container Apps revision → smoke test `/health` and `/ready` on its revision URL → traffic 100% → `az vm run-command invoke` on each VM pulls the digest and restarts compose | Consumers never meet unknown messages. Run-command needs **no SSH port, key or Bastion**. |
| Rollback | Container Apps keeps the previous revision for instant traffic switch-back; VMs redeploy the previous SHA | Recovery in seconds for the API and minutes for workers. |
| ACR pull by identity | Container Apps and VMs pull with `AcrPull` on their managed identities; the registry admin user is off | No registry password exists. |

### 4. Identity, secrets and network

| Practice | What we do | Why |
|---|---|---|
| A managed identity per runtime | `id-api`, `id-queue`, `id-media`, `id-deployer` | A compromised process reaches only its own secrets and permissions. |
| Key Vault with RBAC, one secret per value | `Key Vault Secrets User` on only the secrets each identity needs: API (`adaura_api` URL, Clerk keys, Paddle webhook secret, Redis password, storage key); queue VM (`adaura_worker` URL, Redis password, storage key); media VM (`adaura_worker` URL, Gemini key, Redis password, storage key) | Least privilege; every read is logged; rotation without rebuilding. |
| Secrets reach processes without disk | Container Apps uses Key Vault secret references. VMs fetch secrets at boot with their identity into a root-only env file in tmpfs, used by compose `env_file`. | Secrets are never in the image, git, Terraform state or on disk. |
| Database roles per process | API `adaura_api`, workers `adaura_worker`, migration role only in CI, `postgres` never at runtime | RLS and grants are the tenant boundary (existing design). |
| Private Redis | Bound to VM-A's private IP with a password; NSG allows 6379 only from the Container Apps subnet and VM-B | A public Redis is abused within hours. |
| No inbound internet to VMs | NSGs deny all inbound from the internet, with no SSH rule; administration only through run-command | Nothing on the VMs is exposed to attack. |
| Container Apps env in our VNet | A workload-profiles environment (Consumption profile) in a delegated /27 subnet | The API reaches Redis privately with no Serverless connector, gateway or peering costs. |
| CORS and Clerk parties pinned | Only the MVP frontend origin(s) | Other sites cannot use a member's session. |
| TLS everywhere | Managed certificate on the API; Supabase "enforce SSL" | Traffic leaving Azure for Supabase stays encrypted. |
| Optional free custom domain | A `.me` domain from the Student Pack (if your pack offers it) for `api.<name>.me`, with a free Container Apps managed certificate | A stable URL for Clerk and webhooks; a Clerk production instance needs a real domain later. |

### 5. Data protection

| Practice | What we do | Why |
|---|---|---|
| Our own nightly backup | VM-A runs `pg_dump` (Postgres 17 client) and copies changed Storage objects to a Blob container with versioning, soft delete and 14-day retention | Supabase Free has no backups. |
| Restore test before testers arrive | Restore into a local Postgres; compare row counts and file checksums | An untested backup is a guess. |
| Redis treated as disposable | AOF and noeviction; reconcilers rebuild queue work from Postgres | A lost VM loses no work. |

### 6. Reliability

| Practice | What we do | Why |
|---|---|---|
| Durable jobs over graceful shutdown | Stop new claims on SIGTERM; compose `stop_grace_period: 20s`; Container Apps termination grace 30 s; interrupted jobs resume after their lease (proven by the kill tests) | Deploys, reboots and Azure host maintenance cause delay, never lost or duplicated work. |
| Startup retries in the consumers | Reuse the scheduler's `start_brokers` | VM-B's workers may start before VM-A's Redis. |
| The right probe for the right purpose | Container Apps liveness and readiness on `/health`; `/ready` only for the uptime alert | If Redis on VM-A is down, `/ready` failing must not take the whole API out of rotation; reads still work. |
| Restart everywhere | `restart: unless-stopped`; Docker and Redis enabled at boot | Azure may reboot B-series VMs for maintenance. |

### 7. Observability

| Practice | What we do | Why |
|---|---|---|
| Structured logs in one workspace | Container Apps console logs go to Log Analytics. VMs ship container logs with Fluent Bit (about 15 MB of RAM) instead of the Azure Monitor Agent (100+ MB). | One place to search; Fluent Bit fits in 1 GiB. |
| Queue and resource health | The scheduler logs, every minute, the oldest job per pool, outbox lag, dead letters and the lease holder; a VM cron logs memory, swap and disk | Workers have no HTTP endpoint; these numbers show that work flows. |
| Few, cheap alerts | A free external monitor on `/health` and `/ready` every 5 minutes. Azure log alerts at 15-minute frequency for: oldest job above 10 minutes, missing scheduler heartbeat, VM memory above 85%, Supabase storage above 70%. Budget alerts. | Catches every failure that would stop testers, for about $1–2 a month. Azure's standard availability tests are billed per run. |
| No customer content in logs | Existing redaction | Logs are visible to everyone with workspace access. |

### 8. Security baseline

| Practice | What we do | Why |
|---|---|---|
| Patching | Ubuntu unattended security upgrades on VMs; weekly image rebuild in CI | The VMs are ours to patch. |
| Defender for Cloud free tier | Foundational CSPM recommendations (free) | Flags misconfigurations at no cost. |
| Least-privilege humans | The owner is subscription Owner; deploys only through the pipeline; break-glass steps in the runbook | Manual changes cause drift. |
| Threat model update | VMs, NSGs, run-command, Key Vault, OIDC identity and the Supabase link in `THREAT-MODEL.md` | Keeps the security record true to what runs. |

## Repository changes

- **Save the plans:**
  - `docs/agent/deploy/GCP-FREE-TIER-PLAN.md`: the appendix below, verbatim, marked "alternative, not active".
  - `docs/agent/deploy/AZURE-STUDENT-PLAN.md`: this plan.
- **Infrastructure:**
  - `infra/azure/terraform/*.tf` (one `mvp` environment; variables for region, sizes and the Supabase URL).
  - `infra/azure/vm/{cloud-init-queue.yaml,cloud-init-media.yaml,compose.queue.yaml,compose.media.yaml,redis.conf,backup.sh,fetch-secrets.sh,fluent-bit.conf}`.
  - `infra/azure/scripts/set-db-passwords.ps1`: generates the runtime-role passwords and writes them to Supabase and Key Vault without printing them.
  - `infra/README.md`.
- **Pipeline:** `.github/workflows/deploy.yml` (build, push to ACR, approve, migrate, deploy the API revision, smoke test, switch traffic, run-command on both VMs).
- **Code, each change test-first:**
  - `api/adaura/settings.py`: `ADAURA_ENVIRONMENT` (`local|mvp|production`; `mvp` refuses missing required secrets) and `ADAURA_STREAM_MAX_SECONDS`, wired into `StreamConfig`. Unit tests; `.env.example`.
  - `api/adaura/workers/run.py`: broker startup retries reusing `start_brokers`, and stop new claims on SIGTERM. Unit tests.
  - `api/adaura/workers/scheduler.py`: a queue-health tick. Unit test.
  - `api/scripts/smoke.py`: `/health`, `/ready`, an authenticated read with a test user, and a no-op job round trip through both VMs.
- **Docs in the same change set:**
  - New `docs/agent/DEPLOYMENT.md` (Azure runbook: setup, release, rollback, secret rotation, backup and restore, free limits with dated figures, the 90-day rule, the upgrade path).
  - README "Deploy" section and hosting status.
  - TECHNICAL-PLAN hosting rows.
  - ALIGNMENT **D45**: hosting moves from GCP to Azure for Students for the MVP, which amends D10; Supabase stays; the GCP plan is kept as an alternative.
  - THREAT-MODEL.
  - PROGRESS evidence and Open follow-ups, including the frontend reconnect rule, the Vercel Hobby non-commercial limit and the year-2 registry.

## Order of work

0. **Owner setup and checks** (only you):
   - Activate Azure for Students through the Student Pack and sign in to the portal.
   - Read **your** allowed regions (Policy → Assignments → "Allowed resource deployment regions") and pick the region by the rule above.
   - Confirm in the portal's **Free services** blade, with dates recorded:
     - that B1s and B2ats v2 are offered in that region;
     - the public IP hours;
     - the ACR Standard entry;
     - the Log Analytics free ingestion.
   - Create a free Supabase project `adaura-mvp` in the matching region.
   - Use a Clerk development instance and a Paddle sandbox.
   - Optionally claim a free domain from the Student Pack.
1. **Save both plans** to `docs/agent/deploy/`, then make the code changes test-first and run the full local gate.
2. **Install `az` and `terraform`; you sign in; `terraform plan`, review, `apply`.** You add the secret values to Key Vault.
3. **Migrations** to the MVP project with the migration role. You run the password script. Advisors are checked, and the `adaura-private` bucket must exist.
4. **First deploy** through the pipeline; smoke test.
5. **Checks on the running MVP:**
   - A fixture set end to end, with reviews finished and credits settled once.
   - Restart VM-B mid-set, and the set resumes.
   - Stop VM-A's Redis for a minute, and the API stays up and the queues recover.
   - A full-length SSE stream (225 s) survives ingress and reconnects.
   - Backup, then a restore test.
   - Trigger each alert once.
6. **After one week:** Cost Management shows **≤ $1** of credit used, memory and swap are under limits, and Supabase is still active. Record the evidence in PROGRESS and DEPLOYMENT.md.

## Verification

- `terraform validate`; a second `terraform plan` shows no drift.
- Container Apps and both VMs run the same image digest.
- `https://<api-host>/health` and `/ready` return 200.
- From outside, the VMs answer on no port, and Redis is unreachable.
- Each identity reads only its own secrets.
- ACR admin user is off.
- Disks are P6 64 GB and nothing else.
- The cost report matches the budget.

## When you have paying customers (not now)

The same Terraform moves to the production design:
- Central India.
- Staging and production resource groups or subscriptions on Pay-As-You-Go.
- Workers on Container Apps with **KEDA Redis-streams scaling**, so they scale to zero when idle.
- Azure Managed Redis.
- Supabase Pro with point-in-time recovery.
- Front Door with WAF and a custom domain.
- Real AI providers with billing.

The move needs a short maintenance window for the data copy. Before month 12, decide either to renew the student offer (if still eligible) or to move to Pay-As-You-Go. Free 12-month services end then.

## Risks

- **Region list.** If your allowed regions are all far from Pakistan, latency rises; the region rule still keeps the database next to the compute.
- **1 GiB per VM.** If the interactive worker is OOM-killed, lower concurrency first. The credit can pay for a B2s (4 GiB, about $30/month) for a short test, but not for the whole year.
- **Student-tenant restrictions** may block some actions. Using managed identities instead of app registrations avoids the most common one.
- **Offer terms change.** Microsoft may change or end the offer; figures are dated in DEPLOYMENT.md, and the budget alerts catch drift.
- **Not in this plan:** the Vercel frontend deploy (Hobby is non-commercial only), live Meta publishing, real billing.
