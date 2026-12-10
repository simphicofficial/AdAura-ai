<#
.SYNOPSIS
  Create the runtime database and Redis passwords for one deployment and store them in Key
  Vault, without showing them (D45).
.DESCRIPTION
  1. Generates passwords for adaura_api, adaura_worker and Redis.
  2. Writes database-url, worker-database-url, redis-password and redis-url to Key Vault.
  3. Prints ALTER ROLE statements that carry each database password as a SCRAM-SHA-256
     verifier, never as text. Run them in the Supabase SQL editor of the project (or through
     the Supabase connector). A verifier cannot be used to log in, so the output is safe to
     paste.
  No password is printed or logged: each value reaches the Azure CLI through a temporary file
  in your own temp folder, deleted at once, so it never appears on a command line. Run the
  script again to rotate. The postgres role is not covered: Supabase lets only the dashboard
  change it (set-app-secrets.ps1). Works in Windows PowerShell 5.1 and PowerShell 7.
.PARAMETER PoolerHost
  The project's session pooler host, from Supabase > Connect (for example
  aws-0-ap-southeast-1.pooler.supabase.com). The session pooler is reachable over IPv4.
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

Write-Host "Key Vault updated. Run this SQL in project $ProjectRef, then redeploy (or restart"
Write-Host "the VMs) so every process reads the new values:"
Write-Output "alter role adaura_api with login password '$(Get-ScramVerifier $api)';"
Write-Output "alter role adaura_worker with login password '$(Get-ScramVerifier $worker)';"
