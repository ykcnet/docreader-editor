# Capture a window using UI Automation bounding rectangles (physical pixels),
# so high-DPI virtualization does not truncate the image. ASCII-only.
param(
    [Parameter(Mandatory = $true)][int]$Pid2,
    [string]$Out = "M:\dev\projects\DocReader-Editor\docs\evidence\win-uia.png",
    [switch]$Front
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32U {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
"@

$p = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $p) { Write-Output "NO_PROCESS"; exit 1 }
$h = $p.MainWindowHandle

if ($Front) {
  # HWND_TOPMOST = -1, SWP_NOMOVE|SWP_NOSIZE
  [W32U]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0003) | Out-Null
  [W32U]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 800
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
$r = $root.Current.BoundingRectangle
$x = [int]$r.X; $y = [int]$r.Y; $w = [int]$r.Width; $ht = [int]$r.Height
if ($w -le 0 -or $ht -le 0) { Write-Output "BAD_RECT"; exit 1 }

$bmp = [System.Drawing.Bitmap]::new($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, [System.Drawing.Size]::new($w, $ht))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

if ($Front) { [W32U]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003) | Out-Null }

Write-Output "shot=$Out rect=$x,$y ${w}x${ht}"
