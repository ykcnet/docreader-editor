# Launch the built Windows exe with an optional file argument, size the window,
# and capture a screenshot. ASCII-only on purpose.
param(
    [string]$Exe = "M:\dev\projects\DocReader-Editor\src-tauri\target\release\docreader-editor.exe",
    [string]$File = "",
    [string]$Out = "M:\dev\projects\DocReader-Editor\docs\evidence\win-open.png",
    [int]$WaitSeconds = 8,
    [switch]$NoResize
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
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
}
"@

# 讓本腳本本身 DPI-aware，否則 GetWindowRect 會回傳虛擬化座標，
# 截圖只會截到視窗的左上角一塊（實際視窗是回報值的兩倍大）。
[Win32]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

$args = @()
if ($File) { $args += "`"$File`"" }
$p = if ($args.Count) { Start-Process -FilePath $Exe -ArgumentList $args -PassThru } else { Start-Process -FilePath $Exe -PassThru }

Start-Sleep -Seconds $WaitSeconds
$p.Refresh()
if ($p.HasExited) { Write-Output "EXITED code=$($p.ExitCode)"; exit 1 }

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
if (-not $NoResize) {
  $w = [int]($screen.Width * 0.96)
  $h = [int]($screen.Height * 0.92)
  [Win32]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 4, 4, $w, $h, 0x0040) | Out-Null
}
[Win32]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 1500

$r = New-Object RECT
[Win32]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
$rw = $r.Right - $r.Left
$rh = $r.Bottom - $r.Top

New-Item -ItemType Directory -Force -Path (Split-Path $Out) | Out-Null
$bmp = [System.Drawing.Bitmap]::new($rw, $rh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, [System.Drawing.Size]::new($rw, $rh))
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

Write-Output "pid=$($p.Id) rect=$($r.Left),$($r.Top) ${rw}x${rh}"
Write-Output "shot=$Out"
