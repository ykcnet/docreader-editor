# Launch the built Windows exe, resize it to fill the screen, screenshot the window.
# ASCII-only on purpose (PowerShell 5.1 reads UTF-8 .ps1 as ANSI without BOM).
param(
    [string]$Exe = "M:\dev\projects\DocReader-Editor\src-tauri\target\release\docreader-editor.exe",
    [string]$Out = "M:\dev\projects\DocReader-Editor\docs\evidence\win-spike.png",
    [int]$WaitSeconds = 7
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left, Top, Right, Bottom; }
public class Win32 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@

$p = Start-Process -FilePath $Exe -PassThru
Start-Sleep -Seconds $WaitSeconds
$p.Refresh()
if ($p.HasExited) { Write-Output "EXITED code=$($p.ExitCode)"; exit 1 }
Write-Output "RUNNING pid=$($p.Id) title=$($p.MainWindowTitle)"

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$w = [int]($screen.Width * 0.98)
$h = [int]($screen.Height * 0.94)
[Win32]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 4, 4, $w, $h, 0x0040) | Out-Null
[Win32]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 1200

$r = New-Object RECT
[Win32]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
$rw = $r.Right - $r.Left
$rh = $r.Bottom - $r.Top
Write-Output "rect=$($r.Left),$($r.Top) ${rw}x${rh}"

New-Item -ItemType Directory -Force -Path (Split-Path $Out) | Out-Null
$bmp = [System.Drawing.Bitmap]::new($rw, $rh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, [System.Drawing.Size]::new($rw, $rh))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "shot=$Out"

Stop-Process -Id $p.Id -Force
Write-Output "killed"
