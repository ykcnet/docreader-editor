# Dumps Paragraphs + styles from a .docx via Word COM to a UTF-8 text file.
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Out
)

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0

try {
    $doc = $word.Documents.Open($Path, $false, $true, $false)
    $lines = @()
    $lines += "paragraphs=$($doc.Paragraphs.Count)"
    for ($i = 1; $i -le $doc.Paragraphs.Count; $i++) {
        $p = $doc.Paragraphs.Item($i)
        $text = $p.Range.Text -replace "`r", "" -replace "`n", ""
        $style = $p.Style.NameLocal
        $bullet = $p.Range.ListFormat.ListString
        $bold = $p.Range.Font.Bold
        $lines += "[$($i-1)] style=$style bullet='$bullet' bold=$bold text=$text"
    }
    $doc.Close(0)
} finally {
    $word.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}

[System.IO.File]::WriteAllLines($Out, $lines, [System.Text.UTF8Encoding]::new($false))
Write-Output "written=$Out"
