# Sequential timing of small and large JSON and XML requests. All data is made up.
# Targets: clean-only (debug port, no model), local with and without HysHys,
# and with -Cloud also the cloud model with and without HysHys (costs a little).
# For -Cloud set the key in this window first:  $env:ANTHROPIC_API_KEY_HYSHYS = '...'
param([int]$Runs = 5, [switch]$Cloud, [int]$LargeKB = 50, [string]$LocalModel = 'qwen3:4b-instruct', [string]$CloudModel = 'claude-haiku-5-5')
$ErrorActionPreference = 'Stop'

function New-Json([int]$kb) {
    $sb = New-Object Text.StringBuilder; $i = 0
    do { $i++; [void]$sb.AppendLine("{`"id`":$i,`"name`":`"Anna Schmidt`",`"email`":`"user$i@example.com`",`"ip`":`"192.0.2.10`",`"iban`":`"DE89 3704 0044 0532 0130 00`",`"note`":`"order confirmed, delivery next week, no further action needed`"}") } while ($sb.Length -lt $kb * 1024)
    $sb.ToString()
}
function New-Xml([int]$kb) {
    $sb = New-Object Text.StringBuilder; $i = 0
    do { $i++; [void]$sb.AppendLine("<order id=`"$i`"><name>Anna Schmidt</name><email>user$i@example.com</email><ip>192.0.2.10</ip><iban>DE89 3704 0044 0532 0130 00</iban><note>order confirmed, delivery next week</note></order>") } while ($sb.Length -lt $kb * 1024)
    "<orders>`n" + $sb.ToString() + "</orders>"
}
$cases = [ordered]@{ 'small-json' = (New-Json 1); 'small-xml' = (New-Xml 1); 'large-json' = (New-Json $LargeKB); 'large-xml' = (New-Xml $LargeKB) }

$targets = @(
    @{ name = 'clean-only';    url = 'http://127.0.0.1:8790'; model = $LocalModel; key = $null },
    @{ name = 'local-hyshys';  url = 'http://127.0.0.1:8787'; model = $LocalModel; key = $null },
    @{ name = 'local-direct';  url = 'http://127.0.0.1:11434'; model = $LocalModel; key = $null }
)
if ($Cloud) {
    $key = $env:ANTHROPIC_API_KEY_HYSHYS
    if (-not $key) { throw 'Set $env:ANTHROPIC_API_KEY_HYSHYS in this window first.' }
    $targets += @{ name = 'cloud-hyshys'; url = 'http://127.0.0.1:8797'; model = $CloudModel; key = $key }
    $targets += @{ name = 'cloud-direct'; url = 'https://api.anthropic.com'; model = $CloudModel; key = $key }
}

$results = foreach ($t in $targets) {
    foreach ($case in $cases.Keys) {
        $body = @{ model = $t.model; max_tokens = 20; messages = @(@{ role = 'user'; content = "Reply with the single word OK.`n`n" + $cases[$case] }) } | ConvertTo-Json -Depth 5
        $bytes = [Text.Encoding]::UTF8.GetBytes($body)
        $headers = @{}; if ($t.key) { $headers.Authorization = "Bearer $($t.key)" }
        $times = @(); $errors = 0
        # one extra warm-up request that is not counted
        for ($n = 0; $n -le $Runs; $n++) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($t.url)/v1/chat/completions" -Headers $headers -ContentType 'application/json' -Body $bytes -TimeoutSec 600 | Out-Null; $ok = $true }
            catch { $ok = $false; if ($n -gt 0) { $errors++ }; Write-Warning "$($t.name) $case : $($_.Exception.Message)" }
            $sw.Stop()
            if ($ok -and $n -gt 0) { $times += $sw.ElapsedMilliseconds }
        }
        $sorted = @($times | Sort-Object)
        $row = [pscustomobject]@{ target = $t.name; case = $case; bytes = $bytes.Length; runs = $sorted.Count; errors = $errors
            median_ms = $(if ($sorted.Count) { $sorted[[int][math]::Floor(($sorted.Count - 1) / 2)] }); max_ms = $(if ($sorted.Count) { $sorted[-1] }) }
        Write-Host ("{0,-13} {1,-11} median {2} ms" -f $row.target, $row.case, $row.median_ms)
        $row
    }
}
$out = Join-Path $PSScriptRoot 'results.csv'
$results | Export-Csv -NoTypeInformation -Path $out
$results | Format-Table -AutoSize
Write-Host "Saved $out"
