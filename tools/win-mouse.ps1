# Click / drag inside a window using UI Automation coordinates (physical pixels).
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][int]$Pid2,
    [string]$Action = "click",
    [int]$X1 = 0,
    [int]$Y1 = 0,
    [int]$X2 = 0,
    [int]$Y2 = 0,
    [switch]$Absolute
)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Mouse3 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
"@

$p = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $p) { Write-Output "NO_PROCESS"; exit 1 }
$h = $p.MainWindowHandle
# 置頂，否則點擊會被其他視窗（例如終端機）吃掉
[Mouse3]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0003) | Out-Null
[Mouse3]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 900

# UIA 回傳實體像素座標，與截圖座標一致
$root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
$r = $root.Current.BoundingRectangle
$ox = [int]$r.X
$oy = [int]$r.Y
if ($Absolute) { $ox = 0; $oy = 0 }

$LEFTDOWN = 0x0002
$LEFTUP = 0x0004

if ($Action -eq "click") {
    [Mouse3]::SetCursorPos($ox + $X1, $oy + $Y1) | Out-Null
    Start-Sleep -Milliseconds 150
    [Mouse3]::mouse_event($LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 70
    [Mouse3]::mouse_event($LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "clicked offset=$X1,$Y1 origin=$ox,$oy"
} elseif ($Action -eq "drag") {
    [Mouse3]::SetCursorPos($ox + $X1, $oy + $Y1) | Out-Null
    Start-Sleep -Milliseconds 200
    [Mouse3]::mouse_event($LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    $steps = 16
    for ($i = 1; $i -le $steps; $i++) {
        $x = $X1 + [int](($X2 - $X1) * $i / $steps)
        $y = $Y1 + [int](($Y2 - $Y1) * $i / $steps)
        [Mouse3]::SetCursorPos($ox + $x, $oy + $y) | Out-Null
        Start-Sleep -Milliseconds 30
    }
    Start-Sleep -Milliseconds 100
    [Mouse3]::mouse_event($LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "dragged offset=$X1,$Y1 -> $X2,$Y2 origin=$ox,$oy"
}

# 還原一般層級
[Mouse3]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003) | Out-Null
