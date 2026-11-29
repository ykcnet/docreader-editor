# Android 建置環境（專案用，不改 M:\dev\tools\env.ps1）
# 用法：. .\tools\env-android.ps1
$env:JAVA_HOME = "M:\dev\tools\jdk"
$env:ANDROID_HOME = "M:\dev\tools\android-sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\27.3.13750724"
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:PATH"

Write-Output "JAVA_HOME   = $env:JAVA_HOME"
Write-Output "ANDROID_HOME= $env:ANDROID_HOME"
Write-Output "NDK_HOME    = $env:NDK_HOME"
