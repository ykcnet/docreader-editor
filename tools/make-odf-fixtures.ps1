# Packs pre-written XML files (UTF-8) into valid ODF zips.
# The XML content is NOT created here: Windows PowerShell 5.1 misreads UTF-8 .ps1
# files without BOM, which corrupted earlier fixtures. This script only copies bytes.
# ASCII-only on purpose.
param(
    [string]$SrcDir = "M:\dev\projects\DocReader-Editor\docs\fixtures\odf-src",
    [string]$OutDir = "M:\dev\projects\DocReader-Editor\docs\fixtures"
)

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function New-Odf([string]$Path, [string]$Mime, [string]$XmlPath) {
    if (Test-Path $Path) { Remove-Item $Path -Force }
    $xmlBytes = [System.IO.File]::ReadAllBytes($XmlPath)

    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::CreateNew)
    $zip = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        $e = $zip.CreateEntry("mimetype", [System.IO.Compression.CompressionLevel]::NoCompression)
        $s = $e.Open()
        $bytes = [System.Text.Encoding]::ASCII.GetBytes($Mime)
        $s.Write($bytes, 0, $bytes.Length)
        $s.Dispose()

        $e2 = $zip.CreateEntry("content.xml", [System.IO.Compression.CompressionLevel]::Optimal)
        $s2 = $e2.Open()
        $s2.Write($xmlBytes, 0, $xmlBytes.Length)
        $s2.Dispose()

        $manifest = "<?xml version=`"1.0`" encoding=`"UTF-8`"?>" +
            "<manifest:manifest xmlns:manifest=`"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0`" manifest:version=`"1.3`">" +
            "<manifest:file-entry manifest:full-path=`"/`" manifest:media-type=`"$Mime`"/>" +
            "<manifest:file-entry manifest:full-path=`"content.xml`" manifest:media-type=`"text/xml`"/>" +
            "</manifest:manifest>"
        $e3 = $zip.CreateEntry("META-INF/manifest.xml", [System.IO.Compression.CompressionLevel]::Optimal)
        $s3 = $e3.Open()
        $mb = [System.Text.Encoding]::UTF8.GetBytes($manifest)
        $s3.Write($mb, 0, $mb.Length)
        $s3.Dispose()
    } finally {
        $zip.Dispose(); $fs.Dispose()
    }
    Write-Output "wrote $Path"
}

New-Odf -Path (Join-Path $OutDir "sample-odt.odt") -Mime "application/vnd.oasis.opendocument.text" -XmlPath (Join-Path $SrcDir "odt-content.xml")
New-Odf -Path (Join-Path $OutDir "sample-ods.ods") -Mime "application/vnd.oasis.opendocument.spreadsheet" -XmlPath (Join-Path $SrcDir "ods-content.xml")
New-Odf -Path (Join-Path $OutDir "sample-odp.odp") -Mime "application/vnd.oasis.opendocument.presentation" -XmlPath (Join-Path $SrcDir "odp-content.xml")

Get-ChildItem $OutDir -Filter "sample-od*" | Select-Object Name, Length
