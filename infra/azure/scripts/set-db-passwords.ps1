<#
.SYNOPSIS
  Create the runtime database and Redis passwords for one deployment and store them in Key
  Vault, without showing them (D45).
.DESCRIPTION
  1. Generates passwords for adaura_api, adaura_worker and Redis.
  2. Writes database-url, worker-database-url, redis-password and redis-url to Key Vault.
  3. Copies the matching ALTER ROLE statements to the clipboard. Paste them into the Supabase
     SQL editor of the MVP project and run them; then press Enter here to clear the clipboard.
  Nothing is printed or logged. Each value reaches the Azure CLI through a temporary file in
  your own temp folder, deleted at once, so it never appears on a command line. Run the script
  again to rotate every password. Works in Windows PowerShell 5.1 and PowerShell 7.
.PARAMETER PoolerHost
  The project's session pooler host, from Supabase > Connect (for example
  aws-0-ap-south-1.pooler.supabase.com). The session pooler is reachable over IPv4.
#>
param(
  [Parameter(Mandatory)] [string] $VaultName,
  [Parameter(Mandatory)] [string] $ProjectRef,
  [Parameter(Mandatory)] [string] $PoolerHost,
  [string] $RedisHost = "10.20.1.10"
)
$ErrorActionPreference = "Stop"

. (Join-Path $PSScriptRoot "common.ps1")

$api = New-Password
$worker = New-Password
$redis = New-Password
Set-VaultSecret $VaultName "database-url" (Get-DatabaseUrl "adaura_api" $ProjectRef $api $PoolerHost)
Set-VaultSecret $VaultName "worker-database-url" (Get-DatabaseUrl "adaura_worker" $ProjectRef $worker $PoolerHost)
Set-VaultSecret $VaultName "redis-password" $redis
Set-VaultSecret $VaultName "redis-url" "redis://:$redis@$($RedisHost):6379/0"

Set-Clipboard -Value @"
alter role adaura_api with login password '$api';
alter role adaura_worker with login password '$worker';
"@
Write-Host "Key Vault updated. The ALTER ROLE statements are on the clipboard:"
Write-Host "paste them into the Supabase SQL editor of project $ProjectRef and run them."
Read-Host "Press Enter after running them to clear the clipboard"
Set-Clipboard -Value " "
Write-Host "Clipboard cleared. Redeploy (or restart the VMs) so every process reads the new values."
