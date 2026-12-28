# One-shot Android release build: tauri build -> patch manifest -> gradle ->
# zipalign -> sign with the release keystore. ASCII only on purpose.
param(
    [switch]$NoSign,
    [string]$ProjectRoot = "M:\dev\projects\DocReader-Editor"
)

$ErrorActionPreference = "Stop"
$envFile = "M:\dev\tools\env.ps1"
if ((Test-Path $envFile) -and -not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    . $envFile | Out-Null
}
$androidEnv = Join-Path $PSScriptRoot "env-android.ps1"
if ((Test-Path $androidEnv) -and -not $env:JAVA_HOME) {
    . $androidEnv | Out-Null
}

Push-Location $ProjectRoot
try {
    # 1) If MainActivity.kt lost our insets/onNewIntent override (e.g. after
    #    `tauri android init`), restore the committed copy from git HEAD.
    $mainRel = "src-tauri/gen/android/app/src/main/java/tw/ykc/docreader/editor/MainActivity.kt"
    $mainPath = Join-Path $ProjectRoot $mainRel
    if (Test-Path $mainPath) {
        $mainText = [IO.File]::ReadAllText($mainPath, [Text.Encoding]::UTF8)
        if (-not $mainText.Contains("setOnApplyWindowInsetsListener")) {
            Write-Output "[android] MainActivity.kt is missing the custom override; restoring from git HEAD"
            $lines = & git -C $ProjectRoot show "HEAD:$mainRel"
            [IO.File]::WriteAllLines($mainPath, $lines, (New-Object Text.UTF8Encoding($false)))
        }
    }

    Write-Output "== 1/4 pnpm tauri android build =="
    & pnpm tauri android build --apk --target aarch64
    if ($LASTEXITCODE -ne 0) { throw "tauri android build failed" }

    Write-Output "== 2/4 patch AndroidManifest.xml =="
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "patch-android-manifest.ps1")
    if ($LASTEXITCODE -ne 0) { throw "patch-android-manifest failed" }

    Write-Output "== 3/4 gradle assembleUniversalRelease =="
    Push-Location (Join-Path $ProjectRoot "src-tauri\gen\android")
    try {
        & cmd /c "gradlew.bat assembleUniversalRelease -x rustBuildArm64Release -x rustBuildArmRelease -x rustBuildX86Release -x rustBuildX86_64Release"
        if ($LASTEXITCODE -ne 0) { throw "gradle assembleUniversalRelease failed" }
    } finally {
        Pop-Location
    }

    Write-Output "== 4/4 zipalign + sign =="
    $bt = "M:\dev\tools\android-sdk\build-tools\36.0.0"
    $unsigned = Join-Path $ProjectRoot "src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk"
    $aligned = Join-Path $ProjectRoot "build-aligned.apk"
    & "$bt\zipalign.exe" -p -f 4 $unsigned $aligned
    if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

    $pkg = [IO.File]::ReadAllText((Join-Path $ProjectRoot "core\package.json"), [Text.Encoding]::UTF8)
    $version = if ($pkg -match '"version"\s*:\s*"([^"]+)"') { $Matches[1] } else { "0.0.0" }
    $outApk = Join-Path $ProjectRoot "docreader-release-$version.apk"

    $ks = "M:\dev\shared\secrets\docreader-release.jks\docreader-release.jks"
    $pwFile = "M:\dev\shared\secrets\docreader-release-password.txt\docreader-release-password.txt"
    if ($NoSign -or -not (Test-Path $ks) -or -not (Test-Path $pwFile)) {
        $unsignedOut = Join-Path $ProjectRoot "docreader-unsigned-$version.apk"
        Copy-Item $aligned $unsignedOut -Force
        Write-Output "unsigned: $unsignedOut"
        return
    }
    $kv = @{}
    Get-Content $pwFile | ForEach-Object {
        $p = $_ -split "=", 2
        if ($p.Count -eq 2) { $kv[$p[0].Trim()] = $p[1].Trim() }
    }
    $env:KS_PASS = $kv["storepass"]
    $env:KEY_PASS = $kv["keypass"]
    $alias = $kv["alias"]
    & cmd /c "`"$bt\apksigner.bat`" sign --ks `"$ks`" --ks-pass env:KS_PASS --key-pass env:KEY_PASS --ks-key-alias $alias --out `"$outApk`" `"$aligned`""
    if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }
    $f = Get-Item $outApk
    Write-Output "signed: $outApk ($([math]::Round($f.Length / 1MB, 2)) MB)"
} finally {
    Pop-Location
}
