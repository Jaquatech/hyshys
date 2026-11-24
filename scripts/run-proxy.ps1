# Runs the proxy from source with VCS info, so /version shows the commit and build time.
# Runs from the repository root whatever the current folder is. Extra arguments are passed to the proxy unchanged.
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    go run -buildvcs=true ./cmd/hyshys @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
