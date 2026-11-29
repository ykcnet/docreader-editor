# Pull a file from the device and compare it with the original fixture byte by byte.
# ASCII-only on purpose.
param(
    [string]$Remote = "/sdcard/Download/DocReaderTest/sample-big5-crlf.txt",
    [string]$Original = "M:\dev\projects\DocReader-Editor\docs\fixtures\sample-big5-crlf.txt",
    [string]$OutDir = "M:\dev\projects\DocReader-Editor\docs\evidence"
)

$adb = "M:\dev\tools\android-sdk\platform-tools\adb.exe"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$local = Join-Path $OutDir "after-edit.txt"

& $adb pull $Remote $local | Out-Null

$before = [System.IO.File]::ReadAllBytes($Original)
$after = [System.IO.File]::ReadAllBytes($local)

Write-Output "remote  = $Remote"
Write-Output "before  = $($before.Length) bytes"
Write-Output "after   = $($after.Length) bytes"

$fmt = { param($bytes) (($bytes | ForEach-Object { $_.ToString('X2') }) -join ' ') }
Write-Output "before(hex) = $(& $fmt $before)"
Write-Output "after (hex) = $(& $fmt $after)"

$min = [Math]::Min($before.Length, $after.Length)
$diffs = @()
for ($i = 0; $i -lt $min; $i++) {
    if ($before[$i] -ne $after[$i]) { $diffs += "offset $i : $($before[$i].ToString('X2')) -> $($after[$i].ToString('X2'))" }
}
if ($diffs.Count -eq 0 -and $before.Length -eq $after.Length) {
    Write-Output "RESULT: IDENTICAL (no change)"
} elseif ($diffs.Count -eq 0) {
    Write-Output "RESULT: PREFIX IDENTICAL, length $($before.Length) -> $($after.Length) (appended bytes)"
    $tail = $after[$min..($after.Length - 1)]
    Write-Output "appended(hex) = $(& $fmt $tail)"
} else {
    Write-Output "RESULT: $($diffs.Count) byte(s) changed"
    $diffs | Select-Object -First 20 | ForEach-Object { Write-Output "  $_" }
}

# Show decoded text with the system Big5 code page for readability
try {
    $big5 = [System.Text.Encoding]::GetEncoding(950)
    Write-Output "--- after (Big5 decode) ---"
    Write-Output $big5.GetString($after)
} catch {
    Write-Output "(Big5 decode unavailable)"
}
