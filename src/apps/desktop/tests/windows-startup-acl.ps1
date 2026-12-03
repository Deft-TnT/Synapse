# Run with Windows PowerShell -STA and a disposable scratch directory.
param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$Scratch
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$user = [Security.Principal.WindowsIdentity]::GetCurrent()
$sidType = [Security.Principal.SecurityIdentifier]
$adminOwner = $user.Owner.Value -eq 'S-1-5-32-544'
$exe = (Resolve-Path -LiteralPath $Executable).Path
$run = Join-Path $Scratch ("synapse-startup-" + [guid]::NewGuid().ToString('N'))
$desktop = [Windows.Automation.AutomationElement]::RootElement
$children = [Windows.Automation.TreeScope]::Children
$descendants = [Windows.Automation.TreeScope]::Descendants
$all = [Windows.Automation.Condition]::TrueCondition

$modes = @('normal', 'demo', 'held')
if ($adminOwner) { $modes += 'user-owned', 'foreign' }
foreach ($mode in $modes) {
    $profileDir = Join-Path $run $mode
    $data = Join-Path $profileDir '.synapse\data'
    [void][IO.Directory]::CreateDirectory($data)
    $marker = Join-Path $data 'existing.txt'
    [IO.File]::WriteAllText($marker, 'keep')
    if ($mode -in 'foreign', 'user-owned') {
        $acl = Get-Acl -LiteralPath $data
        $fixtureOwner = if ($mode -eq 'foreign') { [Security.Principal.SecurityIdentifier]'S-1-5-18' } else { $user.User }
        $acl.SetOwner($fixtureOwner)
        Set-Acl -LiteralPath $data -AclObject $acl
    }
    $before = Get-Acl -LiteralPath $data
    $expected = if ($mode -eq 'foreign') { 'S-1-5-18' } elseif ($mode -eq 'user-owned') { $user.User.Value } else { $user.Owner.Value }
    if ($before.GetOwner($sidType).Value -ne $expected) { throw "Invalid $mode fixture owner" }
    $start = [Diagnostics.ProcessStartInfo]::new($exe)
    if ($mode -eq 'demo') { $start.Arguments = '--demo' }
    $start.UseShellExecute = $false
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    foreach ($key in 'HOME', 'USERPROFILE') { $start.EnvironmentVariables[$key] = $profileDir }
    foreach ($key in 'APPDATA', 'LOCALAPPDATA') {
        $base = Join-Path $profileDir $key
        [void][IO.Directory]::CreateDirectory($base)
        $start.EnvironmentVariables[$key] = $base
    }
    foreach ($key in 'AGENTHUD_DATA_DIR', 'WEBVIEW2_USER_DATA_FOLDER') { $start.EnvironmentVariables.Remove($key) }
    # Exercise the explicit directory override too, with Windows resolving HOME elsewhere.
    if ($mode -eq 'demo') {
        $start.EnvironmentVariables['AGENTHUD_DATA_DIR'] = $data
        $start.EnvironmentVariables['USERPROFILE'] = Join-Path $profileDir 'alternate-home'
        [void][IO.Directory]::CreateDirectory($start.EnvironmentVariables['USERPROFILE'])
    }
    $proc = $null
    $holder = $null
    try {
        if ($mode -eq 'held') {
            # Model a collector that owns the lock but cannot answer a handover.
            $lock = Join-Path $data 'instance.lock'
            [IO.File]::WriteAllText($lock, $exe)
            $lockAcl = Get-Acl -LiteralPath $lock
            $lockAcl.SetOwner($user.User)
            Set-Acl -LiteralPath $lock -AclObject $lockAcl
            $holder = [IO.File]::Open($lock, 'Open', 'ReadWrite', 'ReadWrite')
            $holder.Lock(0, 1)
        }
        $proc = [Diagnostics.Process]::Start($start)
        $owned = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id)
        $ready = $false
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (!$ready -and $timer.Elapsed.TotalSeconds -lt 45) {
            if ($proc.HasExited) { throw "$mode exited with $($proc.ExitCode)" }
            foreach ($window in $desktop.FindAll($children, $owned)) {
                $title = $window.Current.Name
                if ($window.Current.ClassName -eq '#32770') {
                    $body = @($window.FindAll($descendants, $all) | ForEach-Object { $_.Current.Name }) -join ' '
                    $foreign = $mode -eq 'foreign' -and $title -in 'Synapse · 思脉 无法启动', 'Synapse could not start' -and $body.Contains($data)
                    $held = $mode -eq 'held' -and $title -in 'Synapse · 思脉 已在运行', 'Synapse is already running' -and $body.Contains('Synapse')
                    if ((!$foreign -and !$held) -or $body -match 'Agent HUD') { throw "Unexpected dialog [$title] $body" }
                    $ready = $true
                    break
                }
                if ($mode -in 'foreign','held' -or $title -ne 'Synapse') { continue }
                $settings = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, '设置')
                if ($window.FindFirst($descendants, $settings)) { $ready = $true; break }
            }
            if (!$ready) { Start-Sleep -Milliseconds 250 }
        }
        if (!$ready) { throw "Timed out waiting for $mode UI" }
        $after = Get-Acl -LiteralPath $data
        if ([IO.File]::ReadAllText($marker) -ne 'keep') { throw 'Existing data changed' }
        if ($mode -eq 'foreign') {
            if ($before.Sddl -ne $after.Sddl) { throw 'Foreign directory permissions changed' }
        } else {
            if ($mode -ne 'held' -and !(Test-Path -LiteralPath (Join-Path $data 'EBWebView') -PathType Container)) {
                throw 'WebView2 did not initialize inside the protected data directory'
            }
            $rules = $after.GetAccessRules($true, $true, $sidType)
            $trustees = @($rules | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique)
            if ($after.GetOwner($sidType).Value -ne $user.User.Value -or !$after.AreAccessRulesProtected -or
                (Compare-Object $trustees (@($user.User.Value, 'S-1-5-18') | Sort-Object))) { throw 'Unexpected owner or DACL' }
            foreach ($rule in $rules) {
                if ($rule.IsInherited -or $rule.AccessControlType -ne 'Allow' -or
                    $rule.FileSystemRights -ne 'FullControl' -or [int]$rule.InheritanceFlags -ne 3) { throw "Unexpected ACE $rule" }
            }
            if ($mode -eq 'demo' -and (Test-Path (Join-Path $start.EnvironmentVariables['USERPROFILE'] '.synapse\data'))) {
                throw 'WebView used the default data directory despite the override'
            }
        }
        [pscustomobject]@{Mode=$mode; Window=$title; Before=$before.GetOwner($sidType).Value; After=$after.GetOwner($sidType).Value; Sddl=$after.Sddl; Directory=$data}
    } finally {
        if ($null -ne $proc) {
            if (!$proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
            $proc.Dispose()
        }
        if ($null -ne $holder) { $holder.Dispose() }
    }
}
