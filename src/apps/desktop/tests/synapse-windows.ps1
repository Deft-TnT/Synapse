# Verify the release executable's actual native window allocation and recovery.
param(
    [Parameter(Mandatory)] [string]$Executable,
    [string]$Scratch = $env:TEMP
)

$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class SynapseWindows {
 public delegate bool EnumProc(IntPtr window, IntPtr lparam);
 [DllImport("user32.dll")]public static extern bool EnumWindows(EnumProc fn, IntPtr lparam);
 [DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
 [DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr window);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr hwnd,System.Text.StringBuilder s,int length);
 [DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr hwnd,out Rect r);
 [DllImport("user32.dll")]public static extern uint GetDpiForWindow(IntPtr hwnd);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
 public struct Rect {public int left,top,right,bottom;}
 public static IntPtr[] Owned(int pid) {
  var list=new System.Collections.Generic.List<IntPtr>();
  EnumWindows((h,p)=>{uint id;GetWindowThreadProcessId(h,out id);
   var title=new System.Text.StringBuilder(100);GetWindowText(h,title,100);
   if(id==pid && title.ToString()=="Synapse") list.Add(h);return true;},IntPtr.Zero);
  return list.ToArray();
 }
 [DllImport("user32.dll")]public static extern bool IsWindow(IntPtr window);
 [DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
 public static int Width(IntPtr h){Rect r; GetWindowRect(h,out r); return (int)Math.Round(96.0*(r.right-r.left)/GetDpiForWindow(h));}
}
"@
[void][SynapseWindows]::SetThreadDpiAwarenessContext([IntPtr](-4))
$profile = Join-Path $Scratch ("synapse-uia-" + [guid]::NewGuid().ToString("N"))
$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path -LiteralPath $Executable).Path)
$start.UseShellExecute = $false
$start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
$start.EnvironmentVariables["AGENTHUD_DATA_DIR"] = Join-Path $profile "data"
$start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = Join-Path $profile "webview"
foreach ($key in "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "CODEX_HOME", "CLAUDE_CONFIG_DIR") {
    $start.EnvironmentVariables[$key] = $profile
}
$process = [Diagnostics.Process]::Start($start)
function Find-Control($root, [string]$name) {
    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $name)
    $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}
function Find-CheckBox($root, [string]$name) {
    $condition = [System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::CheckBox))
    $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}
try {
    $sawIntro = $false
    for ($attempt = 0; $attempt -lt 180; $attempt++) {
        $main = [SynapseWindows]::Owned($process.Id) |
            Where-Object { [SynapseWindows]::Width($_) -gt 500 } | Select-Object -First 1
        if ($main) {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($main)
            $skip = Find-Control $root "点击或按 Esc 跳过"
            if ($skip -and $skip.Current.IsEnabled -and [SynapseWindows]::IsWindowVisible($main)) { $sawIntro = $true }
            $settings = Find-Control $root "设置"
            if ($settings) { break }
        }
        Start-Sleep -Milliseconds 110
    }
    if (!$sawIntro) { throw "Cold-start intro was not visible in the Release window" }
    if (!$settings) { throw "Settings did not become available" }
    $settings.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    for ($attempt = 0; $attempt -lt 70; $attempt++) {
        $autoOpen = Find-CheckBox $root "派发后自动打开执行会话"
        if ($autoOpen -and $autoOpen.Current.IsEnabled) { break }
        Start-Sleep -Milliseconds 100
    }
    if (!$autoOpen -or !$autoOpen.Current.IsEnabled) { throw "Auto-open preference failed to load" }
    $autoToggle = $autoOpen.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($autoToggle.Current.ToggleState -ne "Off") { throw "Auto-open was enabled by default" }
    $autoToggle.Toggle()
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($autoToggle.Current.ToggleState -eq "On" -and $autoOpen.Current.IsEnabled) { break }
        Start-Sleep -Milliseconds 100
    }
    if ($autoToggle.Current.ToggleState -ne "On") { throw "Auto-open preference failed to save" }
    $registry = Get-Content -Raw -Encoding utf8 (Join-Path $PSScriptRoot "../../../packages/protocol/synapse-agents.json") | ConvertFrom-Json
    if (@([SynapseWindows]::Owned($process.Id)).Count -ne 2) { throw "An idle notice HWND was allocated" }
    foreach ($mask in 0..([math]::Pow(2, $registry.Count) - 1)) {
        $count = 0
        for ($i = 0; $i -lt $registry.Count; $i++) {
            $checked = [bool]($mask -band (1 -shl $i))
            if ($checked) { $count++ }
            $name = $registry[$i].name + " 悬浮条图标"
            for ($attempt = 0; $attempt -lt 50; $attempt++) {
                $root = [System.Windows.Automation.AutomationElement]::FromHandle($main)
                $control = Find-Control $root $name
                if ($control) { break }
                if ($attempt % 10 -eq 9) {
                    $button = Find-Control $root "设置"
                    if ($button) { $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
                }
                Start-Sleep -Milliseconds 150
            }
            if (!$control) { throw "Missing $name" }
            $toggle = $control.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
            if (($toggle.Current.ToggleState -eq "On") -ne $checked) {
                $toggle.Toggle()
                Start-Sleep -Milliseconds 200
            }
        }
        $ok = $false
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            $other = @([SynapseWindows]::Owned($process.Id) | Where-Object { $_ -ne $main })
            $visible = @($other | Where-Object { [SynapseWindows]::IsWindowVisible($_) })
            $ok = if ($count -eq 0) { $other.Count -eq 0 } else {
                $visible.Count -eq 1 -and [math]::Abs([SynapseWindows]::Width($visible[0]) - (20 + 40 * $count)) -le 1
            }
            if ($ok) { break }
            Start-Sleep -Milliseconds 120
        }
        if (!$ok) { throw "Unexpected native floating window visibility or width for mask $mask" }
    }
    Write-Output "Passed 16 icon combinations and zero-icon HWND release."
    $bar = Find-CheckBox $root "显示桌面悬浮条"
    $bar.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if (@([SynapseWindows]::Owned($process.Id)).Count -eq 1) { break }
        Start-Sleep -Milliseconds 100
    }
    if (@([SynapseWindows]::Owned($process.Id)).Count -ne 1) { throw "Disabled strip HWND remains" }
    $bar.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if (@([SynapseWindows]::Owned($process.Id)).Count -eq 2) { break }
        Start-Sleep -Milliseconds 100
    }
    if (@([SynapseWindows]::Owned($process.Id)).Count -ne 2) { throw "Strip HWND was not recreated" }

    $close = Find-Control $root "关闭至托盘"
    $close.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    for ($attempt = 0; $attempt -lt 65; $attempt++) {
        if (![SynapseWindows]::IsWindow($main)) { break }
        Start-Sleep -Milliseconds 250
    }
    if ([SynapseWindows]::IsWindow($main)) { throw "Hidden main HWND was not released" }
    if (@([SynapseWindows]::Owned($process.Id)).Count -ne 1) { throw "Strip did not survive main window release" }
    $otherLaunch = [Diagnostics.Process]::Start($start)
    try {
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            $reopened = [SynapseWindows]::Owned($process.Id) |
                Where-Object { [SynapseWindows]::Width($_) -gt 500 -and [SynapseWindows]::IsWindowVisible($_) } |
                Select-Object -First 1
            if ($reopened) {
                $newRoot = [System.Windows.Automation.AutomationElement]::FromHandle($reopened)
                if (Find-Control $newRoot "关于与软件更新") { break }
            }
            Start-Sleep -Milliseconds 250
        }
        if (!$reopened -or !(Find-Control $newRoot "关于与软件更新")) { throw "Main window did not restore its settings page" }
        if (Find-Control $newRoot "点击或按 Esc 跳过") { throw "Intro replayed on main window restoration" }
        $autoOpen = Find-CheckBox $newRoot "派发后自动打开执行会话"
        if (!$autoOpen -or $autoOpen.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne "On") {
            throw "Auto-open preference did not survive main WebView recreation"
        }
        Write-Output "Passed real Release launch intro and persistent automatic session toggle."
        Write-Output "Passed dedicated strip toggle and main close/recreate with settings preserved."

        # Stage one event in the isolated test store. The notification itself
        # is presented and retired by the real native host and WebView2.
        $dbDir = Join-Path $profile 'data/collaboration'
        $null = [IO.Directory]::CreateDirectory($dbDir)
        @'
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2]);
db.exec("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,task TEXT,state TEXT,at INTEGER)");
db.prepare("INSERT INTO tasks VALUES(?,?)").run("fixture-notice", JSON.stringify({
  task_id:"fixture-notice", title:"窗口测试", state:"COMPLETED", updated_at:Date.now(), round:0,
  executor:{client:"codex", sessionId:"fixture"}, origin:{client:"antigravity", sessionId:"source"},
  scoped_diff:{files:["example.ts"], patch:"+工作区增量"}, model_status:"VERIFIED", report:{work:"已完成"}
}));
db.prepare("INSERT INTO events(task,state,at) VALUES(?,?,?)").run("fixture-notice","COMPLETED",Date.now());
db.close();
'@ | node --input-type=module - (Join-Path $dbDir 'collaboration.sqlite')
        if ($LASTEXITCODE -ne 0) { throw "Could not stage demo notice" }
        $notice = $null
        $dismiss = $null
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            $notice = [SynapseWindows]::Owned($process.Id) |
                Where-Object { [SynapseWindows]::Width($_) -ge 300 -and [SynapseWindows]::Width($_) -lt 500 -and [SynapseWindows]::IsWindowVisible($_) } |
                Select-Object -First 1
            if ($notice) {
                $noticeRoot = [System.Windows.Automation.AutomationElement]::FromHandle($notice)
                $dismiss = Find-Control $noticeRoot "关闭通知"
                if ($dismiss) { break }
            }
            Start-Sleep -Milliseconds 150
        }
        if (!$dismiss) { throw "Notice window did not appear" }
        if ([SynapseWindows]::GetForegroundWindow() -eq $notice) { throw "Notice stole focus" }
        $dismiss.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Seconds 3
        if (![SynapseWindows]::IsWindow($notice)) { throw "Notice was released before the idle delay" }
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            if (![SynapseWindows]::IsWindow($notice)) { break }
            Start-Sleep -Milliseconds 250
        }
        if ([SynapseWindows]::IsWindow($notice)) { throw "Idle notice HWND was not released" }
        Write-Output "Passed on-demand notice creation, no-focus presentation and idle release."
        $taskButton = Find-Control $newRoot "协作任务"
        $taskButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        $status = $null
        for ($attempt = 0; $attempt -lt 40; $attempt++) {
            $status = Find-Control $newRoot "协作完成"
            if ($status) { break }
            Start-Sleep -Milliseconds 150
        }
        if (!$status -or (Find-Control $newRoot "COMPLETED")) { throw "Collaboration state was not localized" }
        Write-Output "Passed localized collaboration status in the live desktop window."
    } finally {
        if (!$otherLaunch.HasExited) { $otherLaunch.Kill(); $otherLaunch.WaitForExit() }
        $otherLaunch.Dispose()
    }
} finally {
    if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
}
