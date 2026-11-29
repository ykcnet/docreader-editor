# Send mouse actions to a window process: click or drag, using client-area offsets
# relative to the window's top-left corner. ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][int]$Pid2,
    [string]$Action = "click",
    [int]$X1 = 0,
    [int]$Y1 = 0,
    [int]$X2 = 0,
    [int]$Y2 = 0
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT2 { public int Left, Top, Right, Bottom; }
public class Mouse2 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT2 r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
}
"@

$proc = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $proc) { Write-Output "NO_PROCESS"; exit 1 }
$h = $proc.MainWindowHandle
[Mouse2]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 400

$r = New-Object RECT2
[Mouse2]::GetWindowRect($h, [ref]$r) | Out-Null
$ox = $r.Left
$oy = $r.Top

$LEFTDOWN = 0x0002
$LEFTUP = 0x0004

function Do-Click([int]$x, [int]$y) {
    [Mouse2]::SetCursorPos($ox + $x, $oy + $y) | Out-Null
    Start-Sleep -Milliseconds 120
    [Mouse2]::mouse_event($LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [Mouse2]::mouse_event($LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 200
}

if ($Action -eq "click") {
    Do-Click $X1 $Y1
    Write-Output "clicked $X1,$Y1 (window offset $ox,$oy)"
} elseif ($Action -eq "drag") {
    [Mouse2]::SetCursorPos($ox + $X1, $oy + $Y1) | Out-Null
    Start-Sleep -Milliseconds 150
    [Mouse2]::mouse_event($LEFTDOWN, 0, 0, 0, [IntPtr]::Zero)
    $steps = 12
    for ($i = 1; $i -le $steps; $i++) {
        $x = $X1 + [int](($X2 - $X1) * $i / $steps)
        $y = $Y1 + [int](($Y2 - $Y1) * $i / $steps)
        [Mouse2]::SetCursorPos($ox + $x, $oy + $y) | Out-Null
        Start-Sleep -Milliseconds 25
    }
    [Mouse2]::mouse_event($LEFTUP, 0, 0, 0, [IntPtr]::Zero)
    Write-Output "dragged $X1,$Y1 -> $X2,$Y2 (window offset $ox,$oy)"
}
