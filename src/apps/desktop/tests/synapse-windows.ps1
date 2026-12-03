# Verify the outer HWND created by the release executable, including the zero-icon case.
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
 public static int Width(IntPtr h){Rect r; GetWindowRect(h,out r); return (int)Math.Round(96.0*(r.right-r.left)/GetDpiForWindow(h));}
}
"@
[void][SynapseWindows]::SetThreadDpiAwarenessContext([IntPtr](-4))
$profile = Join-Path $Scratch ("synapse-uia-" + [guid]::NewGuid().ToString("N"))
$start = [Diagnostics.ProcessStartInfo]::new((Resolve-Path -LiteralPath $Executable).Path, "--demo")
$start.UseShellExecute = $false
$start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
$start.EnvironmentVariables["AGENTHUD_DATA_DIR"] = Join-Path $profile "data"
$start.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = Join-Path $profile "webview"
$process = [Diagnostics.Process]::Start($start)
function Find-Control($root, [string]$name) {
    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $name)
    $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}
try {
    for ($attempt = 0; $attempt -lt 80; $attempt++) {
        $main = [SynapseWindows]::Owned($process.Id) |
            Where-Object { [SynapseWindows]::Width($_) -gt 500 } | Select-Object -First 1
        if ($main) {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($main)
            $settings = Find-Control $root "设置"
            if ($settings) { break }
        }
        Start-Sleep -Milliseconds 300
    }
    if (!$settings) { throw "Settings did not become available" }
    $settings.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $registry = Get-Content -Raw -Encoding utf8 (Join-Path $PSScriptRoot "../../../packages/protocol/synapse-agents.json") | ConvertFrom-Json
    foreach ($mask in 0..([math]::Pow(2, $registry.Count) - 1)) {
        $count = 0
        for ($i = 0; $i -lt $registry.Count; $i++) {
            $checked = [bool]($mask -band (1 -shl $i))
            if ($checked) { $count++ }
            $name = $registry[$i].name + " 悬浮条图标"
            for ($attempt = 0; $attempt -lt 50; $attempt++) {
                $control = Find-Control $root $name
                if ($control) { break }
                Start-Sleep -Milliseconds 100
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
            $visible = @([SynapseWindows]::Owned($process.Id) |
                Where-Object { $_ -ne $main -and [SynapseWindows]::IsWindowVisible($_) })
            $ok = if ($count -eq 0) { $visible.Count -eq 0 } else {
                $visible.Count -eq 1 -and [math]::Abs([SynapseWindows]::Width($visible[0]) - (20 + 40 * $count)) -le 1
            }
            if ($ok) { break }
            Start-Sleep -Milliseconds 120
        }
        if (!$ok) { throw "Unexpected native floating window visibility or width for mask $mask" }
    }
    Write-Output "Passed all native floating window combinations."
} finally {
    if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
}
