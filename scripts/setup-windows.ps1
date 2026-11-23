# HysHys dev environment setup (Windows). Run in PowerShell. Skips tools already installed.
$ErrorActionPreference = "Stop"

$packages = @(
  @{ cmd = "git";  id = "Git.Git" },
  @{ cmd = "gh";   id = "GitHub.cli" },
  @{ cmd = "go";   id = "GoLang.Go" },
  @{ cmd = "node"; id = "OpenJS.NodeJS.LTS" }
)

foreach ($p in $packages) {
  if (Get-Command $p.cmd -ErrorAction SilentlyContinue) {
    Write-Host "[ok]      $($p.cmd) already installed"
  } else {
    Write-Host "[install] $($p.id)"
    winget install --id $p.id -e --accept-package-agreements --accept-source-agreements
  }
}

Write-Host "`nOpen a NEW terminal so PATH updates, then verify:"
Write-Host "  git --version; gh --version; go version; node --version"
Write-Host "Then: gh auth login"
