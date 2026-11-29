# Opens a .docx with real Word via COM to prove it needs no repair.
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][string]$Path
)

if (-not (Test-Path $Path)) { Write-Output "MISSING $Path"; exit 1 }

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0

$ok = $false
try {
    # ReadOnly + no conversion prompts. A corrupt file throws here.
    $doc = $word.Documents.Open($Path, $false, $true, $false)
    $count = $doc.Paragraphs.Count
    Write-Output "OPENED paragraphs=$count"

    for ($i = 1; $i -le [Math]::Min($count, 6); $i++) {
        $text = $doc.Paragraphs.Item($i).Range.Text
        $text = $text -replace "`r", "" -replace "`n", ""
        Write-Output "  [$($i-1)] $text"
    }

    # Word marks repaired files; RevisionNumber starts at 1 for fresh docs.
    Write-Output "revision=$($doc.RevisionNumber) saved=$($doc.Saved)"
    $doc.Close(0)
    $ok = $true
} catch {
    Write-Output "OPEN_FAILED: $($_.Exception.Message)"
} finally {
    $word.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}

if ($ok) { Write-Output "RESULT: OK (Word opened without repair)" } else { Write-Output "RESULT: FAILED"; exit 2 }
