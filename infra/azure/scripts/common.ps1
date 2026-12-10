# Helpers shared by the owner scripts in this folder (dot-source it). Nothing here prints a
# secret value. Works in Windows PowerShell 5.1 and PowerShell 7.

$script:Random = [System.Security.Cryptography.RandomNumberGenerator]::Create()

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

function Read-Hidden([string] $Prompt) {
  # Typed or pasted without echo; returned as plain text only inside this process.
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Get-DatabaseUrl([string] $Role, [string] $ProjectRef, [string] $Password, [string] $PoolerHost) {
  # Supabase's session pooler (IPv4): the user name carries the project ref.
  $encoded = [Uri]::EscapeDataString($Password)
  "postgresql://$Role.$($ProjectRef):$encoded@$($PoolerHost):5432/postgres?sslmode=require"
}
