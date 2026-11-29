# Opens an .xlsx with Excel COM (read-only) and dumps the first sheet to a UTF-8 file.
# Proves the file is not corrupt (Excel would prompt to repair otherwise).
# ASCII-only on purpose.
param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Out
)

if (-not (Test-Path $Path)) { Write-Output "MISSING $Path"; exit 1 }

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false

$lines = @()
$ok = $false
try {
    $wb = $excel.Workbooks.Open($Path, 0, $true)
    $lines += "sheets=$($wb.Worksheets.Count)"
    foreach ($ws in $wb.Worksheets) {
        $used = $ws.UsedRange
        $rows = $used.Rows.Count
        $cols = $used.Columns.Count
        $lines += "[$($ws.Name)] rows=$rows cols=$cols"
        for ($r = 1; $r -le [Math]::Min($rows, 8); $r++) {
            $vals = @()
            for ($c = 1; $c -le [Math]::Min($cols, 6); $c++) {
                $v = $ws.Cells.Item($r, $c).Text
                $vals += "$v"
            }
            $lines += "  $($vals -join ' | ')"
        }
    }
    $wb.Close($false)
    $ok = $true
} catch {
    $lines += "OPEN_FAILED: $($_.Exception.Message)"
} finally {
    $excel.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null
}

[System.IO.File]::WriteAllLines($Out, $lines, [System.Text.UTF8Encoding]::new($false))
if ($ok) { Write-Output "RESULT: OK" } else { Write-Output "RESULT: FAILED"; exit 2 }
