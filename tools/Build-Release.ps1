# Builds release artifacts (Windows installer + signed APK) into M:\dev\releases\DocReader-Editor.
# ASCII-only on purpose.
param(
    [string]$Version = "0.1.0",
    [string]$ProjectRoot = "M:\dev\projects\DocReader-Editor",
    [string]$ReleaseRoot = "M:\dev\releases\DocReader-Editor",
    [switch]$SkipWindows,
    [switch]$SkipAndroid
)

$ErrorActionPreference = "Stop"
$outDir = Join-Path $ReleaseRoot $Version
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function Write-Sha256([string]$Path) {
    $hash = (Get-FileHash $Path -Algorithm SHA256).Hash.ToLower()
    $file = [System.IO.Path]::GetFileNameWithoutExtension($Path)
    # keep full name incl. extension for uniqueness
    $target = "$Path.sha256"
    "$hash  $([System.IO.Path]::GetFileName($Path))" | Set-Content -Path $target -Encoding ASCII
    Write-Output "sha256: $target"
}

Push-Location $ProjectRoot
try {
    if (-not $SkipWindows) {
        Write-Output "== Windows installer =="
        pnpm tauri build
        if ($LASTEXITCODE -ne 0) { throw "tauri build failed" }

        $setup = Get-ChildItem "$ProjectRoot\src-tauri\target\release\bundle\nsis" -Filter "*-setup.exe" |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $setup) { throw "installer not found" }
        $dest = Join-Path $outDir $setup.Name
        Copy-Item $setup.FullName $dest -Force
        Write-Sha256 $dest
    }

    if (-not $SkipAndroid) {
        Write-Output "== Android APK =="
        pnpm tauri android build --apk --target aarch64
        if ($LASTEXITCODE -ne 0) { throw "android build failed" }

        $unsigned = Join-Path $ProjectRoot "src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk"
        $aligned = Join-Path $ProjectRoot "build-aligned.apk"
        $bt = "M:\dev\tools\android-sdk\build-tools\36.0.0"
        & "$bt\zipalign.exe" -p -f 4 $unsigned $aligned
        if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

        $apk = Join-Path $outDir "DocReader-$Version-arm64.apk"
        & "$bt\apksigner.bat" sign --ks (Join-Path $ProjectRoot "tools\dev-keystore.jks") `
            --ks-pass pass:docreader --key-pass pass:docreader `
            --out $apk $aligned
        if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }
        Write-Sha256 $apk
    }

    Write-Output "== done =="
    Get-ChildItem $outDir | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,2)}}
} finally {
    Pop-Location
}
