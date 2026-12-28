param(
  [string]$Manifest = "M:\dev\projects\DocReader-Editor\src-tauri\gen\android\app\src\main\AndroidManifest.xml"
)

# Add "open with / share" intent filters to the Tauri-generated AndroidManifest.
# tauri android build regenerates the manifest, so run this after build and before gradle.
# Safe to run repeatedly (checks for the marker).

$marker = "DocReader: content URI open-with"
$text = [System.IO.File]::ReadAllText($Manifest, [System.Text.Encoding]::UTF8)

# mDNS printer discovery needs multicast permission (wiped by tauri android build too).
if (-not $text.Contains("android.permission.CHANGE_WIFI_MULTICAST_STATE")) {
  $perm = "    <uses-permission android:name=`"android.permission.CHANGE_WIFI_MULTICAST_STATE`" />`n    <uses-permission android:name=`"android.permission.ACCESS_WIFI_STATE`" />`n"
  $text = $text.Replace("    <application", $perm + "    <application")
}

# EPUB association (also added to tauri.conf fileAssociations; keep patched block in sync).
if (-not $text.Contains('mimeType="application/epub+zip"')) {
  $pdfLine = '                <data android:scheme="content" android:mimeType="application/pdf" />'
  $text = $text.Replace($pdfLine, $pdfLine + "`n" + '                <data android:scheme="content" android:mimeType="application/epub+zip" />')
}
if (-not $text.Contains('pathPattern=".*\\.epub"')) {
  $pdfPat = '                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.pdf" />'
  $text = $text.Replace($pdfPat, $pdfPat + "`n" + '                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.epub" />')
}

if ($text.Contains($marker)) {
  [System.IO.File]::WriteAllText($Manifest, $text, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "already patched (permissions ensured)"
  exit 0
}

$block = @'
            <!-- DocReader: content URI open-with (added by tools/patch-android-manifest.ps1) -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" android:mimeType="text/plain" />
                <data android:scheme="content" android:mimeType="text/markdown" />
                <data android:scheme="content" android:mimeType="application/pdf" />
                <data android:scheme="content" android:mimeType="application/epub+zip" />
                <data android:scheme="content" android:mimeType="application/msword" />
                <data android:scheme="content" android:mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
                <data android:scheme="content" android:mimeType="application/vnd.oasis.opendocument.text" />
                <data android:scheme="content" android:mimeType="application/vnd.ms-excel" />
                <data android:scheme="content" android:mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
                <data android:scheme="content" android:mimeType="application/vnd.oasis.opendocument.spreadsheet" />
                <data android:scheme="content" android:mimeType="application/vnd.ms-powerpoint" />
                <data android:scheme="content" android:mimeType="application/vnd.openxmlformats-officedocument.presentationml.presentation" />
                <data android:scheme="content" android:mimeType="application/vnd.oasis.opendocument.presentation" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.txt" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.md" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.pdf" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.epub" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.docx" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.xlsx" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.pptx" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.odt" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.ods" />
                <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.odp" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
                <data android:mimeType="text/markdown" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
                <data android:mimeType="application/vnd.oasis.opendocument.text" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
                <data android:mimeType="application/vnd.openxmlformats-officedocument.presentationml.presentation" />
            </intent-filter>
        </activity>
'@

$needle = "        </activity>"
if (-not $text.Contains($needle)) {
  Write-Error "cannot find </activity>; manifest format changed"
  exit 1
}
$text = $text.Replace($needle, $block)
[System.IO.File]::WriteAllText($Manifest, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "patched"
