# Creates a real Word-generated .docx fixture via COM automation.
# Uses built-in style constants (localized style names are unreliable).
# ASCII-only on purpose.
param(
    [string]$OutPath = "M:\dev\projects\DocReader-Editor\docs\fixtures\sample.docx"
)

$wdStyleNormal = -1
$wdStyleHeading1 = -2

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0

try {
    $doc = $word.Documents.Add()
    $sel = $word.Selection

    # Paragraph 1: heading
    $sel.Style = $wdStyleHeading1
    $sel.TypeText("DocReader DOCX test document")
    $sel.TypeParagraph()

    # Paragraph 2: normal text, then bold a word inside it
    $sel.Style = $wdStyleNormal
    $bodyStart = $sel.Start
    $sel.TypeText("This paragraph has normal and BOLD text mixed together.")
    $boldStart = $bodyStart + 30
    $b = $doc.Range($boldStart, $boldStart + 4)
    $b.Bold = $true
    $sel.TypeParagraph()

    # Paragraph 3: CJK text
    $sel.TypeText("CJK line: reading first, editing must not damage the original file.")
    $sel.TypeParagraph()

    # Paragraph 4: bullet item
    $sel.Range.ListFormat.ApplyBulletDefault()
    $sel.TypeText("A bullet item")
    $sel.TypeParagraph()

    # Paragraph 5: closing line
    $sel.Range.ListFormat.RemoveNumbers()
    $sel.Style = $wdStyleNormal
    $sel.TypeText("End of minimal test document.")

    $doc.SaveAs2($OutPath, 16)  # 16 = wdFormatXMLDocument (.docx)
    Write-Output "saved=$OutPath paragraphs=$($doc.Paragraphs.Count)"
    $doc.Close(0)
} finally {
    $word.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
