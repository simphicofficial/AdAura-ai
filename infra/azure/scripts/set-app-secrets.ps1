<#
.SYNOPSIS
  Store the secrets only the owner holds in Key Vault, without showing them (D45).
.DESCRIPTION
  Asks, with hidden input, for:
    - the Supabase database password (Project Settings > Database). It becomes
      backup-database-url, and the same URL is the GitHub secret SUPABASE_MIGRATION_DB_URL;
    - the Supabase secret key (Project Settings > API Keys > Secret keys);
    - the Clerk secret key (Clerk Dashboard > API keys), for the development instance.
  Press Enter at a prompt to skip that value and keep what Key Vault has.
  At the end the migration URL is put on the clipboard for the GitHub secret, then cleared.
  Nothing is printed or logged.
#>
param(
  [Parameter(Mandatory)] [string] $VaultName,
  [Parameter(Mandatory)] [string] $ProjectRef,
  [Parameter(Mandatory)] [string] $PoolerHost
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$databasePassword = Read-Hidden "Supabase database password (Enter to skip)"
if ($databasePassword) {
  $adminUrl = Get-DatabaseUrl "postgres" $ProjectRef $databasePassword $PoolerHost
  Set-VaultSecret $VaultName "backup-database-url" $adminUrl
  Write-Host "backup-database-url stored."
}

$values = [ordered]@{
  "supabase-secret-key" = "Supabase secret key (sb_secret_...)"
  "clerk-secret-key"    = "Clerk secret key (sk_test_...)"
}
foreach ($name in $values.Keys) {
  $value = Read-Hidden "$($values[$name]) (Enter to skip)"
  if ($value) {
    Set-VaultSecret $VaultName $name $value.Trim()
    Write-Host "$name stored."
  }
}

if ($databasePassword) {
  Set-Clipboard -Value $adminUrl
  Write-Host ""
  Write-Host "The migration URL is on the clipboard. In GitHub (as simphicofficial): AdAura-ai >"
  Write-Host "Settings > Environments > mvp > Add environment secret, name SUPABASE_MIGRATION_DB_URL, paste it."
  Read-Host "Press Enter after saving it to clear the clipboard"
  Set-Clipboard -Value " "
  Write-Host "Clipboard cleared."
}
