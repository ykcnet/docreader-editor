# Bring an existing process window to the front (topmost temporarily) and capture it.
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][int]$Pid2,
    [string]$Out = "M:\dev\projects\DocReader-Editor\docs\evidence\win-front.png"
)

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT3 { public int Left, Top, Right, Bottom; }
public class Win32F {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT3 r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@

$proc = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $proc) { Write-Output "NO_PROCESS"; exit 1 }
$h = $proc.MainWindowHandle

# HWND_TOPMOST = -1, SWP_NOMOVE|SWP_NOSIZE = 0x0002|0x0001
[Win32F]::SetWindowPos($h, [IntPtr](-1), 4, 4, 0, 0, 0x0003) | Out-Null
[Win32F]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 900

$r = New-Object RECT3
[Win32F]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left
$ht = $r.Bottom - $r.Top

$bmp = [System.Drawing.Bitmap]::new($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, [System.Drawing.Size]::new($w, $ht))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

# restore normal z-order
[Win32F]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003) | Out-Null

Write-Output "shot=$Out rect=$($r.Left),$($r.Top) ${w}x${ht}"
