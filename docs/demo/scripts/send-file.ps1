# Sends any text file through HysHys to the local model. Add -Debug8790 to only see the cleaned request.
param([Parameter(Mandatory)][string]$Path, [string]$Task = 'Summarise this file.', [string]$Model = 'qwen3:4b-instruct', [switch]$Debug8790)
$port = if ($Debug8790) { 8790 } else { 8787 }
$text = Get-Content -Raw -Encoding UTF8 -Path $Path
$body = @{ model = $Model; messages = @(@{ role = 'user'; content = "$Task`n`n$text" }) } | ConvertTo-Json -Depth 5
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "http://127.0.0.1:$port/v1/chat/completions" -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
[Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
