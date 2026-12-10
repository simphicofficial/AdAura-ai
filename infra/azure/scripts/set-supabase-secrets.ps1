<#
.SYNOPSIS
  Set the MVP project's postgres password and secret API key through the Supabase Management
  API, storing both without anyone seeing them (D45).
.DESCRIPTION
  Needs a Supabase CLI login (`npx supabase login`, approved in the browser) or the variable
  SUPABASE_ACCESS_TOKEN. Then:
  1. Generates a postgres password and sets it (PATCH /v1/projects/{ref}/database/password).
     Its session-pooler URL becomes the Key Vault secret backup-database-url and the GitHub
     environment secret SUPABASE_MIGRATION_DB_URL (the GitHub CLI login must be an admin of
     -GitHubRepo).
  2. Creates a secret API key named adaura_backend_<timestamp> and stores it as the Key Vault
     secret supabase-secret-key. On rotation, delete the older key in the dashboard
     (Project Settings > API Keys) once the new one is deployed.
  Nothing is printed or logged. Afterwards run `npx supabase logout` to remove the CLI login.
#>
param(
  [Parameter(Mandatory)] [string] $VaultName,
  [Parameter(Mandatory)] [string] $ProjectRef,
  [Parameter(Mandatory)] [string] $PoolerHost,
  [string] $GitHubRepo = "simphicofficial/AdAura-ai",
  [string] $GitHubEnvironment = "mvp"
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-SupabaseToken {
  if ($env:SUPABASE_ACCESS_TOKEN) { return $env:SUPABASE_ACCESS_TOKEN }
  $file = Join-Path $HOME ".supabase\access-token"
  if (Test-Path $file) { return (Get-Content -Raw $file).Trim() }
  # The CLI keeps its login in Windows Credential Manager when it can.
  if (-not ("SupabaseCred" -as [type])) {
    Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class SupabaseCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL { public int Flags; public int Type; public string TargetName; public string Comment;
    public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName; }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr credential);
  public static byte[] Read(string target) {
    IntPtr p; if (!CredRead(target, 1, 0, out p)) return null;
    try { var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      var b = new byte[c.CredentialBlobSize]; Marshal.Copy(c.CredentialBlob, b, 0, b.Length); return b; }
    finally { CredFree(p); }
  }
}
"@
  }
  $bytes = [SupabaseCred]::Read("Supabase CLI:supabase")
  if ($bytes) { return [Text.Encoding]::UTF8.GetString($bytes).Trim() }
  throw "No Supabase login: run 'npx supabase login' first, or set SUPABASE_ACCESS_TOKEN."
}

$headers = @{ Authorization = "Bearer $(Get-SupabaseToken)" }
$api = "https://api.supabase.com/v1/projects/$ProjectRef"
function Invoke-Supabase([string] $Method, [string] $Path, [hashtable] $Body) {
  Invoke-RestMethod -Method $Method -Uri "$api$Path" -Headers $headers -ContentType "application/json" `
    -Body ($Body | ConvertTo-Json -Compress)
}

$password = New-Password
Invoke-Supabase "Patch" "/database/password" @{ password = $password } | Out-Null
$adminUrl = Get-DatabaseUrl "postgres" $ProjectRef $password $PoolerHost
Set-VaultSecret $VaultName "backup-database-url" $adminUrl
Set-GitHubEnvironmentSecret $GitHubRepo $GitHubEnvironment "SUPABASE_MIGRATION_DB_URL" $adminUrl
Write-Host "postgres password set; backup-database-url and SUPABASE_MIGRATION_DB_URL stored."

$name = "adaura_backend_$((Get-Date).ToUniversalTime().ToString('yyyyMMddHHmm'))"
$key = Invoke-Supabase "Post" "/api-keys?reveal=true" @{
  type = "secret"; name = $name; description = "AdAura MVP backend (Azure Key Vault)"
  secret_jwt_template = @{ role = "service_role" }
}
if (-not $key.api_key) { throw "Supabase created the key $name but did not return it." }
Set-VaultSecret $VaultName "supabase-secret-key" $key.api_key
Write-Host "Secret key $name created; supabase-secret-key stored."
