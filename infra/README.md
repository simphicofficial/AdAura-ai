# Infrastructure

`azure/` deploys the backend to Azure for Students for the MVP (decision D45 in [ALIGNMENT](../docs/agent/ALIGNMENT.md)). Nothing is provisioned yet. First setup, releases, rollback, secrets, backups and the free limits are in the [deployment runbook](../docs/agent/DEPLOYMENT.md).

| Path | What it holds |
| --- | --- |
| `azure/terraform/` | Every Azure resource: the network, the two VMs, Container Apps, the registry, Key Vault, logs and alerts, backups, the deploy identity and the budget. State lives in a separate storage account created by `scripts/bootstrap-state.ps1`. |
| `azure/vm/` | The cloud-init template both VMs are built from, their Compose files and `redis.conf`, and the scripts that read secrets, deploy an image, ship logs and back up Supabase. |
| `azure/scripts/` | Owner scripts that set every secret without anyone seeing it: Terraform state storage (`bootstrap-state.ps1`), runtime database and Redis passwords as SCRAM verifiers (`set-db-passwords.ps1`), the Supabase admin password and secret key through the Management API (`set-supabase-secrets.ps1`) and the Clerk secrets (`set-app-secrets.ps1`), with shared helpers in `common.ps1`. |

Terraform runs only from the owner's signed-in PC; CI never applies it. Values that are secret never pass through Terraform: it creates each Key Vault secret with the placeholder `unset`, and the owner sets the value.

Checks, from `azure/terraform/`:

```powershell
terraform fmt -check -recursive
```

```powershell
terraform init -backend=false
```

```powershell
terraform validate
```

Run `bash -n` on each script in `azure/vm/`.
