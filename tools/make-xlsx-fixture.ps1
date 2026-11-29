# Creates a real Excel-generated .xlsx fixture via COM automation.
# ASCII-only on purpose.
param(
    [string]$OutPath = "M:\dev\projects\DocReader-Editor\docs\fixtures\sample.xlsx"
)

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false

try {
    $wb = $excel.Workbooks.Add()
    $ws = $wb.Worksheets.Item(1)
    $ws.Name = "Sheet1"

    $ws.Cells.Item(1,1).Value2 = "Format"
    $ws.Cells.Item(1,2).Value2 = "Engine"
    $ws.Cells.Item(1,3).Value2 = "Score"
    $ws.Cells.Item(2,1).Value2 = "XLSX"
    $ws.Cells.Item(2,2).Value2 = "calamine"
    $ws.Cells.Item(2,3).Value2 = 42
    $ws.Cells.Item(3,1).Value2 = "ODS"
    $ws.Cells.Item(3,2).Value2 = "odf-read"
    $ws.Cells.Item(3,3).Value2 = 7.5
    $ws.Cells.Item(4,1).Value2 = "CJK"
    $ws.Cells.Item(4,2).Value2 = "reading test"
    $ws.Cells.Item(4,3).Value2 = 100

    $ws2 = $wb.Worksheets.Add()
    $ws2.Name = "Second"
    $ws2.Cells.Item(1,1).Value2 = "a"
    $ws2.Cells.Item(1,2).Value2 = "b"
    $ws2.Cells.Item(2,1).Value2 = 1
    $ws2.Cells.Item(2,2).Value2 = 2

    $wb.SaveAs($OutPath, 51)  # 51 = xlOpenXMLWorkbook (.xlsx)
    Write-Output "saved=$OutPath"
    $wb.Close($false)
} finally {
    $excel.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null
}
