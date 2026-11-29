# Opens a .pptx with PowerPoint COM (read-only) and dumps slide texts.
# Proves the file opens without a repair prompt. ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Out
)

if (-not (Test-Path $Path)) { Write-Output "MISSING $Path"; exit 1 }

$ppt = New-Object -ComObject PowerPoint.Application
$lines = @()
$ok = $false
try {
    $pres = $ppt.Presentations.Open($Path, $true, $false, $false)  # ReadOnly, Untitled, WithWindow=false
    $lines += "slides=$($pres.Slides.Count)"
    for ($i = 1; $i -le $pres.Slides.Count; $i++) {
        $slide = $pres.Slides.Item($i)
        foreach ($shape in $slide.Shapes) {
            if ($shape.HasTextFrame -eq -1) {
                $t = $shape.TextFrame.TextRange.Text
                $t = $t -replace "`r", " / " -replace "`n", ""
                $lines += "  [$i] $t"
            }
        }
    }
    $pres.Close()
    $ok = $true
} catch {
    $lines += "OPEN_FAILED: $($_.Exception.Message)"
} finally {
    $ppt.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null
}

[System.IO.File]::WriteAllLines($Out, $lines, [System.Text.UTF8Encoding]::new($false))
if ($ok) { Write-Output "RESULT: OK" } else { Write-Output "RESULT: FAILED"; exit 2 }
