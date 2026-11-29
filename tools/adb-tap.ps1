# Helper: send a tap, retrying while the device rejects input injection
# (HyperOS throws SecurityException intermittently unless "USB debugging
#  (Security settings)" is on and the grant is currently active).
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][int]$X,
    [Parameter(Mandatory = $true)][int]$Y,
    [int]$MaxAttempts = 20,
    [int]$DelaySeconds = 3
)

$adb = "M:\dev\tools\android-sdk\platform-tools\adb.exe"

for ($i = 1; $i -le $MaxAttempts; $i++) {
    $out = & $adb shell input tap $X $Y 2>&1 | Out-String
    if ($out -notmatch "SecurityException") {
        Write-Output "TAP_OK ${X},${Y} attempt=$i"
        exit 0
    }
    Start-Sleep -Seconds $DelaySeconds
}
Write-Output "TAP_BLOCKED ${X},${Y}"
exit 1
