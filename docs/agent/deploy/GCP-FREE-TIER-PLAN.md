# Plan: deploy the AdAura backend on Google Cloud's always-free tier ($0 a month)

> **Status:** alternative, not active. Saved on 10 December 2026 at the owner's request. Hosting moved to Azure for Students ([AZURE-STUDENT-PLAN.md](AZURE-STUDENT-PLAN.md), D45). Kept as the plan to follow if the project returns to Google Cloud.

## Context

The backend is complete through P3. It consists of the FastAPI API, three Taskiq worker pools and the leased scheduler, all in `api/`, and it runs only locally and in CI. The owner wants it deployed on Google Cloud (D10) for MVP testing, following best practice and with a reason for every practice. **Spending must be $0 until there are paying customers.** The owner's $300 trial credit has expired, so the plan uses only the always-free tier, which does not expire.

**The one thing that cannot be avoided:** Google requires an **activated billing account** with a payment card even for always-free use. The free-tier documentation says the Free Tier continues after the trial if the account is upgraded to a paid billing account. Usage inside the free limits is never charged. This plan keeps every resource inside those limits and adds three protections: a $1 alert, per-service caps, and an automatic kill switch that disables billing if spending ever reaches $2. Activating the account is an owner action in step 0.

**Owner decisions (9 December 2026):**
- The MVP runs completely free.
- Region: Oregon. The always-free VM exists only in us-west1, us-central1 and us-east1, and Supabase is in AWS us-west-2, next to us-west1. About 250 ms from Pakistan, accepted for the MVP.
- Infrastructure as code: Terraform.
- One instance per process.
- One MVP environment. The current Oregon Supabase project stays the CI test project, so the MVP gets the second free Supabase project.

**Reused as-is:**
- `api/Dockerfile`: one image for every process, non-root, no secrets, `/health` and `/ready`.
- The entry points in `README.md` line 50.
- `ADAURA_*` settings (`adaura/settings.py`) and the database roles `adaura_api`, `adaura_worker` and the migration role.
- JSON logs (`adapters/logging.py`).
- Durable jobs: leases, outbox and reconcilers. Queue truth lives in Postgres, so losing Redis or a worker loses no work.
- The SSE stream already closes itself after 900 s (`api/adaura/api/routes/events.py:42`).

## Target architecture (all inside free limits)

```
Browser / Vercel (later) ─HTTPS─> Cloud Run service adaura-api  (us-west1, request billing, min 0, max 1)
                                     │ Direct VPC egress, private ranges only
                                     ▼
          e2-micro VM adaura-workers (us-west1, 30 GB standard disk, NO external IPv4)
            ├─ redis-server (Debian package, internal IP only, password, noeviction, AOF)
            ├─ docker: worker interactive · worker batch · scheduler (same image digest as the API)
            └─ outbound: Google APIs via Private Google Access; Supabase etc. via external IPv6
     both ─TLS─> Supabase Free project "adaura-mvp" (AWS us-west-2): Postgres (direct IPv6 connection) + private Storage
Artifact Registry · Secret Manager · Cloud Logging · GCS backup bucket (us-west1) · Budget + kill switch
```

**Why this shape:**
- **API on Cloud Run:** request-based billing gives 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests free each month. It costs nothing while idle and gives a free HTTPS URL with no load balancer.
- **Workers on the VM:** they must run 24/7, and always-on Cloud Run is about 11 times the free allowance. One e2-micro VM is free for every hour of the month.
- **Redis on the VM:** Upstash Free allows 500,000 commands a month. Our consumers ask Redis for work every 2 seconds, about 1.3 million commands a month each even when idle, so Upstash Free would run out within days.
- **No external IPv4 on the VM:** since 2024 Google bills an in-use external IPv4 at about $3.65 a month, and it is unclear whether the free tier covers it. The VM does not need one:
  - Gemini, Artifact Registry, Secret Manager and Logging are reached through **Private Google Access**.
  - Supabase's direct Postgres host (`db.<ref>.supabase.co`) and its Storage API are reached over **external IPv6**.
  - Debian packages also come over external IPv6.
  - Everything else is avoided: Redis comes from Debian, not Docker Hub, and Docker from Debian's `docker.io`.
- **Direct VPC egress, not a Serverless VPC Access connector:** a connector runs billed VMs, and Direct VPC egress has no standing cost.

## Free limits and how we stay inside them

| Free limit | Risk for AdAura | What we do |
|---|---|---|
| e2-micro: 1 shared vCPU class, **1 GB RAM**; 30 GB **standard** persistent disk; 1 GB egress/month from North America | Memory is tight. The default "balanced" disk costs about $3/month. Image uploads to Supabase count as egress. | 1.5 GB swap file. Memory limits per container. `ADAURA_IMAGE_CONCURRENCY=1` and `ADAURA_CREATIVE_SLOT_CONCURRENCY=1`. No publish worker until P4. The disk type is pinned to `pd-standard` in Terraform. Egress is watched by an alert at 700 MB. |
| Cloud Run: 180k vCPU-s, 360k GiB-s, 1 GB egress | An open SSE stream keeps an instance billed. 180k vCPU-s is about 50 instance-hours at 1 vCPU. | `max_instances=1` and concurrency 40, so all users share one instance. Streams already end after 900 s, and the frontend reconnects only while a job is running (recorded as a frontend follow-up). `ADAURA_STREAM_MAX_SECONDS` becomes a setting so it can be lowered. |
| Secret Manager: **6 active secret versions** and 10,000 accesses/month | We have about 9 separate secret values | **One secret per process holding an env file**: `api-env`, `worker-env`, and the CI migration URL as `migrate-env`. At most 2 active versions each; old versions are destroyed after rotation. Read once at start. |
| Artifact Registry: 0.5 GB | The image is about 300 MB, so a second image exceeds the limit | A cleanup policy keeps only the current image. Rollback means redeploying the previous git SHA, about 4 minutes. |
| Cloud Storage: 5 GB in us-west1, 5,000 Class A ops | Backups must fit | A daily `pg_dump` and changed objects only; 14-day retention. |
| Cloud Logging: 50 GiB/project | Fine | Docker's `gcplogs` driver sends container logs straight to Cloud Logging. It needs no agent and so saves about 150 MB of RAM. |
| Supabase Free: 500 MB database, **1 GB storage**, 5 GB egress, **no backups**, **pauses after 7 inactive days**, 2 free projects | Generated pictures fill 1 GB after about 100 sets | Storage and database size are logged daily and alerted at 70%. Our own backups. The scheduler's queries keep the project active; verify after a quiet week. |
| Gemini free tier: text models only, **no image quota**, Google may use free-tier prompts to improve its products | Real images cannot be generated for free; customer content would be shared | `ADAURA_IMAGE_PROVIDER=fixture`. Text on Gemini free only with test data, or `fixture`. Real AI starts with paid launch. |
| GitHub Actions: 2,000 min/month (private repository) | Builds use minutes | Deploy only from `main` after the gate; cache the uv and Docker layers. |
| Cloud Monitoring alerting may be billed per condition | Alerts could cost money | Step 0 checks the current price. If alerts are billed, keep only the uptime alert, and the scheduler emails a daily health summary through the existing notification path. |

## Best practices: what we do and why

### 1. Cost protection

| Practice | What we do | Why |
|---|---|---|
| Budget alert at $1 | Email at 50%, 90% and 100% | On a free setup, any charge means a setting is wrong; you hear about it the same day. |
| **Automatic kill switch** | Budget → Pub/Sub (free tier) → a small Cloud Run function (free tier) that removes billing from the project at $2 | Budget alerts only notify. This guarantees a mistake can never cost more than a few dollars. The cost is that everything stops until you re-enable billing, which is the right trade for a $0 MVP. |
| Hard caps on every scalable thing | Cloud Run `max_instances=1`; AI daily caps (D40) at 0 for paid providers; no load balancer, NAT, connector, snapshots or Cloud SQL | Free limits are exceeded by scaling or by always-billed resources; there are none. |
| Money stays sandbox | Paddle sandbox, no live Meta | AGENTS.md: real spend is a separate owner decision. |

### 2. Infrastructure as code

| Practice | What we do | Why |
|---|---|---|
| Terraform for all GCP resources | `infra/terraform/`: APIs, VPC with a dual-stack subnet and Private Google Access, firewall, VM, Cloud Run, Artifact Registry with a cleanup policy, secrets, service accounts, buckets, budget, kill switch and uptime check | Repeatable and reviewable. The same code with larger sizes and the Mumbai region becomes the paid setup. |
| Remote state in GCS with versioning | A `tfstate` bucket in us-west1 (inside the free 5 GB) | State survives a lost laptop and cannot be overwritten by two runs at once. |
| No secret values in Terraform | Terraform creates the empty secrets and access bindings; the owner adds values with `gcloud secrets versions add` | Terraform state is readable by its operators. |
| The VM is described as code | `infra/vm/startup.sh` installs swap, Docker, Redis and the units. `infra/vm/compose.yaml`, `infra/vm/redis.conf` and `infra/vm/backup.sh` live in git. | The VM can be destroyed and rebuilt in minutes, with no hand-made state. |

### 3. Build, release and rollback

| Practice | What we do | Why |
|---|---|---|
| Build once, run one digest everywhere | GitHub Actions builds `api/Dockerfile` once per commit, tags it with the SHA and pushes it to Artifact Registry. Cloud Run and the VM run **that digest**. | The API and the workers always agree on queue messages. |
| No stored cloud keys | Workload Identity Federation restricted to this repository's `main` | A leaked JSON key is the most common cloud breach. |
| Gated deploy | `deploy.yml` runs only after Foundation, Security and CodeQL pass, and waits for approval in a GitHub Environment `mvp` | Nothing untested reaches testers, and each release has a recorded approver. |
| Migrations first, additive only | Supabase CLI `db push` with the migration role (TECHNICAL-PLAN rule) | Old and new code both run on the new schema, so a code rollback never needs a schema rollback. |
| API first, then workers | New Cloud Run revision → `/health` and `/ready` smoke test → the VM pulls the digest over **IAP SSH** and restarts its containers | Consumers never meet messages from code they don't know. IAP needs no open port and no SSH keys, and it is free. |
| Rollback | Cloud Run keeps the previous revision for instant traffic rollback; the VM redeploys the previous SHA | Fast recovery inside the 0.5 GB registry limit. |

### 4. Identity, secrets and network

| Practice | What we do | Why |
|---|---|---|
| A service account per runtime | `sa-api`, `sa-workers`, `sa-deployer`, `sa-killswitch`; never the default compute account | A compromised process reaches only its own permissions. |
| An env-file secret per process | Cloud Run mounts `api-env` as a file. The VM's startup reads `worker-env` into a root-only file in memory (tmpfs). A new setting, `ADAURA_ENV_FILE`, tells `Settings` where to read it. | Least privilege per process and within the 6-version free limit. Nothing is in the image, git or disk. |
| Database roles per process | API: `adaura_api`. Workers: `adaura_worker`. Migration role only in CI. `postgres` never at runtime. | RLS and the grants are the tenant boundary (existing design). |
| Redis only on a private address | Bound to the VM's internal IP with a password. The firewall allows 6379 only from the Cloud Run egress subnet. | A public Redis is found and abused within hours. |
| No inbound access to the VM | Only IAP's range on port 22; everything else denied; no external IPv4 | Nothing public to attack. |
| CORS and Clerk parties pinned | Only the MVP frontend origin(s) | Other sites cannot use a member's session. |
| TLS everywhere | Supabase "enforce SSL"; Redis traffic stays inside the VPC | Data crossing from Google to AWS stays encrypted. |

### 5. Data protection

| Practice | What we do | Why |
|---|---|---|
| Our own nightly backup | `pg_dump` (Postgres 17 client) and changed Storage objects → GCS with versioning and 14-day retention | Supabase Free has no backups. |
| A restore test before testers arrive | Restore into a local Postgres; compare row counts and file checksums | An untested backup is a guess. |
| Redis treated as disposable | AOF and noeviction; reconcilers rebuild queue work from Postgres | The free VM is not a single point of data loss. |

### 6. Reliability

| Practice | What we do | Why |
|---|---|---|
| Durable jobs over graceful shutdown | Stop new claims on SIGTERM; interrupted jobs resume after their lease (proven by the kill tests) | Reboots and deploys cause delay, never lost or duplicated work. |
| Startup retries in the consumers | Same as the scheduler's `start_brokers` | Redis and the network may come up a few seconds after Docker. |
| Restart on failure | `restart: unless-stopped`; Docker and Redis enabled at boot; VM automatic restart | Google can move or reboot the free VM at any time. |
| Health checks | Uptime check on `/health` and `/ready`; the scheduler logs a heartbeat and queue health every minute | Shows "alive" separately from "working". |

### 7. Observability

| Practice | What we do | Why |
|---|---|---|
| Logs that Cloud Logging understands | Add `severity` and `logging.googleapis.com/trace` to the JSON formatter | Without `severity`, Cloud Logging cannot filter or alert by level. |
| Queue and resource health in logs | A minute tick logs the oldest job per pool, outbox lag, dead letters and the lease holder; a VM cron logs memory, swap and disk | The workers have no HTTP endpoint, and the free VM has no memory metric without an agent. |
| No customer content in logs | Existing redaction | Logs are visible to all project members. |

### 8. Security baseline

| Practice | What we do | Why |
|---|---|---|
| Patching | Debian unattended security upgrades; CI rebuilds the image weekly | The VM is ours to patch. |
| Org policy where available | Disable service-account key creation, uniform bucket access | Removes whole classes of mistakes. |
| Audit and least-privilege humans | Admin Activity audit logs (free); deploys only through the pipeline; break-glass steps in the runbook | Manual changes are the main source of drift. |
| Threat model update | VM, firewall, IAP, secrets, CI federation, kill switch in `THREAT-MODEL.md` | Keeps the security record true to what runs. |

## Repository changes

- **Infrastructure:**
  - `infra/terraform/*.tf` (one `mvp` environment; variables for region and sizes).
  - `infra/killswitch/main.py` (budget → disable billing, about 40 lines, unit-tested).
  - `infra/vm/{startup.sh,compose.yaml,redis.conf,backup.sh}` and `infra/README.md`.
- **Pipeline:** `.github/workflows/deploy.yml` (build, push, approve, migrate, deploy the API, smoke test, update the VM).
- **Code, each change test-first:**
  - `api/adaura/settings.py`: `ADAURA_ENV_FILE`, `ADAURA_ENVIRONMENT` (`local|mvp|production`; `mvp` refuses missing required secrets), and `ADAURA_STREAM_MAX_SECONDS`. Unit tests.
  - `api/adaura/adapters/logging.py`: `severity` and trace fields. Unit test.
  - `api/adaura/workers/run.py`: broker startup retries reusing `start_brokers`, and stop new claims on SIGTERM. Unit tests.
  - `api/adaura/workers/scheduler.py`: a queue-health tick. Unit test.
  - `api/scripts/smoke.py`: `/health`, `/ready`, an authenticated read with a test user, and a no-op job round trip through the VM workers.
- **Docs in the same change set:**
  - New `docs/agent/DEPLOYMENT.md`: setup, release, rollback, secret rotation, backup and restore, the free limits with dated figures, the kill switch, the upgrade path.
  - README "Deploy" section.
  - TECHNICAL-PLAN hosting row.
  - ALIGNMENT D45 (free-tier MVP in Oregon on Cloud Run plus an e2-micro VM, Terraform, $2 kill switch, Mumbai at paid launch).
  - THREAT-MODEL.
  - PROGRESS evidence and follow-ups.
  - `.env.example`.

## Order of work

0. **Owner setup** (only you):
   - Activate a paid Cloud Billing account. No charge inside the free limits.
   - Create the project `adaura-mvp`.
   - Create a free Supabase project `adaura-mvp` in us-west-2.
   - Use a Clerk development instance and a Paddle sandbox.
   - Check three dated facts and record them:
     - the external IPv6 price;
     - the alerting price;
     - whether Supabase's Storage host answers over IPv6.
1. **Code changes**, test-first, with the full local gate.
2. **`terraform plan`, review, `apply`.** You add the three secret values.
3. **Migrations** to the MVP project with the migration role; advisors checked.
4. **First deploy** through the pipeline; smoke test.
5. **Checks on the running MVP:**
   - A fixture set end to end, with reviews finished and credits settled once.
   - Reboot the VM mid-set, and the set resumes.
   - Run the backup and do a restore test.
   - Trigger the uptime alert and a $0.01 test of the kill switch in a scratch project.
6. **After one week:** the billing report shows **$0.00**, and memory and swap stay below limits. Then record the evidence in PROGRESS and DEPLOYMENT.md.

## Verification

- `terraform validate`; a second `terraform plan` shows no drift.
- Cloud Run and the VM run the same digest.
- `https://<service>.run.app/health` and `/ready` return 200.
- From outside, the VM has no IPv4 address and ports 22 and 6379 are unreachable.
- Each service account can read only its own secret.
- At most 6 active secret versions.
- Registry usage under 0.5 GB.
- The VM's disk type is `pd-standard`.
- The billing report shows $0.00 after a week.

## Upgrade path when you have paying customers (not now)

Triggers: paying users, Supabase storage near 1 GB, VM memory pressure, real AI images, or the need for real backups. The same Terraform then moves to the production design:
- Mumbai region.
- Staging and production projects.
- Cloud Run worker pools instead of the VM.
- Supabase Pro with point-in-time recovery.
- Upstash or Memorystore for Redis.
- A load balancer with Cloud Armor and a custom domain.
- Per-process service accounts.

The move needs a short maintenance window with `pg_dump`/restore and a storage copy. Expected cost then is about $150–250 a month of compute per environment, plus data services and AI.

## Risks

- **1 GB RAM.** If the interactive worker is OOM-killed, lower concurrency further or run it only on demand. The paid fix is e2-small, about $13/month.
- **IPv6 reachability.** If a provider the workers need has no IPv6, the fallback is an ephemeral IPv4 at about $3.65/month, so not $0. Only Supabase Storage is uncertain; it is checked in step 0.
- **The kill switch stops everything** if spending reaches $2. This is intended; re-enabling billing restores service.
- **Free-tier terms change** with 30 days' notice. Figures are dated in DEPLOYMENT.md, and the budget alert catches drift.
- **Vercel Hobby is for non-commercial use only.** This matters when the frontend is deployed for paying users; the frontend deploy is not in this plan.
