# Grab a screenshot from the connected Android device into docs/evidence/.
# ASCII-only on purpose (PowerShell 5.1 reads UTF-8 .ps1 as ANSI without BOM).
param(
    [string]$Name = "android-shot",
    [string]$OutDir = "M:\dev\projects\DocReader-Editor\docs\evidence"
)

$adb = "M:\dev\tools\android-sdk\platform-tools\adb.exe"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$remote = "/sdcard/$Name.png"
$local = Join-Path $OutDir "$Name.png"

& $adb shell screencap -p $remote
& $adb pull $remote $local | Out-Null
& $adb shell rm $remote

if (Test-Path $local) {
    $f = Get-Item $local
    Write-Output "shot=$local ($($f.Length) bytes)"
} else {
    Write-Output "FAILED to capture screenshot"
    exit 1
}
