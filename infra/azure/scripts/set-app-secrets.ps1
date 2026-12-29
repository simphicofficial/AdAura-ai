<#
.SYNOPSIS
  Store the secrets only the owner can copy from a provider dashboard, Clerk, Paddle, Resend, Gemini
  and Cloudflare, in Key Vault without showing them (D45, D52, D56).
.DESCRIPTION
  Asks, with hidden input, for the Clerk secret key (API keys, sk_test_...) and the webhook
  signing secret (Webhooks, whsec_...) of the development instance, and for the Paddle SANDBOX
  API key (pdl_sdbx_apikey_...) and the Paddle webhook destination's secret key, and for the
  Resend API key (Sending access, re_...) and its webhook's signing secret, and for the Gemini
  key and the Cloudflare account ID and token (D58). Press Enter to
  skip one and keep what Key Vault has; until set, the API runs without that feature (503).
  -LocalEnv also writes the Paddle key to api/.env for local tests, replacing an earlier line.
  Nothing is printed or logged. Supabase secrets come from set-supabase-secrets.ps1, and the
  runtime database and Redis passwords from set-db-passwords.ps1.
#>
param(
  [Parameter(Mandatory)] [string] $VaultName,
  [switch] $LocalEnv
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$values = [ordered]@{
  "clerk-secret-key"     = "Clerk secret key (sk_test_..., Enter to skip)"
  "clerk-webhook-secret" = "Clerk webhook signing secret (whsec_..., Enter to skip)"
  "paddle-api-key"       = "Paddle SANDBOX API key (pdl_sdbx_apikey_..., Enter to skip)"
  "paddle-webhook-secret" = "Paddle webhook destination secret key (Enter to skip)"
  "resend-api-key"        = "Resend API key with Sending access (re_..., Enter to skip)"
  "resend-webhook-secret" = "Resend webhook signing secret (whsec_..., Enter to skip)"
  "gemini-api-key"        = "Gemini API key (Enter to skip)"
  "cloudflare-account-id" = "Cloudflare account ID (32 letters and digits, Enter to skip)"
  "cloudflare-api-token"  = "Cloudflare API token for Workers AI (Enter to skip)"
}
$prefixes = @{
  "paddle-api-key"        = "pdl_sdbx_apikey_"
  "resend-api-key"        = "re_"
  "resend-webhook-secret" = "whsec_"
}
foreach ($name in $values.Keys) {
  $value = Read-Hidden $values[$name]
  if (-not $value) { continue }
  $value = $value.Trim()
  if ($prefixes[$name] -and -not $value.StartsWith($prefixes[$name])) {
    Write-Host "That is not a $name value ($($prefixes[$name])...). Nothing stored."
    continue
  }
  Set-VaultSecret $VaultName $name $value
  Write-Host "$name stored."
  if ($LocalEnv -and $name -eq "paddle-api-key") {
    $envFile = Join-Path $PSScriptRoot "..\..\..\api\.env"
    $kept = if (Test-Path $envFile) {
      @(Get-Content $envFile | Where-Object { $_ -notmatch '^ADAURA_PADDLE_API_KEY=' })
    } else { @() }
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllLines($envFile, $kept + "ADAURA_PADDLE_API_KEY=$value", $utf8)
    Write-Host "paddle-api-key written to api/.env."
  }
}
