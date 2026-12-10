<#
.SYNOPSIS
  Store the Clerk secrets, which only the owner can copy from the Clerk dashboard, in Key Vault
  without showing them (D45).
.DESCRIPTION
  Asks, with hidden input, for the Clerk secret key (API keys, sk_test_...) and the webhook
  signing secret (Webhooks, whsec_...) of the development instance. Press Enter to skip one and
  keep what Key Vault has; until set, the API runs without the Clerk directory and webhooks.
  Nothing is printed or logged. Supabase secrets come from set-supabase-secrets.ps1, and the
  runtime database and Redis passwords from set-db-passwords.ps1.
#>
param(
  [Parameter(Mandatory)] [string] $VaultName
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$values = [ordered]@{
  "clerk-secret-key"     = "Clerk secret key (sk_test_..., Enter to skip)"
  "clerk-webhook-secret" = "Clerk webhook signing secret (whsec_..., Enter to skip)"
}
foreach ($name in $values.Keys) {
  $value = Read-Hidden $values[$name]
  if ($value) {
    Set-VaultSecret $VaultName $name $value.Trim()
    Write-Host "$name stored."
  }
}
