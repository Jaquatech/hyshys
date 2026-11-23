# Registers "HysHys OpsRunner": starts tools/workers/opsrunner.py hidden (pythonw) at logon, one instance only.
# Run once from the repo root:  powershell -ExecutionPolicy Bypass -File tools\workers\register-opsrunner.ps1
# Remove:  Unregister-ScheduledTask -TaskName 'HysHys OpsRunner' -Confirm:$false
$ErrorActionPreference = 'Stop'
$name = 'HysHys OpsRunner'
$script = Join-Path $PSScriptRoot 'opsrunner.py'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$pyw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pyw) { $pyw = (Get-Command python.exe).Source -replace 'python\.exe$', 'pythonw.exe' }
if (-not (Test-Path $pyw)) { throw "pythonw.exe not found next to python.exe" }

$action = New-ScheduledTaskAction -Execute $pyw -Argument "`"$script`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
try {
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description "Runs command files from $root\.workers\commands (HysHys dispatcher ops). One instance." -Force | Out-Null
    Start-ScheduledTask -TaskName $name
    "registered scheduled task '$name' (at logon, one instance, restarts on failure) and started it"
} catch {
    # No permission for a logon task: fall back to a Startup-folder shortcut (the runner's own lock prevents stacking).
    $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'HysHys OpsRunner.lnk'
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk); $s.TargetPath = $pyw; $s.Arguments = "`"$script`""; $s.WorkingDirectory = $root; $s.Save()
    Start-Process -FilePath $pyw -ArgumentList "`"$script`"" -WorkingDirectory $root -WindowStyle Hidden
    "scheduled task not allowed ($($_.Exception.Message)); created Startup shortcut $lnk and started the runner"
}
Start-Sleep 7
Get-Content (Join-Path $root '.workers\commands\runner.json') -ErrorAction SilentlyContinue
