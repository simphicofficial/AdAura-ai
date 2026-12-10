# Helpers shared by the owner scripts in this folder (dot-source it). Nothing here prints a
# secret value. Works in Windows PowerShell 5.1 and PowerShell 7.

# A shell opened before the Azure CLI was installed does not have it on PATH yet.
$azureCli = "C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin"
if (-not (Get-Command az -ErrorAction SilentlyContinue) -and (Test-Path $azureCli)) {
  $env:PATH = "$azureCli;$env:PATH"
}

$script:Random =[System.Security.Cryptography.RandomNumberGenerator]::Create()

function New-Password {
  # 32 letters and digits (about 186 bits): safe inside URLs, env files and redis.conf.
  $alphabet = [char[]]"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
  $limit = 256 - (256 % $alphabet.Length)  # reject bytes above this so every letter is equally likely
  $chars = New-Object System.Collections.Generic.List[char]
  $byte = New-Object byte[] 1
  while ($chars.Count -lt 32) {
    $script:Random.GetBytes($byte)
    if ($byte[0] -lt $limit) { $chars.Add($alphabet[$byte[0] % $alphabet.Length]) }
  }
  -join $chars
}

function Set-VaultSecret([string] $Vault, [string] $Name, [string] $Value) {
  # Through a temporary file that only this user can read, deleted at once, so the value never
  # appears on a command line or in the process list.
  $file = New-TemporaryFile
  try {
    [System.IO.File]::WriteAllText($file.FullName, $Value)
    az keyvault secret set --vault-name $Vault --name $Name --file $file.FullName --output none
    if ($LASTEXITCODE -ne 0) { throw "Could not write $Name to Key Vault $Vault." }
  } finally {
    Remove-Item $file.FullName -Force
  }
}

function Set-GitHubEnvironmentSecret([string] $Repo, [string] $Environment, [string] $Name, [string] $Value) {
  # Fed to `gh secret set` on standard input from a temporary file, so the value is never on a
  # command line. Uses the GitHub CLI's stored login (an admin of the repository), not GH_TOKEN.
  $file = New-TemporaryFile
  $token = $env:GH_TOKEN
  try {
    [System.IO.File]::WriteAllText($file.FullName, $Value)
    $env:GH_TOKEN = $null
    $run = Start-Process gh -ArgumentList "secret", "set", $Name, "--env", $Environment, "--repo", $Repo `
      -RedirectStandardInput $file.FullName -NoNewWindow -Wait -PassThru
    if ($run.ExitCode -ne 0) { throw "Could not set the GitHub secret $Name in $Repo ($Environment)." }
  } finally {
    $env:GH_TOKEN = $token
    Remove-Item $file.FullName -Force
  }
}

function Read-Hidden([string] $Prompt) {
  # Typed or pasted without echo; returned as plain text only inside this process.
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Get-ScramVerifier([string] $Password, [byte[]] $Salt = $null, [int] $Iterations = 4096) {
  # Postgres's stored form of a password (SCRAM-SHA-256). `ALTER ROLE ... PASSWORD '<verifier>'`
  # sets the password without the plain text reaching the database, its logs or the SQL editor.
  # The verifier cannot be used to log in; with a 32-character random password it cannot be
  # reversed either.
  if (-not $Salt) { $Salt = New-Object byte[] 16; $script:Random.GetBytes($Salt) }
  $kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $Salt, $Iterations,
    [System.Security.Cryptography.HashAlgorithmName]::SHA256)
  $hmac = [System.Security.Cryptography.HMACSHA256]::new($kdf.GetBytes(32))
  $clientKey = $hmac.ComputeHash([Text.Encoding]::ASCII.GetBytes("Client Key"))
  $serverKey = $hmac.ComputeHash([Text.Encoding]::ASCII.GetBytes("Server Key"))
  $storedKey = [System.Security.Cryptography.SHA256]::Create().ComputeHash($clientKey)
  $b64 = { param($bytes) [Convert]::ToBase64String($bytes) }
  "SCRAM-SHA-256`$${Iterations}:$(& $b64 $Salt)`$$(& $b64 $storedKey):$(& $b64 $serverKey)"
}

function Get-DatabaseUrl([string] $Role, [string] $ProjectRef, [string] $Password, [string] $PoolerHost) {
  # Supabase's session pooler (IPv4): the user name carries the project ref.
  $encoded = [Uri]::EscapeDataString($Password)
  "postgresql://$Role.$($ProjectRef):$encoded@$($PoolerHost):5432/postgres?sslmode=require"
}
