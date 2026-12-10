<#
.SYNOPSIS
  Create the storage account that holds Terraform state, once, before the first `terraform init`.
.DESCRIPTION
  Run after `az login`. Writes infra/azure/terraform/backend.hcl (git-ignored), which holds no
  secret: Terraform signs in to the state with your Azure CLI login (use_azuread_auth).
#>
param(
  [Parameter(Mandatory)] [string] $SubscriptionId,
  [string] $Location = "centralindia",
  [string] $ResourceGroup = "rg-adaura-tfstate"
)
$ErrorActionPreference = "Stop"

function Invoke-Az {
  # Windows PowerShell does not stop on a failed native command; check its exit code.
  az @args
  if ($LASTEXITCODE -ne 0) { throw "az $($args[0]) $($args[1]) failed" }
}

Invoke-Az account set --subscription $SubscriptionId
$suffix = ($SubscriptionId -replace "-", "").Substring(0, 8)
$account = "sttfadaura$suffix"
Invoke-Az group create --name $ResourceGroup --location $Location --output none
Invoke-Az storage account create --name $account --resource-group $ResourceGroup --location $Location `
  --sku Standard_LRS --min-tls-version TLS1_2 --allow-blob-public-access false `
  --allow-shared-key-access false --output none
Invoke-Az storage account blob-service-properties update --account-name $account --resource-group $ResourceGroup `
  --enable-versioning true --enable-delete-retention true --delete-retention-days 14 --output none
$me = Invoke-Az ad signed-in-user show --query id --output tsv
$scope = Invoke-Az storage account show --name $account --resource-group $ResourceGroup --query id --output tsv
Invoke-Az role assignment create --assignee-object-id $me --assignee-principal-type User `
  --role "Storage Blob Data Contributor" --scope $scope --output none
# A new role assignment takes a minute or two to reach the storage service.
foreach ($attempt in 1..12) {
  az storage container create --name tfstate --account-name $account --auth-mode login --output none 2>$null
  if ($LASTEXITCODE -eq 0) { break }
  if ($attempt -eq 12) { throw "Could not create the tfstate container: is the role assignment in place?" }
  Start-Sleep -Seconds 15
}
@"
resource_group_name  = "$ResourceGroup"
storage_account_name = "$account"
container_name       = "tfstate"
key                  = "adaura-mvp.tfstate"
use_azuread_auth     = true
"@ | Set-Content -Encoding utf8 (Join-Path $PSScriptRoot "..\terraform\backend.hcl")
Write-Host "State storage ready: $account. Next: terraform init -backend-config=backend.hcl"
