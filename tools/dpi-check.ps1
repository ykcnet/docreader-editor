# Reports DPI awareness of the TARGET process (not the calling shell).
# ASCII-only on purpose.
param([Parameter(Mandatory = $true)][int]$Pid2)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Dpi2 {
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr ctx);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("shcore.dll")] public static extern int GetProcessDpiAwareness(IntPtr hProcess, out int awareness);
}
"@

$p = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $p) { Write-Output "NO_PROCESS"; exit 1 }

# PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
$hProc = [Dpi2]::OpenProcess(0x1000, $false, $Pid2)
$awareness = -1
if ($hProc -ne [IntPtr]::Zero) {
  [Dpi2]::GetProcessDpiAwareness($hProc, [ref]$awareness) | Out-Null
  [Dpi2]::CloseHandle($hProc) | Out-Null
}

$names = @("UNAWARE", "SYSTEM_AWARE", "PER_MONITOR_AWARE")

$windowAwareness = -1
if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
  $ctx = [Dpi2]::GetWindowDpiAwarenessContext($p.MainWindowHandle)
  $windowAwareness = [Dpi2]::GetAwarenessFromDpiAwarenessContext($ctx)
  $dpi = [Dpi2]::GetDpiForWindow($p.MainWindowHandle)
  Write-Output "windowDpi=$dpi"
}

Write-Output "processDpiAwareness=$awareness ($($names[$awareness]))"
Write-Output "windowDpiAwareness=$windowAwareness ($($names[$windowAwareness]))"
