# Creates a real PowerPoint-generated .pptx fixture via COM automation.
# ASCII-only on purpose.
param(
    [string]$OutPath = "M:\dev\projects\DocReader-Editor\docs\fixtures\sample.pptx"
)

$ppt = New-Object -ComObject PowerPoint.Application
$ppt.DisplayAlerts = 1

try {
    # WithWindow=msoTrue
    $pres = $ppt.Presentations.Add(-1)
    $pres.PageSetup.SlideWidth = 960
    $pres.PageSetup.SlideHeight = 540

    # 1 = ppLayoutTitleOnly? use blank layout then add text boxes to stay simple
    $blank = 12
    $slide1 = $pres.Slides.Add(1, $blank)
    $tb = $slide1.Shapes.AddTextbox(1, 60, 60, 840, 120)
    $tb.TextFrame.TextRange.Text = "DocReader PPTX test"
    $tb2 = $slide1.Shapes.AddTextbox(1, 60, 220, 840, 120)
    $tb2.TextFrame.TextRange.Text = "Slide one body text"

    $slide2 = $pres.Slides.Add(2, $blank)
    $tb3 = $slide2.Shapes.AddTextbox(1, 60, 60, 840, 120)
    $tb3.TextFrame.TextRange.Text = "Second slide"
    $tb4 = $slide2.Shapes.AddTextbox(1, 60, 220, 840, 120)
    $tb4.TextFrame.TextRange.Text = "Second slide body"

    $pres.SaveAs($OutPath, 24)  # 24 = ppSaveAsOpenXMLPresentation
    Write-Output "saved=$OutPath slides=$($pres.Slides.Count)"
    $pres.Close()
} finally {
    $ppt.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null
}
