# Creates .env in the repository root with random local settings (currently HYSHYS_MASTER_KEY for encrypted
# upstream API keys in Model routing). If .env exists, adds only the keys it lacks and leaves existing lines
# unchanged. Prints key names only, never values. Never commit .env.
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot '..\.env'
$exists = Test-Path $file

function New-HexSecret {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

$keys = @('HYSHYS_MASTER_KEY')
$present = @()
if ($exists) {
  $present = @(Get-Content $file | ForEach-Object { ($_ -split '=', 2)[0].Trim() })
}

$lines = @()
$added = @()
foreach ($key in $keys) {
  if ($present -contains $key) { continue }
  $value = New-HexSecret
  $lines += "$key=$value"
  $added += $key
}

if ($added.Count -eq 0) {
  '.env has all keys, left unchanged'
  return
}

$utf8 = New-Object Text.UTF8Encoding $false
if ($exists) {
  $text = [IO.File]::ReadAllText($file)
  $prefix = if ($text.Length -gt 0 -and -not $text.EndsWith("`n")) { "`r`n" } else { '' }
  [IO.File]::AppendAllText($file, $prefix + (($lines -join "`r`n") + "`r`n"), $utf8)
  'added to .env: ' + ($added -join ', ')
} else {
  [IO.File]::WriteAllText($file, (($lines -join "`r`n") + "`r`n"), $utf8)
  'created .env with: ' + ($added -join ', ')
}
